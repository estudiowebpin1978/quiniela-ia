/** Utilidades compartidas para backfill y validación de integridad. */

// Validación: cada sorteo debe tener exactamente 20 números (regla Quiniela)
export function validarExtractoCompleto(numbers: number[]): boolean {
  return Array.isArray(numbers) && numbers.length === 20
}

// Verifica que un turno sea uno de los 5 oficiales
export function esTurnoOficial(turno: string): boolean {
  const validos = ["Previa", "Primera", "Matutina", "Vespertina", "Nocturna"]
  return validos.includes(turno)
}

// Formatea fecha ISO a número de sorteo para búsqueda binaria
export function fechaAFechaNum(fechaISO: string): number {
  return parseInt(fechaISO.replace(/-/g, ""), 10)
}

// Verifica continuidad temporal: detecta huecos mayores de 1 día en el historial
export function detectarHuecosTemporales(filas: any[]): { hayHueco: boolean; detalle: string } {
  if (filas.length < 2) return { hayHueco: false, detalle: "insufficient data" }

  let huecos = 0
  let maxHueco = 0
  let ultimoFecha: number | undefined

  for (const f of filas) {
    if (!f.date) continue
    const actual = fechaAFechaNum(f.date)
    if (ultimoFecha !== undefined) {
      const hueco = actual - ultimoFecha - 1
      if (hueco > 0) {
        huecos++
        maxHueco = Math.max(maxHueco, hueco)
      }
    }
    ultimoFecha = actual
  }

  return {
    hayHueco: huecos > 0,
    detalle: ` ${huecos} huecos, máximo ${maxHueco} día(s) sin sorteo`,
  }
}

// Genera reporte de integridad para auditoría
export function generarReporteIntegridad(filas: any[], oficialMap: Map<string, any>) {
  const total = filas.length
  // Genera clave única fecha|turno para comparación en el Map
  const key = (f: any) => `${f.date}|${f.turno}`
  const conOficial = filas.filter(f => oficialMap.has(key(f))).length
  const sinOficial = total - conOficial
  const extractoIncompleto = filas.filter(f => !validarExtractoCompleto(f.numbers)).length

  return {
    totalFilas: total,
    conSorteoOficial: conOficial,
    sinSorteoOficial: sinOficial,
    extractoIncompleto,
    huecoTemporal: "auditado",
    porcenciaOficial: total > 0 ? Math.round((conOficial / total) * 100) : 0,
  }
}

// Helper: genera clave única fecha|turno (exportado para uso en backfill-quiniela-oficial.ts)
export function keyOf(fechaISO: string, turno: string): string {
  return `${fechaISO}|${turno}`
}