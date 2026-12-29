"""main.py — CLI del pipeline de Poceada Federal.

Uso (desde `poceada-federal/`):

    python main.py run          # scrape + evaluar + estadísticas + predecir
    python main.py scrape       # sólo importa los últimos sorteos publicados
    python main.py backfill     # importa el histórico de los meses disponibles
    python main.py stats        # recalcula frecuencias y atrasos (0..99)
    python main.py eval         # cruza predicciones pendientes con sorteos reales
    python main.py predict      # genera el Top-5 para el próximo concurso
    python main.py actualizar   # ciclo fresco: scrape + eval + stats + predict
    python main.py backtest     # walk-forward sobre los últimos 100 sorteos

Nada de esto imprime secretos: sólo informes de trabajo.
"""

from __future__ import annotations

import argparse
import json
import sys

# Consola UTF-8 en Windows (evita el mojibake de los acentos al imprimir).
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    pass

import backtest as bt
import ingesta
import predictor
from db import TABLA_PREDICCIONES, cliente


def _mostrar(informe: dict) -> None:
    print(json.dumps(informe, ensure_ascii=False, indent=2))


# ─── Predicciones ───────────────────────────────────────────────────────────

def cmd_predict(args: argparse.Namespace, *, actualizar_datos: bool = True) -> dict:
    """Genera el Top-5 para el próximo concurso (actualiza datos automáticamente)."""

    # --- Actualización automática antes de predecir ---
    # Asegura que las estadísticas y los sorteos estén al día.
    # Se usa cuantos=4 para cubrir los 2 sorteos de hoy + un par de días de cola.
    # `actualizar_datos=False` cuando el llamador ya sincronizó en este ciclo,
    # y `--sin-scrape` cuando la fuente oficial no es alcanzable (CI).
    if actualizar_datos and not bool(getattr(args, "sin_scrape", False)):
        ingesta.sincronizar(cuantos=4)
        ingesta.recalcular_estadisticas()

    c = cliente()
    filas = (
        c.table("sorteos")
        .select("concurso, numeros")
        .order("concurso", desc=False)
        .execute()
        .data
    )
    if not filas:
        return {"accion": "predict", "detalle": "sin sorteos: corré `scrape` primero"}

    sorteos = [set(f["numeros"]) for f in filas]
    ultimo = int(filas[-1]["concurso"])
    objetivo = ultimo + 1

    # Idempotencia: no regenerar si ya hay predicciones para ese sorteo.
    previas = (
        c.table(TABLA_PREDICCIONES)
        .select("id, ranking")
        .eq("sorteo_objetivo", objetivo)
        .execute()
        .data
    )
    if previas:
        return {
            "accion": "predict",
            "sorteo_objetivo": objetivo,
            "detalle": f"ya existen {len(previas)} predicciones para ese sorteo",
            "generadas": 0,
        }

    ranking = predictor.generar_ranking(
        sorteos,
        objetivo=objetivo,
        top=args.top,
        muestras=args.muestras,
    )

    c.table(TABLA_PREDICCIONES).insert([
        {
            "sorteo_objetivo": objetivo,
            "ranking": r["ranking"],
            "combinacion": r["combinacion"],
            "score": r["score"],
        }
        for r in ranking
    ]).execute()

    return {
        "accion": "predict",
        "sorteo_objetivo": objetivo,
        "historial": len(sorteos),
        "ultimo_concurso": ultimo,
        "generadas": len(ranking),
        "ranking": ranking,
        "advertencia": (
            "score = heurística de cobertura, NO probabilidad de acertar. "
            "Esperado al azar: 1.6 aciertos por combinación."
        ),
    }


# ─── Comandos ───────────────────────────────────────────────────────────────

def cmd_run(args: argparse.Namespace) -> dict:
    """Ciclo completo: importa, evalúa, recalcula y predice.

    Con `--sin-scrape` se salta la importación (para entornos donde la fuente
    oficial no responde, p. ej. runners de CI): evalúa, recalcula y predice
    con los datos ya cargados, sin inventar nada.
    """
    sin_scrape = bool(getattr(args, "sin_scrape", False))
    informe: dict = {}
    if not sin_scrape:
        informe["scrape"] = ingesta.sincronizar(cuantos=args.cuantos)
    informe["eval"] = ingesta.evaluar_predicciones()
    informe["stats"] = ingesta.recalcular_estadisticas()
    # `actualizar_datos=False`: el scrape de arriba ya corrió (o se pidió
    # --sin-scrape). Antes pasaba `not sin_scrape` → cmd_predict volvía a
    # scrapear (2º scrape por corrida, ~2x tiempo y rate-limit innecesario).
    informe["predict"] = cmd_predict(args, actualizar_datos=False)
    return informe


