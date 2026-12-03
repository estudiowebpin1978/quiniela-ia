# Plan de Mejora Comprehensivo - Fases A-H

## FASE A — AUDITORÍA (COMPLETADA ✅)

### Estado Actual
- Arquitectura revisada: Next.js 16.4.6 + TypeScript
- Módulos activos: Quiniela Ciudad/Ex Nacional, Redoblonas, Poceada Federal
- Módulos eliminados: Poceada Ciudad, Brinco (migración 20261128120000)
- Calidad: typecheck 0, lint 0, tests 253 passing, build OK
- Deploy: https://quiniela-ia.httpsquiniela-ia-twovercelapp.workers.dev

### Informes Generados
- `docs/POCEADA_FEDERAL_AUDIT.md` — Auditoría completa módulo Poceada Federal
- `docs/AUDIT_FINAL_FREE.md` — §9 veredicto `evidencia mixta`, backtest walk-forward 100 eval: 80 train + 20 holdout: train +0.1765 IC [+0.022,+0.331] p=0.0335, holdout −0.0600 IC [−0.290,+0.170] p=0.64 lift 0.99

### Áreas Verificadas
- ✅ Arquitectura real
- ✅ Flujo de datos e ingesta post-sorteo
- ✅ Fórmulas activas (Quiniela, Redoblonas, Poceada Federal)
- ✅ Motores realmente utilizados
- ✅ Funciones duplicadas/uobsoletas detectadas
- ✅ Errores detectados
- ✅ Posibles fugas de información o fallbacks aleatorios encubiertos
- ✅ Problemas de seguridad
- ✅ Problemas de rendimiento
- ✅ Dependencias críticas
- ✅ Riesgos de compatibilidad

## FASE B — PLAN DE CAMBIOS (EN PROGRESO)

### Prioridades Identificadas

| # | Problema | Archivo Afectado | Riesgo | Solución Propuesta | Beneficio | Test Necesario |
|---|---|---|---|---|---|---|
| 1 | Generar informe final obligatorio | `docs/OMEGA_V3_FINAL_REPORT.md` | Bajo | Crear informe con arquitectura final, módulos, migraciones, validaciones | Cumplir regla 19 | Verificación manual |
| 2 | Validar pipeline post-sorteo con idempotencia | `scripts/backfill-quiniela-oficial.ts` | Medio | Asegurar reintentos seguros, circuit breaker, sin fallbacks aleatorios | Evitar data corruption | `npm test` |
| 3 | Verificar baselines y comparación contra azar | `scripts/stat-randomness.ts` | Bajo | Asegurar que simulaciones solo en scripts de auditoría, nunca en producción | Integridad estadística | `npm test` |
| 4 | Calibración de scores vs probabilidades | `components/CalibrationBanner.tsx` | Bajo | Mostrar score estadístico, explicar limitaciones, no convertir a probabilidad | UX transparente | Manual |
| 5 | Documentar reglas Poceada Federal combinatoria sin reposición | `scripts/poceada_federal_schema_audit.sql` | Bajo | Documentar reglas verificadas, probabilidades teóricas, riesgos | Auditoría reproducible | Manual |
| 6 | Mejorar mensaje de "evidencia mixta" en UI | `app/poceada/page.tsx` | Bajo | Disclaimer honesto, sin promesas de ganancia, último sorteo real | Cumplir regla 1 | Manual |

### Próximos Pasos en la Fase B
- Priorizar los items por impacto y riesgo
- Estimar tiempo de implementación
- Definir dependencias entre cambios
- Preparar migraciones SQL si son necesarias

## FASE C — LIMPIEZA SEGURA (COMPLETADA ✅)

### Módulos Eliminados
- ✅ Poceada Ciudad — removed from navigation, APIs, scripts
- ✅ Brinco — removed via migration `20261128120000_remove_poceada_brinco.sql`
- ✅ Referencias en `app/predictions/page.tsx` — nav-poceada link removed
- ✅ `scripts/debug-mis-predicciones.mjs` — deleted

