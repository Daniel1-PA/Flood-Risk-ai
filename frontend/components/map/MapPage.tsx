import { useEffect, useMemo, useRef, useState } from 'react'
import { WebMercatorViewport } from '@deck.gl/core'
import type { MapViewState } from '@deck.gl/core'
import { TileLayer } from '@deck.gl/geo-layers'
import { BitmapLayer, GeoJsonLayer, TextLayer } from '@deck.gl/layers'
import DeckGL from '@deck.gl/react'
import type { FeatureCollection, Geometry } from 'geojson'
// @ts-ignore: CSS modules are handled by Vite; TypeScript declarations may not be loaded by the editor.
import './MapPage.css'

type StateProperties = {
  NAME: string
  DIVISION: string
  INTPTLAT: string
  INTPTLON: string
}

type CountyProperties = {
  NAME: string
  STATE: string
  INTPTLAT: string
  INTPTLON: string
  AREALAND: number
}

type HydroProperties = {
  GNIS_NAME?: string
  FTYPE?: string
}

type StateCollection = FeatureCollection<Geometry, StateProperties>
type CountyCollection = FeatureCollection<Geometry, CountyProperties>
type HydroCollection = FeatureCollection<Geometry, HydroProperties>
type LandCollection = FeatureCollection<Geometry, Record<string, never>>

type Hydrography = {
  rivers: HydroCollection
  waterBodies: HydroCollection
}

type DetailedCountyData = {
  bounds: string
  collection: CountyCollection
}

type MapLabel = {
  text: string
  position: [number, number]
  size: number
  priority?: number
}

const BOUNDS = {
  west: -125,
  south: 24,
  east: -66,
  north: 50,
}

const MAP_BOUNDS = {
  west: -130,
  south: 14,
  east: -58,
  north: 58,
}

const CENSUS_BASE_URL =
  'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer'
const HYDROGRAPHY_BASE_URL = 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer'
const CONTEXT_LAND_URL =
  'https://raw.githubusercontent.com/johan/world.geo.json/master/countries.geo.json'
const CONTEXT_COUNTRY_IDS = new Set([
  'CAN',
  'MEX',
  'GTM',
  'BLZ',
  'SLV',
  'HND',
  'NIC',
  'CRI',
  'PAN',
  'CUB',
  'BHS',
  'HTI',
  'DOM',
  'JAM',
])
const BASEMAP_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
const BASEMAP_MIN_ZOOM = 4.2
const MAP_MAX_ZOOM = 14
const DETAILED_COUNTIES_MIN_ZOOM = 5
const COUNTY_LABEL_MIN_ZOOM = 6.2
const HYDROGRAPHY_REGIONS = [
  [-125, 37, -95, 50],
  [-95, 37, -66, 50],
  [-125, 24, -95, 37],
  [-95, 24, -66, 37],
] as const

const DIVISION_COLORS: Record<string, [number, number, number]> = {
  '1': [201, 222, 209],
  '2': [216, 229, 214],
  '3': [235, 226, 190],
  '4': [207, 225, 207],
  '5': [238, 204, 154],
  '6': [222, 158, 148],
  '7': [236, 198, 130],
  '8': [213, 230, 212],
  '9': [183, 216, 218],
}

const INITIAL_VIEW_STATE: MapViewState = {
  longitude: -96,
  latitude: 36,
  zoom: 2.8,
  pitch: 0,
  bearing: 0,
}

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

  if (resultRecordCount !== undefined) {
    params.set('resultRecordCount', String(resultRecordCount))
  }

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

async function loadContextLand(signal: AbortSignal): Promise<LandCollection> {
  const data = await loadGeoJson<{ name?: string }>(CONTEXT_LAND_URL, signal)
  return {
    type: 'FeatureCollection',
    features: data.features
      .filter(
        (feature) => typeof feature.id === 'string' && CONTEXT_COUNTRY_IDS.has(feature.id),
      )
      .map((feature) => ({ ...feature, properties: {} })),
  }
}

