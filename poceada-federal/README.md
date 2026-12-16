# Poceada Federal — pipeline oficial (Santa Fe / IAFAS)

Sistema **independiente** que importa los resultados oficiales de la Poceada
Federal, calcula estadísticas por número y genera 5 combinaciones de 8
números con backtesting walk-forward. Está escrito en Python y usa el mismo
proyecto Supabase que la app, con **tablas propias** (`sorteos`,
`estadisticas_numeros`, `predicciones_generadas`).

No toca Quiniela, Redoblonas ni nada de la app Next.js: esas tablas no se
referencian desde `app/` ni desde `lib/` (verificado con grep).

---

## 1. Reglas del juego (oficiales)

| Regla | Valor |
| --- | --- |
| Universo | 100 números (`00`..`99`) |
| Por sorteo | **20 números únicos** |
| Apuesta del jugador | **8 números distintos** |
| Aciertos | `\|combinación ∩ 20 ganadores\|` → de 0 a 8 |
| Esperado **al azar** | `8 × 20/100 = 1.6` aciertos por combinación |
| Frecuencia | **2 sorteos por día**, lunes a sábado (~15:00 y ~21:00) |

`1.6` es la media exacta de la hipergeométrica, no una estimación: es el
número contra el que hay que medir cualquier modelo.

---

## 2. Fuentes (verificadas 2026-12-16)

| Fuente | Estado | Qué aporta |
| --- | --- | --- |
| `https://apps.loteriasantafe.gov.ar/Extractos/paginas/mostrarPoceadaFederal.xhtml?display=0` (443, sin puerto) | ✅ 200 | **Fuente principal**: HTML PrimeFaces, mismo iframe que embebe la página institucional. 20 números, select de **mes** y de **sorteo** (etiqueta `"Sábado 28 - 5811"` = día + concurso), `ViewState` y enlace al PDF |
| `https://apps.loteriasantafe.gov.ar:8443/...` y `http://...:8078/...` | ⚠️ timeout (2026-12-16) | Reservas: si el 443 no responde (p. ej. otra red), se prueban en orden |
| `www.loteriasantafe.gov.ar/poceada-federal-2/` | ✅ 200 | Página institucional: **embebe el iframe** del extracto y el PDF de respaldo; `scraper.descubrir_url_extracto()` la usa como último recurso para hallar la URL vigente |
| `https://jasper2.loteriasantafe.gov.ar/visualizaExtracto.php?param_ID_sor=<UUID>` | ✅ 200 | **PDF oficial**: `SORTEO Nº 5763`, fecha, **hora** y los 20 números |
| `www.loteriasantafe.gov.ar/Extractos_CAS/.../extracto_30.pdf` | ✅ 200 | PDF estático del último sorteo (respaldo cuando apps.* no responde) |
| `www.nacionalquiniela.com/quiniela-poceada-federal.php?del-dia=AAAA-MM-DD` | ✅ 200 | **Tercero de auditoría** (`fuentes_secundarias.py`): publica UN resultado por fecha; se contrasta con lo cargado. **Nunca escribe datos ni entra al modelo** |
| `ruta1000.com.ar` (Sorteos_Anteriores + Estadísticas) | ❄️ **congelado** | NO usado: la propia página dice "jugada nº 4293 del 31/05/2024" y anuncia el cierre del sitio. Sin solape con el histórico cargado (arranca 2026-09-01) y sus estadísticas tienen ~2,5 años: usarlas sería meter datos obsoletos |
| `servicios.iafas.gov.ar/ServicioExtracto/*` | ❌ **404** | El SPA viejo ya no expone esos endpoints (la raíz sigue viva) |
| `www.loteriasyapuestas.com.ar` (URL del spec original) | ❌ **no existe** | DNS `NXDOMAIN` en apex y en `www` |

### Tres cosas que corregen el spec original

1. **Son 2 sorteos por día, no martes/jueves/sábado.** El select oficial
   publica concursos consecutivos por día: `5810`/`5811` (28 nov),
   `5808`/`5809` (27 nov)… En octubre había **54 opciones = 27 días lun–sáb × 2**.

2. **La hora no siempre es exacta.** El PDF oficial trae `15:00`, `21:00`
   y también `21:16`. Por eso la tabla guarda `hora` tal cual (dato oficial)
   y deriva `turno` con umbral de 18:00. No se inventa un horario.

