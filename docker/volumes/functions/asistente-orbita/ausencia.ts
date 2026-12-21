// Saneamiento del prellenado de ausencias/vacaciones propuesto por el modelo.
// Módulo sin dependencias de Deno para poder probarlo con Vitest.

export type TipoAusencia = { codigo: string; nombre: string; usa_horas: boolean }

export type AusenciaPrellenada = {
  tipo_codigo: string | null
  fecha_inicio: string | null
  fecha_fin: string | null
  hora_inicio: string | null
  hora_fin: string | null
  motivo: string | null
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const MAX_MOTIVO = 500

export function esFechaValida(valor: unknown): valor is string {
  if (typeof valor !== 'string' || !FECHA_RE.test(valor)) return false
  const d = new Date(`${valor}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor
}

export function esHoraValida(valor: unknown): valor is string {
  return typeof valor === 'string' && HORA_RE.test(valor)
}

/**
 * Valida y normaliza lo que propone el modelo contra los tipos reales.
 * Devuelve null si no hay nada útil (ni tipo ni fecha de inicio).
 */
export function sanearAusencia(raw: unknown, tipos: TipoAusencia[]): AusenciaPrellenada | null {
  if (raw === null || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>

  const tipo = tipos.find((t) => t.codigo === r.tipo_codigo) ?? null
  const fechaInicio = esFechaValida(r.fecha_inicio) ? r.fecha_inicio : null
  let fechaFin = esFechaValida(r.fecha_fin) ? r.fecha_fin : null
  let horaInicio = esHoraValida(r.hora_inicio) ? r.hora_inicio : null
  let horaFin = esHoraValida(r.hora_fin) ? r.hora_fin : null
  const motivo =
    typeof r.motivo === 'string' && r.motivo.trim() ? r.motivo.trim().slice(0, MAX_MOTIVO) : null

  if (fechaInicio && fechaFin && fechaFin < fechaInicio) fechaFin = null

  if (tipo?.usa_horas) {
    // Medio día: un solo día con rango de horas
    if (fechaInicio) fechaFin = fechaInicio
    if (horaInicio && horaFin && horaFin <= horaInicio) {
      horaInicio = null
      horaFin = null
    }
  } else {
    horaInicio = null
    horaFin = null
  }

  if (!tipo && !fechaInicio) return null
  return {
    tipo_codigo: tipo?.codigo ?? null,
    fecha_inicio: fechaInicio,
    fecha_fin: fechaFin,
    hora_inicio: horaInicio,
    hora_fin: horaFin,
    motivo,
  }
}
