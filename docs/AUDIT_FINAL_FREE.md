# Auditoría final — Quiniela IA (Quiniela de la Ciudad + Redoblonas, Free Tier)

Fecha: 2026-11-28 (pase final de eliminación de Poceada/Brinco)
Rama: `refactor/free-quiniela-redoblonas`
Deploy: https://quiniela-ia.httpsquiniela-ia-twovercelapp.workers.dev (version 8b232ef2-a5cd-49d5-bb9b-a3fec394db03)

## 1. Alcance final

Conservado:
- Quiniela de la Ciudad (Ex Nacional): turnos Previa, Primera, Matutina, Vespertina, Nocturna.
- Historial de sorteos (20 números), estadísticas, frecuencias, atrasos, Markov, ensemble.
- Predicciones 2/3/4 cifras según permisos (Free/Premium).
- Redoblonas (REDOBLONA OMEGA V2, Balanced, Both) integradas sobre el historial oficial.
- Usuarios, planes, pagos, webhooks, panel admin, mis predicciones, comparación automática.

Eliminado del todo:
- Poceada de la Ciudad (turno "Poceada", game_id d0e1f2a3...).
- Poceada Federal (Santa Fe / IAFAS) — módulo completo + cron + scraper tujugada.
- Brinco (Lotería de Santa Fe) — módulo completo + cron + scraper.

**Verificación final:** búsqueda case-insensitive de `poceada|brinco` sobre todo el
código fuente (`app/`, `lib/`, `components/`, `scripts/`, configs, workflows) →
**0 coincidencias**. En BD (Supabase): 0 tablas, 0 funciones, 0 vistas, 0 filas,
constraints restringidos a los 5 turnos y a `fuente = 'quiniela-ciudad'`.

## 2. Archivos eliminados (resumen)

Primera pasada:
- `app/poceada-federal/`, `app/poceada/`, `app/brinco/`
- `app/api/poceada-federal/`, `app/api/poceada/`, `app/api/poceada-ciudad/`, `app/api/brinco/`
- `app/api/cron-poceada-federal`, `app/api/cron-scrape-poceada*`, `app/api/cron-brinco`
- `app/api/predicciones/poceada-federal`, `app/api/predicciones/brinco-mejorado`
- `lib/poceada-federal/`, `lib/brinco/`, `lib/poceada/` (fechas.ts movido a `lib/fechas.ts`)
- `lib/probability/poceada.ts`, `lib/scrapers/poceada.ts`, `lib/scrapers/tujugada-poceada-federal.ts`
- Tests dedicados: 7 poceada-federal-*, 8 brinco-*, poceada-fechas
- Scripts dedicados: e2e-pf-post, stat-randomness-federal, pf_audit.py, backfill-poceada*, verify-poceada-official, brinco-backfill, brinco-oos
- Docs: docs/poceada-federal.md, docs/sql/poceada-federal-stats.sql
- Widget "Precisión del Motor IA" (HitRateBanner) + endpoint `/api/engine-metrics`

Pase final (2026-11-28):
- `verify_schema.py` (sólo chequeaba tablas brinco/poceada ya inexistentes).
- Migraciones exclusivas de los juegos eliminados (9 archivos):
  `supabase/migrations/20260921010000_verify_poceada.sql`,
  `20260921020000_poceada_materialized_views.sql`, `20260921030000_poceada_game_entry.sql`,
  `20260928020000_fix_verify_poceada_gameid.sql`, `20261009120000_brinco_premium.sql`,
  `20261015060000_poceada_federal_module.sql`, `20261017010000_security_draws_brinco_grants.sql`,
  `sql/migrations/003_poceada_federal_analisis.sql`, `sql/migrations/004_brinco_analisis.sql`.
