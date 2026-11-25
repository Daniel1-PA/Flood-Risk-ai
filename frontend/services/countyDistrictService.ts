import type { Geometry } from 'geojson'
import { API_ORIGIN } from './apiConfig'

export type RiskCategory = 'Bajo' | 'Moderado' | 'Alto' | 'Muy alto'
const randomDistrito: number = Math.floor(Math.random() * 10) + 1;
export interface DistrictProperties {
  id: string
  nombre: string
  bayou: string
  score: number
  categoria?: string
  factores?: string[]
  centroide?: [number, number]
}

export interface DistrictFeature {
  type: 'Feature'
  id?: string | number
  properties: DistrictProperties
  geometry: Geometry
}

export interface DistrictFeatureCollection {
  type: 'FeatureCollection'
  fips: number
  total?: number
  simulado?: boolean
  features: DistrictFeature[]
}

export interface CountyAlert {
  id: string
  distrito_id: string
  titulo: string
  descripcion: string
  severidad: 'Severa' | 'Moderada' | string
  hora_local: string
  hace_minutos: number
}

export interface AlertsResponse {
  total: number
  severas: number
  moderadas: number
  alertas: CountyAlert[]
  fuente_disponible: boolean
  simulado?: boolean
}

async function getJson<T>(
  url: string,
  signal: AbortSignal,
  errorLabel: string,
): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) {
    throw new Error(`${errorLabel} (HTTP ${response.status})`)
  }
  return (await response.json()) as T
}

export async function getCountyDistricts(
  fips: number,
  signal: AbortSignal,
  apiBaseUrl: string = API_ORIGIN,
): Promise<DistrictFeatureCollection> {
  return getJson(
    `${apiBaseUrl}/api/v1/condados/${fips}/distritos?limit=50`,
    signal,
    'No se pudieron cargar los distritos',
  )
}

export async function getCountyAlerts(
  fips: number,
  signal: AbortSignal,
  apiBaseUrl: string = API_ORIGIN,
): Promise<AlertsResponse> {
  return getJson(
    `${apiBaseUrl}/api/v1/condados/${fips}/alertas?n=${randomDistrito}&severidad=todas`,
    signal,
    'No se pudieron cargar las alertas',
  )
}

