""" scraper.py — Fuente OFICIAL de Poceada Federal (Lotería de Santa Fe).

TODO lo que sigue fue verificado contra los sitios reales el 2026-11-29,
leyendo los extractos oficiales:

  * HTML  : https://apps.loteriasantafe.gov.ar:8443/Extractos/paginas/
            mostrarPoceadaFederal.xhtml?display=0   (PrimeFaces / JSF 2)
            · 20 números: `<div class="col-xs-2 cuadradoPo"><b>NN</b></div>`
            · select#form:mesSeleccionado_input    → opciones de MES
            · select#form:sorteoSeleccionado_input → opciones de SORTEO
              (etiqueta "Sábado 28 - 5811" = día + concurso)
            · javax.faces.ViewState + <form id="form" action="...;jsessionid=...">

  * PDF  : https://jasper2.loteriasantafe.gov.ar/visualizaExtracto.php
            ?param_ID_sor=<UUID>   (link "Ver extracto oficial" del HTML)
            · "SORTEO Nº 5763 / POCEADA FEDERAL / SORTEO REALIZADO EL
               31 DE OCTUBRE DE 2026  A LAS  21:16 EN ENTRE RIOS"
            · 4 líneas de 5 números = los 20 oficiales.

HECHOS CLAVE (corregen el spec original):
  1. Hay 2 SORTEOS POR DÍA (lun a sáb), concurso consecutivo. Se observó
     15:00 y 21:00 ... y también 21:16, o sea la hora del PDF NO siempre es
     exacta → `hora` se guarda tal cual y `turno` se deriva (umbral 18:00).
  2. El GET `?display=0` NO es determinista: tres corridas seguidas mostraron
     5810, luego 5811, luego 5810, y el <select> de sorteos viene SIN opción
     `selected`. POR ESO nunca se atribuye "el que muestra la página": cada
     sorteo se confirma contra su PDF oficial (concurso + fecha + números).
  3. El cambio de MES necesita dos pasos: primero un POST que lleve una
     etiqueta de la lista vigente (un POST con una etiqueta ajena deja la
     lista sin refrescar, y un POST sin sorteo devuelve HTTP 500 porque el
     bean parsea el concurso vacío).
  4. IAFAS (`servicios.iafas.gov.ar/ServicioExtracto/*`) devolvió 404
     el 2026-11-29: el SPA viejo ya no expone esos endpoints. No se usa.
   5. RESPALDO: el mismo extracto oficial se publica también como PDF
     estático en el sitio institucional (www.loteriasantafe.gov.ar,
     ruta Extractos_CAS/.../extracto_30.pdf). Ese host SÍ responde desde
     runners de CI (apps.* :8078/:8443 no: se observó ConnectTimeout
     desde las IPs de GitHub). Es una sola fuente y puede publicarse con
     retardo respecto de apps.*, por eso sólo se usa cuando la principal
     no responde, validando el PDF entero (concurso + fecha + hora +
     20 números únicos).
   6. HOSTS (2026-12-16): `https://apps.loteriasantafe.gov.ar` (443, sin
      puerto) responde desde esta red y es el mismo iframe que publica la
      página institucional `www.loteriasantafe.gov.ar/poceada-federal-2/`;
      :8443 y :8078 estaban con timeout. `obtener_pagina` prueba todas
      las bases en orden y, si ninguna responde, descubre la URL vigente
      en la página institucional antes de rendirse.

Nada de esto inventa datos: si algo no cuadra se lanza `ErrorFuente` y el
sorteo NO se guarda.
"""

from __future__ import annotations

import re
import time
import unicodedata
from urllib.parse import urlsplit
from dataclasses import dataclass
from datetime import date

import requests
from bs4 import BeautifulSoup
from pypdf import PdfReader

# ─── Constantes de la fuente ────────────────────────────────────────────────

