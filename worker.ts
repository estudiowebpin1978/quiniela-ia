/**
 * Worker personalizado para Cloudflare (patrón oficial de OpenNext):
 * reutiliza el handler `fetch` generado por `opennextjs-cloudflare build`
 * y añade el manejador `scheduled` con los 4 cron jobs del proyecto.
 *
 * Sin este archivo, desplegar con OpenNext eliminaría los 4 crons remotos
 * (ver `triggers.crons` en wrangler.jsonc) y la app dejaría de verificar
 * resultados, scrapear fuentes oficiales y precomputar pronósticos.
 *
 * Ver: https://opennext.js.org/cloudflare/howtos/custom-worker
 */

// @ts-ignore `.open-next/worker.js` se genera en build time
import openNextWorker from "./.open-next/worker.js"

const VERIFY_CRON = "*/5 * * * *"
const SCRAPE_CRON = "*/15 * * * *"
const PRECOMPUTE_CRON = "7 * * * *"
const AUX_CRON = "20 4 * * *"

interface ScheduledController {
  cron: string
}

interface WorkerEnvironment {
  CRON_SECRET?: string
  APP_URL?: string
  NEXT_PUBLIC_BASE_URL?: string
}

interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void
}

const CRON_PATHS: Record<string, string> = {
  [VERIFY_CRON]: "/api/cron-verify-predictions",
  [SCRAPE_CRON]: "/api/cron-scrape",
  [PRECOMPUTE_CRON]: "/api/cron-precompute",
  [AUX_CRON]: "/api/cron-aux",
}

const worker = {
  fetch: openNextWorker.fetch,

  scheduled(controller: ScheduledController, env: WorkerEnvironment, ctx: WorkerContext) {
    // Observabilidad: cualquier throw de acá abajo queda SÓLO en los logs de
    // Workers (nunca llega a la ruta → sin fila en cron_logs). Se loguea antes
    // de cada throw para poder diagnosticar un cron "muerto" sin `wrangler tail`.
    console.log(`[cron] scheduled disparado: "${controller.cron}"`)
    const task = (async () => {
      const path = CRON_PATHS[controller.cron]
      if (!path) {
        console.error(`[cron] schedule sin mapeo: "${controller.cron}"`)
        throw new Error(`Unsupported cron schedule: ${controller.cron}`)
      }
      if (!env.CRON_SECRET) {
        console.error(`[cron] CRON_SECRET ausente en el entorno del Worker (${path})`)
        throw new Error("CRON_SECRET is not configured for the scheduled Worker")
      }

      // ORIGEN: APP_URL es una var runtime que vivía sólo en el dashboard.
      // `wrangler deploy` borra las vars no declaradas en wrangler.jsonc, y
      // con ella scheduled() empezó a lanzar → los 4 crons dejaron de
      // ejecutarse en silencio (verificado 2026-12-19: scrape_runs sin filas
      // desde el 16/12 y sorteos del día sin cargar). Ahora se declara en
      // wrangler.jsonc y, si aun así falta, se cae al origen público ya
      // declarado (NEXT_PUBLIC_BASE_URL, mismo valor) antes de rendirse.
      const origen = env.APP_URL || env.NEXT_PUBLIC_BASE_URL
      if (!origen) {
        console.error(`[cron] APP_URL/NEXT_PUBLIC_BASE_URL ausente (${path})`)
        throw new Error("APP_URL/NEXT_PUBLIC_BASE_URL is not configured for the scheduled Worker")
      }

      const appUrl = new URL(origen)
      if (appUrl.protocol !== "https:" || appUrl.pathname !== "/" || appUrl.search || appUrl.hash) {
        console.error(`[cron] APP_URL inválida: "${origen}" (${path})`)
        throw new Error("APP_URL must be an HTTPS origin")
      }

      const response = await fetch(
        new Request(new URL(path, appUrl), {
          headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
        }),
      )

      if (!response.ok) {
        console.error(`[cron] ${path} respondió HTTP ${response.status}`)
        throw new Error(`${path} returned HTTP ${response.status}`)
      }

      console.log(`Scheduled ${controller.cron} ${path} completed with HTTP ${response.status}`)
    })().catch((e) => {
      // Se loguea y NO se relanza: una promesa rechazada dentro de waitUntil
      // no es visible ni en Observability. El log es la única pista.
      console.error(`[cron] scheduled "${controller.cron}" falló: ${e instanceof Error ? e.message : String(e)}`)
    })

    ctx.waitUntil(task)
  },
}

export default worker

// Re-export de los Durable Objects del worker generado (requerido si la app
// usa la cola o el tag cache de OpenNext; ver https://opennext.js.org/cloudflare/caching).
// @ts-ignore `.open-next/worker.js` se genera en build time
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js"