3. **El GET `?display=0` no es determinista.** Tres corridas seguidas
   mostraron el sorteo 5810, luego 5811, luego 5810, y el `<select>` de
   sorteos viene **sin opción `selected`**. Por eso el scraper **nunca**
   atribuye "el que muestra la página": navega a la etiqueta que quiere y
   confirma cada sorteo contra su **PDF oficial** (concurso + fecha + números).
   Si el HTML contradice al PDF, se lanza un error y **no se guarda nada**.

---

## 3. Estructura

```
poceada-federal/
├── schema.sql         # DDL idempotente para el SQL Editor de Supabase
├── requirements.txt
├── .env.example       # plantilla (los valores NUNCA se commitean)
├── scraper.py         # fuente oficial: HTML PrimeFaces + PDF, con validación
├── fuentes_secundarias.py  # contraste con publicaciones terceras (sólo informe)
├── db.py              # cliente Supabase (service_role, RLS bypaseado)
├── ingesta.py         # inserta sorteos, repara huecos, recalcula stats, evalúa
├── predictor.py       # ensemble + filtros + Monte Carlo → Top 5
├── backtest.py        # walk-forward con holdout y veredicto honesto
└── main.py            # CLI: run | scrape | backfill | stats | eval | predict | backtest
```

---

## 4. Instalación

```bash
cd poceada-federal
python -m venv .venv && source .venv/bin/activate   # o .venv\Scripts\activate en Windows
pip install -r requirements.txt
cp .env.example .env      # y completar SUPABASE_URL / SUPABASE_SERVICE_KEY
```

Aplicar el esquema una sola vez:

```bash
supabase db query --linked -f poceada-federal/schema.sql
```

