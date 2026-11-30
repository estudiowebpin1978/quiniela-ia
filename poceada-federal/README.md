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

## 2. Fuentes oficiales (verificadas el 2026-11-29)

| Fuente | Estado | Qué aporta |
| --- | --- | --- |
| `https://apps.loteriasantafe.gov.ar:8443/Extractos/paginas/mostrarPoceadaFederal.xhtml?display=0` | ✅ 200 | HTML PrimeFaces: 20 números, select de **mes** y de **sorteo** (etiqueta `"Sábado 28 - 5811"` = día + concurso), `ViewState` y el enlace al PDF |
| `https://jasper2.loteriasantafe.gov.ar/visualizaExtracto.php?param_ID_sor=<UUID>` | ✅ 200 | **PDF oficial**: `SORTEO Nº 5763`, fecha, **hora** y los 20 números |
| `http://apps.loteriasantafe.gov.ar:8078/...` | ✅ 200 | Espejo HTTP del mismo extracto |
| `www.loteriasantafe.gov.ar/poceada-federal-2/` | ✅ 200 | Página institucional que **embebe el iframe** del extracto |
| `www.argentinaloterias.com/poceada-federal/` | ✅ 200 | Tercero: muestra **1 sorteo por día** (sólo el de las 21:00) |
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
├── db.py              # cliente Supabase (service_role, RLS bypaseado)
├── ingesta.py         # inserta sorteos, recalcula stats, evalúa predicciones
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
python main.py backfill     # importa el histórico de los 3 meses del select
python main.py stats        # recalcula frecuencias y atrasos (0..99)
python main.py eval         # cruza predicciones pendientes con sorteos reales
python main.py predict      # genera el Top-5 del próximo concurso
python main.py backtest     # walk-forward sobre los últimos 100 sorteos
```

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

> Corrida real del **2026-11-29** con los 154 sorteos cargados
> (concursos 5658–5811, del 2026-09-01 al 2026-11-28). Reproducible con
> `python main.py backtest`: todo es determinista (semillas fijas).

### 8.1 Setup

- Ventana 100 → **80 evaluaciones de train** (concursos 5712–5791) y
  **20 de holdout** (5792–5811).
- 4 configuraciones comparadas **sólo en train**; elegida: **`base`**
  (frecuencia 1.0 / atraso 0.5 / pares 0.5 / tríos 0.5).
- Referencias: azar puro y azar filtrado, K = 5 conjuntos con semillas
  fijas y distintas por evaluación.

### 8.2 Números

| Métrica | Train (80) | Holdout (20) |
| --- | --- | --- |
| Modelo (aciertos/comb) | **1.7625** | **1.5900** |
| Azar puro medido | 1.5860 | 1.6500 |
| Azar teórico | 1.6 | 1.6 |
| Azar + filtros | 1.5935 | 1.6920 |
| Diferencia vs azar | **+0.1765** | **−0.0600** |
| IC 95 % | [+0.0219, +0.3311] | [−0.2898, +0.1698] |
| p (permutación, 2000 iter.) | 0.0335 | 0.6387 |
| Lift | 1.1016 | 0.9938 |

Diferencia vs azar por bloque cronológico:

| Bloque | Train | Holdout |
| --- | --- | --- |
| 1 | +0.230 (5712–5731) | −0.072 (5792–5796) |
| 2 | +0.142 (5732–5751) | −0.240 (5797–5801) |
| 3 | +0.194 (5752–5771) | +0.096 (5802–5806) |
| 4 | +0.140 (5772–5791) | −0.024 (5807–5811) |

### 8.3 Veredicto

**`evidencia mixta` — NO se declara ventaja sobre el azar.**

- El **train** supera los tres umbrales (IC > 0, p = 0.0335) y lo hace con
  los **4 bloques positivos**: el efecto es estable dentro de train, no
  está concentrado en un tramo.
- Pero el **holdout**, la única evaluación verdaderamente fuera de
  muestra, quedó **negativo** (−0.06, lift 0.99, 3 de 4 bloques en
  negativo): el efecto **no se replicó**.
- Además el `p` de train es **post-selección** (mejor de 4
  configuraciones sobre el mismo período) y queda sobreestimado.
- Con 154 sorteos **no hay evidencia suficiente** de que el modelo le
  gane al azar. Los números de train son prometedores, pero lo que cuenta
  es lo que pasa cuando el modelo nunca vio los datos: ahí no ganó.

El veredicto se re-evalúa solo con cada corrida a medida que se cargan
meses nuevos (el select oficial publica 3 meses y el histórico crece).

### 8.4 Comparación entre configuraciones (sólo train)

| Configuración | Dif vs azar | IC 95 % | p |
| --- | --- | --- | --- |
| `base` (elegida) | +0.1765 | [+0.0219, +0.3311] | 0.0335 |
| `solo_frecuencia` | +0.1490 | [−0.0162, +0.3142] | 0.0890 |
| `sin_trios` | +0.1090 | [−0.0550, +0.2730] | 0.2024 |
| `sin_atraso` | +0.0665 | [−0.0726, +0.2056] | 0.3388 |

Ninguna otra configuración supera los umbrales por sí sola. **Los pesos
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
   dirección (holdout ≥ 0). Con el criterio viejo, esta misma corrida
   habría dicho "ventaja demostrada"; con el nuevo dice `evidencia mixta`
   — que es lo que los datos sostienen.

_Ninguno de los dos arreglos cambió fórmulas ni pesos de la app Next.js
(eso exige un test comparativo propio — ver `docs/AUDIT_FINAL_FREE.md`)._

---

## 9. Límites conocidos (honestidad)

- **Historial limitado.** El select oficial publica **3 meses** (~150
  sorteos). Con eso alcanza para un backtest de 100 sorteos, pero no para
  afirmar estacionalidades ni validar por año.
- **Co-ocurrencia ruidosa.** Con ~150 sorteos, un par concreto se espera
  que salga ~5.8 veces; los tríos ~1 vez. Los lifts de pares/tríos son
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
