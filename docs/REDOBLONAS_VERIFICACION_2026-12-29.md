# Redoblonas — veredicto honesto del backtest de selección de par (2026-12-29)

**Pregunta:** dentro del top-10 que el motor ya eligió, ¿la regla de elegir
cabeza + acompañante mejora sobre el azar? ¿Se puede optimizar?

**Herramienta:** `scripts/redoblonas-pair-backtest.ts` (usa
`lib/analisis/redoblonas-par.ts`; ambas son herramientas de análisis, NO
están cableadas a producción).

## Metodología

- **Fuente:** `walkforward_results` (replay antifuga persistido) para los
  folds; `draws` oficiales como historial previo de cada fold (sin fuga:
  sólo sorteos estrictamente anteriores a `test_date`).
- **Filtro de era:** sólo folds con `test_date >= 2026-01-23`
  (`ERA_REAL`). Los folds anteriores se generaron contra draws de prueba
  sintéticos (secuencias aritméticas `[3,13,23,…,93]`, hits 10/10) y son
  basura — ya filtrados también en `lib/ensemble/meta-ensemble.ts`,
  `app/api/health/route.ts` y `scripts/plan5-walkforward.ts`.
- **Muestra:** n = 2.945 folds con ≥60 sorteos previos (`MIN_HIST = 60`),
  para que todas las reglas estimen en vez de caer al mismo fallback.
- **Métrica:** AMBOS números del par presentes en el extracto oficial del
  fold (criterio interno mod-100 de la redoblona).
- **Controles:** placebos sembrados (deterministas) — par aleatorio dentro
  del mismo top-10 (p10) y par aleatorio de 00-99 (p100).

## Resultados (era real, n = 2.945)

| Regla | Acierto "ambos presentes" |
|---|---|
| A canónica (puesto 1 y 2 del top-10 — producción) | 2.95% |
| B calibrado (`seleccionarParRedoblona`, prior azar 250) | 3.26% |
| C marginales (mayor P(A)·P(B) estimada) | 3.16% |
| D placebo-10 (par aleatorio del MISMO top-10) | 3.32% |
| E placebo-100 (par aleatorio de 00-99) | 3.18% |
| **Azar exacto del criterio mod-100** | **3.1986%** |

- Los intervalos de confianza de A y B se solapan.
- Folds discordantes (A ≠ B): 161 — B gana 52.8% ≈ ruido (binomial).
- **Placebo-100 empírico (3.18%) = azar exacto medido (3.1986%)**: las
  reglas del motor corren exactamente a la par del azar.
- Correlación histórico→futuro de presencia en candidatos: **r = 0.0012**
  (quintiles de calor histórico 16-25% → presencia futura 17-20%): no hay
  persistencia de calores. Verificado por turno con
  `scripts/_diag-presencia.ts` (ya eliminado).

## Azar exacto: por qué 3.1986% y no 3.84%

La referencia histórica `(20·19)/(100·99) = 3.84%` asume un extracto de
20 números **distintos** de 00-99. En la base real `draws.numbers` guarda
códigos de 4 dígitos (p. ej. `8416`, `5126`) y el criterio del sistema es
mod-100 → colisiones frecuentes (5126 y 5026 → 26 en el mismo extracto):

- k distintos mod-100 media = 18.26 (hist 14..20; sólo 195/1.401 sorteos
  llegan a 20).
- P(ambos) = media[C(k,2)] / C(100,2) = **3.1986%** (n = 1.401 extractos
  oficiales, medido 2026-12-29).

La constante `AZAR_CONJUNTA` en `lib/analisis/redoblonas-coocurrencia.ts`
fue corregida a `0.031986` (y `AZAR_CONDICIONAL` a `0.1751`), con la
derivación documentada. Las copias en `redoblonas-plan5.ts` y
`components/RedoblonasPlan5.tsx` ahora importan la constante compartida.

## Veredicto

**Ninguna regla de selección del par supera al azar de forma
significativa.** Las diferencias observadas (2.95% - 3.32%) están dentro
del ruido de la muestra. **Se mantiene la regla canónica** (puesto 1 y 2
del top-10) en producción: es la más simple, reproduce exactamente lo que
el motor ya eligió y no hay evidencia de que otra regla sea mejor.

Esto describe aciertos internos del criterio "ambos presentes". **No mide
EV monetario** — LOTBA es pari-mutuel: el pozo se divide entre ganadores,
así que aun un acierto por encima del azar no garantiza ganancia. El
veredicto global del sistema sigue siendo: **sin ventaja significativa
sobre el azar**.

## Recomputar

```bash
SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/redoblonas-pair-backtest.ts
```