# Orden de intento (verificado 2026-12-16): el https SIN puerto (443) es el
# mismo iframe que publica la página institucional (URL_INSTITUCIONAL) y
# respondió desde esta red, mientras que :8443 y :8078 estaban con timeout
# (los puertos viejos están filtrados; el servicio sigue igual). Se prueban
# en orden y con el mismo formulario JSF, así que da igual cuál responda.
RUTA_EXTRACTO = "/Extractos/paginas/mostrarPoceadaFederal.xhtml"
BASES_CANDIDATAS = (
    "https://apps.loteriasantafe.gov.ar",
    "https://apps.loteriasantafe.gov.ar:8443",
    "http://apps.loteriasantafe.gov.ar:8078",
)
URL_BASE = BASES_CANDIDATAS[0]
URL_CONSULTA = f"{URL_BASE}{RUTA_EXTRACTO}?display=0"

# Página institucional del mismo ente: embebe el iframe del extracto y
# sirve para descubrir la URL vigente si todas las bases fallan.
URL_INSTITUCIONAL = "https://www.loteriasantafe.gov.ar/poceada-federal-2/"

# Respaldo: extracto oficial publicado como PDF estático en el sitio
# institucional (mismo ente). Ese host responde desde CI; apps.* no.
# Ver "HECHOS CLAVE 5" arriba: se usa sólo si la principal no responde.
URL_EXTRACTO_ALT = (
    "https://www.loteriasantafe.gov.ar/Extractos_CAS/resources/Reports/"
    "CAS/Extractos_CAS/extracto_30.pdf"
)

# Pausa entre pedidos: el sitio es de un ente público y el módulo anterior
# también limitaba a ~700 ms. Evita martillar el servidor.
PAUSA_SEG = 0.7

MESES = {
    "enero": 1, "febrero": 2, "marzo": 3, "abril": 4,
    "mayo": 5, "junio": 6, "julio": 7, "agosto": 8,
    "septiembre": 9, "octubre": 10, "noviembre": 11, "diciembre": 12,
}

# 0 = lunes … 6 = domingo (igual que date.weekday()).
DIAS = {
    "lunes": 0, "martes": 1, "miercoles": 2, "jueves": 3,
    "viernes": 4, "sabado": 5, "domingo": 6,
}


class ErrorFuente(RuntimeError):
    """La fuente oficial no devolvió algo válido. Nada se guarda."""


# ─── Modelo ─────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Pagina:
    """Estado parseado de una página del extracto."""

    mes: str                       # "Octubre 2026"
    opciones_mes: tuple[str, ...]  # meses publicados
    etiqueta: str | None           # sorteo marcado como seleccionado
    opciones_sorteo: tuple[str, ...]
    numeros: tuple[int, ...]       # 20 números que muestra el HTML (si hay)
    url_pdf: str | None
    viewstate: str
    action: str


@dataclass(frozen=True)
class Sorteo:
    """Sorteo oficial ya validado contra el PDF."""

    concurso: int
    fecha: date
    hora: str                      # "15:00" | "21:00" | "21:16" (dato oficial)
    turno: str                     # derivado: "15:00" | "21:00"
    numeros: tuple[int, ...]       # 20 enteros 0..99 sin repetidos
    url_pdf: str
    etiqueta: str
    mes: str

    @property
    def hash_contenido(self) -> str:
        """Huella determinista del sorteo (para detectar re-ingestas)."""
        import hashlib

        base = (
            f"{self.concurso}|{self.fecha.isoformat()}|{self.hora}|"
            + ",".join(str(n) for n in self.numeros)
        )
        return hashlib.sha256(base.encode("utf-8")).hexdigest()


# ─── HTTP ───────────────────────────────────────────────────────────────────

_ULTIMA_PAUSA = 0.0
_VERIFICAR_TLS = True


def _esperar() -> None:
    """Pausa global entre pedidos (rate limit educado)."""
    global _ULTIMA_PAUSA
    delta = time.monotonic() - _ULTIMA_PAUSA
    if delta < PAUSA_SEG:
        time.sleep(PAUSA_SEG - delta)
    _ULTIMA_PAUSA = time.monotonic()


