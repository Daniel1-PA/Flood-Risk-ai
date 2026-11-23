import type { FeatureCollection, Geometry } from 'geojson'

export const COUNTY_MAP_STYLE_URL =
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json'
export const US_BASEMAP_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'

export type StateProperties = {
  NAME: string
  DIVISION: string
  INTPTLAT: string
  INTPTLON: string
}

export type CountyProperties = {
  NAME: string
  STATE: string
  INTPTLAT: string
  INTPTLON: string
  AREALAND: number
}

export type HydroProperties = {
  GNIS_NAME?: string
  FTYPE?: string
}

export type StateCollection = FeatureCollection<Geometry, StateProperties>
export type CountyCollection = FeatureCollection<Geometry, CountyProperties>
export type HydroCollection = FeatureCollection<Geometry, HydroProperties>
export type LandCollection = FeatureCollection<Geometry, Record<string, never>>

export type Hydrography = {
  rivers: HydroCollection
  waterBodies: HydroCollection
}

const BOUNDS = { west: -125, south: 24, east: -66, north: 50 }
const CENSUS_BASE_URL =
  'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer'
const HYDROGRAPHY_BASE_URL = 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer'
const CONTEXT_LAND_URL =
  'https://raw.githubusercontent.com/johan/world.geo.json/master/countries.geo.json'
const CONTEXT_COUNTRY_IDS = new Set([
  'CAN', 'MEX', 'GTM', 'BLZ', 'SLV', 'HND', 'NIC', 'CRI', 'PAN', 'CUB', 'BHS', 'HTI', 'DOM', 'JAM',
])
const HYDROGRAPHY_REGIONS = [
  [-125, 37, -95, 50],
  [-95, 37, -66, 50],
  [-125, 24, -95, 37],
  [-95, 24, -66, 37],
] as const
const QUERY_BOUNDS = `${BOUNDS.west},${BOUNDS.south},${BOUNDS.east},${BOUNDS.north}`

function arcGisQueryUrl(
  baseUrl: string,
  layerId: number,
  outFields: string,
  geometry: string,
  offset: string,
  resultRecordCount?: number,
): string {
  const params = new URLSearchParams({
    where: '1=1',
    outFields,
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
    geometry,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    maxAllowableOffset: offset,
  })

  if (resultRecordCount !== undefined) params.set('resultRecordCount', String(resultRecordCount))
  return `${baseUrl}/${layerId}/query?${params.toString()}`
}

async function loadGeoJson<TProperties>(
  url: string,
  signal: AbortSignal,
): Promise<FeatureCollection<Geometry, TProperties>> {
  const response = await fetch(url, { signal })
  if (!response.ok) {
    throw new Error(`El servicio cartográfico respondió con estado ${response.status}.`)
  }
  const data = (await response.json()) as FeatureCollection<Geometry, TProperties>
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error('El servicio cartográfico devolvió datos GeoJSON no válidos.')
  }
  return data
}

export function getStates(signal: AbortSignal): Promise<StateCollection> {
  return loadGeoJson(
    arcGisQueryUrl(
      CENSUS_BASE_URL,
      0,
      'NAME,DIVISION,INTPTLAT,INTPTLON',
      QUERY_BOUNDS,
      '0.001',
    ),
    signal,
  )
}

export function getDetailedCounties(
  bounds: string,
  offset: string,
  signal: AbortSignal,
): Promise<CountyCollection> {
  return loadGeoJson(
    arcGisQueryUrl(
      CENSUS_BASE_URL,
      1,
      'NAME,STATE,INTPTLAT,INTPTLON,AREALAND',
      bounds,
      offset,
      2000,
    ),
    signal,
  )
}

export async function getContextLand(signal: AbortSignal): Promise<LandCollection> {
  const data = await loadGeoJson<{ name?: string }>(CONTEXT_LAND_URL, signal)
  return {
    type: 'FeatureCollection',
    features: data.features
      .filter((feature) => typeof feature.id === 'string' && CONTEXT_COUNTRY_IDS.has(feature.id))
      .map((feature) => ({ ...feature, properties: {} })),
  }
}

export async function getHydrography(signal: AbortSignal): Promise<Hydrography> {
  const results = await Promise.all(
    HYDROGRAPHY_REGIONS.flatMap((region) => {
      const bounds = region.join(',')
      return [
        loadGeoJson<HydroProperties>(
          arcGisQueryUrl(HYDROGRAPHY_BASE_URL, 4, 'GNIS_NAME,FTYPE', bounds, '0.03', 500),
          signal,
        ),
        loadGeoJson<HydroProperties>(
          arcGisQueryUrl(HYDROGRAPHY_BASE_URL, 10, 'GNIS_NAME,FTYPE', bounds, '0.03', 500),
          signal,
        ),
      ]
    }),
  )

  return {
    rivers: {
      type: 'FeatureCollection',
      features: results.filter((_, index) => index % 2 === 0).flatMap(({ features }) => features),
    },
    waterBodies: {
      type: 'FeatureCollection',
      features: results.filter((_, index) => index % 2 === 1).flatMap(({ features }) => features),
    },
  }
}