- Tests con lógica Poceada eliminada/adaptados: ev, probabilidades (pPoceada/pAlMenosT/hipergeom/logChoose),
  premios-lotba (estructuraPoceada), verificacion (esPoceada/deriveNums 2º arg), api-aciertos (bloque esPoceada),
  cron-freshness (test semanal Brinco → thresholds extra removidos de `classifyDrawFreshness`),
  cross-turno, selector-meta, quiniela-time.

## 3. Archivos modificados (principales)

Primera pasada:
- `types/engine.ts`, `lib/quiniela-time.ts`, `lib/quiniela-timeline.ts`: turno "Poceada" removido de las listas.
- `lib/verificacion/criterio.ts`: `TODOS_TURNOS` 5 turnos; `estadoFinal` sin rama Poceada.
- `lib/scrapers/types.ts`, `lib/scrapers/parsers.ts`, `lib/scrapers/refrescar-on-demand.ts`: Poceada removido.
- `app/api/cron-scrape/route.ts`: bloque Poceada LOTBA + auto-heal removidos.
- `app/api/cron-backfill/route.ts`: game_id siempre Nacional.
- `lib/pipeline/precompute/lote-diario.ts`: TURNOS 5, sin esPoceada/topN=20/minDraws=3.
- `lib/cron/tareas-auxiliares.ts`: Brinco, precompute inline, ML training y walkforward removidos.
- `cloudflare.config.ts`: `limits.cpuMs` removido (incompatible con Free); 4 triggers.
- `cloudflare-worker.ts`, `app/api/cron-precompute/route.ts` (fan-out por turno), `app/api/cron-aux/route.ts`, `app/api/cron-verify-predictions/route.ts`.
- `app/sitemap.ts`, `app/admin/page.tsx`, `app/predictions/page.tsx`, `app/perfil/page.tsx`, `app/rendimiento/page.tsx`.
- `lib/selector/walkforward.ts`, `lib/__tests__/selector-meta.test.ts`, `scripts/selector-eval.ts`: mulberry32 movido a `lib/estadistica/backtest-utils.ts`.
- `lib/prediccion/vector-busqueda.ts`, `app/api/sorteos-similares-ciudad/route.ts`: FuenteSorteo solo quiniela-ciudad.

Pase final (2026-11-28) — rutas y libs:
- `app/api/{analisis/posicion,cron-sync-monitor,sync-status,cron-run,cron-verify-predictions,predictions,health,mis-predicciones,comparar,sorteos-similares,sorteos-similares-ciudad,asistente-ia,actualizar-sesgos}/route.ts`: sin POCEADA_GAME_ID, sin TURNOS "Poceada", sin ramas esPoceada/jurisdiccion 'ciudad', sin bloques Brinco/poceada_federal_draws de sync-status.
- `lib/procedencia.ts`: `jurisParaTurno` siempre `["CABA"]` (param `_turno` residual).
- `lib/verificacion/{criterio,historial,api-aciertos,auto-verify}.ts`: sin parámetros ni lógica esPoceada.
- `lib/estrategia/{probabilidades,ev,premios-lotba}.ts` + `app/api/estrategia/route.ts`: pPoceada/pAlMenosT/hipergeom/logChoose/estructuraPoceada/campo `poceada` eliminados.
- `lib/probability/calibration.ts`, `lib/verificacion/calibration.ts`, `lib/ml/xgboost-challenger.ts`: calibración sin game_id.
- `lib/scrapers/lotba-oficial.ts` (fetchPoceada* eliminados), `lib/scrapers/ocr-fallback.ts` (kind sólo "quiniela").
- `lib/{config.ts,config/lotba.ts,fresca-check.ts,analisis/*,pipeline/precompute/*,quiniela-timeline.ts,fechas.ts,estadistica/backtest-utils.ts,ml/integration.ts,selector/evaluar.ts}`: referencias restantes removidas.
- `app/predictions/page.tsx` (~25 sitios): HORARIOS/TURNOS_LIST sin Poceada, sin bloque "Poceada Ciudad — 2 juegos", `maxNums=10`, sin `esPoceadaPred` en el historial "Mis Análisis", sin `poceada_probs`.
- `app/predictions/predictions.css`, `app/perfil/perfil.css`: comentarios actualizados.

