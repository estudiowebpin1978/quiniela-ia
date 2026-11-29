import { describe, it, expect } from "vitest"
import { validarVsAzar, type MuestraPrediccion } from "@/lib/verificacion/vs-azar"
import { pCoincidenciaMod, pNinguno, QUINIELA } from "@/lib/estrategia/probabilidades"

/** n filas idénticas. */
const repetir = (f: MuestraPrediccion, n: number): MuestraPrediccion[] =>
  Array.from({ length: n }, () => ({ ...f }))

describe("validarVsAzar — sin datos", () => {
  it("muestra vacía → null (no se rellena con métricas inventadas)", () => {
    expect(validarVsAzar([])).toBeNull()
  })
  it("filas sin picks (k=0) → null", () => {
    expect(validarVsAzar([{ k: 0, hits2: 1, cabeza: true }])).toBeNull()
  })
})

describe("validarVsAzar — baseline exacta del azar", () => {
  it("k=10: cabeza 10%, hits 1.8 (no 2.0) y ≥1 acierto ≈ 87–92%", () => {
    const r = validarVsAzar(repetir({ k: 10, hits2: 2, cabeza: false }, 1000))!
    expect(r.n).toBe(1000)
    expect(r.azar.pctCabeza).toBe(10)
    // E[hits] = k·P(clase aparece) = 10·(1 − pNinguno(10000,100,20)) = 1.8225 → 1.8
    // (el criterio matchearAciertos cuenta picks distintos, no matches multiconjunto)
    expect(r.azar.hitsPromedio).toBe(1.8)
    expect(r.azar.hitsPromedio).toBeCloseTo(
      10 * (1 - pNinguno(QUINIELA.poolSize, 100, QUINIELA.porSorteo)),
      1,
    )
    expect(r.azar.pctAlMenos1).toBeGreaterThan(85)
    expect(r.azar.pctAlMenos1).toBeLessThan(93)
    expect(r.azar.pctAlMenos1).toBeCloseTo(
      Math.round(pCoincidenciaMod(QUINIELA, 10, 100) * 1000) / 10,
      6,
    )
  })

  it("k=5: azar baja proporcionalmente (cabeza 5%, hits 0.9)", () => {
    const r = validarVsAzar(repetir({ k: 5, hits2: 1, cabeza: false }, 100))!
    expect(r.azar.pctCabeza).toBe(5)
    expect(r.azar.hitsPromedio).toBe(0.9) // 5 · 0.18225 = 0.9113 → 0.9
  })

  it("k variable: el azar se promedia por fila (no se asume k fijo)", () => {
    const r = validarVsAzar([
      { k: 10, hits2: 0, cabeza: false },
      { k: 5, hits2: 0, cabeza: false },
    ])!
    expect(r.azar.pctCabeza).toBe(7.5) // (10 + 5) / 2
    expect(r.azar.hitsPromedio).toBe(1.4) // (1.8225 + 0.9113) / 2 = 1.3669
  })

  it("k mayor a las 100 clases se acota (no lanza)", () => {
    expect(() => validarVsAzar([{ k: 150, hits2: 3, cabeza: true }])).not.toThrow()
    const r = validarVsAzar([{ k: 150, hits2: 3, cabeza: true }])!
    expect(r.azar.pctCabeza).toBe(100)
  })
})

describe("validarVsAzar — veredicto honesto", () => {
  it("muestra consistente con el azar → sin ventaja significativa", () => {
    // 878/1000 con ≥1 acierto ≈ azar (~87.8%) y hits medios 1.756 < 2.0
    const muestra: MuestraPrediccion[] = [
      ...repetir({ k: 10, hits2: 2, cabeza: false }, 878),
      ...repetir({ k: 10, hits2: 0, cabeza: false }, 122),
    ]
    // cabeza exactamente en el 10% que el azar espera
    for (let i = 0; i < 100; i++) muestra[i] = { ...muestra[i], cabeza: true }
    const r = validarVsAzar(muestra)!
    expect(Math.abs(r.z)).toBeLessThan(1.96)
    expect(r.significativo).toBe(false)
    expect(r.superaAzar).toBe(false)
    expect(r.lift).toBeLessThan(1)
    expect(r.observado.pctCabeza).toBe(10)
    expect(r.texto).toContain("Sin ventaja significativa sobre el azar")
  })

  it("muestra muy por encima del azar → ventaja significativa", () => {
    const r = validarVsAzar(repetir({ k: 10, hits2: 3, cabeza: true }, 1000))!
    expect(r.superaAzar).toBe(true)
    expect(r.significativo).toBe(true)
    expect(r.z).toBeGreaterThan(1.96)
    expect(r.observado.hitsPromedio).toBe(3)
    expect(r.observado.pctCabeza).toBe(100)
    expect(r.texto).toContain("Supera al azar de forma significativa")
  })

  it("muestra muy por debajo del azar → empeora significativamente", () => {
    const r = validarVsAzar(repetir({ k: 10, hits2: 0, cabeza: false }, 1000))!
    expect(r.superaAzar).toBe(false)
    expect(r.significativo).toBe(true)
    expect(r.z).toBeLessThan(-1.96)
    expect(r.texto).toContain("Empeora al azar de forma significativa")
  })

  it("lift exacto = observado / esperado", () => {
    const r = validarVsAzar(repetir({ k: 10, hits2: 4, cabeza: false }, 50))!
    const esperado = 10 * (1 - pNinguno(QUINIELA.poolSize, 100, QUINIELA.porSorteo)) // 1.8225
    expect(r.lift).toBeCloseTo(Math.round((4 / esperado) * 1000) / 1000, 3)
  })
})
