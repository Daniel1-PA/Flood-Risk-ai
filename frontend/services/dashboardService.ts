import { API_ORIGIN } from './apiConfig'

export { API_ORIGIN } from './apiConfig'

const API_BASE = `${API_ORIGIN}/api/v1`

export type County = {
  fips: number
  etiqueta: string
  nombre: string
  estado: string
  score?: number
  categoria?: string
}

export type Summary = {
  fips: number
  condado: string
  anio_dato: number
  total_distritos: number
  indice_general: number
  indice_anterior: number
  categoria: string
  variacion_anual_pct: number
  serie: Array<[number, number | null]>
  eventos_historicos: number
  ventana_eventos: [number, number]
  reclamos_nfip: number
  pagado_nfip_usd: number
}

export type Alert = {
  id: string
  distrito_id: string
  titulo: string
  descripcion: string
  severidad: 'Severa' | 'Moderada'
  hace_minutos: number
}

export type AlertsResponse = {
  total: number
  severas: number
  moderadas: number
  alertas: Alert[]
  fuente_disponible: boolean
  simulado?: boolean
}

export type Forecast = {
  probabilidad_inundacion_pct: number
  confianza_modelo_pct: number
  titulo_tendencia: string
  resumen_hidrologico: string
}

export type InsurancePlan = {
  poliza: string
  descripcion: string
  bullets: string[]
  disclaimer: string
}

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { signal })
  if (!response.ok) throw new Error(`La API respondió con estado ${response.status}`)
  return (await response.json()) as T
}

export function getCountyCatalog(signal: AbortSignal): Promise<{ items: County[] }> {
  return getJson<{ items: County[] }>('/condados?limit=50', signal)
}

export function searchCounties(
  query: string,
  state: string,
  limit: number,
  signal: AbortSignal,
): Promise<{ items: County[] }> {
  const params = new URLSearchParams({ q: query, estado: state, limit: String(limit) })
  return getJson<{ items: County[] }>(`/condados?${params}`, signal)
}

export function getCountySummary(fips: string, signal: AbortSignal): Promise<Summary> {
  return getJson<Summary>(`/condados/${encodeURIComponent(fips)}/resumen`, signal)
}

export function getCountyDashboardAlerts(
  fips: string,
  signal: AbortSignal,
): Promise<AlertsResponse> {
  return getJson<AlertsResponse>(`/condados/${encodeURIComponent(fips)}/alertas?n=10&severidad=todas`, signal)
}

export function getCountyForecast(fips: string, signal: AbortSignal): Promise<Forecast> {
  return getJson<Forecast>(`/condados/${encodeURIComponent(fips)}/pronostico`, signal)
}

export function getInsurancePlan(
  category: string,
  bayou: string | null,
  signal: AbortSignal,
): Promise<InsurancePlan> {
  const params = new URLSearchParams({ categoria: category })
  if (bayou) params.set('bayou', bayou)
  return getJson<InsurancePlan>(`/seguro?${params}`, signal)
}

