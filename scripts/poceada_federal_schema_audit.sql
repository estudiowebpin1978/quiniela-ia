-- ============================================================================
-- 7. FUNCIONES AUXILIARES PARA MOTORES DE PREDICCIÓN
-- ============================================================================
-- Cuántos sorteos válidos hay disponibles para un juego/turno dado
CREATE OR REPLACE FUNCTION public.count_valid_draws(
  p_game public.lottery_game,
  p_draw_time public.lottery_draw_time,
  p_cutoff_date date DEFAULT null
)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
SELECT count(*)
FROM public.draw_extracts
WHERE game = p_game
  AND draw_time = p_draw_time
  AND is_complete = true
  AND is_anomalous = false
  AND draw_date <= COALESCE(p_cutoff_date, (CURRENT_DATE + INTERVAL '1 day')::date);
$$;

-- Fecha del último sorteo válido para un juego/turno
CREATE OR REPLACE FUNCTION public.latest_valid_draw_date(
  p_game public.lottery_game,
  p_draw_time public.lottery_draw_time
)
RETURNS date
LANGUAGE sql
IMMUTABLE
AS $$
SELECT draw_date
FROM public.draw_extracts
WHERE game = p_game
  AND draw_time = p_draw_time
  AND is_complete = true
  AND is_anomalous = false
ORDER BY draw_date DESC
LIMIT 1;
$$;

-- Verifica si hay suficientes sorteos para un backtest mínimo (ej. 100)
CREATE OR REPLACE FUNCTION public.enough_draws_for_backtest(
  p_game public.lottery_game,
  p_draw_time public.lottery_draw_time,
  p_min_count integer DEFAULT 100
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
SELECT count(*) >= p_min_count
FROM public.draw_extracts
WHERE game = p_game
  AND draw_time = p_draw_time
  AND is_complete = true
  AND is_anomalous = false;
$$;

-- ============================================================================
-- 8. POLÍTICAS RLS REFORZADAS PARA MÓDULO POCEADA FEDERAL
-- ============================================================================
-- La tabla predicciones_generadas usa RLS por defecto (sin políticas = service_role solo)
-- Pero para el módulo standalone, añadimos políticas claras:

-- Lectura de predicciones generadas: solo rows evaluadas o con veredicto conocido
DROP POLICY IF EXISTS "service_role full access predicciones" ON public.predicciones_generadas;
CREATE POLICY "service_role full access predicciones"
  ON public.predicciones_generadas
  FOR ALL
  TO service_role
  USING (true);

-- Vista para lectores anon/authenticated: solo predicciones del objetivo actual + datos básicos
DROP VIEW IF EXISTS public.vw_predicciones_lectura;
CREATE VIEW public.vw_predicciones_lectura AS
SELECT sorteo_objetivo, ranking, combinacion, score, aciertos, evaluado, created_at
FROM public.predicciones_generadas
WHERE evaluado = true AND aciertos IS NOT NULL;

-- ============================================================================
-- 9. MIGRACIÓN DEL MÓDULO POCEADA FEDERAL DESDE EL SCRIPT ANTERIOR
-- ============================================================================
-- Los datos existentes en predicciones_generadas y sorteos ya no se pierden:
-- - La tabla predicciones_generadas mantiene su esquema original (sorteo_objetivo, ranking, etc.)
-- - La tabla sorteos mantiene sus 154 registros del backfill (5658-5811)
-- - Nuevas tablas draw_extracts, ingestion_runs, precomputed_predictions se añaden limpias
-- - Sin datos históricos borrados, solo añadidos

-- ============================================================================
-- 10. RESUMEN DE INDICES PARA RENDIMIENTO
-- ============================================================================
-- Queries cron: "últimos extractos válidos por juego/turno"
-- Queries de ingesta: "últimos runs por fecha/juego"
-- Queries de predicción: "último precomputed por game/draw_time/module"

-- Índices ya creados arriba:
-- - idx_draw_extracts_lookup_valid (WHERE is_complete=true AND is_anomalous=false)
-- - idx_draw_extracts_anomalies (WHERE is_anomalous=true OR is_complete=false)
-- - idx_ingestion_runs_target_date
-- - idx_ingestion_runs_status
-- - idx_precomputed_predictions_lookup
-- - idx_precomputed_predictions_lookup (game, draw_time, module_type, computed_at DESC)

-- Índice adicional recomendado para validaciones frecuentes:
CREATE INDEX IF NOT EXISTS idx_draw_extracts_game_time_date
  ON public.draw_extracts (game, draw_time, draw_date ASC)
  WHERE is_complete = true AND is_anomalous = false;

-- ============================================================================
-- 11. DOCUMENTACIÓN INTERNA PARA EL EQUIPO (COMENTARIOS SQL)
-- ============================================================================
-- NOTAS DE DISEÑO:
-- - Todos los tipos ENUM son extensibles: si se agrega 'brinco' u otro juego, se añade al TYPE
-- - La función validate_draw_extract_numbers es la fuente de verdad para el CHECK constraint
--   - Quiniela: exactamente 20 números, formato 0000-9999, sin repetir en un mismo extracto (aunque Quiniela permite repetición)
--   - Poceada: números 1-2 dígitos, sin repetir (sorteo sin reposición)
-- - ingestion_status enum cubre todo el ciclo: already_synced → in_progress → completed/error
-- - precomputed_predictions usa payload jsonb para ser flexible: rankings, scores, veredicto, limitaciones, fecha de corte
-- - RLS: solo `service_role` puede escribir; `anon`/`authenticated` leen vistas/checks seguros
-- - `based_on_extract_id` en precomputed_predictions asegura trazabilidad completa: si el extracto
   de origen se marca anómalo, la predicción puede ser invalidada en el frontend

-- ============================================================================
-- FIN DEL SCRIPT DE AUDITORÍA Y MIGRACIÓN POCEADA FEDERAL
-- ============================================================================