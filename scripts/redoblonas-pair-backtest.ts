/**
 * Walk-forward OOS de la SELECCIÓN DEL PAR de la redoblona.
 *
 * Pregunta: dentro del top-10 que el motor ya eligió, ¿cómo se eligen
 * cabeza + acompañante? Compara 4 reglas sobre los MISMOS folds:
 *
 *   A canónica   puesto 1 y puesto 2 del top-10 (regla de producción hoy)
 *   B calibrado  `seleccionarParRedoblona` → máximo P(A ∧ B) estimado con
 *                prior de azar sobre el historial ANTERIOR al fold (sin fuga)
 *   C marginales dos números con mayor presencia individual P(A)·P(B)
 *                estimada (más estable que la conjunta con n chico)
 *   D placebo-10 par aleatorio distinto dentro del MISMO top-10 (controla
 *                "cualquier par de los que el motor ya eligió")
 *   E placebo-100 par aleatorio de 00-99 (control de azar puro)
 *
 * Métrica: AMBOS números presentes en el extracto oficial del fold (20 números,
 * mod 100) — el criterio interno de acierto de la redoblona.
 *
 * Fuente: `walkforward_results` (replay antifuga ya persistido) para los folds,
 * `draws` para el historial de entrenamiento de cada fold.
 *
 * FILTRO DE DATOS SINTÉTICOS (2026-12-29): los folds con `test_date` anterior
 * a 2026-01-23 fueron generados contra draws de PRUEBA (secuencias
 * aritméticas como [3,13,23,…,93] — verificado en producción) y acumulan
 * aciertos de 60-100% que no significan nada. `draws` hoy arranca en
 * 2026-01-23 con datos reales. Este backtest usa SÓLO esa era, y sólo folds
 * con ≥60 sorteos previos (mínimo para que `seleccionarParRedoblona` estime
 * en vez de caer al fallback canónico — así la comparación es justa).
 *
 * HONESTIDAD: si B no supera a A de forma consistente, la regla canónica se
 * queda. Nada de esto mide EV monetario (LOTBA es pari-mutuel).
 *
 * Uso: npx tsx scripts/redoblonas-pair-backtest.ts
 */
import { createClient } from "@supabase/supabase-js"
import { createRng, hashSeed } from "../lib/math/seeded-rng"
import { seleccionarParRedoblona } from "../lib/analisis/redoblonas-par"
import { AZAR_CONJUNTA, numerosUnicosDosCifras } from "../lib/analisis/redoblonas-coocurrencia"

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://wazkylxgqckjfkcmfotl.supabase.co"
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ""
if (!key) {
  console.error("Falta SUPABASE_SERVICE_ROLE_KEY")
  process.exit(1)
}
const sb = createClient(url, key)

const ENGINES = ["V6", "V7", "ML", "ENSEMBLE"]
const ITERS_PLACEBO = 100
/** Inicio de la era de datos reales en `draws` (los folds anteriores son basura sintética). */
const ERA_REAL = "2026-01-23"
/** Mínimo de sorteos previos para que las reglas estimen (no fallback). */
const MIN_HIST = 60

type WfRow = {
  turno: string
  test_date: string
  engine_name: string
  predicted_numbers: number[]
  actual_numbers: number[]
}

const norm2 = (n: number) => ((Math.trunc(Number(n)) % 100) + 100) % 100

function binomCI(x: number, n: number): [number, number] {
  if (n === 0) return [0, 1]
  const p = x / n
  const z = 1.959963984540054
  const d = z * Math.sqrt((p * (1 - p)) / n)
  return [Math.max(0, p - d), Math.min(1, p + d)]
}

