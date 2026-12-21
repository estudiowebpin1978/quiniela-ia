/**
 * Historical backfill endpoint — recupera sorteos faltantes del histórico.
 *
 * Usa numerosenvivo.com.ar como fuente primaria (soporta ?fecha=YYYY-MM-DD).
 * USA: /api/cron-backfill?from=2025-07-10&to=2026-02-15
 * USA: /api/cron-backfill?days=30 (últimos 30 días)
 *
 * Borrar sorteos antiguos se maneja en cron-scrape después de cada guardado.
 */

import { NextRequest, NextResponse } from "next/server"
import { esDiaSinSorteo, esTurnoSinSorteo } from "@/lib/feriados"
import { TURNOS, GAME_ID, TurnoType } from "@/lib/scrapers/types"
import { parseNumerosEnvivo, parseNacionalQuiniela } from "@/lib/scrapers/parsers"
import { validateCronAuth, unauthorizedResponse, logCronExecution } from "@/lib/cron/auth"
import { getSupabaseAdmin } from "@/lib/supabase-client"
import logger from "@/lib/logger"

export const maxDuration = 300

const BATCH_DELAY_MS = 1500

// Presupuesto global de tiempo por invocación: con sleeps de 1500 ms/fecha y
// 800 ms/turno, un rango largo (hasta 365 días) se comía decenas de minutos y
// cientos de subrequests, excediendo los límites de Workers. Al agotarse, el
// bucle corta con partial=true y el resto se cubre con invocaciones siguientes.
const TIME_BUDGET_MS = 45_000

function fechaArgentina(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400_000)
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d)
}

function dateRange(from: string, to: string): string[] {
  const dates: string[] = []
  const current = new Date(from + "T12:00:00Z")
  const end = new Date(to + "T12:00:00Z")
  while (current <= end) {
    dates.push(current.toISOString().slice(0, 10))
    current.setUTCDate(current.getUTCDate() + 1)
  }
  return dates
}

function fechaUrl(fechaISO: string): string {
  const [yyyy, mm, dd] = fechaISO.split("-")
  return `${dd}-${mm}-${yyyy.slice(-2)}`
}

async function tieneDraw(fechaISO: string, turno: string): Promise<boolean> {
  try {
    const supabase = getSupabaseAdmin()
    const { data } = await supabase
      .from("draws")
      .select("id")
      .eq("date", fechaISO)
      .eq("turno", turno)
      .limit(1)
    return Array.isArray(data) && data.length > 0
  } catch { return false }
}

async function scrapeDate(fechaISO: string, deadline = Infinity): Promise<{ saved: number; errors: number; details: string[]; partial: boolean }> {
  const supabase = getSupabaseAdmin()
  const [yyyy, mm, dd] = fechaISO.split("-")
  const fUrl = `${dd}-${mm}-${yyyy.slice(-2)}`
  const diaSemana = new Date(`${fechaISO}T12:00:00Z`).getDay()

  if (esDiaSinSorteo(fechaISO, diaSemana)) {
    return { saved: 0, errors: 0, details: ["skip: feriado/domingo"], partial: false }
  }

  let saved = 0
  let errors = 0
  const details: string[] = []

  for (const turno of TURNOS) {
    // Presupuesto global: no arrancar un turno nuevo si ya se agotó
    if (Date.now() >= deadline) {
      details.push("partial: presupuesto de tiempo agotado")
      return { saved, errors, details, partial: true }
    }

    if (await tieneDraw(fechaISO, turno)) {
      details.push(`${turno}: exists`)
      continue
    }

    // Feriado parcial (24/12, 31/12): Matutina/Vespertina no existen oficial
    if (esTurnoSinSorteo(fechaISO, turno)) {
      details.push(`${turno}: suspendido (feriado parcial)`)
      continue
    }

    // Try numerosenvivo.com.ar first
    let result = await parseNumerosEnvivo(fechaISO, fUrl, turno as TurnoType)

    // Fallback: nacionalquiniela.com
    if (!result || result.numbers.length < 20) {
      result = await parseNacionalQuiniela(fechaISO, fUrl, turno as TurnoType)
    }

    if (!result || result.numbers.length !== 20) {
      details.push(`${turno}: no data`)
      errors++
      continue
    }

    const { error } = await supabase.rpc("upsert_draw" as never, {
      p_date: fechaISO,
      p_turno: turno,
      p_numbers: result.numbers,
      p_source: result.source,
      // Quiniela de la Ciudad: todos los turnos comparten el game_id Nacional.
      p_game_id: GAME_ID,
      p_jurisdiccion: "CABA",
    } as never)

    if (error) {
      details.push(`${turno}: save error - ${error.message}`)
      errors++
    } else {
      details.push(`${turno}: saved (${result.source})`)
      saved++
    }

    // Rate limit between turnos
    await new Promise(r => setTimeout(r, 800))
  }

  return { saved, errors, details, partial: false }
}

