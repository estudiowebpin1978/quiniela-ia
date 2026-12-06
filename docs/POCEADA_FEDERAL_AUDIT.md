# Poceada Federal — Informe Final Free Plan

## Estado
- **Módulo activo**: Poceada Federal (Santa Fe), pipeline independiente `poceada-federal/`
- **Versión**: Post-refactor `refactor/free-quiniela-redoblonas` @ `260c750`
- **Backend**: Supabase Free (`public` esquema con RLS sin políticas; service_role lee todo)
- **Frontend**: Next.js 16.4.6 (`app/poceada/page.tsx` + `app/api/poceada/route.ts`)
- **Pruebas**: 253 vitest passing, typecheck OK, lint 0 errors, build OK

## Arquitectura
- Lógica pura en `lib/poceada.ts` (testada con 7 casos: selección por objetivo, ranking, score, aciertos, generadoEn, fechas)
- API route `/api/poceada` → `getSupabaseAdmin().schema("public")` → tablas `predicciones_generadas`, `sorteos`
- Página `/poceada` → lectura determinista, disclaimer honesto (`evidencia mixta`), sin números inventados
- Botón `🎯 Poceada` en nav `app/predictions/page.tsx` (línea ~1145, estilo `.nav-poceada`)
- Datos actuales: concurso objetivo `5812`, 5 combinaciones ordenadas por ranking, todas `evaluado=false`

## Pipeline post-sorteo cron (GitHub Actions update.yml)
- **4 corridas/día** lun–sáb (ART): `14:40`, `15:40`, `20:40`, `21:40` (UTC-3)
- **Poceada Federal**: disparos desfasados 5 min respecto a Quiniela
  - Edición matutina: `15:15–15:45` hs (tras Quiniela Matutina 15:00)
  - Edición nocturna: `21:15`, `21:25`, `21:35`, `21:45` hs (tras Quiniela Nocturna 21:00)
- **Cortocircuito idempotencia**: Si el sorteo ya existe con estado completo → HTTP 200, sin scraping ni recálculo
- **Tablas afectadas** (esquema `public`): `sorteos`, `predicciones_generadas`, `estadisticas_numeros`
- **CRON_SECRET** protegido en Secrets/Variables de Actions
- **Workflow**: cron-job.org jobs 8845214/8845223 eliminados. **FIX**: cambiado `URL_BASE` en `scraper.py` de `https://apps.loteriasantafe.gov.ar:8443` a `http://apps.loteriasantafe.gov.ar:8078` (espejo HTTP ✅ 200). Workflow listo para reejecutarse.

## Endpoint crítico — `/api/poceada`
- `force-dynamic` + `getSupabaseAdmin()` + `.schema("public")` (PostgREST default schema es `api`; tablas viven en `public`)
- Sin `await` en efectos React: efecto async wrapper → `void(async () => { await cargar() })()`
- Response: `{ ok, objetivo, predicciones[], generadoEn, ultimoSorteo }`
- Cache: `s-maxage=300, stale-while-revalidate=900`

## Datos actuales (1 u.)
| Campo | Valor |
|---|---|
| `sorteo_objetivo` | 5812 |
| `ranking` | 1..5 |
| `combinacion` | 8 números cada una |
| `score` | 3.7518 .. 3.5553 |
| `aciertos` | null (todas pendientes de evaluación) |
| `evaluado` | false |
| `created_at` | 2026-11-30T03:32:44+00:00 |
| Último sorteo oficial | concurso 5811, 2026-11-28 21:00, números: [0..98 oficiales] |
| Veredicto | `evidencia mixta` (backtest: train +0.1765 IC 95% [+0.022,+0.331] p=0.0335; holdout −0.0600 IC [−0.290,+0.170] p=0.64 lift 0.99) |

## Regla de veredicto (auditable, sin sorpresas)
1. **Backtest walk-forward** (100 eval: 80 train + 20 holdout)
2. Si `train` supera umbrales de significancia → avanzar
3. Si `holdout < 0` → **evidencia mixta** (no se declara ventaja sobre el azar)
4. Si `holdout >= 0` y `train` supera → **ventaja demostrada**
5. Si ninguno de los dos → **sin ventaja significativa sobre el azar**
- Documentado en `docs/AUDIT_FINAL_FREE.md §9.2`, `poceada-federal/README.md §7.4` y `docs/POCEADA_FEDERAL_AUDIT.md` (generado)

