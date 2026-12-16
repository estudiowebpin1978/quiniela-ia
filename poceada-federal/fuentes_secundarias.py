"""fuentes_secundarias.py — contraste con publicaciones NO oficiales.

La fuente que MANDA es el extracto oficial del ente (HTML PrimeFaces +
PDF): contra ella se valida cada sorteo antes de guardarlo. Este módulo
sólo aporta un "segundo ojo" para auditar lo ya insertado. Reglas:

  * NUNCA alimenta números a las estadísticas ni a las predicciones;
  * NUNCA bloquea ni altera una ingesta (manda el extracto oficial);
  * cualquier falla se reporta como estado, no como excepción fatal.

Fuentes evaluadas (2026-12-16), correspondientes a los enlaces pedidos:

  * nacionalquiniela.com (`?del-dia=AAAA-MM-DD`)
      Publica UN resultado por fecha (20 números). Verificado en las
      fechas 09, 10, 11, 12, 14 y 15/12/2026: el número publicado
      coincide SIEMPRE con uno de los sorteos oficiales de esa fecha.
      Sirve para confirmar inserciones y para avisar si un resultado
      publicado no cuadra con ningún sorteo oficial cargado (posible
      hueco en la ingesta o error de la publicación tercera).

  * ruta1000.com.ar (Sorteos_Anteriores + Estadísticas)
      CONGELADO, NO SE USA: la propia página dice "Incluida jugada
      nº 4293 del 31/05/2024" y anuncia el cierre del sitio antes de
      fin de 2026. No hay solape con el histórico cargado (arranca
      2026-09-01) y sus estadísticas de atrasados/salidores tienen
      ~2,5 años de antigüedad: usarlas sería introducir datos
      obsoletos en el modelo. Queda documentado, no implementado.

  * loteriasantafe.gov.ar/poceada-federal-2/
      Página institucional que embebe el MISMO extracto oficial
      (iframe) y el PDF de respaldo. Es la fuente de descubrimiento
      de la URL vigente (scraper.descubrir_url_extracto); no aporta
      datos nuevos propios.
"""

from __future__ import annotations

import re
from datetime import date

import requests
from bs4 import BeautifulSoup

import scraper

URL_NACIONALQUINIELA = (
    "https://www.nacionalquiniela.com/quiniela-poceada-federal.php"
)

# Dentro del texto del sitio, el resultado va entre "premiados" y "Premios":
# ahí sólo hay los 20 números de dos cifras (verificado 2026-12-16).
_RE_BLOQUE = re.compile(r"premiados\s*(.*?)\s*Premios", flags=re.S | re.I)
_RE_NUMERO = re.compile(r"(?<!\d)(\d{2})(?!\d)")


def resultado_nacionalquiniela(fecha: date) -> tuple[int, ...] | None:
    """Los 20 números que publica nacionalquiniela.com para esa fecha.

    Devuelve `None` cuando la publicación aún no existe para ese día (o
    la página cambió): para el contraste eso es "sin dato", nunca un
    error que deba frenar la ingesta. Fallas de red/HTTP salen como
    `scraper.ErrorFuente` para que el llamador las reporte.
    """
    url = f"{URL_NACIONALQUINIELA}?del-dia={fecha.isoformat()}"
    try:
        r = scraper.nueva_sesion().get(url, timeout=30)
    except requests.RequestException as exc:
        raise scraper.ErrorFuente(
            f"nacionalquiniela inaccesible ({type(exc).__name__})"
        ) from exc
    if not r.ok:
        raise scraper.ErrorFuente(f"nacionalquiniela HTTP {r.status_code}")

    texto = BeautifulSoup(r.content, "html.parser").get_text(" ")
    m = _RE_BLOQUE.search(texto)
    if not m:
        return None
    nums = _RE_NUMERO.findall(m.group(1))
    if len(nums) != 20:
        return None
    valores = tuple(int(n) for n in nums)
    if len(set(valores)) != 20:
        return None
    return valores
