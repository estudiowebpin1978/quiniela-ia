import { NextRequest, NextResponse } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-client"
import logger from "@/lib/logger"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  const turno = req.nextUrl.searchParams.get("turno")

  try {
    const supabase = getSupabaseAdmin()

    if (turno) {
      const { data, error } = await supabase.rpc("get_analisis_frecuencia", { p_turno: turno })
      if (error) throw error
      return NextResponse.json({ turno, ...data }, {
        // Lectura pública barata → cache en edge
        headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" },
      })
    }

    const { data, error } = await supabase.rpc("get_analisis_global")
    if (error) throw error
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" },
    })

  } catch (e: unknown) {
    const err = e as { message?: string }
    logger.error("[analisis] query failed", { error: err.message })
    return NextResponse.json({ error: "No se pudo cargar el análisis" }, { status: 500 })
  }
}