async function fetchWf(): Promise<WfRow[]> {
  const out: WfRow[] = []
  const page = 1000
  let offset = 0
  while (true) {
    const { data, error } = await sb
      .from("walkforward_results")
      .select("turno,test_date,engine_name,predicted_numbers,actual_numbers")
      .in("engine_name", ENGINES)
      .order("test_date", { ascending: true })
      .range(offset, offset + page - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    out.push(...(data as unknown as WfRow[]))
    if (data.length < page) break
    offset += page
  }
  return out
}

async function fetchDraws(turno: string): Promise<Array<{ date: string; numbers: number[] }>> {
  const { data, error } = await sb
    .from("draws")
    .select("date, numbers")
    .eq("turno", turno)
    .order("date", { ascending: true })
  if (error) throw error
  return (data ?? []) as unknown as Array<{ date: string; numbers: number[] }>
}

/** Par aleatorio distinto de una lista de candidatos (sembrado, determinista). */
function parAleatorioDe(candidatos: number[], rng: () => number): [number, number] | null {
  if (candidatos.length < 2) return null
  const i = Math.floor(rng() * candidatos.length)
  let j = Math.floor(rng() * (candidatos.length - 1))
  if (j >= i) j += 1
  return [candidatos[i], candidatos[j]]
}

/** Par aleatorio distinto de 00-99. */
function parAleatorioGlobal(rng: () => number): [number, number] {
  const a = Math.floor(rng() * 100)
  let b = Math.floor(rng() * 99)
  if (b >= a) b += 1
  return a < b ? [a, b] : [b, a]
}

interface Acum {
  n: number
  canónica: number
  calibrado: number
  marginales: number
  placebo10: number
  placebo100: number
  /** diagnóstico: presencia futuro individual media de los miembros elegidos */
  futIndCan: number
  futIndCal: number
  futIndMar: number
  /** diagnóstico: presencia histórica individual media de los miembros elegidos */
  histIndMar: number
  histIndCan: number
  /** diagnóstico: pool completo de candidatos */
  poolFut: number
  poolHist: number
  poolN: number
  /** desempates: gana B / gana A / empate (sobre los folds donde difieren) */
  bGana: number
  aGana: number
  empates: number
}

const nuevoAcum = (): Acum => ({
  n: 0,
  canónica: 0,
  calibrado: 0,
  marginales: 0,
  placebo10: 0,
  placebo100: 0,
  futIndCan: 0,
  futIndCal: 0,
  futIndMar: 0,
  histIndMar: 0,
  histIndCan: 0,
  poolFut: 0,
  poolHist: 0,
  poolN: 0,
  bGana: 0,
  aGana: 0,
  empates: 0,
})

const presentes = (par: [number, number] | null, actual: Set<number>): number => {
  if (!par) return 0
  return actual.has(par[0]) && actual.has(par[1]) ? 1 : 0
}

;(async () => {
  const rows = await fetchWf()
  console.log(`Folds walk-forward: ${rows.length}`)

  const porTurno = new Map<string, WfRow[]>()
  for (const r of rows) {
    const arr = porTurno.get(r.turno)
    if (arr) arr.push(r)
    else porTurno.set(r.turno, [r])
  }

  const acumPorEngine: Record<string, Acum> = {}
  for (const e of ENGINES) acumPorEngine[e] = nuevoAcum()
  const acumTotal = nuevoAcum()

  for (const [turno, filas] of porTurno) {
    const draws = await fetchDraws(turno)
    if (draws.length === 0) {
      console.log(`-- ${turno}: sin draws, se omite`)
      continue
    }

    // Agrupo los folds por fecha para reusar el corte de entrenamiento.
    const porFecha = new Map<string, WfRow[]>()
    for (const r of filas) {
      const arr = porFecha.get(r.test_date)
      if (arr) arr.push(r)
      else porFecha.set(r.test_date, [r])
    }
    const fechas = [...porFecha.keys()].sort()

    let idx = 0
    let nTrain = 0
    let foldCount = 0

    for (const fecha of fechas) {
      // Era de datos sintéticos: se descarta entera (ver encabezado).
      if (fecha < ERA_REAL) continue
      // Sin fuga: sólo sorteos estrictamente anteriores al fold.
      while (idx < draws.length && draws[idx].date < fecha) {
        idx++
        nTrain++
      }
      const historial = draws.slice(0, idx)
      // Sin historial suficiente ambas reglas caen al mismo fallback canónico
      // (empate forzado): se descartan para comparar sólo donde hay elección.
      if (historial.length < MIN_HIST) continue

      for (const r of porFecha.get(fecha)!) {
        const actualNums = (r.actual_numbers ?? []).map(norm2)
        if (actualNums.length === 0) continue
        const actual = new Set(actualNums)

        const candidatos = [...new Set((r.predicted_numbers ?? []).map(norm2))]
        if (candidatos.length < 2) continue

        const parCanonico: [number, number] = [candidatos[0], candidatos[1]]
        const parCal = seleccionarParRedoblona(candidatos, historial)
        const parCalibrado: [number, number] | null = parCal
          ? [parCal.cabeza, parCal.acompañante]
          : null

        // C: dos números con mayor presencia individual suavizada (prior de
        // azar 20/100) sobre el historial previo. Más estable que la conjunta
        // cuando n es chico.
        const fuerza = 250
        let parMarginales: [number, number] | null = null
        const unicosPorSorteo = historial.map((s) => new Set(numerosUnicosDosCifras(s.numbers)))
        const histPres = new Map<number, number>()
        if (historial.length >= 60) {
          const freq = new Map<number, number>()
          let nn = 0
          for (const unicos of unicosPorSorteo) {
            if (unicos.size === 0) continue
            nn++
            for (const c of candidatos) if (unicos.has(c)) freq.set(c, (freq.get(c) ?? 0) + 1)
          }
          for (const c of candidatos) histPres.set(c, nn ? (freq.get(c) ?? 0) / nn : 0)
          if (nn >= 60) {
            const p = (c: number) => (fuerza * 0.2 + (freq.get(c) ?? 0)) / (fuerza + nn)
            const orden = [...candidatos].sort((a, b) => p(b) - p(a) || a - b)
            parMarginales = [orden[0], orden[1]]
          }
        }

        const vCan = presentes(parCanonico, actual)
        const vCal = presentes(parCalibrado, actual)
        const vMar = presentes(parMarginales, actual)

        let s10 = 0
        let s100 = 0
        for (let it = 0; it < ITERS_PLACEBO; it++) {
          const rng10 = createRng((hashSeed(turno, fecha, r.engine_name, "p10") ^ (it + 1)) >>> 0 || 1)
          s10 += presentes(parAleatorioDe(candidatos, rng10), actual)
          const rng100 = createRng((hashSeed(turno, fecha, r.engine_name, "p100") ^ (it + 1)) >>> 0 || 1)
          s100 += presentes(parAleatorioGlobal(rng100), actual)
        }

        const acc = (a: Acum) => {
          a.n++
          a.canónica += vCan
          a.calibrado += vCal
          a.marginales += vMar
          a.placebo10 += s10 / ITERS_PLACEBO
          a.placebo100 += s100 / ITERS_PLACEBO
          // Diagnóstico: presencia individual (0/1) en el sorteo del fold.
          a.futIndCan += (actual.has(parCanonico[0]) ? 1 : 0) + (actual.has(parCanonico[1]) ? 1 : 0)
          if (parCalibrado) a.futIndCal += (actual.has(parCalibrado[0]) ? 1 : 0) + (actual.has(parCalibrado[1]) ? 1 : 0)
          if (parMarginales) {
            a.futIndMar += (actual.has(parMarginales[0]) ? 1 : 0) + (actual.has(parMarginales[1]) ? 1 : 0)
            a.histIndMar += (histPres.get(parMarginales[0]) ?? 0) + (histPres.get(parMarginales[1]) ?? 0)
            a.histIndCan += (histPres.get(parCanonico[0]) ?? 0) + (histPres.get(parCanonico[1]) ?? 0)
          }
          // Pool completo: presencia futura e histórica media de TODOS los
          // candidatos (para saber si el pool entero está caliente o frío).
          for (const c of candidatos) {
            a.poolFut += actual.has(c) ? 1 : 0
            a.poolHist += histPres.get(c) ?? 0
            a.poolN++
          }
          if (vCal > vCan) a.bGana++
          else if (vCal < vCan) a.aGana++
          else a.empates++
        }
        acc(acumPorEngine[r.engine_name] ?? (acumPorEngine[r.engine_name] = nuevoAcum()))
        acc(acumTotal)
        foldCount++
      }
    }
    console.log(`-- ${turno}: ${foldCount} folds, historial previo medio ≈ ${nTrain} sorteos`)
  }

  const pct = (x: number, n: number) => (n ? (x / n) * 100 : 0)

  const linea = (nombre: string, a: Acum) => {
    const ciA = binomCI(a.canónica, a.n)
    const ciB = binomCI(a.calibrado, a.n)
    const dif = pct(a.calibrado, a.n) - pct(a.canónica, a.n)
    return [
      nombre.padEnd(10),
      `n=${String(a.n).padEnd(6)}`,
      `canónica=${pct(a.canónica, a.n).toFixed(2)}% [${(ciA[0] * 100).toFixed(1)}–${(ciA[1] * 100).toFixed(1)}]`,
      `calibrado=${pct(a.calibrado, a.n).toFixed(2)}% [${(ciB[0] * 100).toFixed(1)}–${(ciB[1] * 100).toFixed(1)}]`,
      `marg=${pct(a.marginales, a.n).toFixed(2)}%`,
      `p10=${pct(a.placebo10, a.n).toFixed(2)}%`,
      `p100=${pct(a.placebo100, a.n).toFixed(2)}% (azar ref ${(AZAR_CONJUNTA * 100).toFixed(2)}%)`,
      `dif=${dif >= 0 ? "+" : ""}${dif.toFixed(2)}pts`,
    ].join("  ")
  }

  console.log("\n== Por motor ==")
  for (const e of ENGINES) {
    const a = acumPorEngine[e]
    if (a && a.n > 0) console.log(linea(e, a))
  }

  console.log("\n== Agregado (todos los motores) ==")
  console.log(linea("TOTAL", acumTotal))
  console.log(
    `Empates calibrado vs canónica: ${acumTotal.empates} · B gana: ${acumTotal.bGana} · A gana: ${acumTotal.aGana}` +
      ` (sobre ${acumTotal.n} folds)`,
  )
  console.log(
    `Agregado marginales vs canónica: ${pct(acumTotal.marginales, acumTotal.n).toFixed(2)}% vs ${pct(acumTotal.canónica, acumTotal.n).toFixed(2)}%` +
      ` (dif ${((pct(acumTotal.marginales, acumTotal.n) - pct(acumTotal.canónica, acumTotal.n))).toFixed(2)}pts)`,
  )
  const d = (x: number) => (acumTotal.n ? x / (acumTotal.n * 2) : 0)
  console.log(
    `Diagnóstico individual (media por número elegido, /2 folds): futuro canónica=${(d(acumTotal.futIndCan) * 100).toFixed(1)}%` +
      ` · futuro marginales=${(d(acumTotal.futIndMar) * 100).toFixed(1)}%` +
      ` · histórico marginales=${(d(acumTotal.histIndMar) * 100).toFixed(1)}%` +
      ` · histórico canónica=${(d(acumTotal.histIndCan) * 100).toFixed(1)}%`,
  )
  console.log(
    `Pool candidatos: futuro=${acumTotal.poolN ? ((acumTotal.poolFut / acumTotal.poolN) * 100).toFixed(1) : "?"}%` +
      ` · histórico=${acumTotal.poolN ? ((acumTotal.poolHist / acumTotal.poolN) * 100).toFixed(1) : "?"}%` +
      ` (N=${acumTotal.poolN} candidatos-fold)`,
  )
  const discordantes = acumTotal.bGana + acumTotal.aGana
  if (discordantes > 0) {
    console.log(
      `Sobre folds discordantes (${discordantes}): B gana ${((acumTotal.bGana / discordantes) * 100).toFixed(1)}%`,
    )
  }
  console.log(
    "\nInterpretación: si 'calibrado' no supera a 'canónica' de forma consistente y los placebos" +
      "\ncorren parejos, la regla canónica se mantiene. Esto describe aciertos internos, no EV" +
      "\nmonetario (LOTBA es pari-mutuel: el pozo se divide entre ganadores).",
  )
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
