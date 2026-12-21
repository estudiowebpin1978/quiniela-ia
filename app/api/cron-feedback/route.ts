/**
 * Cron: Factor Weight Feedback Loop
 *
 * Runs after each draw (~15 min after scrape cron).
 * Evaluates V6 factor accuracy against the official draw and records it
 * in factor_weight_history (sección "Rendimiento por Factor" de /rendimiento).
 *
 * Called by Vercel Cron or cron-job.org.
 */

import { NextRequest, NextResponse } from "next/server"
import { evaluateV6Factors } from "@/lib/analisis/factor-evaluation"
import { adjustV7Weights } from "@/lib/analisis/v7-weights"
import { updateEnginePerformance } from "@/lib/ensemble/meta-ensemble"
import { validateCronAuth, unauthorizedResponse, logCronExecution } from "@/lib/cron/auth"
import { getSupabaseAdmin } from "@/lib/supabase-client"
import logger from "@/lib/logger"
import { jurisParaTurno } from "@/lib/procedencia"

export const maxDuration = 120

function fechaArgentina(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format()
}

function turnoActualArgentina(): string {
  const now = new Date()
  const argStr = now.toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" })
  const argDate = new Date(argStr)
  const h = argDate.getHours()
  const m = argDate.getMinutes()
  const totalMin = h * 60 + m

  if (totalMin >= 600 && totalMin < 705) return "Previa"
  if (totalMin >= 705 && totalMin < 870) return "Primera"
  if (totalMin >= 870 && totalMin < 1050) return "Matutina"
  if (totalMin >= 1050 && totalMin < 1230) return "Vespertina"
  return "Nocturna"
}

async function hasDrawForTurno(fecha: string, turno: string): Promise<boolean> {
  try {
    const supabase = getSupabaseAdmin()
    const { data } = await supabase
      .from("draws")
      .select("id")
      .eq("date", fecha)
      .ilike("turno", turno)
      .in("jurisdiccion", jurisParaTurno(turno))
      .limit(1)
    return Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

export async function GET(req: NextRequest) {
  const t0 = Date.now()

  const auth = await validateCronAuth(req)
  if (!auth.authorized) return unauthorizedResponse()

  const fecha = fechaArgentina()
  const turnoParam = req.nextUrl.searchParams.get("turno")
  const turno = turnoParam || turnoActualArgentina()

  if (!["Previa", "Primera", "Matutina", "Vespertina", "Nocturna"].includes(turno)) {
    return NextResponse.json({ error: `Turno inválido: ${turno}` }, { status: 400 })
  }

  // Check if draw exists for this turno
  const hasDraw = await hasDrawForTurno(fecha, turno)
  if (!hasDraw) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: `No hay sorteo para ${turno} en ${fecha}`,
      elapsed_ms: Date.now() - t0,
    })
  }

  // Evaluar efectividad de los factores V6 vs el sorteo oficial.
  // Sin try/catch, un throw aquí respondía 500 sin dejar fila en cron_logs.
  // Ahora el ok es siempre honesto: calculado a partir del resultado real.
  let result: Awaited<ReturnType<typeof evaluateV6Factors>> | null = null
  try {
    result = await evaluateV6Factors(turno, fecha)
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    logger.error("[cron-feedback] evaluateV6Factors falló", { error, turno, fecha })
    logCronExecution("cron-feedback", { ok: false, turno, fecha, error }, t0)
    return NextResponse.json({ ok: false, error: "Error al evaluar los factores" }, { status: 500 })
  }

  // Also adjust V7 adaptive weights
  let v7Result = null
  try {
    const supabase = getSupabaseAdmin()

    // Get today's engine predictions for this turno
    const { data: predData } = await supabase
      .from("engine_predictions")
      .select("pred_2c, scores_2c")
      .eq("turno", turno)
      .eq("prediction_date", fecha)
      .eq("engine_version", "omega_v6_v7_hybrid")
      .limit(1)
      .single()

    // Get actual draw numbers
    const { data: drawData } = await supabase
      .from("draws")
      .select("numbers")
      .eq("turno", turno)
      .eq("date", fecha)
      .in("jurisdiccion", jurisParaTurno(turno))
      .limit(1)
      .single()

    if (predData && drawData) {
      const actualNums = (drawData.numbers as number[]).map(n => n % 100)

      // Reconstruct predictions with factor breakdown from scores_2c
      const scoresData = predData.scores_2c as Array<{ n: number; score: number; rank: number }>
      const predictedTop10 = (predData.pred_2c as number[]).slice(0, 10).map((num, i) => ({
        numero: num < 10 ? `0${num}` : `${num}`,
        factors: {
          survival: scoresData?.[i]?.score || 0,
          correlation: 0, spacing: 0, frequency: 0, recency: 0,
          markov: 0, cycles: 0, temporal: 0, debt: 0, bayesian: 0,
        },
      }))

      v7Result = await adjustV7Weights(turno, predictedTop10, actualNums)
    }
  } catch (e) {
    logger.warn("[cron-feedback] V7 weight adjustment failed", { error: String(e) })
  }

  // Recalcular win_rate de motores para el meta-ensemble
  try {
    await updateEnginePerformance()
  } catch (e) {
    logger.warn("[cron-feedback] engine_performance update failed", { error: String(e) })
  }

  // ok honesto: si no hay resultado de evaluación, registramos y retornamos ok:false
  if (!result) {
    logCronExecution("cron-feedback", { ok: false, turno, fecha, reason: "No se pudo evaluar (sin datos de predicción o cache)" }, t0)
    return NextResponse.json({
      ok: false,
      skipped: true,
      reason: "No se pudo evaluar (sin datos de predicción o cache)",
      elapsed_ms: Date.now() - t0,
    })
  }

  logCronExecution("cron-feedback", {
    turno,
    fecha,
    evaluated: true,
    hitRate: result?.hitRate,
  }, t0)

  return NextResponse.json({
    ok: true,
    turno: result.turno,
    fecha: result.fecha,
    hitRate: Math.round(result.hitRate * 100),
    // Ratios 0.1–2.0 ×100 (100 = neutral)
    factorAccuracies: Object.fromEntries(
      Object.entries(result.factorAccuracies).map(([k, v]) => [k, Math.round(v * 100)])
    ),
    samples: result.samples,
    v7_adjusted: !!v7Result,
    v7_hitRate: v7Result ? Math.round(v7Result.hitRate * 100) : null,
    elapsed_ms: Date.now() - t0,
  })
}