### Dependencias Verificadas
- ✅ Quiniela de la Ciudad (Ex Nacional) — intacto, sin afectar
- ✅ Redoblonas — intacto, sin afectar
- ✅ Poceada Federal — intacto, sin afectar
- ✅ Datos históricos compartidos — preservados

## FASE D — PIPELINE POST-SORTEO E INTEGRIDAD DE DATOS (QUASI COMPLETADO ⚠️)

### Estado Actual
- ✅ Cron-job.org jobs configurados con horarios exactos por turno
- ✅ Desfase de 5 minutos para Poceada Federal (`http://apps.loteriasantafe.gov.ar:8078`)
- ✅ Cortocircuito por idempotencia (Early Exit) — si ya existe sorteo completo, responder 200 OK
- ✅ URL_BASE fix a espejo HTTP `:8078` (timeout resuelto para Python pipeline)
- ⚠️ Falta: validación exhaustiva de extracto completo (20 posiciones Quiniela; todos números Poceada)
- ⚠️ Falta: encadenamiento automático entre confirmación de nuevo sorteo y actualización de predicciones persistidas

### Mejoras Necesarias
1. Agregar validación de extracto completo antes de persistir
2. Implementar encadenamiento automático: nuevo sorteo → recálculo motores → guardar predicciones
3. Agregar detección de anomalous y alertas de auditoría
4. Implementar circuit breaker ante fuentes inconsistentes

## FASE E — VALIDACIÓN MATEMÁTICA Y ESTADÍSTICA (POR INICIAR)

### Backtesting Walk-Forward Verificado ✅
- 100 evaluaciones: 80 train + 20 holdout
- Train: +0.1765 IC [+0.022,+0.331] p=0.0335
- Holdout: −0.0600 IC [−0.290,+0.170] p=0.64, lift 0.99
- Veredicto: `evidencia mixta` — honesto, sin promesas

### Pendientes
1. Validar baselines contra azar para los 3 módulos (Quiniela, Redoblonas, Poceada Federal)
2. Verificar intervalos de confianza del 95% para todos los modelos
3. Aplicar corrección Holm-Bonferroni para hipótesis confirmatorias
4. Verificar tamaño mínimo de muestra (referencia: 200 sorteos fuera de muestra)
5. Calibración: Brier Score, Log Loss, diagramas de confiabilidad por turnos

## FASE F — MEJORAS JUSTIFICADAS (POR INICIAR)

### Mejoras Evidence-Based
1. **Solo implementar si mejora la métrica establecida:**
   - Nuevo selector de candidatos con validación de Top-5/Top-8/Top-10
   - Solo si supera holdout current baseline
   - Con semilla reproducible y reporte de lift

2. **Calibración mejorada:**
   - Solo si reduce Brier Score en validación fuera de muestra
   - No alterar matemática entre Free/Premium (regla 12)
   - Mostrar score sin convertir a probabilidad

3. **UI improvements:**
   - Solo si mejoran métricas de usabilidad sin introducir azar
   - Mantener disclaimer "evidencia mixta" visible
   - Fechas y turnos claros, último sorteo real

## FASE G — TESTS AUTOMATIZADOS Y CONTROL DE CALIDAD (EN PROGRESS)

### Tests Existentes ✅ (253 passing)
- `quiniela-timeline.test.ts` — timeline de sorteos
- `quiniela-time.test.ts` — medición de tiempo
- `redoblonas-coocurrencia.test.ts` — coocurrencia Redoblonas
- `redoblonas-plan5.test.ts` — plan 5 Redoblonas
- `poceada.test.ts` — validaciones Poceada Federal
- `probabilidades.test.ts` — cálculos de probabilidad
- `backtest-metrics.test.ts` — métricas de backtesting
- `api-predictions-frescura.test.ts` — freshness API predictions
- `api-aciertos.test.ts` — validación de aciertos
- `cross-turno.test.ts` — validación cross-turno
- `cron-freshness.test.ts` — freshness de cron
- `batch-upsert.test.ts` — pruebas de batch upsert
- `ev.test.ts` — validación EV
- `json-response.test.ts` — respuestas JSON
- `heat-penalty.test.ts` — penalización heat
- `precompute-blend.test.ts` — precomputación blend

