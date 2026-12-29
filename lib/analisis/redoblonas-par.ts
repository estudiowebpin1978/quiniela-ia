/**
 * Selección del par de la redoblona (cabeza + acompañante) estimada sobre el
 * historial oficial.
 *
 * POR QUÉ EXISTE (2026-12-29): la regla canónica (`construirRedoblona`) toma
 * el puesto 1 y el puesto 2 del top-10. Ese orden viene del blend + MMR, cuyo
 * objetivo es DIVERSIFICAR la lista (el 2° elemento se elige por disimilitud
 * de `factor_attribution` respecto del 1°), no por maximizar la probabilidad de
 * que AMBOS aparezcan en el extracto. Para una redoblona lo que importa es
 * P(A ∧ B en los 20), así que acá se estima esa cantidad directamente.
 *
 * HONESTIDAD (no se promete ventaja):
 *   - El estimador es un Beta-Binomial suavizado con prior de AZAR: sin
 *     suficiente historial devuelve la regla canónica.
 *   - Que un par estime mejor P(A ∧ B) en muestra de entrenamiento NO implica
 *     mejora OOS: la adopción en producción depende del replay walk-forward
 *     (`scripts/redoblonas-pair-backtest.ts`) contra la regla canónica y dos
 *     placebos. Sin mejora OOS demostrada, se queda la regla canónica.
 *   - Cada sorteo es independiente; esto describe el pasado.
 *
 * Determinista: mismos inputs → misma salida. Sin Math.random, sin red.
 */

import { AZAR_CONJUNTA, numerosUnicosDosCifras } from "./redoblonas-coocurrencia"

/** Pseudo-observaciones del prior de azar (equivale a ~250 sorteos de a-priori). */
export const FUERZA_PRIOR_PAR = 250

/**
 * Mínimo de sorteos de entrenamiento para confiar en la estimación calibrada.
 * Por debajo se usa la regla canónica (fallback, nunca inventa).
 */
export const MIN_HISTORIAL_PAR = 60

/** P(Aparece en un extracto de 20 sobre 100) bajo azar = 20/100. */
export const AZAR_PRESENCIA = 20 / 100

export interface SorteoHistorial {
  numbers: number[]
  date?: string
}

export interface ParRedoblona {
  cabeza: number
  acompañante: number
  /** P(ambos presentes) suavizado con prior de azar (0-1). */
  pConjunta: number
  /** pConjunta / AZAR_CONJUNTA — 1.0 = azar. */
  sobreAzar: number
  /** Cuántos sorteos del historial tienen ambos números. */
  frecuencia: number
  metodo: "calibrado" | "canonico"
  /** Sorteos usados para la estimación. */
  muestra: number
}

export interface OpcionesPar {
  fuerzaPrior?: number
  minHistorial?: number
}

const pad2 = (n: number) => String(n).padStart(2, "0")

/**
 * Estimación suavizada de P(ambos presentes):
 *   pAB = (fuerzaPrior · AZAR_CONJUNTA + frecuencia) / (fuerzaPrior + N)
 * Prior de azar → con pocos datos tiende a 0.0384 en vez de a 0 o a 1.
 */
function pConjuntaSuavizada(frecuencia: number, n: number, fuerzaPrior: number): number {
  return (fuerzaPrior * AZAR_CONJUNTA + frecuencia) / (fuerzaPrior + n)
}

/** P(individual) suavizada: prior 20/100. */
function pPresenciaSuavizada(veces: number, n: number, fuerzaPrior: number): number {
  return (fuerzaPrior * AZAR_PRESENCIA + veces) / (fuerzaPrior + n)
}

/**
 * Recorre el historial una vez y acumula, para los candidatos dados, la
 * frecuencia individual de cada número y la conjunta de cada par.
 */
function acumularFrecuencias(
  top10: number[],
  historial: SorteoHistorial[],
): { freqIndividual: Map<number, number>; freqPar: Map<string, number>; n: number } {
  const freqIndividual = new Map<number, number>()
  const freqPar = new Map<string, number>()
  let n = 0

  const candidatos = new Set(top10)
  for (const sorteo of historial) {
    const nums = sorteo.numbers
    if (!Array.isArray(nums) || nums.length === 0) continue
    const unicos = new Set(numerosUnicosDosCifras(nums))
    if (unicos.size === 0) continue
    n++

    for (const c of candidatos) {
      if (unicos.has(c)) freqIndividual.set(c, (freqIndividual.get(c) ?? 0) + 1)
    }
    for (let i = 0; i < top10.length; i++) {
      const a = top10[i]
      if (!unicos.has(a)) continue
      for (let j = i + 1; j < top10.length; j++) {
        const b = top10[j]
        if (!unicos.has(b)) continue
        const key = `${a}-${b}`
        freqPar.set(key, (freqPar.get(key) ?? 0) + 1)
      }
    }
  }
  return { freqIndividual, freqPar, n }
}