def _pedir(sesion: requests.Session, url: str, *, datos: dict | None = None,
           intentos: int = 4, tiempo_limite: int = 60) -> requests.Response:
    """GET o POST con reintentos y rate limit. Los 4xx no se reintentan.

    TODA la falla sale como `ErrorFuente` (nunca como `requests.*`): así el
    llamador puede registrar un `fallido` y seguir, en vez de que un timeout
    de un solo PDF aborte la corrida entera.
    """
    global _VERIFICAR_TLS
    ultimo: Exception | None = None

    for intento in range(intentos):
        _esperar()
        try:
            if datos is None:
                r = sesion.get(url, timeout=tiempo_limite, verify=_VERIFICAR_TLS)
            else:
                r = sesion.post(url, data=datos, timeout=tiempo_limite,
                                verify=_VERIFICAR_TLS)
        except requests.exceptions.SSLError:
            # Algunas cadenas corporativas no validan el cert del ente.
            if not _VERIFICAR_TLS:
                raise ErrorFuente(f"falla de TLS al pedir {url}") from None
            _VERIFICAR_TLS = False
            continue
        except requests.RequestException as exc:
            ultimo = ErrorFuente(f"{type(exc).__name__} al pedir {url}")
        else:
            if r.ok:
                return r
            ultimo = ErrorFuente(f"HTTP {r.status_code} en {url}")
            if r.status_code < 500:
                break  # 4xx: reintentar no ayuda
        time.sleep(1.0 * (intento + 1))

    raise ultimo if ultimo else ErrorFuente(f"sin respuesta de {url}")


def _decodificar(buf: bytes) -> str:
    """UTF-8 estricto y si falla Latin-1: el servidor varía el charset."""
    try:
        return buf.decode("utf-8")
    except UnicodeDecodeError:
        return buf.decode("latin-1")


def nueva_sesion() -> requests.Session:
    s = requests.Session()
    s.headers.update({
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "es-AR,es;q=0.9",
    })
    return s


# ─── Parseo del HTML ────────────────────────────────────────────────────────

def _normalizar(texto: str) -> str:
    """Quita acentos y pasa a minúsculas ("Miércoles" → "miercoles")."""
    sin_acentos = "".join(
        c for c in unicodedata.normalize("NFD", texto)
        if unicodedata.category(c) != "Mn"
    )
    return sin_acentos.lower().strip()


def parsear_pagina(html: str) -> Pagina:
    soup = BeautifulSoup(html, "html.parser")

    sel_mes = soup.find(id="form:mesSeleccionado_input")
    if sel_mes is None:
        raise ErrorFuente("no se encontró el select de mes (¿página cambiada?)")
    opciones_mes = tuple(o.get("value", "") for o in sel_mes.find_all("option"))
    marcado = sel_mes.find("option", selected=True)
    mes = (marcado.get("value") if marcado else (opciones_mes[0] if opciones_mes else ""))

    sel_sorteo = soup.find(id="form:sorteoSeleccionado_input")
    if sel_sorteo is None:
        raise ErrorFuente("no se encontró el select de sorteo (¿página cambiada?)")
    opciones_sorteo = tuple(o.get("value", "") for o in sel_sorteo.find_all("option"))
    marcado_s = sel_sorteo.find("option", selected=True)
    etiqueta = marcado_s.get("value") if marcado_s else None

    # Los 20 números del extracto que está mostrando la página.
    bloques = soup.select(".cuadradoPo b")
    numeros: list[int] = []
    for b in bloques:
        txt = b.get_text(strip=True)
        if re.fullmatch(r"\d{2}", txt):
            numeros.append(int(txt))

    enlace_pdf = soup.find("a", href=re.compile(r"visualizaExtracto"))
    url_pdf = enlace_pdf.get("href") if enlace_pdf else None

    vs = soup.find("input", attrs={"name": "javax.faces.ViewState"})
    if vs is None or not vs.get("value"):
        raise ErrorFuente("la página no trae javax.faces.ViewState")
    form = soup.find("form", id="form")
    if form is None or not form.get("action"):
        raise ErrorFuente("la página no trae el action del formulario JSF")

    return Pagina(
        mes=mes,
        opciones_mes=opciones_mes,
        etiqueta=etiqueta,
        opciones_sorteo=opciones_sorteo,
        numeros=tuple(numeros),
        url_pdf=url_pdf,
        viewstate=vs.get("value"),
        action=form.get("action"),
    )