> **Secretos**: `.env` está en `.gitignore` (raíz, regla `.env`). En GitHub
> Actions van como repository secrets con los mismos nombres
> (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`). El pipeline nunca los imprime.

---

## 5. Uso

```bash
python main.py run          # ciclo completo: scrape + eval + stats + predict
python main.py scrape       # importa los últimos sorteos publicados
python main.py backfill     # importa el histórico publicado
python main.py stats        # recalcula frecuencias y atrasos (0..99)
python main.py eval         # cruza predicciones pendientes con sorteos reales
python main.py predict      # genera el Top-5 del próximo concurso
python main.py backtest     # walk-forward sobre los últimos 100 sorteos
```

`scrape` y `run` además **reparan huecos**: comparan la lista oficial del
mes vigente (y del anterior) contra BD e insertan cualquier sorteo
oficiales publicado que falte —validado contra su PDF—. Así una corrida
perdida no deja el hueco para siempre. Cuando algo se inserta, el informe
incluye un bloque `consenso` que contrasta la fecha contra
nacionalquiniela.com (`confirmado` / `no_publicado` / `no_coincide`):
es sólo un informe, nunca escribe datos.

El workflow `.github/workflows/update.yml` corre `run` 4 veces por día
(lun–sáb): 14:40, 15:40, 20:40 y 21:40 ART. Detalle de la conversión UTC
en el propio archivo.

---

## 6. Esquema

| Tabla | Clave | Contenido |
| --- | --- | --- |
| `sorteos` | `concurso` (único), `UNIQUE (fecha, turno)` | 20 números, fecha, hora oficial, turno derivado, URL del PDF, hash de contenido |
| `estadisticas_numeros` | `numero` (0..99) | `frecuencia_total`, `freq_ultimos_{30,60,100}`, `atraso_{actual,maximo,promedio}` |
| `predicciones_generadas` | `UNIQUE (sorteo_objetivo, ranking)` | Top-5 con `score`, `aciertos` y `evaluado` |

**Ojo con "últimos N":** son los últimos N **sorteos** (2 por día), no días.

Las tres tienen **RLS habilitada sin policies** → sólo el `service_role` del
pipeline puede leer/escribir. La app Next.js no las referencia.

Reglas de honestidad de la ingesta:

- un sorteo ya cargado **nunca se sobrescribe**: si el contenido cambia se
  levanta un error y queda todo como estaba;
- si HTML y PDF discrepan (concurso, fecha o números), **no se guarda nada**;
- no se inventan sorteos: sólo se insertan los que el sitio oficial publicó.

---

## 7. Backtesting: cómo funciona

Objetivo declarado: **calibrar los pesos sobre los últimos 100 sorteos sin
hacer trampa**. El detalle está en `backtest.py`.

### 7.1 Protocolo walk-forward (sin fugas de futuro)

1. Ordenar todos los sorteos cargados por `concurso` (cronológico).
2. La **ventana** (100 por defecto) define el **período de evaluación**: las
   últimas 100 apariciones. El entrenamiento de cada paso usa **todo el
   histórico anterior a `t`**, igual que en producción, donde `predict`
   entrena con todos los sorteos cargados.
3. En cada paso `t`: entrenar **sólo con `[0..t-1]`** y generar el ranking
   **antes** de ver el sorteo `t`. El generador jamás recibe el futuro.
4. Comparar con el extracto oficial real de `t`.
5. Avanzar y repetir (80 evaluaciones de train + 20 de holdout).

### 7.2 Contra qué se compara (dos referencias)

| Referencia | Qué es | Para qué sirve |
| --- | --- | --- |
| **Azar puro** | 8 números uniformes, sin filtros | Media teórica exacta **1.6** aciertos |
| **Azar filtrado** | uniforme **con los mismos filtros duros** | Aísla cuánto aportan los filtros solos, sin ningún score |

Se usan **K = 5 conjuntos de referencia** con semillas fijas y distintas por
evaluación: la diferencia se mide contra el **promedio** de los 5, para que
una sola selección afortunada no decida el resultado.

### 7.3 Cómo se eligen los pesos sin trampa

`predictor.Pesos` son un **punto de partida, no una calibración**. La grilla
comparada es:

| Configuración | Frecuencia | Atraso | Pares | Tríos |
| --- | --- | --- | --- | --- |
| `base` | 1.0 | 0.5 | 0.5 | 0.5 |
| `sin_atraso` | 1.0 | 0.0 | 0.5 | 0.5 |
| `sin_trios` | 1.0 | 0.5 | 0.5 | 0.0 |
| `solo_frecuencia` | 1.0 | 0.0 | 0.0 | 0.0 |

La grilla se compara **sólo sobre el período de entrenamiento** (80 % de las
evaluaciones). Se elige la mejor y se la evalúa **una única vez** sobre el
**holdout** (últimos 20 %), que el modelo nunca usó para elegir. Eso evita
seleccionar la configuración que "suena mejor" y luego reportarla como si
fuera general.

### 7.4 Cuándo se declara ventaja

Las tres condiciones **simultáneas**, si falta una no se declara:

1. **IC 95 %** de la diferencia pareada por sorteo (modelo − azar) por
   encima de 0;
2. **prueba de permutación por sign-flips** con `p < 0.05`
   (2000 iteraciones, semilla fija);
3. el **holdout confirma en la misma dirección**: su diferencia media
   debe ser **≥ 0**.

> **Historial del criterio 3 (transparencia).** La formulación original
> decía "el IC del holdout no queda totalmente por debajo de 0". Con un
> holdout chico eso casi siempre se cumple (el IC es ancho) y declaraba
> *"ventaja demostrada"* aunque el holdout fuera **negativo**. El
> 2026-11-29, al revisar la primera corrida real, se endureció a
> consistencia de **dirección** (holdout ≥ 0). El cambio sólo hace más
> difícil declarar ventaja, nunca más fácil, y queda registrado acá y en
> el docstring de `backtest.py`.

**Advertencia de selección múltiple:** la configuración se elige como la
mejor de 4 sobre el mismo período de train, así que el `p` de train es
**post-selección** y queda sobreestimado. No se aplica ninguna corrección
de fórmula nueva: se reporta tal cual, y por eso el holdout es obligatorio.

Además la diferencia se descompone en **4 bloques cronológicos**: una ventaja
concentrada en un solo bloque se informa como inestable.

Con menos de 30 evaluaciones el estado queda **`experimental`** — no se
afirma nada. Los tres estados posibles son:

| Estado | Significado |
| --- | --- |
| `ventaja demostrada` | train supera umbrales **y** holdout ≥ 0 |
| `evidencia mixta` | train supera umbrales **pero** holdout < 0 → **no** se declara ventaja |
| `sin ventaja significativa sobre el azar` | train no supera los umbrales |

### 7.5 Qué NO hace

- No promete aciertos. Los sorteos son eventos independientes: ningún
  método puede garantizar un resultado.
- No cambia fórmulas ni pesos de la app Next.js (eso exige un test
  comparativo que hoy no gana — ver `docs/AUDIT_FINAL_FREE.md`).
- No inventa porcentajes: todo lo numérico sale del histórico cargado o es
  una probabilidad exacta.

---

## 8. Resultados del backtest

> Corrida real del **2026-12-16** con los 181 sorteos cargados
> (concursos 5658–5838, del 2026-09-01 al 2026-12-16, incluida la
> reparación de los huecos 5828/5834/5836/5838 verificados contra la
> fuente oficial). Reproducible con `python main.py backtest`: todo es
> determinista (semillas fijas).

### 8.1 Setup

- Ventana 100 → **80 evaluaciones de train** (concursos 5739–5818) y
  **20 de holdout** (5819–5838).
- 4 configuraciones comparadas **sólo en train**; elegida: **`base`**
  (frecuencia 1.0 / atraso 0.5 / pares 0.5 / tríos 0.5).
- Referencias: azar puro y azar filtrado, K = 5 conjuntos con semillas
  fijas y distintas por evaluación.

### 8.2 Números

| Métrica | Train (80) | Holdout (20) |
| --- | --- | --- |
| Modelo (aciertos/comb) | **1.7125** | **1.5800** |
| Azar puro medido | 1.6260 | 1.6360 |
| Azar teórico | 1.6 | 1.6 |
| Azar + filtros | 1.6140 | 1.6680 |
| Diferencia vs azar | **+0.0865** | **−0.0560** |
| IC 95 % | [−0.0540, +0.2270] | [−0.3280, +0.2160] |
| p (permutación, 2000 iter.) | 0.2264 | 0.7131 |
| Lift | 1.0703 | 0.9875 |

Diferencia vs azar por bloque cronológico:

| Bloque | Train | Holdout |
| --- | --- | --- |
| 1 | +0.188 (5739–5758) | −0.184 (5819–5823) |
| 2 | +0.156 (5759–5778) | −0.160 (5824–5828) |
| 3 | +0.048 (5779–5798) | +0.088 (5829–5833) |
| 4 | −0.046 (5799–5818) | +0.032 (5834–5838) |

### 8.3 Veredicto

**`sin ventaja significativa sobre el azar`.**

- El **train** NO supera los umbrales: el IC cruza 0
  ([−0.054, +0.227]) y `p = 0.2264` está muy por encima de 0.05. Además
  el último bloque de train ya es negativo (−0.046).
- El **holdout**, la única evaluación verdaderamente fuera de muestra,
  quedó **negativo** (−0.056, lift 0.9875).
- **Comparación con la corrida anterior** (2026-11-29, 154 sorteos):
  entonces el train daba +0.1765 (p = 0.0335, estado `evidencia mixta`)
  y el holdout −0.0600. Al ampliarse la muestra a 181 sorteos —y
  corregir los huecos que faltaban— el aparente efecto de train se
  diluyó a +0.0865 (p = 0.2264). El criterio no se tocó: lo que cambió
  fueron los datos. **El modelo sigue sin ventaja sobre el azar.**

El veredicto se re-evalúa solo con cada corrida a medida que se cargan
meses nuevos (el select oficial publica 3 meses y el histórico crece).

### 8.4 Comparación entre configuraciones (sólo train)

| Configuración | Dif vs azar | IC 95 % | p |
| --- | --- | --- | --- |
| `base` (elegida) | +0.0865 | [−0.0540, +0.2270] | 0.2264 |
| `sin_trios` | +0.0415 | [−0.1079, +0.1909] | 0.5702 |
| `solo_frecuencia` | +0.0240 | [−0.1422, +0.1902] | 0.7706 |
| `sin_atraso` | −0.0160 | [−0.1577, +0.1257] | 0.8216 |

Ninguna configuración supera los umbrales por sí sola. **Los pesos
por defecto NO se cambiaron**: `base` sigue siendo el punto de partida
original, y no se adopta ningún peso "ganador" porque ninguno ganó.

### 8.5 Dos defectos detectados durante la calibración (transparencia)

1. **Bug de muestreo en `generar_ranking`** (corregido). El bucle se
   cortaba en cuanto juntaba 5 candidatas válidas, así que el "Top 5" era
   apenas el orden de las primeras 5 que pasaban los filtros y `muestras`
   no aportaba: los pesos de pares/tríos **no llegaban a decidir nada**.
   Se detectó porque configuraciones con pesos distintos daban resultados
   **idénticos** en las 80 evaluaciones (`base` ≡ `sin_trios`,
   `sin_atraso` ≡ `solo_frecuencia`). Corregido: ahora se agotan las
   `muestras` y el Top 5 sale del orden por score real (verificado:
   pesos distintos → conjuntos distintos). La predicción del concurso
   5812 se regeneró con el código final (las 5 filas anteriores se
   exportaron a respaldo antes de reemplazarlas).
2. **Criterio 3 del veredicto demasiado laxo** (endurecido, ver §7.4).
   La formulación original declaraba *"ventaja demostrada"* con un
   holdout **negativo**, porque con muestra chica el IC del holdout casi
   nunca queda totalmente por debajo de 0. Se exige ahora consistencia de
   dirección (holdout ≥ 0). Con el criterio viejo, la corrida del
   2026-11-29 habría dicho "ventaja demostrada"; con el nuevo dijo
   `evidencia mixta` — que es lo que los datos sostienen. (La corrida
   actualizada del 2026-12-16, con más datos, dice
   `sin ventaja significativa sobre el azar`.)

_Ninguno de los dos arreglos cambió fórmulas ni pesos de la app Next.js
(eso exige un test comparativo propio — ver `docs/AUDIT_FINAL_FREE.md`)._

---

## 9. Límites conocidos (honestidad)

- **Historial limitado.** El select oficial publica **3 meses**; el
  histórico cargado arranca el 2026-09-01 (181 sorteos al 2026-12-16).
  Con eso alcanza para un backtest de 100 sorteos, pero no para afirmar
  estacionalidades ni validar por año.
- **Co-ocurrencia ruidosa.** Con ~180 sorteos, un par concreto se espera
  que salga ~6.7 veces; los tríos ~1.3 veces. Los lifts de pares/tríos son
  **ruidosos** por construcción — por eso la grilla incluye `sin_trios`.
- **El score no es probabilidad.** Es una heurística de cobertura (frecuencia
  EWMA + atraso + co-ocurrencia) usada para **ordenar** candidatas.
- **No reemplaza el registro.** Las predicciones se guardan con
  `sorteo_objetivo` **antes** de conocer el resultado, que es lo único que
  permite medirlas después.

---

## 10. Notas operativas

- **Reanudable**: `backfill` saltea los concursos ya cargados sin bajar el
  PDF, así que repetir la corrida continúa donde quedó.
- **Auto-reparación de huecos**: `scrape`/`run` comparan la lista oficial
  del mes vigente y del anterior contra BD e insertan lo que falte
  (validado contra su PDF). Verificado el 2026-12-16: se repararon así
  los huecos 5828, 5834, 5836 y 5838 (los tres primeros eran sorteos
  oficiales realizados que faltaban en BD, no días sin sorteo).
- **Consenso con terceros**: al insertar, el informe incluye el bloque
  `consenso` (nacionalquiniela.com). Es sólo auditoría: nunca escribe
  datos ni frena la ingesta. `ruta1000.com.ar` quedó evaluado y descartado
  (datos congelados al 31/05/2024 — ver §2).
- **Rate limit**: 700 ms entre pedidos hacia el sitio del ente público.
- **Backfill manual**: tarda varios minutos (≈150 PDFs de ~180 KB). No está
  en el cron.
- **GitHub desactiva los `schedule`** tras 60 días sin actividad en el repo.
- **Rollback** (sólo con respaldo y autorización, como en el resto del repo):

  ```sql
  DROP TABLE IF EXISTS public.predicciones_generadas;
  DROP TABLE IF EXISTS public.estadisticas_numeros;
  DROP TABLE IF EXISTS public.sorteos;
  DROP FUNCTION IF EXISTS public.pf_combinacion_valida(smallint[]);
  DROP FUNCTION IF EXISTS public.pf_numeros_validos(smallint[]);
  ```