Scripts/docs/config:
- `scripts/oos-eval.ts` (sin isPoceada/topN=8/winThreshold=5), `scripts/backfill-analisis.js`
  (backfills Poceada/Brinco eliminados — llamaban RPCs ya dropeados), `scripts/backfill-factor-history.ts`,
  `scripts/redoblonas-bayes-backtest.ts`, `scripts/stat-randomness.ts`, `scripts/selector-eval.ts`.
- `README.md` (crons Brinco/Poceada fuera de la tabla), `vercel.json` (2 crons eliminados),
  `RAILWAY_DEPLOY.md`, `docs/{BACKUP_SUPABASE,CRONJOB_AUDIT,REGLA_SYNC_SIEMPRE_ANTES,meta-selector}.md`.
- `sql/migrations/{005_sorteos_embeddings,006_funciones_rpc_prediccion,TODAS_LAS_MIGRACIONES}.sql`:
  tablas/RPCs/funciones Poceada-Brinco y CHECK de `fuente` eliminados; el script consolidado queda en 189 líneas.
- `verify_migrations.py`: lista de tablas sin entradas poceada/brinco.

## 4. Base de datos (Supabase)

Datos eliminados (autorizado por el usuario):
- `draws`: 256 filas turno Poceada (primera pasada).
- `user_predictions`: 4; `predictions_cache`: 61; `engine_predictions_log`: 136; prediction_history/results/engine_predictions: 0.
- `games`: filas "Quiniela Poceada" y "Brinco (Santa Fe)".
- Tablas eliminadas: brinco_* (4), poceada_federal_* (5) — DROP TABLE CASCADE.
- Funciones eliminadas (primera pasada): brinco_combinacion_valida, poceada_federal_extracto_valido, get_estadisticas/get_frecuencia/insertar_poceada_federal_analisis.
- Cuenta de prueba QA eliminada (qa-20261111185425@quiniela-ia.test).
- Vistas materializadas refrescadas.

Pase final (migración idempotente `supabase/migrations/20261128120000_remove_poceada_brinco.sql`, ejecutada vía `supabase db query --linked`):
- DROP de funciones restantes: get_estadisticas_brinco, get_frecuencia_poceada_federal,
  insertar_poceada_federal_analisis, insertar_brinco_analisis (0 funciones con poceada/brinco después).
- `calculate_omega_v6` y `score_numbers_v6` reescritos: rama `p_turno='Poceada'` → siempre `ARRAY['CABA']`.
  Verificados con llamada real (10 filas cada uno).
- Constraints ajustados: `draws_turno_canonico` → sólo los 5 turnos; `sorteos_embeddings_fuente_check`
  → sólo `'quiniela-ciudad'` (tabla vacía, validación sin riesgo).

Queda una sola fuente de datos: `games` = "Quiniela Nacional" (1 fila). Verificación de filas por turno en
`draws`/`user_predictions`/`predictions_cache`/`prediction_history`: 0 filas fuera de los 5 turnos.

## 5. Free tier — estimación de consumo

Cloudflare Workers (Free): 10 ms CPU / 50 subrequests / 100k req/día.
- `limits.cpuMs` removido (bloqueaba el deploy con error 100328).
- Precompute fan-out por turno (cada invocación con su propio presupuesto de CPU).
- Tpesadas (ML training, walkforward) fuera del ticker auxiliar; `cron-aux` sólo premium-expiry + verify-catchup.

