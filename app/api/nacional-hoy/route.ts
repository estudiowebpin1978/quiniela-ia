import { getSupabase } from "@/lib/supabase-client";
import { JURIS_QUINIELA_CIUDAD } from "@/lib/procedencia";
import logger from "@/lib/logger";

// Las 5 modalidades de la jornada: tope real de filas por fecha.
const MAX_DRAWS = 10;

// Lectura pública de un solo día → caché corta en el edge ( Workers / CDN )
// para no gastar una consulta a Supabase por request.
const CACHE_HEADERS = { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" };

/**
 * Sorteos de HOY (fecha Argentina, no UTC) de la Quiniela de la Ciudad.
 *
 * Corregido 2026-12-19: antes usaba `new Date().toISOString()` (UTC), así que
 * entre las 21:00 y las 24:00 ART consultaba el día SIGUIENTE y devolvía `[]`
 * aunque ya hubiera sorteos publicados. Ahora la fecha se calcula en
 * America/Argentina/Buenos_Aires (mismo criterio que el resto del pipeline).
 */
export async function GET() {
  try {
    const supabase = getSupabase();
    const hoy = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
    }).format();

    const { data, error } = await supabase
      .from("draws")
      .select("date, turno, numbers, jurisdiccion")
      .eq("date", hoy)
      .in("jurisdiccion", JURIS_QUINIELA_CIUDAD)
      .order("turno")
      .limit(MAX_DRAWS);

    if (error) {
      logger.error("[nacional-hoy] query failed", { error: error.message });
      return Response.json(
        { error: "No se pudieron cargar los resultados de hoy" },
        { status: 502, headers: CACHE_HEADERS },
      );
    }

    return Response.json(Array.isArray(data) ? data : [], { headers: CACHE_HEADERS });
  } catch (e) {
    logger.error("[nacional-hoy] unexpected error", { error: String(e) });
    return Response.json(
      { error: "No se pudieron cargar los resultados de hoy" },
      { status: 500, headers: CACHE_HEADERS },
    );
  }
}