async function loadHydrography(signal: AbortSignal): Promise<Hydrography> {
  const results = await Promise.all(
    HYDROGRAPHY_REGIONS.flatMap((region) => {
      const bounds = region.join(',')
      return [
        loadGeoJson<HydroProperties>(
          arcGisQueryUrl(
            HYDROGRAPHY_BASE_URL,
            4,
            'GNIS_NAME,FTYPE',
            bounds,
            '0.03',
            500,
          ),
          signal,
        ),
        loadGeoJson<HydroProperties>(
          arcGisQueryUrl(
            HYDROGRAPHY_BASE_URL,
            10,
            'GNIS_NAME,FTYPE',
            bounds,
            '0.03',
            500,
          ),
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

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

function getCoordinates(longitude: string, latitude: string): [number, number] | null {
  const x = Number(longitude)
  const y = Number(latitude)
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
}

function selectReadableLabels(
  labels: MapLabel[],
  viewport: WebMercatorViewport,
  limit: number,
): MapLabel[] {
  const placed: Array<{ left: number; right: number; top: number; bottom: number }> = []
  const visible: MapLabel[] = []

  for (const label of [...labels].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))) {
    const [x, y] = viewport.project(label.position)
    const halfWidth = Math.max(label.text.length * label.size * 0.27, 12) + 2
    const halfHeight = label.size * 0.6 + 2
    const bounds = {
      left: x - halfWidth,
      right: x + halfWidth,
      top: y - halfHeight,
      bottom: y + halfHeight,
    }

    if (
      placed.some(
        (other) =>
          bounds.left < other.right &&
          bounds.right > other.left &&
          bounds.top < other.bottom &&
          bounds.bottom > other.top,
      )
    ) {
      continue
    }

    placed.push(bounds)
    visible.push(label)
    if (visible.length === limit) break
  }

  return visible
}

function MapPage() {
  const [states, setStates] = useState<StateCollection | null>(null)
  const [detailedCounties, setDetailedCounties] = useState<DetailedCountyData | null>(null)
  const [contextLand, setContextLand] = useState<LandCollection | null>(null)
  const [hydrography, setHydrography] = useState<Hydrography | null>(null)
  const [hydrographyError, setHydrographyError] = useState<string | null>(null)
  const [countyDetailError, setCountyDetailError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [viewState, setViewState] = useState<MapViewState>(INITIAL_VIEW_STATE)
  const [showCounties, setShowCounties] = useState(true)
  const [showDivisions, setShowDivisions] = useState(true)
  const [showWater, setShowWater] = useState(true)
  const [selection, setSelection] = useState<string | null>(null)
  const mapCanvasRef = useRef<HTMLDivElement>(null)
  const [mapSize, setMapSize] = useState({ width: 1200, height: 600 })
  const detailedBounds = useMemo(() => {
    if (viewState.zoom < DETAILED_COUNTIES_MIN_ZOOM) return null

    const viewport = new WebMercatorViewport({
      ...viewState,
      width: mapSize.width,
      height: mapSize.height,
    })
    const [visibleWest, visibleSouth, visibleEast, visibleNorth] = viewport.getBounds()
    const west = Math.max(BOUNDS.west, visibleWest)
    const south = Math.max(BOUNDS.south, visibleSouth)
    const east = Math.min(BOUNDS.east, visibleEast)
    const north = Math.min(BOUNDS.north, visibleNorth)

    return west < east && south < north ? `${west},${south},${east},${north}` : null
  }, [mapSize.height, mapSize.width, viewState])

  useEffect(() => {
    const canvas = mapCanvasRef.current
    if (!canvas) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      setMapSize({
        width: Math.max(Math.round(entry.contentRect.width), 1),
        height: Math.max(Math.round(entry.contentRect.height), 1),
      })
    })
    observer.observe(canvas)

    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'FloodRisk AI | Mapa de Estados Unidos'
    return () => {
      document.title = previousTitle
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    Promise.all([
      loadGeoJson<StateProperties>(
        arcGisQueryUrl(
          CENSUS_BASE_URL,
          0,
          'NAME,DIVISION,INTPTLAT,INTPTLON',
          QUERY_BOUNDS,
          '0.001',
        ),
        controller.signal,
      ),
      loadContextLand(controller.signal),
    ])
      .then(([stateData, nearbyCountries]) => {
        setStates(stateData)
        setContextLand(nearbyCountries)
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'No fue posible cargar los límites de Estados Unidos.',
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [retry])

  useEffect(() => {
    if (!detailedBounds) return

    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      const offset = Math.max(0.0001, 0.008 / 2 ** (viewState.zoom - 2)).toFixed(6)

      loadGeoJson<CountyProperties>(
        arcGisQueryUrl(
          CENSUS_BASE_URL,
          1,
          'NAME,STATE,INTPTLAT,INTPTLON,AREALAND',
          detailedBounds,
          offset,
          2000,
        ),
        controller.signal,
      )
        .then((collection) => {
          setDetailedCounties({ bounds: detailedBounds, collection })
          setCountyDetailError(null)
        })
        .catch((loadError: unknown) => {
          if (controller.signal.aborted) return
          setCountyDetailError(
            loadError instanceof Error
              ? `No se pudieron cargar los límites detallados de condados: ${loadError.message}`
              : 'No se pudieron cargar los límites detallados de condados.',
          )
        })
    }, 250)

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [detailedBounds, retry, viewState.zoom])

  useEffect(() => {
    const controller = new AbortController()

    loadHydrography(controller.signal)
      .then(setHydrography)
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return
        setHydrographyError(
          loadError instanceof Error
            ? loadError.message
            : 'No fue posible cargar la hidrografía de Estados Unidos.',
        )
      })

    return () => controller.abort()
  }, [retry])

  const visibleDetailedCounties =
    detailedCounties?.bounds === detailedBounds ? detailedCounties.collection : null

  const labels = useMemo<MapLabel[]>(() => {
    const viewport = new WebMercatorViewport({
      ...viewState,
      width: mapSize.width,
      height: mapSize.height,
    })

    if (viewState.zoom < BASEMAP_MIN_ZOOM) {
      if (!states) return []
      const stateLabels = states.features.flatMap((feature) => {
        const position = getCoordinates(feature.properties.INTPTLON, feature.properties.INTPTLAT)
        return position ? [{ text: feature.properties.NAME, position, size: 12 }] : []
      })
      return selectReadableLabels(stateLabels, viewport, 50)
    }

    if (viewState.zoom < COUNTY_LABEL_MIN_ZOOM || !visibleDetailedCounties) return []

    const [west, south, east, north] = viewport.getBounds()
    const countyLabels = visibleDetailedCounties.features
      .flatMap((feature) => {
        const position = getCoordinates(feature.properties.INTPTLON, feature.properties.INTPTLAT)
        if (!position || position[0] < west || position[0] > east || position[1] < south || position[1] > north) {
          return []
        }
        return [
          {
            text: feature.properties.NAME,
            position,
            size: 10,
            priority: Number(feature.properties.AREALAND) || 0,
          },
        ]
      })
    return selectReadableLabels(countyLabels, viewport, 150)
  }, [mapSize.height, mapSize.width, states, viewState, visibleDetailedCounties])

  const layers = useMemo(() => {
    const mapLayers = []

    mapLayers.push(
      new TileLayer({
        id: 'esri-street-map-basemap',
        data: BASEMAP_URL,
        visible: viewState.zoom >= BASEMAP_MIN_ZOOM,
        minZoom: 0,
        maxZoom: 19,
        tileSize: 256,
        renderSubLayers: (props) => {
          const [[west, south], [east, north]] = props.tile.boundingBox
          return new BitmapLayer(props, {
            data: undefined,
            image: props.data,
            bounds: [west, south, east, north],
            tintColor: [238, 242, 231],
            opacity: 0.7,
          })
        },
      }),
    )

    if (contextLand) {
      mapLayers.push(
        new GeoJsonLayer<Record<string, never>>({
          id: 'nearby-countries-land-context',
          data: contextLand,
          filled: true,
          stroked: true,
          getFillColor: [220, 233, 220, 255],
          getLineColor: [161, 190, 177, 210],
          getLineWidth: 0.8,
          lineWidthMinPixels: 0.7,
          pickable: false,
        }),
      )
    }

    if (states && viewState.zoom < BASEMAP_MIN_ZOOM) {
      mapLayers.push(
        new GeoJsonLayer<StateProperties>({
          id: 'us-land',
          data: states,
          filled: true,
          stroked: false,
          getFillColor: [226, 237, 226, 255],
          pickable: false,
        }),
      )
    }

    const divisionFillOpacity =
      viewState.zoom < BASEMAP_MIN_ZOOM
        ? 205
        : Math.max(0, Math.round((5.2 - viewState.zoom) * 20))

    if (showDivisions && states && divisionFillOpacity > 0) {
      mapLayers.push(
        new GeoJsonLayer<StateProperties>({
          id: 'census-divisions',
          data: states,
          filled: true,
          stroked: false,
          getFillColor: (feature) => [
            ...(DIVISION_COLORS[feature.properties.DIVISION] ?? [213, 226, 216]),
            divisionFillOpacity,
          ],
          pickable: true,
          onClick: ({ object }) => {
            if (object) setSelection(object.properties.NAME)
          },
        }),
      )
    }

    if (showWater && hydrography) {
      mapLayers.push(
        new GeoJsonLayer<HydroProperties>({
          id: 'usgs-water-bodies',
          data: hydrography.waterBodies,
          filled: true,
          stroked: true,
          getFillColor: [169, 208, 217, 225],
          getLineColor: [115, 178, 194, 225],
          getLineWidth: 0.5,
          lineWidthMinPixels: 0.5,
          pickable: true,
          onClick: ({ object }) => {
            if (object) setSelection(object.properties.GNIS_NAME || 'Cuerpo de agua')
          },
        }),
        new GeoJsonLayer<HydroProperties>({
          id: 'usgs-rivers',
          data: hydrography.rivers,
          filled: false,
          stroked: true,
          getLineColor: [84, 164, 188, 220],
          getLineWidth: 1.2,
          lineWidthMinPixels: 0.75,
          pickable: false,
        }),
      )
    }

    if (showCounties && visibleDetailedCounties) {
      mapLayers.push(
        new GeoJsonLayer<CountyProperties>({
          id: 'census-counties',
          data: visibleDetailedCounties,
          filled: false,
          stroked: true,
          getLineColor: [133, 158, 146, 170],
          getLineWidth: 0.7,
          lineWidthMinPixels: 0.45,
          pickable: true,
          onClick: ({ object }) => {
            if (object) setSelection(`${object.properties.NAME}, ${object.properties.STATE}`)
          },
        }),
      )
    }

    if (states) {
      mapLayers.push(
        new GeoJsonLayer<StateProperties>({
          id: 'census-state-borders',
          data: states,
          filled: false,
          stroked: true,
          getLineColor: [98, 132, 120, 235],
          getLineWidth: 1.4,
          lineWidthMinPixels: 1,
          pickable: false,
        }),
      )
    }

    if (labels.length > 0) {
      mapLayers.push(
        new TextLayer<MapLabel>({
          id: 'map-labels',
          data: labels,
          getPosition: (label) => label.position,
          getText: (label) => label.text,
          getSize: (label) => label.size,
          getColor: [58, 82, 82, 235],
          getTextAnchor: 'middle',
          getAlignmentBaseline: 'center',
          characterSet: 'auto',
          fontFamily: 'DM Sans, Segoe UI, sans-serif',
          sizeUnits: 'pixels',
          pickable: false,
        }),
      )
    }

    return mapLayers
  }, [
    contextLand,
    hydrography,
    labels,
    showCounties,
    showDivisions,
    showWater,
    states,
    viewState.zoom,
    visibleDetailedCounties,
  ])

  const labelLevel =
    viewState.zoom < BASEMAP_MIN_ZOOM
      ? 'Estados'
      : viewState.zoom < COUNTY_LABEL_MIN_ZOOM
        ? 'Ciudades'
        : 'Lugares y condados'

  const changeZoom = (amount: number) => {
    setViewState((current) => ({
      ...current,
      zoom: clamp(current.zoom + amount, 2.5, MAP_MAX_ZOOM),
    }))
  }

  return (
    <main className="map-page">
      <header className="map-page-header">
        <div>
          <a className="map-back-link" href="/">
            <span aria-hidden="true">←</span> Resumen
          </a>
          <h1>Mapa de Estados Unidos</h1>
          <p>Estados, condados, divisiones y recursos hídricos</p>
        </div>
        <span className="map-data-badge">Datos geográficos oficiales</span>
      </header>

      <section className="map-card" aria-label="Mapa interactivo de Estados Unidos">
        <div className="map-canvas" ref={mapCanvasRef}>
          <DeckGL
            layers={layers}
            viewState={viewState}
            onViewStateChange={({ viewState: nextViewState }) => {
              const next = nextViewState as MapViewState
              setViewState({
                ...next,
                longitude: clamp(next.longitude, MAP_BOUNDS.west - 2, MAP_BOUNDS.east + 2),
                latitude: clamp(next.latitude, MAP_BOUNDS.south - 2, MAP_BOUNDS.north + 2),
                zoom: clamp(next.zoom, 2.5, MAP_MAX_ZOOM),
              })
            }}
            controller={{ dragPan: true, scrollZoom: true, doubleClickZoom: true }}
            getCursor={({ isDragging, isHovering }) =>
              isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'
            }
          />

          <div className="map-layer-control" aria-label="Capas del mapa">
            <label>
              <input
                type="checkbox"
                checked={showCounties}
                onChange={(event) => setShowCounties(event.target.checked)}
              />
              <span>Condados</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={showDivisions}
                onChange={(event) => setShowDivisions(event.target.checked)}
              />
              <span>Divisiones</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={showWater}
                onChange={(event) => setShowWater(event.target.checked)}
              />
              <span>Ríos y cuerpos de agua</span>
            </label>
          </div>

          <div className="map-zoom-control" aria-label="Controles de zoom">
            <button type="button" aria-label="Acercar" onClick={() => changeZoom(0.6)}>
              +
            </button>
            <button type="button" aria-label="Alejar" onClick={() => changeZoom(-0.6)}>
              −
            </button>
            <button
              type="button"
              aria-label="Restablecer vista"
              onClick={() => {
                setViewState(INITIAL_VIEW_STATE)
                setSelection(null)
              }}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="M12 3.5a8.5 8.5 0 1 0 8.1 11.1M12 7v5l3 2" />
                <path d="M16.5 3.5h4v4" />
              </svg>
            </button>
          </div>

          <div className="map-label-level" role="status" aria-live="polite">
            <span>Nombres visibles</span>
            <strong>{labelLevel}</strong>
          </div>

          {loading && (
            <div className="map-message" role="status">
              Cargando límites de Estados Unidos…
            </div>
          )}

          {(hydrographyError || countyDetailError) && !error && (
            <div className="map-data-warning" role="status">
              {hydrographyError ?? countyDetailError}
              <button
                type="button"
                onClick={() => {
                  setHydrographyError(null)
                  setCountyDetailError(null)
                  setHydrography(null)
                  setRetry((attempt) => attempt + 1)
                }}
              >
                Reintentar
              </button>
            </div>
          )}

          {error && (
            <div className="map-message map-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => {
                  setLoading(true)
                  setError(null)
                  setStates(null)
                  setContextLand(null)
                  setHydrography(null)
                  setHydrographyError(null)
                  setCountyDetailError(null)
                  setRetry((attempt) => attempt + 1)
                }}
              >
                Reintentar
              </button>
            </div>
          )}

          {selection && !loading && (
            <div className="map-selection" role="status">
              <span>Área seleccionada</span>
              <strong>{selection}</strong>
              <button type="button" aria-label="Cerrar selección" onClick={() => setSelection(null)}>
                ×
              </button>
            </div>
          )}

          <div className="map-hint">
            <span aria-hidden="true">↔</span> Arrastra para desplazarte · Usa la rueda para acercar o alejar
          </div>
        </div>

        <footer className="map-footer">
          <div className="map-legend" aria-label="Leyenda de divisiones">
            <span><i className="legend-swatch division-colors" /> Divisiones censales</span>
            <span><i className="legend-swatch water-blue" /> Agua</span>
          </div>
          <span className="map-attribution">
            Mapa base: Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan,
            METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, ©{' '}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noopener noreferrer"
            >
              OpenStreetMap contributors
            </a>{' '}
            and the GIS User Community · Límites: U.S. Census Bureau · Hidrografía: USGS NHD ·
            Países aledaños: Natural Earth
          </span>
        </footer>
      </section>
    </main>
  )
}

export default MapPage