def cmd_scrape(args: argparse.Namespace) -> dict:
    return ingesta.sincronizar(cuantos=args.cuantos)


def cmd_backfill(_args: argparse.Namespace) -> dict:
    return ingesta.backfill()


def cmd_stats(_args: argparse.Namespace) -> dict:
    return ingesta.recalcular_estadisticas()


def cmd_actualizar(args: argparse.Namespace) -> dict:
    """Actualiza datos de punta a punta: sincroniza, evalúa, recalcula y
    asegura predicciones para el próximo concurso.

    Es el ciclo "fresco" que usa la API: nunca deja predicciones apuntando a
    un sorteo ya jugado sin evaluar, y genera el Top-5 del próximo concurso
    si todavía no existe (idempotente — no regenera si ya está).
    """
    informe = {"scrape": ingesta.sincronizar(cuantos=4)}
    informe["eval"] = ingesta.evaluar_predicciones()
    informe["stats"] = ingesta.recalcular_estadisticas()
    informe["predict"] = cmd_predict(args, actualizar_datos=False)
    return informe


def cmd_eval(_args: argparse.Namespace) -> dict:
    return ingesta.evaluar_predicciones()


def cmd_backtest(args: argparse.Namespace) -> dict:
    informe = bt.correr(ventana=args.ventana, muestras=args.muestras)
    bt.imprimir(informe)
    return informe


def construir_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="poceada-federal",
        description="Pipeline oficial de Poceada Federal (Santa Fe / IAFAS).",
    )
    sub = p.add_subparsers(dest="comando")

    run = sub.add_parser("run", help="scrape + eval + stats + predict")
    run.add_argument("--cuantos", type=int, default=4)
    run.add_argument("--top", type=int, default=5)
    run.add_argument("--muestras", type=int, default=20000)
    run.add_argument(
        "--sin-scrape",
        action="store_true",
        help="no scrapea: evalúa, recalcula y predice con los datos ya cargados",
    )
    run.set_defaults(func=cmd_run)

    sc = sub.add_parser("scrape", help="importa los últimos sorteos publicados")
    sc.add_argument("--cuantos", type=int, default=4)
    sc.set_defaults(func=cmd_scrape)

    bf = sub.add_parser("backfill", help="importa el histórico publicado")
    bf.set_defaults(func=cmd_backfill)

    st = sub.add_parser("stats", help="recalcula estadísticas por número")
    st.set_defaults(func=cmd_stats)

    au = sub.add_parser(
        "actualizar",
        help="ciclo fresco: sincroniza, evalúa, recalcula y predice si falta",
    )
    au.set_defaults(func=cmd_actualizar)

    ev = sub.add_parser("eval", help="evalúa predicciones pendientes")
    ev.set_defaults(func=cmd_eval)

    pr = sub.add_parser("predict", help="genera el Top-5 del próximo concurso")
    pr.add_argument("--top", type=int, default=5)
    pr.add_argument("--muestras", type=int, default=20000)
    pr.add_argument(
        "--sin-scrape",
        action="store_true",
        help="no sincroniza antes de predecir (usa los datos ya cargados)",
    )
    pr.set_defaults(func=cmd_predict)

    bt_cmd = sub.add_parser("backtest", help="walk-forward sobre los últimos sorteos")
    bt_cmd.add_argument("--ventana", type=int, default=100)
    bt_cmd.add_argument("--muestras", type=int, default=4000)
    bt_cmd.set_defaults(func=cmd_backtest)

    p.set_defaults(func=cmd_run, cuantos=4, top=5, muestras=20000,
                   ventana=100)
    return p


def main(argv: list[str] | None = None) -> int:
    args = construir_parser().parse_args(argv)
    try:
        informe = args.func(args)
    except Exception as exc:  # noqa: BLE001 — el CLI informa y devuelve error
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    if args.comando != "backtest":
        _mostrar(informe)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
