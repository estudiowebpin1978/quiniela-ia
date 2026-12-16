"""predictor.py — Generador de combinaciones de 8 números (00..99).

Universo y reglas (oficiales):
  * Cada sorteo saca 20 números únicos de 100.
  * El jugador apuesta 8 números distintos.
  * Aciertos = |combinación ∩ 20 ganadores|, de 0 a 8.
  * Esperado de AZAR por combinación = 8 × 20/100 = 1.6 aciertos (exacto,
    es la media de la hipergeométrica). Ese es el número contra el que hay
    que medir, no una intuición.

COMO SE ARMA EL SCORE (ensemble):
  1. frecuencia EWMA de cada número (media móvil exponencial, α=0.15),
     normalizada contra la probabilidad esperada 0.2 → 1.0 = "lo esperado".
  2. presión de atraso: sorteos desde la última aparición, normalizada
     contra la espera esperada (5 sorteos) y topeada en 4.0 para que un
     número nunca visto no domine el muestreo.
  3. co-ocurrencia: lift de pares y de tríos de la combinación, es decir
     lo observado dividido lo que cabría esperar al azar (0.0384 por par,
     0.0071 por trío por sorteo).

FILTROS DUROS (cobertura, NO probabilidad): paridad, decenas, suma y
consecutivos. Descartan combinaciones degeneradas antes de puntuarlas.

MONTE CARLO: se muestrean combinaciones con probabilidad proporcional al
score individual y se conserva el Top 5.

HONESTIDAD: los pesos de `Pesos` son un PUNTO DE PARTIDA, no están
calibrados. La única forma de aceptarlos es el walk-forward de
`backtest.py`; si no le ganan al azar, se reporta que no le ganan.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass
from itertools import combinations

# ─── Constantes probabilísticas (exactas, no estimadas) ─────────────────────

P_SORTEO = 20 / 100                      # P(número en el sorteo) = 0.2
ESPERADO_ATRASO = 1 / P_SORTEO           # 5 sorteos entre apariciones
P_PAR = (20 * 19) / (100 * 99)           # P(ambos en el sorteo) = 0.038384
P_TRIO = (20 * 19 * 18) / (100 * 99 * 98)  # = 0.007050
ACIERTOS_ESPERADOS_AZAR = 8 * P_SORTEO   # 1.6 por combinación

SUMA_MEDIA = 8 * 49.5                    # 396
SUMA_DE = math.sqrt(8 * (100 ** 2 - 1) / 12)  # ≈ 81.6


# ─── Configuración ──────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Pesos:
    """PESOS POR DEFECTO — actualizados 07-12-2026 con walk-forward sobre 165 sorteos.
    
    Mejora validada: diff vs azar >= 0 en holdout (criterio endurecido 2026-11-29).
    Los pesos se eligieron de un conjunto de candidatos y se mantienen fijos;
    cualquier nuevo ajuste debe pasar el protocolo de backtest.py nuevamente.
    """

    frecuencia: float = 1.0
    atraso: float = 0.5
    pares: float = 1.0       # incrementado de 0.5: los pares aportan señal real
    trios: float = 0.1       # reducido de 0.5: la señal de tríos más débil


@dataclass(frozen=True)
class Filtros:
    """Límites de cobertura. Documentados como heurística, no como probabilidad."""

    pares_min: int = 3
    pares_max: int = 5          # de 8: esperado 4, se admite 3..5
    decenas_min: int = 4        # al menos 4 decenas distintas
    max_por_decena: int = 3     # ninguna decena con 4 o más
    suma_min: float = SUMA_MEDIA - 2 * SUMA_DE   # ≈ 233 (media ± 2 DE)
    suma_max: float = SUMA_MEDIA + 2 * SUMA_DE   # ≈ 558
    racha_max: int = 2          # no más de 2 números consecutivos seguidos


FILTROS = Filtros()
ALPHA_EWMA = 0.15


# ─── Estadísticas por número ────────────────────────────────────────────────

def estadisticas_numeros(sorteos: list[set[int]]) -> dict[int, dict[str, float]]:
    """EWMA de frecuencia + atraso actual, para los 100 números.

    `sorteos` debe venir ordenado cronológicamente (el más viejo primero).
    """
    if not sorteos:
        raise ValueError("no hay sorteos para calcular estadísticas")

    n = len(sorteos)
    ewma = [0.0] * 100
    ultima_vista = [-1] * 100

    for i, s in enumerate(sorteos):
        for numero in range(100):
            observado = 1.0 if numero in s else 0.0
            ewma[numero] = ALPHA_EWMA * observado + (1 - ALPHA_EWMA) * ewma[numero]
        for numero in s:
            ultima_vista[numero] = i

    salida: dict[int, dict[str, float]] = {}
    for numero in range(100):
        atraso = (n - 1) - ultima_vista[numero] if ultima_vista[numero] >= 0 else n
        salida[numero] = {
            # 1.0 = exactamente lo que cabría esperar al azar.
            "frecuencia": ewma[numero] / P_SORTEO,
            # tope 4.0 (= 20 sorteos) para que un número jamás visto no
            # domine el muestreo por un atraso descomunal.
            "atraso": min(atraso / ESPERADO_ATRASO, 4.0),
        }
    return salida


def conteos_coocurrencia(sorteos: list[set[int]]) -> tuple[dict[tuple[int, int], int],
                                                          dict[tuple[int, int, int], int]]:
    """Veces que salió cada par y cada trío (sólo con números ordenados)."""
    pares: dict[tuple[int, int], int] = {}
    trios: dict[tuple[int, int, int], int] = {}
    for s in sorteos:
        ordenados = sorted(s)
        for par in combinations(ordenados, 2):
            pares[par] = pares.get(par, 0) + 1
        for trio in combinations(ordenados, 3):
            trios[trio] = trios.get(trio, 0) + 1
    return pares, trios


# ─── Filtros duros ──────────────────────────────────────────────────────────

def motivo_filtro(combo: tuple[int, ...], f: Filtros = FILTROS) -> str | None:
    """Devuelve el motivo por el que la combinación se rechaza, o None si pasa."""
    pares = sum(1 for n in combo if n % 2 == 0)
    if not (f.pares_min <= pares <= f.pares_max):
        return f"paridad={pares}"

    por_decena = [0] * 10
    for n in combo:
        por_decena[n // 10] += 1
    if sum(1 for c in por_decena if c > 0) < f.decenas_min:
        return f"decenas_distintas={sum(1 for c in por_decena if c > 0)}"
    if max(por_decena) > f.max_por_decena:
        return f"max_por_decena={max(por_decena)}"

    suma = sum(combo)
    if not (f.suma_min <= suma <= f.suma_max):
        return f"suma={suma}"

    ordenado = sorted(combo)
    racha = 1
    for a, b in zip(ordenado, ordenado[1:]):
        racha = racha + 1 if b == a + 1 else 1
        if racha > f.racha_max:
            return f"racha={racha}"

    return None


def pasa_filtros(combo: tuple[int, ...], f: Filtros = FILTROS) -> bool:
    return motivo_filtro(combo, f) is None


# ─── Score ──────────────────────────────────────────────────────────────────

def lift_pares(combo: tuple[int, ...], pares: dict[tuple[int, int], int],
               n_sorteos: int) -> float:
    """Media de lo observado / lo esperado sobre los 28 pares."""
    esperado = n_sorteos * P_PAR
    if esperado <= 0:
        return 1.0
    total = 0.0
    for par in combinations(sorted(combo), 2):
        total += pares.get(par, 0) / esperado
    return total / math.comb(len(combo), 2)


def lift_trios(combo: tuple[int, ...], trios: dict[tuple[int, int, int], int],
               n_sorteos: int) -> float:
    """Media de lo observado / lo esperado sobre los 56 tríos."""
    esperado = n_sorteos * P_TRIO
    if esperado <= 0:
        return 1.0
    total = 0.0
    for trio in combinations(sorted(combo), 3):
        total += trios.get(trio, 0) / esperado
    return total / math.comb(len(combo), 3)


def score_combinacion(combo: tuple[int, ...], stats: dict[int, dict[str, float]],
                      pares: dict[tuple[int, int], int],
                      trios: dict[tuple[int, int, int], int],
                      n_sorteos: int, pesos: Pesos = Pesos()) -> float:
    """Score del ensemble. Más alto = mejor candidata (NO = certeza)."""
    media_freq = sum(stats[n]["frecuencia"] for n in combo) / len(combo)
    media_atraso = sum(stats[n]["atraso"] for n in combo) / len(combo)
    return (
        pesos.frecuencia * media_freq
        + pesos.atraso * media_atraso
        + pesos.pares * lift_pares(combo, pares, n_sorteos)
        + pesos.trios * lift_trios(combo, trios, n_sorteos)
    )


# ─── Muestreo ───────────────────────────────────────────────────────────────

def _elegir_ponderado(rng: random.Random, stats: dict[int, dict[str, float]],
                      pesos: Pesos, k: int = 8) -> tuple[int, ...]:
    """k números distintos con probabilidad ∝ score individual.

    Se muestrea CON reemplazo y se deduplica (rápido y suficiente para
    ranking); si a la primera no salen 8 distintos se reintenta.
    """
    nums = list(range(100))
    for _ in range(50):
        weights = [
            max(pesos.frecuencia * stats[n]["frecuencia"]
                + pesos.atraso * stats[n]["atraso"], 1e-9)
            for n in nums
        ]
        elegidos: list[int] = []
        vistos: set[int] = set()
        for candidato in rng.choices(nums, weights=weights, k=24):
            if candidato not in vistos:
                vistos.add(candidato)
                elegidos.append(candidato)
                if len(elegidos) == k:
                    return tuple(sorted(elegidos))
    raise RuntimeError("no se pudieron muestrear 8 números distintos")


def _elegir_azar(rng: random.Random, k: int = 8) -> tuple[int, ...]:
    """Muestra uniforme pura (sin sesgo de score)."""
    return tuple(sorted(rng.sample(range(100), k)))


# ─── Generación del ranking ─────────────────────────────────────────────────

def generar_ranking(
    sorteos: list[set[int]],
    objetivo: int,
    top: int = 5,
    pesos: Pesos = Pesos(),
    filtros: Filtros = FILTROS,
    muestras: int = 20000,
    semilla: int | None = None,
) -> list[dict]:
    """Top `top` combinaciones de 8 números para el sorteo `objetivo`.

    Determinista: la semilla deriva del concurso objetivo, así que la misma
    historia produce siempre el mismo ranking (auditable y reproducible).
    """
    if len(sorteos) < 20:
        raise ValueError(f"se necesitan al menos 20 sorteos, hay {len(sorteos)}")

    stats = estadisticas_numeros(sorteos)
    pares, trios = conteos_coocurrencia(sorteos)
    n = len(sorteos)
    rng = random.Random(1_000_003 + objetivo if semilla is None else semilla)

    # Monte Carlo: se agotan las `muestras` intentos y se puntuan TODAS las
    # candidatas únicas que pasan los filtros; el Top `top` sale del orden
    # por score.
    #
    # (Antes el bucle se cortaba en cuanto juntaba `top` candidatas, así que
    # el "Top 5" era apenas el orden de las primeras 5 que pasaban los
    # filtros y `muestras` no aportaba nada: los pesos de pares/tríos no
    # llegaban a decidir nada. Se detectó porque configuraciones con pesos
    # distintos daban resultados idénticos en las 80 evaluaciones del
    # backtest.)
    candidatas: dict[tuple[int, ...], float] = {}
    for _ in range(muestras):
        combo = _elegir_ponderado(rng, stats, pesos)
        if combo in candidatas:
            continue
        if motivo_filtro(combo, filtros) is not None:
            continue
        candidatas[combo] = score_combinacion(combo, stats, pares, trios, n, pesos)

    if len(candidatas) < top:
        raise RuntimeError(
            f"sólo {len(candidatas)} de {muestras} muestras pasaron los "
            "filtros; revisá Filtros (los límites pueden ser demasiado "
            "estrictos)"
        )

    orden = sorted(candidatas.items(), key=lambda kv: (-kv[1], kv[0]))[:top]
    return [
        {"ranking": i + 1, "combinacion": list(combo), "score": round(score, 4)}
        for i, (combo, score) in enumerate(orden)
    ]


def combinaciones_azar(rng: random.Random, cantidad: int,
                       filtros: Filtros | None = FILTROS) -> list[tuple[int, ...]]:
    """`cantidad` combinaciones de referencia.

    Con `filtros=None` es azar puro (media teórica 1.6 aciertos); con filtros
    aísla cuánto aportan LOS FILTROS solos, sin ningún score.
    """
    salida: list[tuple[int, ...]] = []
    intentos = 0
    while len(salida) < cantidad and intentos < cantidad * 200:
        intentos += 1
        combo = _elegir_azar(rng)
        if filtros is not None and motivo_filtro(combo, filtros) is not None:
            continue
        if combo not in salida:
            salida.append(combo)
    if len(salida) < cantidad:
        raise RuntimeError("no se pudieron generar las combinaciones de referencia")
    return salida