def _usar_base(base: str) -> None:
    """Fija la base activa del extracto (se mantiene para toda la sesión)."""
    global URL_BASE, URL_CONSULTA
    URL_BASE = base
    URL_CONSULTA = f"{base}{RUTA_EXTRACTO}?display=0"


def descubrir_url_extracto() -> str | None:
    """Último recurso: la URL vigente del iframe en la página institucional.

    La página `URL_INSTITUCIONAL` (mismo ente) embebe el extracto con un
    <iframe>: si las bases conocidas no responden, ahí se busca la URL
    actual por si el ente movió el módulo. Devuelve `None` si tampoco se
    puede (la llamada siguiente seguirá el camino normal de `ErrorFuente`).
    """
    try:
        r = nueva_sesion().get(URL_INSTITUCIONAL, timeout=30)
    except requests.RequestException:
        return None
    if not r.ok:
        return None
    m = re.search(
        r'<iframe[^>]+src="([^"]*mostrarPoceadaFederal[^"]*)"',
        _decodificar(r.content),
    )
    return m.group(1) if m else None


def obtener_pagina(sesion: requests.Session) -> Pagina:
    """Trae la página del extracto probando cada host oficial conocido.

    Si ninguna base responde, intenta descubrir la URL vigente en la
    página institucional. Toda la falla sale como `ErrorFuente` (nunca
    como `requests.*`), que es lo que el llamador espera.
    """
    ultimo: ErrorFuente | None = None
    for base in BASES_CANDIDATAS:
        _usar_base(base)
        try:
            # intentos=2 y timeout corto: el objetivo es pasar rápido al
            # siguiente host si éste está filtrado (timeout de red).
            r = _pedir(sesion, URL_CONSULTA, intentos=2, tiempo_limite=30)
            return parsear_pagina(_decodificar(r.content))
        except ErrorFuente as exc:
            ultimo = exc

    url = descubrir_url_extracto()
    if url:
        partes = urlsplit(url)
        _usar_base(f"{partes.scheme}://{partes.netloc}")
        try:
            r = _pedir(sesion, url, intentos=2, tiempo_limite=30)
            return parsear_pagina(_decodificar(r.content))
        except ErrorFuente as exc:
            ultimo = exc

    raise ultimo if ultimo else ErrorFuente("sin respuesta del extracto oficial")


def post_formulario(sesion: requests.Session, pagina: Pagina, mes: str,
                    etiqueta: str) -> Pagina:
    """POST completo del formulario JSF (patrón verificado en el sitio real)."""
    datos = {
        "form": "form",
        "form:mesSeleccionado_input": mes,
        "form:sorteoSeleccionado_input": etiqueta,
        "javax.faces.ViewState": pagina.viewstate,
    }
    url = pagina.action if pagina.action.startswith("http") else URL_BASE + pagina.action
    r = _pedir(sesion, url, datos=datos)
    return parsear_pagina(_decodificar(r.content))


# ─── Etiquetas / fechas ─────────────────────────────────────────────────────

def parsear_etiqueta(etiqueta: str) -> tuple[str, int, int]:
    """"Sábado 31 - 5763" → ("sabado", 31, 5763)."""
    m = re.fullmatch(r"\s*([A-Za-záéíóúñÁÉÍÓÚÑ]+)\s+(\d{1,2})\s*-\s*(\d+)\s*", etiqueta)
    if not m:
        raise ErrorFuente(f"etiqueta de sorteo inválida: {etiqueta!r}")
    dia = _normalizar(m.group(1))
    if dia not in DIAS:
        raise ErrorFuente(f"día de semana desconocido en {etiqueta!r}")
    return dia, int(m.group(2)), int(m.group(3))


