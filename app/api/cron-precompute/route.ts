/**
 * /api/cron-precompute
 *
 * Pre-computes predictions for all turnos and stores in predictions_cache.
 * Called by cron-job.org after each scrape, or manually, or by the aux ticker
 * (lib/cron/tareas-auxiliares.ts, gate 23 h) when no external trigger arrives.
 *
 * Flow:
 * 1. For each turno, run the full V6+V7+ML pipeline
 * 2. Store blended result in predictions_cache table
 * 3. Next GET /api/predictions reads from cache (< 200ms)
 *
 * El núcleo vive en lib/pipeline/precompute/lote-diario.ts (ejecutarLotePrecompute):
 * el route solo autentica, delega y devuelve el informe. La matemática/lógica
 * pura vive en lib/pipeline/precompute/ (blend, simulacion, persistencia,
 * omega-audit).
 */

import { NextRequest, NextResponse } from "next/server"
import { validateCronAuth, unauthorizedResponse, logCronExecution } from "@/lib/cron/auth"
import { ejecutarLotePrecompute } from "@/lib/pipeline/precompute/lote-diario"
import logger from "@/lib/logger"

export const maxDuration = 300

export async function GET(req: NextRequest) {
  const auth = await validateCronAuth(req)
  if (!auth.authorized) return unauthorizedResponse()

  const t0 = Date.now()
  const turnoFilter = req.nextUrl.searchParams.get("turno")
  if (!turnoFilter) {
    // Fan-out: cada turno se precompute en su propia invocación para no
    // exceder el límite de 50 subrequests / 10 ms de CPU de Workers Free.
    const cronKey = process.env.CRON_SECRET || ""
    const origin = req.nextUrl.origin
    const turnos = ["Previa", "Primera", "Matutina", "Vespertina", "Nocturna"]
    for (const t of turnos) {
      fetch(`${origin}/api/cron-precompute?turno=${encodeURIComponent(t)}`, {
        headers: { Authorization: `Bearer ${cronKey}` },
      }).catch((e) => logger.warn("[cron-precompute] fan-out no entregado (¿CRON_SECRET ausente o ruta caída?)", { turno: t, error: String(e) }))
    }
    // ok honesto: el fan-out siempre retorna true (fuego y olvido), pero registramos
    // si el CRON_SECRET está configurado para que el operador sepa si es probable
    // que el fan-out haya fallado en silencio por falta de secreto.
    logCronExecution("cron-precompute", {
      ok: true,
      fanOutCronSecretConfigured: !!cronKey,
      dispatched: turnos,
    }, t0)
    return NextResponse.json({ ok: true, dispatched: turnos })
  }

  const result = await ejecutarLotePrecompute(turnoFilter, "route")

  // ok honesto: delegado a la función, que devuelve ok verdadero solo si el lote
  // completó exitosamente (no fuego y olvido).
  logCronExecution("cron-precompute", { ok: result.ok, turno: turnoFilter }, t0)

  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
