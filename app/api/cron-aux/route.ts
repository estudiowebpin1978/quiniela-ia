/**
 * Cron auxiliar: tareas pesadas acopladas con gate de frecuencia propio.
 * Ejecuta vencimientos Premium (cron-premium-expiry) y el sweep de
 * verificaciones atrasadas (verify-catchup). NO ejecuta precompute,
 * ML training ni walk-forward (viven en cron-precompute / cron-run).
 *
 * Aisladas en su propia invocación para no competir por el presupuesto de CPU
 * (10 ms) ni de subrequests (50) del cron de verificación (/api/cron-verify).
 */
import { NextRequest, NextResponse } from "next/server"
import { validateCronAuth, unauthorizedResponse, logCronExecution } from "@/lib/cron/auth"
import { ejecutarTareasAuxiliares } from "@/lib/cron/tareas-auxiliares"
import logger from "@/lib/logger"

export const maxDuration = 300

export async function GET(req: NextRequest) {
  const authResult = await validateCronAuth(req)
  if (!authResult.authorized) return unauthorizedResponse()

  const t0 = Date.now()
  try {
    const informe = await ejecutarTareasAuxiliares()
    // `informe.errores` es string[] y logCronExecution sólo detecta fallos
    // numéricos/booleanos: se pasa además el conteo (errores) y el detalle
    // (slice) para que el registro en cron_logs refleje el fallo real.
    logCronExecution("cron-aux", {
      origen: "cron-aux",
      ...informe,
      ok: informe.errores.length === 0,
      errores: informe.errores.length,
      detalle: informe.errores.slice(0, 5),
    }, t0)
    return NextResponse.json({
      ok: informe.errores.length === 0,
      ...informe,
      durationMs: Date.now() - t0,
    })
  } catch (e) {
    logger.warn("[cron-aux] falló", { error: String(e) })
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 })
  }
}