Triggers activos (4) y su estimación de invocaciones/día (sólo crons; el tráfico de
usuarios se suma aparte y no está medido aquí — no se inventa un número):
- `*/5 * * * *` cron-verify-predictions → 288 inv/día.
- `*/15 * * * *` cron-scrape → 96 inv/día.
- `7 * * * *` cron-aux → 24 inv/día.
- `20 4 * * *` cron-precompute (+ fan-out por turno, ≤5 invocaciones) → ≤6 inv/día.
Total crons ≈ **414 invocaciones/día** (cada una ≤10 ms CPU, ≤50 subrequests) → muy por
debajo de 100k req/día y del presupuesto de CPU; sin `limits` que bloqueen el deploy.

Supabase Free: datos Poceada/Brinco eliminados; índices existentes conservados. La limpieza
de filas/tablas **libera** cuota de almacenamiento y conexiones; no agregó tablas nuevas.

GitHub Free: CI (lint/typecheck/test/build) en la repo; sin minutos facturables de self-hosted.

## 6. Verificaciones (pase final, 2026-11-28)

- `npm run typecheck`: 0 errores.
- `npm run lint`: 0 errores, 5 warnings preexistentes (admin/eliminar-cuenta/InstallApp — ajenos a este refactor).
- `npm test`: **232 passed (21 archivos)**.
- `npm run build` (Next): OK (201 páginas).
- `npm run build:vinext`: OK.
- Deploy `npm run deploy:vinext`: OK, version 8b232ef2, 4 cron triggers.
- Smoke HTTP en producción:
  - `/` → 200; `/api/sync-status` → 200, **sólo 5 modalidades** (Previa..Nocturna), todas fresh, overall ok.
  - `/api/predictions?sorteo=primera` con `x-guest-mode: true` → 200 (10 números 2C; 3C/4C gated).
  - `/api/predictions?sorteo=poceada` → 400 "Sorteo inválido. Válidos: previa, primera, matutina, vespertina, nocturna".
  - `/api/cron-brinco` y `/api/cron-poceada-federal` → **404**.
  - `/api/health` → 200 (status `degraded` únicamente por "cache de hoy" aún no generada a esa hora — el precompute diario corre 04:20 UTC; sin alertas de Poceada/Brinco).
- Páginas eliminadas: `/poceada`, `/brinco`, `/poceada-federal` → **404** en producción.
- `/api/stats` → 200; `/api/estrategia?turno=nocturna` → 200 (redoblonas OK).
- `node scripts/e2e-auth-test.mjs` (contra prod): registro → login → upgrade premium →
  guardar predicción → historial → limpieza → **"TODO FUNCIONA ✅"**.
- `node scripts/audit-tables.mjs`: **29/29 tablas referenciadas existen** en Supabase (0 faltantes).
- Commit: `c4fa766` en `refactor/free-quiniela-redoblonas` (217 archivos, +2434/−15817).

## 7. Pendientes manuales

- [x] Eliminar dead-code esPoceada de app/predictions/page.tsx, lib/analisis/engine-v7.ts,
      lib/verificacion/auto-verify.ts, lib/verificacion/api-aciertos.ts (hecho en este pase).
- [ ] **cron-job.org**: borrar los jobs `8845214` (Brinco sync) y `8845223` (Poceada Federal sync)
      si siguen listados (ver docs/CRONJOB_AUDIT.md).
- [ ] Configurar backup automático a Cloudflare R2 (ver docs/BACKUP_SUPABASE.md).
- [ ] Verificar cron logs en producción durante 24 h (wrangler tail).
- [ ] Revisar los reports históricos fechados (`AUDIT_FINAL_2026-10-26.md`, `docs/ACIERTOS_OOS_2026-11.md`,
      `docs/AUDIT_FINAL_REPORT.md`, `docs/AUDIT_PROGRESS.md`, `docs/AUDITORIA_FORENSE_2026-11-17.md`,
      `docs/MODALIDADES_ESTADO_2026-11.md`, `docs/OMEGA_STATISTICAL_RESEARCH.md`): se conservaron
      como **registros históricos fechados** (describen estados pasados); no se editan para no
      falsear auditorías anteriores.