def fecha_desde_etiqueta(mes: str, dia_mes: int, dia_semana: str) -> date:
    """Arma la fecha validando que el día de la semana del rótulo coincida."""
    m = re.fullmatch(r"\s*([A-Za-záéíóúñÁÉÍÓÚÑ]+)\s+(\d{4})\s*", mes)
    if not m:
        raise ErrorFuente(f"mes inválido: {mes!r}")
    nombre = _normalizar(m.group(1))
    if nombre not in MESES:
        raise ErrorFuente(f"mes desconocido: {mes!r}")

    try:
        d = date(int(m.group(2)), MESES[nombre], dia_mes)
    except ValueError as exc:
        raise ErrorFuente(f"fecha inválida: {mes} día {dia_mes}") from exc

    esperado = DIAS[dia_semana]
    if d.weekday() != esperado:
        raise ErrorFuente(
            f"el rótulo dice {dia_semana} pero {d.isoformat()} es "
            f"{'lunes martes miércoles jueves viernes sábado domingo'.split()[d.weekday()]}"
        )
    return d


def derivar_turno(hora: str) -> str:
    """Rótulo de turno a partir de la hora oficial.

    Se observó 15:00, 21:00 y hasta 21:16 (el sorteo no sale siempre en el
    minuto exacto), así que se usa un umbral de 18:00 en vez de igualdad.
    """
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", hora.strip())
    if not m:
        raise ErrorFuente(f"hora oficial ilegible: {hora!r}")
    return "15:00" if int(m.group(1)) < 18 else "21:00"


# ─── PDF oficial ────────────────────────────────────────────────────────────

_MESES_EN = {
    "ENERO": 1, "FEBRERO": 2, "MARZO": 3, "ABRIL": 4, "MAYO": 5, "JUNIO": 6,
    "JULIO": 7, "AGOSTO": 8, "SEPTIEMBRE": 9, "OCTUBRE": 10, "NOVIEMBRE": 11,
    "DICIEMBRE": 12,
}


def leer_pdf(url: str) -> str:
    """Descarga el extracto oficial y devuelve su texto.

    Los PDF pesan ~180 KB y el servidor del ente a veces tarda: se usa un
    timeout largo y más reintentos que para el HTML.
    """
    s = nueva_sesion()
    r = _pedir(s, url, intentos=6, tiempo_limite=120)
    if not r.content.startswith(b"%PDF"):
        raise ErrorFuente(f"el enlace oficial no devolvió un PDF ({url})")
    import os
    import tempfile

    ruta = os.path.join(tempfile.gettempdir(), "poceada_extracto.pdf")
    with open(ruta, "wb") as fh:
        fh.write(r.content)
    lector = PdfReader(ruta)
    return "\n".join((p.extract_text() or "") for p in lector.pages)


def parsear_pdf(texto: str) -> tuple[int, date, str, tuple[int, ...]]:
    """Extrae (concurso, fecha, hora, 20 números) del extracto oficial."""
    conc = re.search(r"SORTEO\s*N[^\d]{0,3}(\d+)", texto)
    if not conc:
        raise ErrorFuente("el PDF no trae el número de sorteo")

    fecha_m = re.search(
        r"EL\s+(\d{1,2})\s+DE\s+([A-ZÁÉÍÓÚÑ]+)\s+DE\s+(\d{4})", texto
    )
    if not fecha_m:
        raise ErrorFuente("el PDF no trae la fecha del sorteo")
    mes_num = _MESES_EN.get(_normalizar(fecha_m.group(2)).upper())
    if mes_num is None:
        raise ErrorFuente(f"mes del PDF desconocido: {fecha_m.group(2)!r}")

    hora_m = re.search(r"A LAS\s+(\d{1,2}:\d{2})", texto)
    if not hora_m:
        raise ErrorFuente("el PDF no trae la hora del sorteo")

    # Bloque entre "correlativa ascendente." y la tabla de premios.
    numeros: list[int] = []
    i = texto.find("ascendente")
    j = texto.find("PREMIO CANT")
    if i != -1 and j != -1 and j > i:
        numeros = [int(x) for x in re.findall(r"(?<!\d)(\d{2})(?!\d)", texto[i:j])]
    if len(numeros) != 20:
        # Alternativa: 4 líneas de exactamente 5 números de 2 dígitos.
        numeros = []
        for linea in texto.splitlines():
            toks = linea.split()
            if len(toks) == 5 and all(re.fullmatch(r"\d{2}", t) for t in toks):
                numeros.extend(int(t) for t in toks)
    if len(numeros) != 20:
        raise ErrorFuente(f"el PDF trae {len(numeros)} números (se esperaban 20)")
    if len(set(numeros)) != 20:
        raise ErrorFuente("el PDF trae números repetidos")

    return (
        int(conc.group(1)),
        date(int(fecha_m.group(3)), mes_num, int(fecha_m.group(1))),
        hora_m.group(1),
        tuple(numeros),
    )


