"""backtest.py — Walk-forward honesto sobre el histórico de Poceada Federal.

PROTOCOLO (sin fugas de futuro):
  1. ordenar todos los sorteos cargados por concurso (cronológico);
  2. la ÚLTIMA `ventana` (100 por defecto) define el PERÍODO DE EVALUACIÓN;
     cada paso entrena con TODO el histórico anterior (igual que producción);
  3. en cada paso t: entrenar SÓLO con [0..t-1] y generar el ranking ANTES de
     ver el sorteo t (el generador jamás recibe el futuro);
  4. comparar con el extracto oficial real de t;
  5. avanzar y repetir (80 de train + 20 de holdout con la ventana de 100).

CONTRA QUÉ SE COMPARA (dos referencias, para no acomodar el resultado):
  * azar PURO: 8 números uniformes, sin filtros. Media teórica exacta
    8 × 20/100 = 1.6 aciertos por combinación.
  * azar FILTRADO: uniforme con los mismos filtros duros. Aísla cuánto
    aportan los filtros solos, sin ningún score.

CÓMO SE ELIGEN LOS PESOS SIN HACER TRAMPA:
  * la grilla se compara SOLO sobre el período de entrenamiento;
  * se elige la mejor y se la evalúa una única vez sobre el holdout
    (últimos ~20 %), que el modelo nunca usó para elegir;
  * el p de train es POST-SELECCIÓN (mejor de 4) y así se reporta.

CUÁNDO SE DECLARA VENTAJA (las 3 juntas, si no no):
  * IC 95 % de la diferencia pareada por encima de 0;
  * prueba de permutación por sign-flips con p < 0.05;
  * el holdout CONFIRMA en la misma dirección (diferencia ≥ 0).
    (Criterio 3 endurecido el 2026-11-29: la formulación anterior —"el IC
    del holdout no queda totalmente por debajo de 0"— declaraba ventaja
    con holdout negativo, porque con muestra chica el IC siempre es ancho.
    El cambio sólo hace más difícil declarar ventaja. Ver README §7.4.)

Con muestra chica el estado queda "experimental". Un modelo que no supera
esto se reporta exactamente así: NO gana al azar.
"""

from __future__ import annotations

import random
import statistics
from dataclasses import dataclass

import predictor
from db import TABLA_SORTEOS, cliente

CONFIGS: dict[str, predictor.Pesos] = {
    "base": predictor.Pesos(),
    "sin_atraso": predictor.Pesos(atraso=0.0),
    "sin_trios": predictor.Pesos(trios=0.0),
    "solo_frecuencia": predictor.Pesos(atraso=0.0, pares=0.0, trios=0.0),
}

CONJUNTOS_REFERENCIA = 5   # K baselines distintos: evita que una suerte decida
PERMUTACIONES = 2000
SEMILLA = 20261129


@dataclass
class Evaluacion:
    t: int
    concurso: int
    modelo: float                 # media de aciertos del Top-5
    azar: float                   # media de azar puro
    azar_filtrado: float          # media de azar con los mismos filtros


def cargar_sorteos() -> tuple[list[int], list[set[int]]]:
    """(concursos, números) de los sorteos oficiales en orden cronológico."""
    filas = (
        cliente()
        .table(TABLA_SORTEOS)
        .select("concurso, numeros")
        .order("concurso", desc=False)
        .execute()
        .data
    )
    return ([int(f["concurso"]) for f in filas],
            [set(f["numeros"]) for f in filas])


def _aciertos(combo, ganador: set[int]) -> int:
    return len(set(combo) & ganador)


def _referencias(ganador: set[int], semilla: int, top: int,
                 filtros) -> tuple[float, float]:
    """Media de azar puro y de azar filtrado para un sorteo concreto."""
    todos: list[int] = []
    filtrados: list[int] = []
    for k in range(CONJUNTOS_REFERENCIA):
        rng = random.Random(semilla + k)
        for combo in predictor.combinaciones_azar(rng, top, filtros=None):
            todos.append(_aciertos(combo, ganador))
        rng_f = random.Random(semilla + 10_000 + k)
        for combo in predictor.combinaciones_azar(rng_f, top, filtros=filtros):
            filtrados.append(_aciertos(combo, ganador))
    return statistics.mean(todos), statistics.mean(filtrados)


def walk_forward(sorteos: list[set[int]], concursos: list[int],
                 desde: int, hasta: int, pesos: predictor.Pesos,
                 muestras: int, top: int = 5) -> list[Evaluacion]:
    """Evalúa en [desde, hasta] entrenando sólo con lo anterior a cada t."""
    filas: list[Evaluacion] = []
    for t in range(desde, hasta + 1):
        historia = sorteos[:t]
        if len(historia) < 20:
            continue
        ganador = sorteos[t]
        ranking = predictor.generar_ranking(
            historia,
            objetivo=concursos[t] if concursos else t,
            top=top,
            pesos=pesos,
            muestras=muestras,
            semilla=SEMILLA + t,          # semilla fija por evaluación
        )
        modelo = statistics.mean(
            _aciertos(r["combinacion"], ganador) for r in ranking
        )
        azar, azar_filtrado = _referencias(ganador, SEMILLA + 50_000 + t, top,
                                           predictor.FILTROS)
        filas.append(Evaluacion(t, concursos[t] if concursos else t,
                                modelo, azar, azar_filtrado))
    return filas


