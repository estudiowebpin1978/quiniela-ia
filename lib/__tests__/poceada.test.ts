import { describe, it, expect } from "vitest"
import {
  formatoNumero,
  seleccionarObjetivo,
  fechaLarga,
  momentoLargo,
  type PrediccionFila,
} from "../poceada"

function fila(overrides: Partial<PrediccionFila>): PrediccionFila {
  return {
    sorteo_objetivo: 5812,
    ranking: 1,
    combinacion: [4, 20, 48, 52, 63, 64, 71, 83],
    score: 3.75,
    aciertos: null,
    evaluado: false,
    created_at: "2026-11-30T03:32:44+00:00",
    ...overrides,
  }
}

describe("formatoNumero", () => {
  it("rellena a dos dígitos", () => {
    expect(formatoNumero(0)).toBe("00")
    expect(formatoNumero(4)).toBe("04")
    expect(formatoNumero(71)).toBe("71")
    expect(formatoNumero(99)).toBe("99")
  })
})

describe("seleccionarObjetivo", () => {
  it("sin filas devuelve objetivo null y nada de datos", () => {
    expect(seleccionarObjetivo([])).toEqual({
      objetivo: null,
      predicciones: [],
      generadoEn: null,
    })
  })

  it("elige el concurso más alto aunque haya filas de otros", () => {
    const filas = [
      fila({ sorteo_objetivo: 5811, ranking: 1 }),
      fila({ sorteo_objetivo: 5812, ranking: 2 }),
      fila({ sorteo_objetivo: 5812, ranking: 1 }),
    ]

    const res = seleccionarObjetivo(filas)

    expect(res.objetivo).toBe(5812)
    expect(res.predicciones).toHaveLength(2)
    expect(res.predicciones.map((p) => p.ranking)).toEqual([1, 2])
  })

  it("ordena por ranking aunque las filas lleguen desordenadas", () => {
    const filas = [
      fila({ ranking: 5 }),
      fila({ ranking: 1 }),
      fila({ ranking: 3 }),
    ]

    const res = seleccionarObjetivo(filas)

    expect(res.predicciones.map((p) => p.ranking)).toEqual([1, 3, 5])
  })

  it("propaga score, aciertos y evaluado tal cual", () => {
    const res = seleccionarObjetivo([
      fila({ ranking: 1, score: 3.7518, aciertos: null, evaluado: false }),
      fila({ ranking: 2, score: 3.6943, aciertos: 3, evaluado: true }),
    ])

    expect(res.predicciones[0]).toEqual({
      ranking: 1,
      combinacion: [4, 20, 48, 52, 63, 64, 71, 83],
      score: 3.7518,
      aciertos: null,
      evaluado: false,
    })
    expect(res.predicciones[1].aciertos).toBe(3)
    expect(res.predicciones[1].evaluado).toBe(true)
  })

  it("generadoEn es el timestamp más reciente del objetivo", () => {
    const res = seleccionarObjetivo([
      fila({ ranking: 1, created_at: "2026-11-30T03:32:44+00:00" }),
      fila({ ranking: 2, created_at: "2026-11-30T09:10:00+00:00" }),
    ])

    expect(res.generadoEn).toBe("2026-11-30T09:10:00+00:00")
  })

  it("tolera created_at vacío sin romper", () => {
    const res = seleccionarObjetivo([
      fila({ ranking: 1, created_at: "" }),
      fila({ ranking: 2, created_at: "" }),
    ])

    expect(res.generadoEn).toBeNull()
  })
})

describe("fechaLarga", () => {
  it("formatea la fecha oficial en español", () => {
    const s = fechaLarga("2026-11-28")
    expect(s).toContain("28")
    expect(s).toContain("noviembre")
    expect(s).toContain("2026")
  })

  it("devuelve el texto crudo si la fecha no se puede parsear", () => {
    expect(fechaLarga("no-es-fecha")).toBe("no-es-fecha")
  })
})

describe("momentoLargo", () => {
  it("formatea un timestamp ISO", () => {
    const s = momentoLargo("2026-11-30T03:32:44+00:00")
    expect(s).toContain("30")
    expect(s).toContain("2026")
  })

  it("devuelve el texto crudo si no es una fecha válida", () => {
    expect(momentoLargo("basura")).toBe("basura")
  })
})
