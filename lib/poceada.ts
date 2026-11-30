/**
 * Lógica PURA de la página de Poceada Federal (Santa Fe).
 *
 * Los datos crudos vienen de `predicciones_generadas` (esquema `public`,
 * pipeline independiente `poceada-federal/`). Sin I/O ni Supabase: recibe
 * filas ya leídas y devuelve lo que la vista necesita, para que sea
 * testeable con vitest.
 */

export interface PrediccionFila {
  sorteo_objetivo: number
  ranking: number
  combinacion: number[]
  score: number
  aciertos: number | null
  evaluado: boolean
  created_at: string
}

export interface PrediccionVista {
  ranking: number
  combinacion: number[]
  score: number
  aciertos: number | null
  evaluado: boolean
}

export interface ObjetivoVista {
  objetivo: number | null
  predicciones: PrediccionVista[]
  generadoEn: string | null
}

/** Número de dos dígitos ("04", "71") para mostrar las combinaciones. */
export function formatoNumero(n: number): string {
  return String(n).padStart(2, "0")
}

/**
 * Elige el concurso objetivo (el más alto que tenga predicciones) y sus
 * combinaciones ordenadas por ranking.
 *
 * Si no hay filas devuelve todo vacío: la vista muestra "sin predicciones"
 * en vez de inventar un concurso.
 */
export function seleccionarObjetivo(filas: PrediccionFila[]): ObjetivoVista {
  if (filas.length === 0) {
    return { objetivo: null, predicciones: [], generadoEn: null }
  }

  const objetivo = Math.max(...filas.map((f) => f.sorteo_objetivo))
  const delObjetivo = filas.filter((f) => f.sorteo_objetivo === objetivo)

  const predicciones = [...delObjetivo]
    .sort((a, b) => a.ranking - b.ranking)
    .map((f) => ({
      ranking: f.ranking,
      combinacion: f.combinacion,
      score: f.score,
      aciertos: f.aciertos,
      evaluado: f.evaluado,
    }))

  const generadoEn =
    delObjetivo
      .map((f) => f.created_at)
      .filter(Boolean)
      .sort()
      .pop() ?? null

  return { objetivo, predicciones, generadoEn }
}

/** "sábado 28 de noviembre de 2026" (fecha ISO `YYYY-MM-DD`). */
export function fechaLarga(fecha: string): string {
  const d = new Date(fecha + "T00:00:00")
  if (Number.isNaN(d.getTime())) return fecha
  return d.toLocaleDateString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

/** "28/11/2026 03:32" (timestamp ISO con zona). */
export function momentoLargo(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}