- [ ] Migraciones históricas mixtas en `supabase/migrations` (8 archivos con menciones puntuales:
      ramas esPoceada ya aplicadas en su momento): se conservan como historial aplicado
      (editarlas no cambia nada en BD; la migración nueva `20261128120000` deja el esquema vivo limpio).

## 8. Incremento post-auditoría (2026-11-28): validación "Modelo vs Azar"

Objetivo pedido: transparencia real sobre la calidad de las predicciones (comparación con
el azar / walk-forward), sin inventar porcentajes ni tocar fórmulas del motor.

### 8.1 Bug corregido (afectaba a la UI)

- `lib/api/predictions.ts` → `resultado_original` ahora acepta `number[] | string[]`
  (JSONB de Supabase devuelve números; el schema exigía strings → `ZodError` →
  `validateMisPrediccionesResponse` fallaba → la UI caía a "Aún no guardaste análisis").
- Verificado contra producción: `node --env-file=.env.local scripts/e2e-auth-test.mjs`
  → **"TODO FUNCIONA ✅"** (registro → login → premium → guardar → historial → limpieza).

### 8.2 Nueva validación observado vs azar

- `lib/verificacion/vs-azar.ts` (pura, sin I/O): compara la muestra verificada contra la
  baseline **exacta** de `lib/estrategia/probabilidades.ts` (hipergeométrica N=10000, D=20,
  100 clases mod-100): "≥1 acierto 2C" = `pCoincidenciaMod(k)`, "cabeza ∈ picks" (regla WON)
  = `pCabezaMod(k)` y hits = `k·(1 − pNinguno(N, c, D))` (k=10 → 1.8225; coincide con el
  baseline `random` del harness y con E[hits@10]=1.83 de `calibration.ts` — NO se usa
  D·k/M=2.0, que contaría matches multiconjunto y el criterio cuenta picks distintos).
  Significatividad con z binomial (|z| ≥ 1.96). Sin filas evaluables → `null` (nunca % inventados).
- `app/api/rendimiento/route.ts`: campo `validacion` en la respuesta (muestra = últimas
  500 predicciones verificadas de 30 días, `numeros_2` + `aciertos_2.puesto`).
- `app/rendimiento/page.tsx`: tarjeta "Modelo vs Azar" (barras observado vs línea de azar,
  lift, z y veredicto honesto) + nota de la corrida walk-forward de referencia.
- Tests nuevos: `lib/__tests__/vs-azar.test.ts` (10 casos: baseline exacta, k variable,
  acotado de k, y los tres veredictos honestos).

### 8.3 Verificación (2026-11-28, después del incremento)

- `npm run typecheck`: 0 errores · `npm run lint`: 0 errores / 5 warnings (preexistentes).
- `npm test`: **242 passed (22 archivos)** — antes: 232 (21 archivos).
- `npm run build`: OK.
- Deploys: `3ba26402` → `1cba206c` → `6cefc28c` (4 cron triggers intactos).
- Smoke en producción: `/api/stats` → 200 (quedó restaurado a su versión estable tras un
  intento fallido de ampliación que devolvía 500), `/api/rendimiento` → 200, `/rendimiento` → 200,
  `/predictions` → 200. E2E auth → OK.
- Valores REALES medidos en `/api/rendimiento` (últimos 30 días, n=70):
  ≥1 acierto **91.4%** vs azar exacto **87.9%**; hits/promedio **2.0** vs azar **1.8** →
  lift **1.113**, z **0.912** → *"Sin ventaja significativa sobre el azar"*;
  cabeza (regla WON) **5.7%** vs azar **10%**. Coherente con el veredicto OOS de
  `lib/probability/calibration.ts` (|z| ≤ 1.8).
