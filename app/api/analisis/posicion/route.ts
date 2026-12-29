import { NextRequest, NextResponse } from "next/server"
import { getSupabaseAdmin } from '@/lib/supabase-client'
import { jurisParaTurno } from '@/lib/procedencia'
import logger from '@/lib/logger'

export const maxDuration = 30

const TURNOS = ["Previa", "Primera", "Matutina", "Vespertina", "Nocturna"]

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const turnoRaw = searchParams.get("turno") || "Primera"
  const turno = TURNOS.includes(turnoRaw) ? turnoRaw : "Primera"
  // 2026-12-29: por defecto TODO el historial del turno. `limite` opcional
  // (1..10000) para ventanas explícitas; sin parámetro = total.
  // Además: el filtro anterior era `.eq("game_id", …)` — y ese game_id está
  // COMPARTIDO con Provincia (matcheaba las 1401 filas de ambos juegos) → el
  // histograma mezclaba jurisdicciones. Ahora se filtra por jurisdicción como
  // el resto del pipeline (lib/procedencia.ts, frente C).
  const rawLimite = Number(searchParams.get("limite"))
  const limite = Number.isFinite(rawLimite) && rawLimite > 0
    ? Math.min(10000, Math.floor(rawLimite))
    : 0 // 0 = todo el historial

  try {
    const supabase = getSupabaseAdmin()
    // Paginado (PostgREST capa a 1000 filas por request), tope 50 páginas.
    const paginados: Array<{ date: string; numbers: number[] }> = []
    const pageSize = 1000
    for (let page = 0; page < 50; page++) {
      const { data: batch, error } = await supabase
        .from("draws")
        .select("date, numbers")
        .eq("turno", turno)
        .in("jurisdiccion", jurisParaTurno(turno))
        .order("date", { ascending: false })
        .order("id", { ascending: true }) // tiebreak estable entre páginas
        .range(page * pageSize, page * pageSize + pageSize - 1)
      if (error) throw new Error(error.message)
      const arr = Array.isArray(batch) ? batch : []
      paginados.push(...arr)
      if (arr.length < pageSize) break
    }
    const sorteos = limite > 0 ? paginados.slice(0, limite) : paginados
    const totalSorteos = sorteos.length

    if (totalSorteos === 0) {
      return NextResponse.json(
        { ok: true, turno, totalSorteosAnalizados: 0, posiciones: [], aviso: "Sin datos suficientes" },
        { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" } }
      )
    }

    const posiciones = []
    for (let pos = 1; pos <= 20; pos++) {
      const frec: Record<number, number> = {}
      const ultima: Record<number, string | null> = {}
      for (let n = 0; n < 100; n++) frec[n] = 0
      sorteos.forEach((s: any) => {
        const nums = Array.isArray(s.numbers) ? s.numbers : []
        const val = nums[pos - 1]
        if (typeof val === "number" && val >= 0 && val <= 99) {
          frec[val] = (frec[val] || 0) + 1
          ultima[val] = s.date
        }
      })
      const frecuente = Object.entries(frec)
        .filter(([, v]) => v > 0)
        .map(([num, veces]) => ({ numero: Number(num).toString().padStart(2, "0"), veces, pct: Math.round((veces / totalSorteos) * 1000) / 10 }))
        .sort((a, b) => b.veces - a.veces).slice(0, 5)
      const atrasado = Object.entries(ultima)
        .map(([num]) => {
          const nNum = Number(num)
          const ua = ultima[nNum] ?? null
          return {
            numero: num.toString().padStart(2, "0"),
            sorteosAtraso: ua ? sorteos.filter((s: any) => s.date > ua).length : totalSorteos,
            ultimaAparicion: ua,
          }
        })
        .sort((a, b) => b.sorteosAtraso - a.sorteosAtraso).slice(0, 5)
      posiciones.push({ posicion: pos, frecuente, atrasado, totalSorteos })
    }

    return NextResponse.json(
      { ok: true, turno, juego: "Quiniela Nacional", totalSorteosAnalizados: totalSorteos, posiciones, aviso: "Análisis estadístico por posición. No garantiza acierto." },
      { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" } }
    )
  } catch (e: any) {
    logger.error("[analisis-posicion] error", { error: String(e), turno })
    return NextResponse.json({ ok: false, error: "Error interno" }, { status: 500 })
  }
}
