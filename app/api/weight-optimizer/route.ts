/**
 * /api/weight-optimizer — Baseline de backtest por turno (solo lectura).
 *
 * POST /api/weight-optimizer
 * Body: { turno: "Primera", lookback_days: 90 }
 *
 * CORREGIDO 2026-12-19 (auditoría). Este endpoint decía hacer "grid search"
 * pero en realidad:
 *   - nunca re-evaluaba los pesos candidatos (`testedRate = baselineRate`),
 *     así que devolvía `improvement: 0` para todos los factores como si
 *     hubiera medido algo;
 *   - encima ESCRIBÍA en `engine_config` los `V6_DEFAULT_WEIGHTS`
 *     hardcodeados (como ningún candidato "mejoraba", se guardaban los
 *     defaults) → un solo POST pisaba los pesos reales aprendidos del turno.
 * Además `backtest_v6` no acepta pesos por parámetro, así que un grid search
 * real con este RPC exigiría mutar `engine_config` para probar (inseguro).
 *
 * Ahora el endpoint es honesto y de solo lectura: devuelve el baseline del
 * backtest y los pesos actuales guardados, y no escribe nada. El ajuste real
 * de pesos lo hace el pipeline semanal (`cron-learning` →
 * `lib/analisis/factor-feedback.ts`), que evalúa contra sorteos oficiales.
 * Requiere admin auth.
 */

import { NextRequest, NextResponse } from "next/server"
import { resolveUserTier } from "@/lib/auth/tier"
import { getSupabaseAdmin } from "@/lib/supabase-client"
import logger from "@/lib/logger"
import { isJsonRecord } from "@/lib/json-response"

export const maxDuration = 300

const V6_FACTORS = [
  "w_frequency", "w_markov", "w_hot", "w_cold", "w_gap",
  "w_cooccurrence", "w_positional", "w_pattern", "w_trend",
]

const VALID_TURNOS = ["Previa", "Primera", "Matutina", "Vespertina", "Nocturna"]

interface BacktestResult {
  top10_hit_rate?: number
  avg_hits?: number
  total_tests?: number
  error?: string
}

async function runBacktest(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  turno: string,
  startDate: string,
  endDate: string,
  engineVersion: string = "omega_v6",
): Promise<BacktestResult> {
  try {
    const rpcName = engineVersion === "omega_v6" ? "backtest_v6" : "backtest_walk_forward"
    const { data, error } = await supabase.rpc(rpcName as never, {
      p_turno: turno,
      p_start_date: startDate,
      p_end_date: endDate,
    } as never)

    if (error) return { error: error.message }
    if (data && Array.isArray(data) && data.length > 0) return data[0]
    return { error: "No data returned" }
  } catch (e) {
    return { error: String(e) }
  }
}

export async function POST(req: NextRequest) {
  const t0 = Date.now()

  try {
    // ── Auth ────────────────────────────────────────────────────
    const token = req.headers.get("authorization")?.replace("Bearer ", "") || ""
    if (!token) return NextResponse.json({ error: "No autorizado" }, { status: 401 })

    const tier = await resolveUserTier(token)
    if (tier.role !== "admin") {
      return NextResponse.json({ error: "Solo admin" }, { status: 403 })
    }

    // ── Parse body ──────────────────────────────────────────────
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
    }
    if (!isJsonRecord(body)) {
      return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
    }
    const engineVersion = typeof body.engine_version === "string" ? body.engine_version : "omega_v6"
    const turno = typeof body.turno === "string" && VALID_TURNOS.includes(body.turno)
      ? body.turno
      : "Primera"
    // lookback acotado: un valor sin tope (o negativo) generaba ventanas
    // absurdas y consultas largas a la RPC de backtest.
    const rawLookback = typeof body.lookback_days === "number" && Number.isFinite(body.lookback_days)
      ? Math.floor(body.lookback_days)
      : 90
    const lookbackDays = Math.min(365, Math.max(7, rawLookback))

    const endDate = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" })
    const startDateObj = new Date()
    startDateObj.setDate(startDateObj.getDate() - lookbackDays)
    const startDate = startDateObj.toISOString().split("T")[0]

    const supabase = getSupabaseAdmin()

    // ── Baseline (única corrida de RPC: sin grid search inventado) ──
    const baseline = await runBacktest(supabase, turno, startDate, endDate, engineVersion)
    const baselineRate = baseline.top10_hit_rate || 0

    // ── Pesos actuales guardados (solo lectura) ─────────────────
    const { data: cfgRows, error: cfgErr } = await supabase
      .from("engine_config" as never)
      .select(V6_FACTORS.join(", ") as never)
      .eq("engine_version" as never, engineVersion)
      .eq("turno" as never, turno)
      .limit(1)

    const stored = (!cfgErr && Array.isArray(cfgRows) && cfgRows[0])
      ? (cfgRows[0] as unknown as Record<string, unknown>)
      : null
    const currentWeights: Record<string, number> = {}
    for (const f of V6_FACTORS) {
      const v = stored ? Number(stored[f]) : NaN
      currentWeights[f] = Number.isFinite(v) ? v : 0
    }

    const elapsed = Date.now() - t0

    return NextResponse.json({
      ok: true,
      engine_version: engineVersion,
      turno,
      period: { start: startDate, end: endDate },
      baseline: {
        top10_hit_rate: baselineRate,
        avg_hits: baseline.avg_hits,
        total_tests: baseline.total_tests,
        error: baseline.error ?? null,
      },
      current_weights: currentWeights,
      weights_saved: false,
      note: "Solo lectura: no se probaron pesos candidatos ni se escribió engine_config. "
        + "El ajuste real de pesos lo hace el pipeline semanal (cron-learning → "
        + "lib/analisis/factor-feedback.ts) evaluando contra sorteos oficiales. "
        + "backtest_v6 no acepta pesos por parámetro, por lo que un grid search "
        + "requeriría mutar engine_config para probar (no se hace).",
      elapsed_ms: elapsed,
    })

  } catch (err) {
    logger.error("[weight-optimizer] ERROR:", { error: String(err) })
    // Sin `detail`: no se filtran internals al cliente.
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