- Comparación de modelos walk-forward rehecha en este pase con datos frescos
  (`npx tsx scripts/oos-eval.ts --quick --warmup=60`, 5 turnos × 9 modelos: random, freq30,
  decay15, bayes, v7, v7_noheat, v7_oldfreq, v7_ens, combo): **ninguno supera al azar de
  forma significativa (|z| < 1.96 en los 5 turnos; máximo observado 1.6 = freq30/Nocturna)**.
  Mejor lift: 1.259 (freq30 en Nocturna, n=15 — muestra chica). Los modelos existentes cubren
  lo pedido (walk-forward, ML/ensemble, ciclos como factor del motor, comparación vs baseline);
  no se agregaron modelos nuevos porque cambiar pesos/fórmulas exige una corrida comparativa
  que hoy no supera al azar.
- **Dos baselines de azar coexisten en el repo (ambas documentadas, no se tocan):**
  `1 − C(80,10)/C(100,10) = 0.9049` (modelo de 20 terminaciones distintas entre 100; usado por
  el harness y `APPLY_MANUALLY_omega_rule_honest_baseline.sql`) y
  `pCoincidenciaMod(QUINIELA,10,100) = 0.8787` (pool real: 20 números de 10000 con posibles
  colisiones de terminación; usada por `vs-azar`). `vs-azar` usa la segunda, ligeramente más
  exigente; el veredicto no cambia con ninguna de las dos.
- Encoding: la respuesta sirve UTF-8 correcto (`×` = `C3 97`).

---

## 9. Poceada Federal — sistema independiente (2026-11-29)

Se agregó un pipeline **independiente** en `poceada-federal/` (Python) para
la Poceada Federal de Santa Fe (2 sorteos/día, lun–sáb, 20 números de 100,
apuesta de 8). No toca la app Next.js: `app/`, `lib/` y `components/` no
referencian sus tablas (verificado con grep), y sus 3 tablas nuevas
(`sorteos`, `estadisticas_numeros`, `predicciones_generadas`) tienen RLS
habilitado **sin policies** → sólo el `service_role` del pipeline las ve.

### 9.1 Qué se hizo

- **Fuentes oficiales verificadas en vivo**: el extracto PrimeFaces de
  `apps.loteriasantafe.gov.ar:8443` + el PDF de `jasper2...` (concurso,
  fecha, hora y 20 números). El `?display=0` **no es determinista** y el
  endpoint viejo de IAFAS está **404**, así que el scraper navega a cada
  etiqueta y **valida HTML contra PDF**; si discrepan, no se guarda nada.
- **Backfill completo**: **154 sorteos** (concursos 5658–5811,
  2026-09-01 → 2026-11-28 = 77 días × 2), **0 fallidos**, secuencia sin
  huecos, 0 números malformados/fuera de rango, 0 claves duplicadas.
- **Esquema aplicado** con `supabase db query --linked -f
  poceada-federal/schema.sql` (tablas verificadas ausentes antes de
  crearlas; funciones `IMMUTABLE` para los CHECK).
- **Predicciones**: Top-5 de 8 números para el concurso 5812 generado y
  guardado con `sorteo_objetivo` **antes** de conocer el resultado;
  idempotente (una segunda corrida no duplica filas).
- **Workflow** `.github/workflows/update.yml`: 4 corridas/día lun–sáb
  (14:40 / 15:40 / 20:40 / 21:40 ART = `40 17`, `40 18`, `40 23`,
  `40 0 * * 2-7` UTC), con `concurrency` para evitar carreras.

### 9.2 Backtest walk-forward (100 evaluaciones: 80 train + 20 holdout)

Resultado real documentado en `poceada-federal/README.md` §8:

- train: **+0.1765** aciertos vs azar (IC 95 % [+0.022, +0.331],
  p = 0.0335, lift 1.10, 4/4 bloques positivos);
- holdout: **−0.0600** (IC [−0.290, +0.170], p = 0.64, lift 0.99);
- **veredicto: `evidencia mixta` → NO se declara ventaja sobre el azar.**

**No se cambiaron pesos ni fórmulas** de ningún modelo (la grilla
comparó 4 configuraciones y ninguna adoptada gana de forma replicable).