# ─── Estadística ────────────────────────────────────────────────────────────

def _ic95(diferencias: list[float]) -> tuple[float, float, float]:
    """(media, límite inferior, límite superior) del IC 95 % normal."""
    if not diferencias:
        return 0.0, 0.0, 0.0
    media = statistics.mean(diferencias)
    if len(diferencias) < 2:
        return media, media, media
    se = statistics.stdev(diferencias) / (len(diferencias) ** 0.5)
    return media, media - 1.96 * se, media + 1.96 * se


def _permutacion_signos(diferencias: list[float], semilla: int = SEMILLA) -> float:
    """Prueba por sign-flips: p de que la diferencia sea ruido."""
    if not diferencias:
        return 1.0
    observado = abs(statistics.mean(diferencias))
    rng = random.Random(semilla)
    mayores = 0
    for _ in range(PERMUTACIONES):
        volteado = [d if rng.random() < 0.5 else -d for d in diferencias]
        if abs(statistics.mean(volteado)) >= observado:
            mayores += 1
    return (mayores + 1) / (PERMUTACIONES + 1)


def _bloques(filas: list[Evaluacion], clave) -> list[dict]:
    """Diferencia media en 4 bloques cronológicos (estabilidad)."""
    if not filas:
        return []
    salida = []
    tamano = max(1, len(filas) // 4)
    for i in range(4):
        trozo = filas[i * tamano:(i + 1) * tamano] if i < 3 else filas[3 * tamano:]
        if not trozo:
            continue
        diffs = [clave(f) for f in trozo]
        salida.append({
            "bloque": i + 1,
            "desde": trozo[0].concurso,
            "hasta": trozo[-1].concurso,
            "evaluaciones": len(trozo),
            "diferencia": round(statistics.mean(diffs), 4),
        })
    return salida


def _resumen(filas: list[Evaluacion]) -> dict:
    dif_modelo_azar = [f.modelo - f.azar for f in filas]
    dif_modelo_filtrado = [f.modelo - f.azar_filtrado for f in filas]
    media, inf, sup = _ic95(dif_modelo_azar)
    media_f, inf_f, sup_f = _ic95(dif_modelo_filtrado)
    return {
        "evaluaciones": len(filas),
        "desde_concurso": filas[0].concurso if filas else None,
        "hasta_concurso": filas[-1].concurso if filas else None,
        "modelo_aciertos": round(statistics.mean([f.modelo for f in filas]), 4) if filas else None,
        "azar_aciertos": round(statistics.mean([f.azar for f in filas]), 4) if filas else None,
        "azar_filtrado_aciertos": round(
            statistics.mean([f.azar_filtrado for f in filas]), 4) if filas else None,
        "azar_teorico": predictor.ACIERTOS_ESPERADOS_AZAR,
        "diferencia_vs_azar": round(media, 4),
        "ic95_vs_azar": [round(inf, 4), round(sup, 4)],
        "diferencia_vs_azar_filtrado": round(media_f, 4),
        "ic95_vs_azar_filtrado": [round(inf_f, 4), round(sup_f, 4)],
        "permutacion_p": round(_permutacion_signos(dif_modelo_azar), 4),
        "lift_vs_azar": round(
            statistics.mean([f.modelo for f in filas]) / predictor.ACIERTOS_ESPERADOS_AZAR, 4
        ) if filas else None,
        "bloques": _bloques(filas, lambda f: f.modelo - f.azar),
    }


# ─── Corrida completa ───────────────────────────────────────────────────────

def correr(ventana: int = 100, muestras: int = 4000,
           calentamiento: int = 40, top: int = 5) -> dict:
    """Backtest completo: elige pesos en train y los valida en holdout."""
    todos_concursos, todos = cargar_sorteos()
    if len(todos) < calentamiento + 25:
        raise ValueError(
            f"hacen falta al menos {calentamiento + 25} sorteos para un "
            f"backtest creíble; hay {len(todos)}"
        )

    # La ventana define el PERÍODO DE EVALUACIÓN (las últimas `ventana`
    # apariciones), pero cada paso entrena con TODO el histórico anterior
    # (índices sobre la lista completa) — igual que en producción, donde
    # `predict` entrena con todos los sorteos cargados. Recortar la lista
    # antes de entrenar dejaría al modelo con menos datos de los reales.
    inicio = max(len(todos) - ventana, calentamiento)
    fin = len(todos) - 1
    if fin - inicio + 1 < 20:
        raise ValueError(
            f"la ventana de {ventana} deja sólo {fin - inicio + 1} "
            f"evaluaciones con {len(todos)} sorteos; subí la ventana o "
            "cargá más histórico"
        )

    # Corte train / holdout (holdout = últimos ~20 % de las evaluaciones).
    total_evals = fin - inicio + 1
    corte = inicio + int(total_evals * 0.8)

    # ── 1) elegir pesos SOLO en train ──
    resultados_train: dict[str, dict] = {}
    for nombre, pesos in CONFIGS.items():
        filas = walk_forward(todos, todos_concursos, inicio, corte - 1,
                             pesos, muestras, top)
        resultados_train[nombre] = _resumen(filas) if filas else {"evaluaciones": 0}

    elegible = {k: v for k, v in resultados_train.items() if v.get("evaluaciones")}
    if not elegible:
        raise RuntimeError("ninguna configuración produjo evaluaciones")
    mejor = max(elegible, key=lambda k: (elegible[k]["diferencia_vs_azar"] or -99))

    # ── 2) holdout con SÓLO la configuración elegida ──
    filas_holdout = walk_forward(todos, todos_concursos, corte, fin,
                                 CONFIGS[mejor], muestras, top)
    resumen_holdout = _resumen(filas_holdout) if filas_holdout else {"evaluaciones": 0}

    resumen_train = resultados_train[mejor]

    # ── 3) veredicto honesto ──
    #
    # CRITERIO 3 ENDURECIDO (2026-11-29): la formulación original decía
    # "el holdout no contradice (su IC no queda totalmente por debajo de 0)".
    # Con un holdout chico eso es casi siempre cierto (el IC es ancho) y
    # declara "ventaja demostrada" aunque el holdout sea NEGATIVO. Se exige
    # ahora consistencia de DIRECCIÓN: el holdout debe ser ≥ 0. El cambio
    # sólo hace más difícil declarar ventaja (nunca más fácil) y queda
    # registrado en el README §7.4.
    train_evals = resumen_train.get("evaluaciones", 0)
    hold_evals = resumen_holdout.get("evaluaciones", 0)
    ic_train = resumen_train.get("ic95_vs_azar", [0, 0])
    p_train = resumen_train.get("permutacion_p", 1.0)
    dif_hold = resumen_holdout.get("diferencia_vs_azar")

    # El p de train es POST-SELECCIÓN (se eligió la mejor de 4
    # configuraciones sobre el mismo período): queda sobreestimado y así se
    # documenta. No se corrige con fórmula nueva; se dice.
    train_pasa = train_evals >= 30 and ic_train[0] > 0 and p_train < 0.05
    hold_confirma = hold_evals > 0 and dif_hold is not None and dif_hold >= 0

    if train_evals < 30:
        veredicto = "experimental (muestra insuficiente para afirmar nada)"
    elif train_pasa and hold_confirma:
        veredicto = (
            "ventaja demostrada: train supera los umbrales (IC > 0, p < 0.05) "
            "y el holdout confirma en la misma dirección (≥ 0)"
        )
    elif train_pasa:
        veredicto = (
            "evidencia mixta: train supera los umbrales (IC > 0, p < 0.05) "
            "pero el holdout no confirma (diferencia < 0). NO se declara ventaja"
        )
    else:
        veredicto = "sin ventaja significativa sobre el azar"

    tiene_ventaja = train_pasa and hold_confirma

    return {
        "ventana": ventana,
        "sorteos_totales": len(todos),
        "evaluaciones_train": resumen_train.get("evaluaciones", 0),
        "evaluaciones_holdout": resumen_holdout.get("evaluaciones", 0),
        "configuraciones_comparadas": list(CONFIGS),
        "configuracion_elegida": mejor,
        "train": resumen_train,
        "holdout": resumen_holdout,
        "por_configuracion": resultados_train,
        "veredicto": veredicto,
        "ventaja_declarada": tiene_ventaja,
        "nota": (
            "Los pesos se eligieron SOLO sobre train (mejor de 4 "
            "configuraciones: el p de train es post-selección y queda "
            "sobreestimado) y se validaron una vez en holdout. Un lift > 1 "
            "sin IC > 0 no es ventaja: es ruido."
        ),
    }


def imprimir(informe: dict) -> None:
    print(f"Backtest walk-forward · ventana {informe['ventana']} · "
          f"{informe['sorteos_totales']} sorteos cargados")
    print(f"  train: {informe['evaluaciones_train']} evaluaciones · "
          f"holdout: {informe['evaluaciones_holdout']}")
    print(f"  configuraciones: {', '.join(informe['configuraciones_comparadas'])}")
    print(f"  elegida: {informe['configuracion_elegida']}")
    for periodo in ("train", "holdout"):
        r = informe[periodo]
        if not r.get("evaluaciones"):
            print(f"  {periodo}: sin evaluaciones")
            continue
        print(f"  {periodo}:")
        print(f"    modelo  {r['modelo_aciertos']:.4f} aciertos/comb")
        print(f"    azar    {r['azar_aciertos']:.4f} (teórico {r['azar_teorico']})")
        print(f"    azar+filtros {r['azar_filtrado_aciertos']:.4f}")
        print(f"    dif vs azar {r['diferencia_vs_azar']:+.4f} "
              f"IC95 [{r['ic95_vs_azar'][0]:+.4f}, {r['ic95_vs_azar'][1]:+.4f}] "
              f"p={r['permutacion_p']}")
        print(f"    lift {r['lift_vs_azar']}")
    print(f"  VEREDICTO: {informe['veredicto']}")
