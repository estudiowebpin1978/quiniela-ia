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
    const task = (async () => {
      const path = CRON_PATHS[controller.cron]
      if (!path) throw new Error(`Unsupported cron schedule: ${controller.cron}`)
      if (!env.CRON_SECRET) throw new Error("CRON_SECRET is not configured for the scheduled Worker")
      if (!env.APP_URL) throw new Error("APP_URL is not configured for the scheduled Worker")

      const appUrl = new URL(env.APP_URL)
      if (appUrl.protocol !== "https:" || appUrl.pathname !== "/" || appUrl.search || appUrl.hash) {
        throw new Error("APP_URL must be an HTTPS origin")
      }

      const response = await fetch(
        new Request(new URL(path, appUrl), {
          headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
        }),
      )

      if (!response.ok) {
        throw new Error(`${path} returned HTTP ${response.status}`)
      }

      console.log(`Scheduled ${controller.cron} ${path} completed with HTTP ${response.status}`)
    })()

    ctx.waitUntil(task)
  },
}

export default worker

// Re-export de los Durable Objects del worker generado (requerido si la app
// usa la cola o el tag cache de OpenNext; ver https://opennext.js.org/cloudflare/caching).
// @ts-ignore `.open-next/worker.js` se genera en build time
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js"