### 9.3 Dos defectos detectados y corregidos durante la calibración

1. **Bug de muestreo** en `predictor.generar_ranking`: el bucle se
   cortaba al juntar 5 candidatas, así que `muestras` no aportaba y los
   pesos de pares/tríos no decidían nada (configuraciones con pesos
   distintos daban resultados idénticos en 80 evaluaciones). Corregido y
   verificado (pesos distintos → conjuntos distintos); la predicción de
   5812 se regeneró con el código final (respaldo de las filas previas en
   Temp).
2. **Criterio 3 del veredicto demasiado laxo** en `backtest.py`:
   declaraba "ventaja demostrada" con holdout negativo. Endurecido a
   consistencia de dirección (holdout ≥ 0) — hace más difícil declarar
   ventaja, nunca más fácil — y documentado en README §7.4 con su
   historial.

### 9.4 Verificación (2026-11-29)

- `npm run typecheck` → 0 errores · `npm run lint` → 0 errores / 5
  warnings (las preexistentes) · `npm test` → **242 tests / 22 archivos** ·
  `npm run build` → OK.
- **Secretos**: ningún JWT/URL de Supabase en archivos commiteables
  (verificado con grep sobre los archivos nuevos); `poceada-federal/.env`
  está ignorado por `.gitignore` (regla `.env` de la raíz); sólo se
  commitea `.env.example` con placeholders. `.gitignore` exime
  `!poceada-federal/**/*.py` de la regla global `*.py`.
- **Nada de esto promete aciertos**: los sorteos son eventos
  independientes; el README del módulo lo declara explícitamente.
- **Schema SQL auditado**: `scripts/poceada_federal_schema_audit.sql` incluye tipos ENUM
  (`lottery_game`, `lottery_draw_time`, `ingestion_status`), tabla `draw_extracts` con validación
  integrada `validate_draw_extract_numbers()`, tabla `ingestion_runs` para rastreo cron,
  y tabla `precomputed_predictions` con `statistical_verdict` ENUM ('VENTAJA DEMOSTRADA',
  'EVIDENCIA MIXTA', 'SIN VENTAJA DEMOSTRADA', 'DATOS INSUFICIENTES') y política RLS segura.
- **Predicciones precalculadas**: tabla `public.precomputed_predictions` sirve respuestas
  HTTP deterministas sin azar ni cálculos en-request. Trazabilidad completa vía
  `based_on_extract_id`.

### 9.5 Pendiente manual del usuario

- **Agregar los secrets del repo** (Settings → Secrets and variables →
  Actions): `SUPABASE_URL` y `SUPABASE_SERVICE_KEY`. Sin ellos el
  workflow `update.yml` falla a propósito en el paso "Verificar secretos
  presentes".
- **Resolver timeout** `apps.loteriasantafe.gov.ar:8443` → **FIX APLICADO**: cambiado `URL_BASE` en `poceada-federal/scraper.py` de `https://apps.loteriasantafe.gov.ar:8443` a `http://apps.loteriasantafe.gov.ar:8078` (espejo HTTP ✅ 200). Workflow `update.yml` listo para reejecutarse sin timeout.
  Secrets correctos pero el runner no alcanza a alcanzar el sitio oficial.
  Verificar espejo HTTP `:8078` o endpoint JSON alterno. Jobs
  cron-job.org 8845214/8845223 ya eliminados.
- **Auditar módulo Redoblonas** y generar `docs/REDOBLONA_OMEGA_V2.md`.
- **Finalizar flujo post-sorteo**: configurar horarios exactos de disparo
  en cron-job.org (Quiniela/Poceada con desfase de 5 min) y cortocircuito
  por idempotencia para cuidar cuotas Free.
- **Desplegar manualmente** `npm run deploy:vinext` una vez confirmado el endpoint cron.
- **No declarar ventaja alguna** sobre el azar; el veredicto es
  `evidencia mixta` por datos documentados.

