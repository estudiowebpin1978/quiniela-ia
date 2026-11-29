/**
 * Validación en vivo del motor vs AZAR — lógica PURA, sin I/O.
 *
 * Responde "¿lo registrado acierta más de lo que el azar esperaría?" usando la
 * baseline EXACTA de `lib/estrategia/probabilidades.ts` (hipergeométrica del
 * pool oficial: N=10000, D=20 sorteados, 100 clases mod-100). Nada se inventa:
 * todos los números de `azar` salen de fórmulas cerradas ya testeadas.
 *
 * Tres métricas, con los MISMOS criterios de `lib/verificacion/criterio.ts`:
 *   - "≥1 acierto 2C": algún pick aparece entre los 20 números del sorteo
 *     → baseline `pCoincidenciaMod(cfg, k, 100)` por fila (k = picks reales).
 *   - "cabeza" (regla WON estricta): la cabeza (1er número mod 100, puesto 1)
 *     está entre tus picks → baseline `pCabezaMod = k/100`.
 *   - "hits": cantidad de picks sorteados → E = D·k/M = 0.2·k por fila.
 *
 * Significatividad: z binomial sobre "≥1 acierto" (las n predicciones son
 * trials independientes con p_i propios → Var = Σ p_i(1−p_i)). |z| ≥ 1.96 = 95%.
 * `lift` = hits observados / hits esperados (1.0 = azar).
 *
 * Regla de honestidad (igual que `lib/verificacion/benchmark.ts`): NO se
 * promueve el modelo; solo se clasifica la evidencia. Referencia walk-forward
 * (`scripts/oos-eval.ts`, corrida 2026-09-25, n=1314 OOS): ningún modelo
 * supera al azar de forma significativa (|z| ≤ 1.8).
 */

import {
  QUINIELA,
  pCoincidenciaMod,
  pCabezaMod,
  type JuegoConfig,
} from "@/lib/estrategia/probabilidades"

/** Una predicción verificada, reducida a lo que la validación necesita. */
export interface MuestraPrediccion {
  /** Picks 2-cifras de la predicción (k). */
  k: number
  /** Cantidad de aciertos 2-cifras contra el sorteo oficial. */
  hits2: number
  /** La cabeza (puesto 1) está entre los picks → regla WON. */
  cabeza: boolean
}

/** Resultado de la comparación observado vs azar. */
export interface ValidacionVsAzar {
  /** Filas válidas usadas (k > 0). */
  n: number
  observado: { pctAlMenos1: number; pctCabeza: number; hitsPromedio: number }
  /** Baseline exacta del azar (hipergeométrica / uniformidad de la cabeza). */
  azar: { pctAlMenos1: number; pctCabeza: number; hitsPromedio: number }
  /** hits observados / hits esperados. 1.0 = igual al azar. */
  lift: number
  /** z binomial de "≥1 acierto". |z| ≥ 1.96 → significativo al 95%. */
  z: number
  superaAzar: boolean
  significativo: boolean
  texto: string
}

const round1 = (v: number): number => Math.round(v * 10) / 10
const round3 = (v: number): number => Math.round(v * 1000) / 1000

/**
 * Compara una muestra verificada contra el azar exacto.
 * Devuelve `null` si no hay filas evaluables (sin datos → sin métricas;
 * nunca se rellena con porcentajes inventados).
 */
export function validarVsAzar(
  muestra: MuestraPrediccion[],
  cfg: JuegoConfig = QUINIELA,
): ValidacionVsAzar | null {
  const filas = muestra.filter(
    (m) => Number.isFinite(m.k) && m.k > 0 && Number.isFinite(m.hits2) && m.hits2 >= 0,
  )
  const n = filas.length
  if (n === 0) return null

  let obsConAcierto = 0
  let obsCabeza = 0
  let obsHits = 0
  let sumP1 = 0
  let varP1 = 0
  let sumEspHits = 0
  let sumPCab = 0

  for (const f of filas) {
    // k no puede exceder las clases mod-M (pCoincidenciaMod lanzaría).
    const k = Math.min(Math.floor(f.k), cfg.clasesMod)
    if (k <= 0) continue
    if (f.hits2 > 0) obsConAcierto++
    if (f.cabeza) obsCabeza++
    obsHits += f.hits2

    const p1 = pCoincidenciaMod(cfg, k, cfg.clasesMod)
    sumP1 += p1
    varP1 += p1 * (1 - p1)
    // E[hits]: cada uno de los D=20 números cae en alguna de tus k clases
    // con probabilidad k/M (clases uniformes) → D·k/M.
    sumEspHits += (cfg.porSorteo * k) / cfg.clasesMod
    sumPCab += pCabezaMod(cfg, k, cfg.clasesMod)
  }

  const pObsAlMenos1 = obsConAcierto / n
  const espAlMenos1 = sumP1 / n
  const obsCabezaPct = obsCabeza / n
  const espCabezaPct = sumPCab / n
  const obsHitsProm = obsHits / n
  const espHitsProm = sumEspHits / n

  const z = varP1 > 0 ? (obsConAcierto - sumP1) / Math.sqrt(varP1) : 0
  const lift = espHitsProm > 0 ? obsHitsProm / espHitsProm : 0
  const significativo = Math.abs(z) >= 1.96
  const superaAzar = lift > 1

  let texto: string
  if (significativo && superaAzar) {
    texto = `Supera al azar de forma significativa (lift ${lift.toFixed(2)}×, z ${z.toFixed(1)})`
  } else if (significativo && !superaAzar) {
    texto = `Empeora al azar de forma significativa (lift ${lift.toFixed(2)}×, z ${z.toFixed(1)})`
  } else {
    texto = `Sin ventaja significativa sobre el azar (lift ${lift.toFixed(2)}×, |z| ${Math.abs(z).toFixed(1)} < 1.96)`
  }

  return {
    n,
    observado: {
      pctAlMenos1: round1(pObsAlMenos1 * 100),
      pctCabeza: round1(obsCabezaPct * 100),
      hitsPromedio: round1(obsHitsProm),
    },
    azar: {
      pctAlMenos1: round1(espAlMenos1 * 100),
      pctCabeza: round1(espCabezaPct * 100),
      hitsPromedio: round1(espHitsProm),
    },
    lift: round3(lift),
    z: round3(z),
    superaAzar,
    significativo,
    texto,
  }
}
