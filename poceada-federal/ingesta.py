"""ingesta.py — Carga de sorteos y estadísticas en Supabase.

Responsabilidades:
  * `sincronizar()`   → trae los últimos sorteos publicados y los inserta.
  * `backfill()`      → importa el histórico de los meses disponibles.
  * `recalcular_estadisticas()` → recalcula las métricas por número (0..99).
  * `evaluar_predicciones()`    → cruza predicciones con sorteos reales.

REGLAS DE HONESTIDAD (alineadas con el resto del repo):
  * Un sorteo ya guardado NUNCA se sobrescribe: si el contenido cambia se
    levanta `ErrorIngesta` y queda todo como estaba.
  * Si la fuente no cuadra (HTML vs PDF), no se guarda nada.
  * No se inventan sorteos: sólo se insertan los que el sitio oficial publicó.
"""

from __future__ import annotations

from datetime import date

import scraper
from db import TABLA_ESTADISTICAS, TABLA_SORTEOS, cliente


class ErrorIngesta(RuntimeError):
    """Conflicto de datos: no se escribió nada."""


# ─── Sorteos ────────────────────────────────────────────────────────────────

def concursos_existentes(concursos: list[int]) -> set[int]:
    """Devuelve los concursos que ya están en la tabla (para saltear PDFs)."""
    if not concursos:
        return set()
    filas = (
        cliente()
        .table(TABLA_SORTEOS)
        .select("concurso")
        .in_("concurso", concursos)
        .execute()
        .data
    )
    return {int(f["concurso"]) for f in filas}


def insertar_sorteo(s: scraper.Sorteo) -> str:
    """Inserta un sorteo validado. Devuelve 'insertado' | 'ya_existia'."""
    existentes = (
        cliente()
        .table(TABLA_SORTEOS)
        .select("concurso, contenido_hash")
        .eq("concurso", s.concurso)
        .execute()
        .data
    )
    if existentes:
        previo = existentes[0]
        if previo["contenido_hash"] != s.hash_contenido:
            raise ErrorIngesta(
                f"el sorteo {s.concurso} ya existe con OTRO contenido "
                f"(hash {str(previo['contenido_hash'])[:12]}… vs "
                f"{s.hash_contenido[:12]}…). No se sobrescribe."
            )
        return "ya_existia"

    cliente().table(TABLA_SORTEOS).insert({
        "concurso": s.concurso,
        "fecha": s.fecha.isoformat(),
        "turno": s.turno,
        "hora": s.hora,
        "numeros": list(s.numeros),
        "fuente": "loteriasantafe-extracto",
        "url_pdf": s.url_pdf,
        "contenido_hash": s.hash_contenido,
    }).execute()
    return "insertado"


def _procesar_etiqueta(sesion, pagina, etiqueta: str) -> tuple[str, int | None]:
    """Navega a una etiqueta, valida contra el PDF e inserta.

    Devuelve (accion, concurso). Si el sorteo ya existe se saltea el PDF.
    """
    _, _, concurso = scraper.parsear_etiqueta(etiqueta)
    if concurso in concursos_existentes([concurso]):
        return "ya_existia", concurso

    pagina = scraper.navegar_a_sorteo(sesion, pagina, etiqueta)
    sorteo = scraper.validar_sorteo(pagina)
    return insertar_sorteo(sorteo), sorteo.concurso


def _sincronizar_respaldo(causa: str) -> dict:
    """Respaldo cuando la fuente principal (apps.*) no responde.

    Importa el último sorteo del PDF oficial publicado en www (mismo ente).
    Si ese PDF tampoco es válido, se propaga `ErrorFuente` con ambas
    causas: nada se guarda y la corrida queda en rojo (consistente con la
    regla de no inventar datos).
    """
    try:
        sorteo = scraper.sorteo_desde_pdf_alternativo()
        accion = insertar_sorteo(sorteo)
    except (scraper.ErrorFuente, ErrorIngesta) as exc:
        raise scraper.ErrorFuente(
            f"fuente principal inaccesible ({causa}); respaldo falló: {exc}"
        ) from exc
    return {
        "accion": "sincronizar",
        "fuente": "www-extracto-pdf",
        "nota": f"apps.* inaccesible ({causa}); extracto oficial desde www",
        "mes": sorteo.mes,
        "opciones": 1,
        "insertados": 1 if accion == "insertado" else 0,
        "ya_existian": 1 if accion == "ya_existia" else 0,
        "fallidos": [],
        "ultimo_concurso": sorteo.concurso if accion == "insertado" else None,
    }


def sincronizar(cuantos: int = 4) -> dict:
    """Importa los últimos `cuantos` sorteos publicados del mes vigente.

    Con cuantos=4 se cubren los 2 sorteos de hoy y un par de días de cola,
    por si la corrida anterior falló.

    Si la fuente principal no responde (p. ej. desde runners de CI, donde
    apps.* da ConnectTimeout), se intenta el respaldo del PDF oficial en
    www antes de fallar.
    """
    try:
        sesion = scraper.nueva_sesion()
        pagina = scraper.obtener_pagina(sesion)
    except scraper.ErrorFuente as exc:
        return _sincronizar_respaldo(causa=str(exc))

    informe = {
        "accion": "sincronizar",
        "mes": pagina.mes,
        "opciones": len(pagina.opciones_sorteo),
        "insertados": 0,
        "ya_existian": 0,
        "fallidos": [],
        "ultimo_concurso": None,
    }

    for etiqueta in pagina.opciones_sorteo[:cuantos]:
        try:
            accion, concurso = _procesar_etiqueta(sesion, pagina, etiqueta)
        except (scraper.ErrorFuente, ErrorIngesta) as exc:
            informe["fallidos"].append({"etiqueta": etiqueta, "causa": str(exc)})
            continue
        if accion == "insertado":
            informe["insertados"] += 1
            # Las opciones vienen en orden DESCENDENTE: guardamos el mayor.
            if concurso and (
                informe["ultimo_concurso"] is None
                or concurso > informe["ultimo_concurso"]
            ):
                informe["ultimo_concurso"] = concurso
        else:
            informe["ya_existian"] += 1

    return informe


