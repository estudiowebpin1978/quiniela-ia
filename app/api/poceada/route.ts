/**
 * API: Poceada Federal (Santa Fe) — últimas predicciones.
 *
 * Lee las tablas del pipeline independiente `poceada-federal/` (esquema
 * `public`, RLS sin políticas → sólo service_role). La lógica de selección
 * del concurso vive en `@/lib/poceada` (pura, testeada con vitest).
 *
 * No inventa nada: si no hay filas, devuelve `objetivo: null` y la vista
 * muestra "sin predicciones".
 */

import { NextResponse } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-client"
import logger from "@/lib/logger"
import { seleccionarObjetivo, type PrediccionFila } from "@/lib/poceada"

export const dynamic = "force-dynamic"
export const maxDuration = 30

interface PoceadaResponse {
  ok: boolean
  objetivo: number | null
  predicciones: ReturnType<typeof seleccionarObjetivo>["predicciones"]
  generadoEn: string | null
  ultimoSorteo: {
    concurso: number
    fecha: string
    turno: string
    numeros: number[]
  } | null
  error?: string
}

/**
 * `getSupabaseAdmin()` LANZA si faltan las env de Supabase (no devuelve
 * null). Sin este guard la excepción escapa del handler y Workers responde
 * 500 con cuerpo vacío, imposible de diagnosticar desde el cliente.
 */
function getSupabaseAdminOrNull(): ReturnType<typeof getSupabaseAdmin> | null {
  try {
    return getSupabaseAdmin()
  } catch (e) {
    logger.error("poceada: cliente Supabase admin no disponible", {
      error: e instanceof Error ? e.message : String(e),
    })
    return null
  }
}

export async function GET() {
  const supabase = getSupabaseAdminOrNull()

  if (!supabase) {
    return NextResponse.json({ ok: false, error: "DB unavailable" }, { status: 503 })
  }

  // --- Actualización automática de datos (sólo donde hay Python) ---
  // En Cloudflare Workers no existe `child_process` ni el pipeline Python:
  // ahí la frescura la da el cron de GitHub Actions (`update.yml`), que
  // sincroniza Supabase con la fuente oficial. En local sí se refresca antes
  // de servir (scrape + eval + stats + predict-if-missing); se activa con
  // POCEADA_AUTOSYNC=1.
  if (process.env.POCEADA_AUTOSYNC === "1") {
    try {
      const { execSync } = await import("child_process")
      const { existsSync } = await import("fs")
      const pipelineDir = process.env.POCEADA_DIR ?? "./poceada-federal"
      if (
        existsSync(/*turbopackIgnore: true*/ pipelineDir) &&
        existsSync(/*turbopackIgnore: true*/ `${pipelineDir}/main.py`)
      ) {
        execSync("python main.py actualizar", {
          cwd: pipelineDir,
          stdio: "ignore",
          timeout: 25000,
        })
        logger.info("poceada: datos actualizados automáticamente antes de servir respuesta")
      }
    } catch (e) {
      logger.warn("poceada: actualización automática falló, usando datos en BD", {
        error: e instanceof Error ? e.message : String(e),
      })
    }
  }
  // --------------------------------------------------------------

  try {
    // Las tablas viven en `public` (PostgREST sirve `api` por defecto).
    const db = supabase.schema("public")

    const { data: filas, error } = await db
      .from("predicciones_generadas")
      .select("sorteo_objetivo, ranking, combinacion, score, aciertos, evaluado, created_at")
      .order("sorteo_objetivo", { ascending: false })
      .order("ranking", { ascending: true })
      .limit(50)

    if (error) {
      logger.error("poceada: error leyendo predicciones", { error: error.message })
      return NextResponse.json({ ok: false, error: "Query error" }, { status: 500 })
    }

    const { objetivo, predicciones, generadoEn } = seleccionarObjetivo(
      (Array.isArray(filas) ? filas : []) as PrediccionFila[],
    )

    // Último sorteo oficial cargado (contexto: contra qué concurso se juega).
    const { data: sorteos, error: errSorteos } = await db
      .from("sorteos")
      .select("concurso, fecha, turno, numeros")
      .order("concurso", { ascending: false })
      .limit(1)

    if (errSorteos) {
      logger.error("poceada: error leyendo sorteos", { error: errSorteos.message })
    }

    const ultimo = Array.isArray(sorteos) && sorteos.length > 0 ? sorteos[0] : null

    const response: PoceadaResponse = {
      ok: true,
      objetivo,
      predicciones,
      generadoEn,
      ultimoSorteo: ultimo
        ? {
            concurso: Number(ultimo.concurso),
            fecha: String(ultimo.fecha),
            turno: String(ultimo.turno),
            numeros: Array.isArray(ultimo.numeros) ? ultimo.numeros.map(Number) : [],
          }
        : null,
    }

    return NextResponse.json(response, {
      headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" },
    })
  } catch (e) {
    logger.error("poceada: error inesperado", { error: e instanceof Error ? e.message : String(e) })
    return NextResponse.json({ ok: false, error: "Internal error" }, { status: 500 })
  }
}