# ─── Navegación ─────────────────────────────────────────────────────────────

def _consecutivos(opciones: tuple[str, ...]) -> bool:
    """True si las etiquetas son concursos únicos, contiguos y en orden."""
    try:
        cs = [parsear_etiqueta(o)[2] for o in opciones]
    except ErrorFuente:
        return False
    if not cs or len(set(cs)) != len(cs):
        return False
    return (max(cs) - min(cs) + 1) == len(cs)


def navegar_a_mes(sesion: requests.Session, mes: str) -> Pagina:
    """Cambia de mes y deja la lista de sorteos de ESTE mes.

    El truco verificado: el POST debe llevar una etiqueta de la lista VIGENTE;
    con una etiqueta ajena el <select> no se refresca.
    """
    pagina = obtener_pagina(sesion)
    if pagina.mes == mes:
        return pagina
    if not pagina.opciones_sorteo:
        raise ErrorFuente("la página no trae sorteos para navegar de mes")

    pagina = post_formulario(sesion, pagina, mes, pagina.opciones_sorteo[0])
    if pagina.mes != mes:
        raise ErrorFuente(f"no se pudo cambiar al mes {mes!r} (quedó {pagina.mes!r})")

    # Estabilizar hasta que la lista sea contigua (evita listas a medias).
    #
    # Si después de reintentar no llega a ser contigua, SE DEVUELVE IGUAL:
    # cada sorteo se valida después contra su PDF (concurso + fecha +
    # números), así que una lista mal refrescada se rechaza sorteo por
    # sorteo. Nunca se guarda algo que no cuadre, pero tampoco se pierde
    # el mes entero por una irregularidad de la lista.
    for _ in range(3):
        if _consecutivos(pagina.opciones_sorteo):
            return pagina
        if not pagina.opciones_sorteo:
            break
        pagina = post_formulario(sesion, pagina, mes, pagina.opciones_sorteo[0])
        if pagina.mes != mes:
            raise ErrorFuente(
                f"se perdió el mes {mes!r} al refrescar (quedó {pagina.mes!r})"
            )

    if pagina.opciones_sorteo and pagina.mes == mes:
        return pagina
    raise ErrorFuente(f"no se pudo cargar la lista de sorteos de {mes!r}")


def navegar_a_sorteo(sesion: requests.Session, pagina: Pagina,
                     etiqueta: str) -> Pagina:
    """Abre un sorteo concreto y VERIFICA que quedó seleccionado."""
    if pagina.etiqueta == etiqueta:
        return pagina
    r = post_formulario(sesion, pagina, pagina.mes, etiqueta)
    if r.etiqueta != etiqueta:
        raise ErrorFuente(
            f"navegación fallida: se pidió {etiqueta!r} y quedó {r.etiqueta!r}"
        )
    return r


# ─── API de alto nivel ──────────────────────────────────────────────────────