export async function GET(req: NextRequest) {
  const t0 = Date.now()
  const authResult = await validateCronAuth(req)
  if (!authResult.authorized) return unauthorizedResponse()

  const deadline = t0 + TIME_BUDGET_MS

  const fromParam = req.nextUrl.searchParams.get("from")
  const toParam = req.nextUrl.searchParams.get("to")
  const daysParam = req.nextUrl.searchParams.get("days")
  const dryRun = req.nextUrl.searchParams.get("dry") === "1"

  let fromDate: string
  let toDate: string

  if (fromParam && toParam && /^\d{4}-\d{2}-\d{2}$/.test(fromParam) && /^\d{4}-\d{2}-\d{2}$/.test(toParam)) {
    fromDate = fromParam
    toDate = toParam
  } else if (daysParam) {
    // Clamp a 60 días por invocación: con los rate limits por fecha/turno,
    // rangos mayores exceden el presupuesto de tiempo y los subrequests de
    // Workers; un año completo se cubre con invocaciones sucesivas.
    const days = Math.min(parseInt(daysParam) || 30, 60)
    const end = new Date()
    const start = new Date()
    start.setDate(start.getDate() - days)
    fromDate = start.toISOString().slice(0, 10)
    toDate = end.toISOString().slice(0, 10)
  } else {
    // Default: find gaps in existing data and backfill
    const supabase = getSupabaseAdmin()
    const { data: allDraws } = await supabase
      .from("draws")
      .select("date")
      .order("date", { ascending: true })
      .limit(5000)

    if (!Array.isArray(allDraws) || allDraws.length === 0) {
      return NextResponse.json({ ok: true, message: "No existing draws found. Use from/to params." })
    }

    const existingDates = new Set(allDraws.map((d: { date: string }) => d.date))
    const gaps: string[] = []

    // Find first and last dates
    const sortedDates = [...existingDates].sort()
    const firstDate = sortedDates[0]
    const lastDate = sortedDates[sortedDates.length - 1]

    // Scan for gaps (missing weekdays)
    const allDates = dateRange(firstDate, lastDate)
    for (const d of allDates) {
      if (!existingDates.has(d)) {
        const ds = new Date(d + "T12:00:00Z").getDay()
        if (ds !== 0 && !esDiaSinSorteo(d, ds)) {
          gaps.push(d)
        }
      }
    }

    if (gaps.length === 0) {
      return NextResponse.json({ ok: true, message: "No gaps found", totalDraws: allDraws.length })
    }

    fromDate = gaps[0]
    toDate = gaps[gaps.length - 1]
    logger.info("cron-backfill: auto-detected gaps", { count: gaps.length, from: fromDate, to: toDate })
  }

  // P0 auditoría 2026-10-05 — fuentes secundarias SOLO para fechas pasadas:
  // el día de hoy (y cualquier fecha futura) corresponde exclusivamente a las
  // fuentes oficiales LOTBA vía cron-scrape. Así un ?to= futuro o el modo
  // days=30 (que calcula hasta hoy) nunca escribe datos de hoy desde
  // numerosenvivo/nacionalquiniela.
  const maxDateSecundarias = fechaArgentina(-1)
  let rangeNote: string | null = null
  if (toDate > maxDateSecundarias) {
    rangeNote = `to=${toDate} limitado a ${maxDateSecundarias} (fuentes secundarias solo cubren fechas pasadas)`
    logger.info("cron-backfill: range clamped to past dates", { note: rangeNote })
    toDate = maxDateSecundarias
  }
  if (fromDate > toDate) {
    return NextResponse.json({
      ok: true,
      message: "Rango vacío tras limitar a fechas pasadas (usa ?to= con fecha anterior a hoy)",
      from: fromDate, maxDate: maxDateSecundarias,
    })
  }

  if (dryRun) {
    const dates = dateRange(fromDate, toDate)
    const skipCount = dates.filter(d => {
      const ds = new Date(d + "T12:00:00Z").getDay()
      return ds === 0 || esDiaSinSorteo(d, ds)
    }).length
    return NextResponse.json({
      ok: true, dryRun: true,
      from: fromDate, to: toDate,
      totalDays: dates.length,
      businessDays: dates.length - skipCount,
      skipDays: skipCount,
    })
  }

  const dates = dateRange(fromDate, toDate)
  let totalSaved = 0
  let totalErrors = 0
  let datesProcessed = 0
  let partial = false
  const results: Array<{ date: string; saved: number; errors: number }> = []

  logger.info("cron-backfill: starting", { from: fromDate, to: toDate, totalDates: dates.length })

  for (const date of dates) {
    // Presupuesto global: si se agota, cortamos acá (flag partial) y el resto
    // se procesa en la próxima invocación.
    if (Date.now() >= deadline) {
      partial = true
      logger.info("cron-backfill: time budget exhausted", { datesProcessed, elapsed: Date.now() - t0 })
      break
    }

    const ds = new Date(date + "T12:00:00Z").getDay()
    if (ds === 0 || esDiaSinSorteo(date, ds)) {
      continue
    }

    const result = await scrapeDate(date, deadline)
    totalSaved += result.saved
    totalErrors += result.errors
    datesProcessed++

    if (result.saved > 0) {
      results.push({ date, saved: result.saved, errors: result.errors })
      logger.info("cron-backfill: date scraped", { date, saved: result.saved, errors: result.errors })
    }

    if (result.partial) {
      partial = true
      break
    }

    // Rate limit between dates
    await new Promise(r => setTimeout(r, BATCH_DELAY_MS))
  }

  logCronExecution("cron-backfill", {
    from: fromDate, to: toDate,
    datesProcessed, totalSaved, totalErrors,
    partial,
    ...(rangeNote ? { rangeNote } : {}),
  }, t0)

  return NextResponse.json({
    ok: totalErrors === 0,
    from: fromDate, to: toDate,
    ...(rangeNote ? { rangeNote } : {}),
    datesProcessed, totalSaved, totalErrors,
    partial,
    results: results.slice(0, 50),
  })
}