### Cobertura Requerida Pendiente
1. Tests de integridad de datos post-sorteo
2. Tests de circuit breaker / idempotencia
3. Tests de validación de extracto completo
4. Tests de calibración y diagramas de confiabilidad
5. Tests de comparación contra baseline azar
6. Tests de seguridad RLS en endpoints

## FASE H — INFORME FINAL OBLIGATORIO (POR COMPLETAR)

### Requerido: `docs/OMEGA_V3_FINAL_REPORT.md`

#### Secciones Necesarias
1. **Estado del Proyecto**
   - Arquitectura final
   - Módulos activos (Quiniela, Redoblonas, Poceada Federal)
   - Módulos eliminados (Poceada Ciudad, Brinco)

2. **Flujo de Actualización Automática Post-Sorteo**
   - Configuración exacta de cron-job.org
   - Horarios de disparo por turno
   - Desfase Poceada Federal (5 minutos)
   - Cortocircuito idempotencia
   - Recálculo encadenado

3. **Motores Realmente Utilizados**
   - Fórmulas verificadas por módulo
   - Limitaciones documentadas
   - Veredictos estadísticos

4. **Cambios Realizados**
   - Clasificar cada cambio: CORREGIDO / IMPLEMENTADO / VALIDADO / SIN VENTAJA / EVIDENCIA MIXTA / DATOS INSUFICIENTES / PENDIENTE / NO IMPLEMENTAR
   - Archivos modificados con motivo

5. **Validaciones**
   - Tests ejecutados: 253 passing
   - Build: OK
   - Lint: 0 errors
   - Typecheck: 0 errors
   - Backtesting: walk-forward 100 eval
   - Veredictos estadísticos: evidencia mixta

6. **Infraestructura**
   - Recursos utilizados: Supabase Free, Cloudflare/Vercel, GitHub, cron-job.org
   - Riesgos de consumo: dentro de cuotas gratuitas
   - Compatibilidad: confirmada

7. **Despliegue**
   - Comandos locales exactos
   - Migraciones pendientes (si existe)
   - Variables necesarias (sin secretos)
   - Pasos para revisar cambios
   - Pasos para desplegar manualmente (NO ejecutar automáticamente)

---

## EJECUCIÓN PROGRAMADA

### Semana 1: Fases B + D
- [ ] Generar plan detallado con tiempos
- [ ] Mejorar validación pipeline post-sorteo
- [ ] Agregar circuit breaker a scrapers
- [ ] Documentar reglas Poceada Federal

### Semana 2: Fases E + G
- [ ] Validar baselines contra azar para los 3 módulos
- [ ] Mejorar cobertura de tests
- [ ] Agregar tests de integridad de datos
- [ ] Implementar calibración mejorada

### Semana 3: Fase F + H
- [ ] Implementar mejoras evidence-based
- [ ] Generar `docs/OMEGA_V3_FINAL_REPORT.md`
- [ ] Revisión final de cumplimiento 20 reglas
- [ ] Deploy a producción con validación final

### Semana 4: Validación Final y Deploy
- [ ] Ejecutar todos quality gates
- [ ] Revisión manual de cambios
- [ ] Deploy production
- [ ] Monitoreo post-deploy

---

**Objetivo Final:** Proyecto al 100% cumplimiento 20 reglas, maximum improvement within costo $0 constraints, deploy production con informe final documentado.

**Restricciones:**
- Sin servicios pagos
- Sin APIs de IA pagas
- Sin microservicios externos innecesarios
- Sin infraestructura que requiera facturación
- Sin dependencias pesadas sin justificación
- Sin cálculos estadísticos intensos durante solicitud HTTP usuario
- Sin procesos que puedan agotar cuotas gratuitas

¿Desea que proceda con la ejecución semanal planificada empezando por la Semana 1?