def backfill() -> dict:
    """Importa TODO el histórico publicado (los meses del select oficial).

    Recorrida reanudable: los concursos ya cargados se saltean sin bajar el
    PDF, así que repetir la corrida continúa donde quedó.
    """
    sesion = scraper.nueva_sesion()
    base = scraper.obtener_pagina(sesion)

    informe = {
        "accion": "backfill",
        "meses": list(base.opciones_mes),
        "insertados": 0,
        "ya_existian": 0,
        "fallidos": [],
        "por_mes": {},
    }

    for mes in base.opciones_mes:
        try:
            pagina = scraper.navegar_a_mes(sesion, mes)
        except scraper.ErrorFuente as exc:
            informe["fallidos"].append({"mes": mes, "causa": str(exc)})
            continue

        vistos = 0
        for etiqueta in pagina.opciones_sorteo:
            try:
                accion, _ = _procesar_etiqueta(sesion, pagina, etiqueta)
            except (scraper.ErrorFuente, ErrorIngesta) as exc:
                informe["fallidos"].append(
                    {"mes": mes, "etiqueta": etiqueta, "causa": str(exc)}
                )
                continue
            vistos += 1
            if accion == "insertado":
                informe["insertados"] += 1
            else:
                informe["ya_existian"] += 1

        informe["por_mes"][mes] = vistos

    return informe


# ─── Estadísticas ───────────────────────────────────────────────────────────

def recalcular_estadisticas() -> dict:
    """Recalcula frecuencias y atrasos para los 100 números.

    IMPORTANTE: "últimos N" son los últimos N SORTEOS (2 por día), no días.
    """
    filas = (
        cliente()
        .table(TABLA_SORTEOS)
        .select("concurso, numeros")
        .order("concurso", desc=False)
        .execute()
        .data
    )
    if not filas:
        return {"accion": "estadisticas", "sorteos": 0, "detalle": "sin sorteos"}

    # Posiciones cronológicas (0 = más viejo).
    sorteos: list[set[int]] = [set(f["numeros"]) for f in filas]
    n = len(sorteos)

    registros = []
    for numero in range(100):
        posiciones = [i for i, s in enumerate(sorteos) if numero in s]
        total = len(posiciones)

        # Huecos = sorteos sin salir entre dos apariciones consecutivas.
        huecos = [b - a - 1 for a, b in zip(posiciones, posiciones[1:])]

        if total == 0:
            atraso_actual = atraso_maximo = n
            atraso_promedio = 0.0
        else:
            atraso_actual = (n - 1) - posiciones[-1]
            atraso_maximo = max(huecos) if huecos else atraso_actual
            atraso_promedio = round(sum(huecos) / len(huecos), 2) if huecos else 0.0

        registros.append({
            "numero": numero,
            "frecuencia_total": total,
            "freq_ultimos_30": sum(1 for i in posiciones if i >= n - 30),
            "freq_ultimos_60": sum(1 for i in posiciones if i >= n - 60),
            "freq_ultimos_100": sum(1 for i in posiciones if i >= n - 100),
            "atraso_actual": atraso_actual,
            "atraso_maximo": atraso_maximo,
            "atraso_promedio": atraso_promedio,
        })

    # upsert por clave primaria `numero` (100 filas en un solo pedido).
    cliente().table(TABLA_ESTADISTICAS).upsert(
        registros, on_conflict="numero"
    ).execute()

    return {
        "accion": "estadisticas",
        "sorteos": n,
        "desde_concurso": filas[0]["concurso"],
        "hasta_concurso": filas[-1]["concurso"],
        "numeros": 100,
    }


# ─── Evaluación de predicciones ─────────────────────────────────────────────

def evaluar_predicciones() -> dict:
    """Cruza las predicciones pendientes con los sorteos ya cargados.

    Registra `aciertos` (0..8 = |combinación ∩ 20 ganadores|) y marca
    `evaluado`. Es la base de la métrica REAL de rendimiento.
    """
    pendientes = (
        cliente()
        .table("predicciones_generadas")
        .select("id, sorteo_objetivo, combinacion, evaluado")
        .eq("evaluado", False)
        .execute()
        .data
    )
    if not pendientes:
        return {"accion": "evaluar", "pendientes": 0, "evaluadas": 0}

    objetivos = sorted({int(p["sorteo_objetivo"]) for p in pendientes})
    ganadores = {
        int(f["concurso"]): set(f["numeros"])
        for f in (
            cliente()
            .table(TABLA_SORTEOS)
            .select("concurso, numeros")
            .in_("concurso", objetivos)
            .execute()
            .data
        )
    }

    evaluadas = 0
    for p in pendientes:
        objetivo = int(p["sorteo_objetivo"])
        if objetivo not in ganadores:
            continue
        aciertos = len(set(p["combinacion"]) & ganadores[objetivo])
        cliente().table("predicciones_generadas").update(
            {"aciertos": aciertos, "evaluado": True}
        ).eq("id", p["id"]).execute()
        evaluadas += 1

    return {
        "accion": "evaluar",
        "pendientes": len(pendientes),
        "evaluadas": evaluadas,
        "sin_sorteo": len(pendientes) - evaluadas,
    }