def validar_sorteo(pagina: Pagina) -> Sorteo:
    """Valida HTML + PDF y arma el Sorteo. Lanza si algo no cuadra."""
    if not pagina.etiqueta:
        raise ErrorFuente("la página no tiene un sorteo seleccionado")
    if not pagina.url_pdf:
        raise ErrorFuente(f"{pagina.etiqueta}: sin enlace al PDF oficial")
    if len(pagina.numeros) != 20:
        raise ErrorFuente(
            f"{pagina.etiqueta}: el HTML trae {len(pagina.numeros)} números"
        )

    dia, dia_mes, concurso = parsear_etiqueta(pagina.etiqueta)
    fecha_html = fecha_desde_etiqueta(pagina.mes, dia_mes, dia)

    conc_pdf, fecha_pdf, hora, numeros_pdf = parsear_pdf(leer_pdf(pagina.url_pdf))

    # El PDF manda: si contradice al HTML, no se guarda nada.
    if conc_pdf != concurso:
        raise ErrorFuente(
            f"concurso inconsistente: rótulo {concurso}, PDF {conc_pdf}"
        )
    if fecha_pdf != fecha_html:
        raise ErrorFuente(
            f"fecha inconsistente: HTML {fecha_html} vs PDF {fecha_pdf}"
        )
    if tuple(sorted(pagina.numeros)) != tuple(sorted(numeros_pdf)):
        raise ErrorFuente(
            f"números distintos entre HTML y PDF en el sorteo {concurso}"
        )

    return Sorteo(
        concurso=concurso,
        fecha=fecha_pdf,
        hora=hora,
        turno=derivar_turno(hora),
        numeros=numeros_pdf,
        url_pdf=pagina.url_pdf,
        etiqueta=pagina.etiqueta,
        mes=pagina.mes,
    )


def obtener_sorteo(mes: str, etiqueta: str) -> Sorteo:
    """Trae y valida UN sorteo concreto de la fuente oficial."""
    sesion = nueva_sesion()
    pagina = navegar_a_mes(sesion, mes)
    pagina = navegar_a_sorteo(sesion, pagina, etiqueta)
    return validar_sorteo(pagina)


def opciones_del_mes(mes: str) -> tuple[str, ...]:
    """Todas las etiquetas de sorteo publicadas para un mes."""
    sesion = nueva_sesion()
    return navegar_a_mes(sesion, mes).opciones_sorteo


def ultimo_sorteo() -> Sorteo:
    """El sorteo más reciente (la primera opción del mes vigente).

    Se navega explícitamente a esa etiqueta: la página por defecto NO es
    determinista (mostró 5810, luego 5811, luego 5810 en tres corridas).
    """
    sesion = nueva_sesion()
    pagina = obtener_pagina(sesion)
    if not pagina.opciones_sorteo:
        raise ErrorFuente("la página no publica sorteos")
    return validar_sorteo(
        navegar_a_sorteo(sesion, pagina, pagina.opciones_sorteo[0])
    )


# ─── Fuente alterna (respaldo) ───────────────────────────────────────────────

_DIAS_ES = (
    "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo",
)
_MESES_ES = (
    "", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
)


def sorteo_desde_pdf_alternativo() -> Sorteo:
    """Último sorteo desde el PDF oficial publicado en www (respaldo).

    Se usa cuando apps.* no responde (p. ej. desde runners de CI). Es una
    sola fuente —no hay HTML con que cruzar—, así que la validación es
    interna al PDF: `parsear_pdf` exige concurso, fecha, hora y 20 números
    únicos; acá se agrega que la fecha no sea futura. Si algo no cuadra se
    lanza `ErrorFuente` y no se guarda nada.
    """
    conc, fecha, hora, numeros = parsear_pdf(leer_pdf(URL_EXTRACTO_ALT))
    if fecha > date.today():
        raise ErrorFuente(f"el PDF alterno trae una fecha futura: {fecha}")
    return Sorteo(
        concurso=conc,
        fecha=fecha,
        hora=hora,
        turno=derivar_turno(hora),
        numeros=numeros,
        url_pdf=URL_EXTRACTO_ALT,
        # Rótulos sintéticos con el mismo formato del sitio oficial. Sólo
        # se usan en esta corrida (no se persisten) y derivan de la fecha
        # real del PDF, así que `parsear_etiqueta`/`fecha_desde_etiqueta`
        # los validan sin problema si los reciben.
        etiqueta=f"{_DIAS_ES[fecha.weekday()]} {fecha.day} - {conc}",
        mes=f"{_MESES_ES[fecha.month]} {fecha.year}",
    )


if __name__ == "__main__":
    # Prueba de humo:  python scraper.py
    s = ultimo_sorteo()
    print(f"Concurso {s.concurso} · {s.fecha.isoformat()} · {s.hora} "
          f"(turno {s.turno}) · {s.mes}")
    print("Números:", " ".join(f"{n:02d}" for n in s.numeros))