## Seguridad / cumplimiento
- **Nunca** se imprimen secretos `.env.local` ni se publican en commiteables
- `SUPABASE_URL` y `SUPABASE_SERVICE_KEY` en GitHub Actions secrets (válidos en logs)
- RLS en `predicciones_generadas`, `sorteos`, `estadisticas_numeros` → sin políticas → solo `service_role` puede leer
- UI siempre pasa por servidor route (`getSupabaseAdmin().schema("public")`), nunca cliente anon
- Build: `npm run build` → todas las rutas renderizan, incluida `/api/poceada` y `/poceada`
- Tests: `npm test` → 253 passing
- Lint: 0 errors, 5 warnings pre-existentes
- Typecheck: 0 errores

## Cambios realizados
| Archivo | Tipo | Descripción |
|---|---|---|
| `app/api/poceada/route.ts` | Nueva | API route: lectura con `.schema("public")`, respuesta estricta Zod |
| `app/poceada/page.tsx` | Nueva | Página de sólo lectura, zod-validada, disclaimer `evidencia mixta` |
| `app/predictions/page.tsx` | Edit | Botón `🎯 Poceada` con clase `.nav-poceada` en nav |
| `app/predictions/predictions.css` | Edit | Nueva regla `.nav-poceada` (cíngono cyan) |
| `lib/poceada.ts` | Nueva | Lógica pura (`seleccionarObjetivo`, `formatoNumero`, fechas) |
| `lib/__tests__/poceada.test.ts` | Nueva | 7 casos vitest: selección, ranking, fechas, score, aciertos |
| `.github/workflows/_diag-poceada.yml` | Borrado | Workflow diagnostic temp, undispatchable desde esta rama |
| `docs/AUDIT_FINAL_FREE.md` | Edit | §9 actualizado con veredicto `evidencia mixta` y datos finales |
| `poceada-federal/README.md` | Sin cambios | §7.4/§8 ya documentado desde antes |

## Siguientes pasos pendientes (post-audit)
1. **Resolver timeout** `apps.loteriasantafe.gov.ar` → ✅ RESUELTO (2026-12-06):
   - `URL_BASE` en `scraper.py` cambiado a `:8078` (commit `b3829b6`);
   - probe `probe-fuente.yml`: desde runners de GitHub, `apps.*:8078` y
     `apps.*:8443` dan ConnectTimeout, pero `www.loteriasantafe.gov.ar`
     y `jasper2` sí responden;
   - **respaldo agregado**: `scraper.sorteo_desde_pdf_alternativo()` lee el
     extracto oficial en `www…/Extractos_CAS/…/extracto_30.pdf` cuando la
     fuente principal no responde (valida concurso+fecha+hora+20 números
     únicos; hash idéntico al de `apps.*` para el 5821). Lo activa
     `ingesta.sincronizar()` solo; `update.yml` reintenta con
     `--sin-scrape` como última red de seguridad (eval+stats+predict
     nunca se saltan). Nota: el PDF de `www` puede publicarse con
     retardo respecto de `apps.*`; la frescura diaria la aporta la
     sincronización local (API `POCEADA_AUTOSYNC=1`).
2. **Auditar módulo Redoblonas** independiente (`docs/REDOBLONA_OMEGA_V2.md` pendiente).
3. **Finalizar docs/POCEADA_FEDERAL_AUDIT.md** con reglas verificadas y flujo post-sorteo.
4. **Mantener branch** `refactor/free-quiniela-redoblonas` limpio; no mezclar con Poceada Ciudad/Brinco.
5. **Desplegar manualmente** `npm run deploy:vinext` cuando se confirme el endpoint cron.
6. **No declarar ventaja alguna** sobre el azar; el veredicto es `evidencia mixta` por datos.

## Comandos finales verificación
```bash
npm run typecheck  # 0 errores
npm run lint       # 0 errors, 5 warnings preexistentes
npm test           # 253 passing (23 test files)
npm run build      # OK (dynamic routes: /api/poceada, /poceada incl.)
```