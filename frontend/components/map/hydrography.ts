import type { FeatureCollection, Geometry } from 'geojson'

export type RiverProperties = {
  GNIS_NAME?: string
  FTYPE?: string
}

export type RiverCollection = FeatureCollection<Geometry, RiverProperties>

const HYDROGRAPHY_BASE_URL =
  'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer'

export async function loadRivers(
  bounds: [[number, number], [number, number]],
  signal: AbortSignal,
): Promise<RiverCollection> {
  const [[west, south], [east, north]] = bounds
  const params = new URLSearchParams({
    where: '1=1',
    outFields: 'GNIS_NAME,FTYPE',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
    geometry: `${west},${south},${east},${north}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    maxAllowableOffset: '0.001',
    resultRecordCount: '1000',
  })
  const response = await fetch(
    `${HYDROGRAPHY_BASE_URL}/4/query?${params.toString()}`,
    { signal },
  )
  if (!response.ok) {
    throw new Error(`El servicio hidrográfico respondió con estado ${response.status}.`)
  }

  const data = (await response.json()) as RiverCollection
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error('El servicio hidrográfico devolvió datos GeoJSON no válidos.')
  }

  return data
}