/**
 * Elige (cabeza, acompañante) dentro de `top10` maximizando P(A ∧ B)
 * estimada sobre `historial`.
 *
 * Fallbacks (en orden):
 *   - < 2 candidatos → null (igual que la regla canónica).
 *   - historial insuficiente → regla canónica (puesto 1 y puesto 2).
 *
 * Desempate determinista y documentado: mayor P(A) + P(B) individual, y si
 * persiste el empate, menor índice en el top-10 (se acerca a la canónica).
 */
export function seleccionarParRedoblona(
  top10: number[],
  historial: SorteoHistorial[],
  opciones: OpcionesPar = {},
): ParRedoblona | null {
  const fuerzaPrior = opciones.fuerzaPrior ?? FUERZA_PRIOR_PAR
  const minHistorial = opciones.minHistorial ?? MIN_HISTORIAL_PAR

  if (!Array.isArray(top10) || top10.length < 2) return null

  const candidatos = [...new Set(top10.map((n) => Math.trunc(Number(n))).filter(Number.isFinite))]

  // Sin estimación: `pConjunta` queda en el prior de azar y `muestra` en 0
  // para no presentar como medido algo que no se midió.
  const canonico = (): ParRedoblona | null => {
    if (candidatos.length < 2) return null
    return {
      cabeza: candidatos[0],
      acompañante: candidatos[1],
      pConjunta: AZAR_CONJUNTA,
      sobreAzar: 1,
      frecuencia: 0,
      metodo: "canonico",
      muestra: 0,
    }
  }

  if (!Array.isArray(historial) || historial.length < minHistorial) return canonico()

  const { freqIndividual, freqPar, n } = acumularFrecuencias(candidatos, historial)
  if (n < minHistorial) return canonico()

  const indice = new Map<number, number>()
  candidatos.forEach((c, i) => indice.set(c, i))

  let mejor: ParRedoblona | null = null
  let mejorClave = ""

  for (let i = 0; i < candidatos.length; i++) {
    for (let j = i + 1; j < candidatos.length; j++) {
      const a = candidatos[i]
      const b = candidatos[j]
      const frecuencia = freqPar.get(`${a}-${b}`) ?? 0
      const pConjunta = pConjuntaSuavizada(frecuencia, n, fuerzaPrior)

      const par: ParRedoblona = {
        cabeza: a,
        acompañante: b,
        pConjunta,
        sobreAzar: pConjunta / AZAR_CONJUNTA,
        frecuencia,
        metodo: "calibrado",
        muestra: n,
      }

      // Orden total determinista: pConjunta ↓, suma de p individual ↓, índices ↑.
      const pInd =
        pPresenciaSuavizada(freqIndividual.get(a) ?? 0, n, fuerzaPrior) +
        pPresenciaSuavizada(freqIndividual.get(b) ?? 0, n, fuerzaPrior)
      const clave = [
        pConjunta.toFixed(12),
        pInd.toFixed(12),
        String(1000 - indice.get(a)!),
        String(1000 - indice.get(b)!),
      ].join("|")

      if (!mejor || clave > mejorClave) {
        mejor = par
        mejorClave = clave
      }
    }
  }

  return mejor
}

/**
 * Envoltorio en el formato de `predictions_cache.redoblona`
 * (`{ cabeza, accompanyte }` con dos cifras con padding).
 *
 * `historial` opcional: sin él (o con historial insuficiente) se comporta
 * EXACTAMENTE igual que antes — puesto 1 y puesto 2 del top-10.
 */
export function construirRedoblonaConHistorial(
  top10nums: number[],
  historial?: SorteoHistorial[],
  opciones: OpcionesPar = {},
): { cabeza: string; acompanante: string; metodo: string } | null {
  if (!Array.isArray(top10nums) || top10nums.length < 2) return null
  const par = seleccionarParRedoblona(top10nums, historial ?? [], opciones)
  if (!par) return null
  return {
    cabeza: pad2(par.cabeza),
    acompanante: pad2(par.acompañante),
    metodo: par.metodo,
  }
}
