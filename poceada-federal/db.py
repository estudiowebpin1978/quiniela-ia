"""db.py — Conexión a Supabase para el pipeline de Poceada Federal.

Usa la clave `service_role`, que BYPASEA RLS: por eso las tres tablas del
módulo tienen RLS habilitado sin policies y quedan invisibles para la API
pública (y para la app Next.js, que no las referencia).

Las credenciales NUNCA se imprimen ni se escriben en el repo: salen de
`.env` (gitignored) o de los Secrets de GitHub Actions.
"""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from supabase import Client, create_client

RUTA_ENV = Path(__file__).resolve().parent / ".env"

TABLA_SORTEOS = "sorteos"
TABLA_ESTADISTICAS = "estadisticas_numeros"
TABLA_PREDICCIONES = "predicciones_generadas"


class ErrorConfig(RuntimeError):
    """Faltan variables de entorno. Nunca se muestra el valor de ninguna."""


@lru_cache(maxsize=1)
def cliente() -> Client:
    """Cliente Supabase único (se cachea para no recrear por corrida)."""
    # load_dotenv NO pisa variables ya definidas → en Actions ganan los Secrets.
    load_dotenv(RUTA_ENV)

    url = os.environ.get("SUPABASE_URL", "").strip()
    clave = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()

    if not url or not clave:
        raise ErrorConfig(
            "Faltan SUPABASE_URL y/o SUPABASE_SERVICE_KEY. "
            "Copiá poceada-federal/.env.example a poceada-federal/.env y "
            "completalo, o definilos como secrets en GitHub Actions."
        )
    if not url.startswith("http"):
        raise ErrorConfig("SUPABASE_URL debe empezar por http(s)://")

    return create_client(url, clave)