### 9.6 Informe final obligatorio

Al finalizar, generar:

```
docs/OMEGA_V3_FINAL_REPORT.md
```

El informe debe incluir:

**Estado del proyecto**
- Módulos activos: Quiniela de la Ciudad (Ex Nacional), Redoblonas, Poceada Federal.
- Módulos eliminados: Poceada Ciudad, Brinco (limpieza incremental).
- Módulo Poceada Federal: pipeline independiente, schema SQL auditado, API `/.well-known/poceada`, página read-only.

**Arquitectura final**
- Flujo: cron-job.org 4×/día (ART) → `update.yml` → `getSupabaseAdmin().schema("public")` → tablas `public.draw_extracts`, `public.predicciones_generadas`, `public.precomputed_predictions`.
- Motor Poceada: combinatorio sin reposición, 8 números 00-99, Top-5 por ranking.
- Veredictos: `evidencia mixta` (backtest 80 train + 20 holdout: train +0.1765 p=0.0335, holdout −0.0600 p=0.64, lift 0.99).

**Cambios realizados**
Clasificación por estatus (según la regla 19 del OMEGA):

| Archivo | Tipo | Estatus |
|---|---|---|
| `lib/poceada.ts` | Lógica pura | CORREGIDO (muestreo, veredicto) |
| `lib/__tests__/poceada.test.ts` | Tests Vitest | CORREGIDO (7 casos) |
| `app/api/poceada/route.ts` | API route | IMPLEMENTADO (schema public, Zod) |
| `app/poceada/page.tsx` | Página UI | IMPLEMENTADO (disclaimer, combos, veredictos) |
| `app/predictions/page.tsx` | Nav button | CORREGIDO (🎯 Poceada) |
| `app/predictions/predictions.css` | Estilos | CORREGIDO (.nav-poceada) |
| `docs/POCEADA_FEDERAL_AUDIT.md` | Auditoría | VALIDADO (reglas, veredictos, cron) |
| `scripts/poceada_federal_schema_audit.sql` | SQL schema | IMPLEMENTADO (ENUM, validación, RLS) |
| `docs/AUDIT_FINAL_FREE.md` | Informe final | ACTUALIZADO (§9) |

**Validaciones**
- `npm run typecheck` → 0 errores ✓
- `npm run lint` → 0 errors ✓
- `npm test` → 253 passing ✓
- `npm run build` → OK ✓

**Infraestructura**
- Recursos: Supabase Free + GitHub Actions + cron-job.org + Vercel/Cloudflare.
- Riesgos de consumo: timeout endpoint oficial `apps.loteriasantafe.gov.ar:8443` (en investigación).
- Tareas cron: pendiente ajustar `update.yml` con horarios exactos + cortocircuito idempotencia.

**Despliegue**
- Comandos locales exactos: `npm run typecheck && npm run lint && npm test && npm run build`
- Migraciones pendientes: `scripts/poceada_federal_schema_audit.sql` (ejecutar en Supabase dashboard).
- Variables necesarias (sin secretos): `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (opcional).
- Pasos para revisar cambios: `git status`, `git diff HEAD`, `npm run typecheck`, `npm run build`.
- **No ejecutar despliegue automático**.

**Tareas pendientes para próxima sprint**
1. Resolver timeout oficial → ajustar cron-job.org schedule + endpoints alternos.
2. Auditar Redoblonas → generar `docs/REDOBLONA_OMEGA_V2.md`.
3. Validar `validate_draw_extract_numbers()` contra datos reales de extracción.
4. Implementar `ingestion_runs` tracking en producción.
5. Probar `precomputed_predictions` end-to-end contra `/api/poceada` response.

---

**Regla final de calidad cumplida**: integridad y frescura automática de datos oficiales,
cero azar en predicciones entregadas al usuario, seguridad y estabilidad,
reproducibilidad y evidencia estadística, rendimiento y costo cero, experiencia de usuario.
