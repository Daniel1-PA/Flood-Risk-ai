import { createElement, lazy, Suspense, useEffect, useId } from 'react'
import { createRoot } from 'react-dom/client'
import {
  API_ORIGIN,
  getCountyCatalog,
  getCountyDashboardAlerts,
  getCountyForecast,
  getCountySummary,
  getInsurancePlan,
  searchCounties,
  type AlertsResponse,
  type County,
  type InsurancePlan,
  type Summary,
} from '../../services/dashboardService'
// Vite resolves the ?raw suffix at build time; TypeScript may lack its client declarations.
// @ts-ignore
import dashboardHtml from './dashboard.html?raw'
// @ts-ignore: Vite provides CSS module handling and type declarations may be absent.
import './dashboard.css'

const CountyDistrictMap = lazy(() =>
  import('../../components/map/CountyDistrictMap').then((module) => ({
    default: module.CountyDistrictMap,
  })),
)

const DEFAULT_FIPS = '48201'
const SVG_NS = 'http://www.w3.org/2000/svg'

// Recibe un número y devuelve su representación localizada.
function formatNumber(value: number | undefined, digits = 0): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('es-MX', {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(value)
}

// Recibe un selector y texto, y actualiza el contenido sin interpretar HTML.
function setText(root: ParentNode, key: string, value: string): void {
  const element = root.querySelector<HTMLElement>(`[data-bind="${key}"]`)
  if (element) element.textContent = value
}

function setVisible(root: ParentNode, key: string, visible: boolean): void {
  const element = root.querySelector<HTMLElement>(`[data-bind="${key}"]`)
  if (element) element.style.display = visible ? '' : 'none'
}

// Recibe el historial anual y actualiza la línea pequeña de una tarjeta.
function renderMiniLine(root: ParentNode, key: string, series: Summary['serie']): void {
  const line = root.querySelector<SVGPolylineElement>(`[data-bind="${key}"]`)
  if (!line) return

  const valid = series.flatMap(([, value], index) =>
    value === null ? [] : [{ value, index }],
  )
  const points = valid
    .map(({ value, index }) => {
      const x = 3 + (index / Math.max(series.length - 1, 1)) * 94
      const y = 31 - (Math.min(Math.max(value, 0), 100) / 100) * 26
      return `${x},${y}`
    })
    .join(' ')
  line.setAttribute('points', valid.length > 1 ? points : '')
}

// Recibe los datos anuales y genera los ejes, el área y los puntos del SVG.
function renderRiskTrend(root: HTMLElement, summary: Summary | null): void {
  const chart = root.querySelector<HTMLElement>('[data-bind="trend-chart"]')
  const empty = root.querySelector<HTMLElement>('[data-bind="trend-empty"]')
  const svg = root.querySelector<SVGSVGElement>('[data-bind="risk-svg"]')
  const series = summary?.serie.filter(
    (point): point is [number, number] => point[1] !== null,
  ) ?? []

  if (!chart || !empty || !svg) return
  if (series.length < 2) {
    chart.style.display = 'none'
    empty.style.display = 'grid'
    svg.replaceChildren()
    setText(root, 'latest-year', '')
    return
  }

  chart.style.display = ''
  empty.style.display = 'none'
  svg.replaceChildren()

  for (const y of [42, 100, 158]) {
    const line = document.createElementNS(SVG_NS, 'line')
    line.setAttribute('x1', '42')
    line.setAttribute('x2', '750')
    line.setAttribute('y1', String(y))
    line.setAttribute('y2', String(y))
    line.setAttribute('class', 'chart-grid')
    svg.append(line)
  }

  const points = series.map(([year, score], index) => ({
    year,
    score,
    x: 42 + (index / (series.length - 1)) * 708,
    y: 158 - (score / 100) * 116,
  }))
  const coordinates = points.map(({ x, y }) => `${x},${y}`).join(' ')

  const area = document.createElementNS(SVG_NS, 'polygon')
  area.setAttribute('class', 'chart-area')
  area.setAttribute('points', `42,158 ${coordinates} 750,158`)
  svg.append(area)

  const line = document.createElementNS(SVG_NS, 'polyline')
  line.setAttribute('class', 'chart-line')
  line.setAttribute('points', coordinates)
  svg.append(line)

  for (const point of points) {
    const circle = document.createElementNS(SVG_NS, 'circle')
    circle.setAttribute('class', 'chart-dot')
    circle.setAttribute('cx', String(point.x))
    circle.setAttribute('cy', String(point.y))
    circle.setAttribute('r', '3')
    const title = document.createElementNS(SVG_NS, 'title')
    title.textContent = `${point.year}: ${formatNumber(point.score)}`
    circle.append(title)
    svg.append(circle)
  }

  setText(root, 'first-year', String(points[0].year))
  setText(root, 'middle-year', String(points[Math.floor(points.length / 2)].year))
  setText(root, 'last-year', String(points[points.length - 1].year))
  setText(root, 'latest-year', `Último dato: ${points[points.length - 1].year}`)
}

// Recibe las alertas del backend y agrega filas usando nodos de texto seguros.
function renderAlerts(
  root: HTMLElement,
  response: AlertsResponse | null,
  loading: boolean,
  districtId: string | null = null,
): void {
  const list = root.querySelector<HTMLUListElement>('[data-bind="alerts-list"]')
  const donut = root.querySelector<HTMLElement>('[data-bind="alert-donut"]')
  if (!list || !donut) return

  const feedAvailable = response?.fuente_disponible === true
  const activeAlerts = feedAvailable
    ? response.alertas.filter((alert) =>
        (alert.severidad === 'Severa' || alert.severidad === 'Moderada') &&
        (!districtId || alert.distrito_id === districtId),
      )
    : []
  const severeCount = activeAlerts.filter((alert) => alert.severidad === 'Severa').length
  const moderateCount = activeAlerts.filter((alert) => alert.severidad === 'Moderada').length

  list.replaceChildren()
  setText(
    root,
    'alerts-count',
    loading
      ? 'Cargando alertas…'
      : feedAvailable
        ? `${activeAlerts.length} activas${districtId ? ' en el distrito' : ' en el condado'}`
        : response
          ? 'Fuente no disponible'
          : 'Alertas no disponibles',
  )
  setText(
    root,
    'alert-count',
    feedAvailable ? formatNumber(activeAlerts.length) : '—',
  )
  setText(
    root,
    'alert-severities',
    loading
      ? 'Consultando el backend'
      : feedAvailable
        ? `${severeCount} severas · ${moderateCount} moderadas`
        : 'Sin feed de alertas activas',
  )
  setText(
    root,
    'alert-status',
    loading
      ? 'Consultando'
      : feedAvailable
        ? response.simulado
          ? 'Simuladas'
          : 'Seguimiento'
        : 'Sin fuente',
  )

  donut.style.display = feedAvailable ? '' : 'none'
  donut.style.background = feedAvailable
    ? `conic-gradient(#e85a63 0 ${(activeAlerts.length ? severeCount / activeAlerts.length : 0) * 100}%, #f5b848 0 100%)`
    : ''

  setText(
    root,
    'alerts-note',
    loading
      ? 'Consultando el backend para esta ubicación.'
      : feedAvailable
        ? response.simulado
          ? 'Alertas plantadas para demostración; no son avisos oficiales.'
          : 'Se muestran únicamente alertas moderadas o severas recibidas del backend.'
        : response
          ? 'El backend no tiene una fuente de alertas activas conectada.'
          : 'No fue posible consultar las alertas del backend.',
  )

  if (!activeAlerts.length) {
    setText(
      root,
      'alerts-empty',
      loading
        ? 'Cargando alertas…'
        : feedAvailable
          ? `No hay alertas moderadas o severas activas para este ${districtId ? 'distrito' : 'condado'}.`
          : response
            ? 'El backend no proporciona una fuente de alertas activas.'
            : 'No se pudo consultar el flujo de alertas.',
    )
    setVisible(root, 'alerts-list', false)
    setVisible(root, 'alerts-empty', true)
    return
  }

  for (const alert of activeAlerts) {
    const row = document.createElement('li')
    row.className = 'alert-row'

    const icon = document.createElement('span')
    icon.className = `alert-symbol ${alert.severidad === 'Severa' ? 'severe' : 'moderate'}`
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('width', '14')
    svg.setAttribute('height', '14')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '1.7')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    const warning = document.createElementNS(SVG_NS, 'path')
    warning.setAttribute('d', 'm12 3 9 16H3L12 3Z')
    const exclamation = document.createElementNS(SVG_NS, 'path')
    exclamation.setAttribute('d', 'M12 9v4m0 3h.01')
    svg.append(warning, exclamation)
    icon.append(svg)

    const copy = document.createElement('div')
    copy.className = 'alert-copy'
    const title = document.createElement('strong')
    title.textContent = alert.titulo
    const description = document.createElement('span')
    description.textContent = alert.descripcion
    copy.append(title, description)

    const severity = document.createElement('div')
    severity.className = `severity ${alert.severidad === 'Severa' ? 'severe-text' : ''}`
    const severityName = document.createElement('strong')
    severityName.textContent = alert.severidad
    const time = document.createElement('span')
    time.textContent = `${alert.hace_minutos} min`
    severity.append(severityName, time)

    row.append(icon, copy, severity)
    list.append(row)
  }

  setVisible(root, 'alerts-list', true)
  setVisible(root, 'alerts-empty', false)
}

// Recibe el plan del API y escribe sus campos en el bloque de recomendación.
function renderInsurance(
  root: HTMLElement,
  plan: InsurancePlan | null,
  summary: Summary | null,
  countyLabel: string,
  loading: boolean,
): void {
  const bullets = root.querySelector<HTMLUListElement>('[data-bind="insurance-bullets"]')
  if (!bullets) return

  if (!plan) {
    setVisible(root, 'insurance-body', false)
    setVisible(root, 'insurance-empty', true)
    setText(root, 'insurance-empty', loading ? 'Cargando recomendación…' : 'Recomendación no disponible.')
    return
  }

  setVisible(root, 'insurance-body', true)
  setVisible(root, 'insurance-empty', false)
  setText(root, 'insurance-county', countyLabel)
  setText(
    root,
    'insurance-category',
    `${summary?.categoria ?? '—'} · ${formatNumber(summary?.indice_general)}/100`,
  )
  setText(root, 'insurance-policy', plan.poliza)
  setText(root, 'insurance-description', plan.descripcion)
  setText(root, 'insurance-disclaimer', plan.disclaimer)
  bullets.replaceChildren()
  for (const bullet of plan.bullets.slice(0, 2)) {
    const item = document.createElement('li')
    item.textContent = bullet
    bullets.append(item)
  }
}

// Recibe los datos del condado y actualiza todos los valores históricos.
function renderSummary(root: HTMLElement, summary: Summary | null, countyLabel: string): void {
  setText(root, 'county-name', countyLabel)
  setText(
    root,
    'freshness',
    summary
      ? `Datos históricos hasta ${summary.anio_dato} · ${summary.total_distritos} distritos disponibles`
      : 'Conectando con el servicio de riesgo',
  )
  setText(root, 'score', formatNumber(summary?.indice_general))
  setText(root, 'score-year', summary ? `vs. ${summary.anio_dato - 1}` : 'Índice histórico')
  setText(root, 'score-category', summary?.categoria ?? '—')
  setText(root, 'status-county', summary?.condado ?? 'Condado seleccionado')
  setText(root, 'status-category', summary?.categoria ?? 'Sin categoría')
  setText(root, 'status-score', formatNumber(summary?.indice_general))
  setText(root, 'event-count', formatNumber(summary?.eventos_historicos))
  setText(
    root,
    'event-window',
    summary ? `${summary.ventana_eventos[0]}–${summary.ventana_eventos[1]} · NFIP` : 'Periodo disponible en el historial',
  )
  setText(
    root,
    'annual-change',
    summary
      ? `${summary.variacion_anual_pct > 0 ? '+' : ''}${formatNumber(summary.variacion_anual_pct, 1)}`
      : '—',
  )
  setText(
    root,
    'change-detail',
    summary
      ? `Índice ${formatNumber(summary.indice_anterior)} → ${formatNumber(summary.indice_general)}`
      : 'Comparación interanual',
  )
  setText(
    root,
    'change-label',
    summary
      ? summary.variacion_anual_pct > 0
        ? 'Riesgo en aumento'
        : summary.variacion_anual_pct < 0
          ? 'Riesgo en descenso'
          : 'Riesgo estable'
      : '—',
  )
  setText(root, 'history-period', summary ? `${summary.ventana_eventos[0]}–${summary.ventana_eventos[1]}` : 'Histórico')
  setText(root, 'history-events', formatNumber(summary?.eventos_historicos))
  setText(root, 'history-claims', formatNumber(summary?.reclamos_nfip))
  setText(root, 'history-paid', summary ? `$${formatNumber(summary.pagado_nfip_usd)}` : '—')

  const meter = root.querySelector<HTMLElement>('[data-bind="risk-meter"]')
  if (meter) meter.style.width = `${Math.min(summary?.indice_general ?? 0, 100)}%`
  const meterTrack = root.querySelector<HTMLElement>('.risk-meter')
  meterTrack?.setAttribute('aria-label', `Índice de riesgo ${summary?.indice_general ?? 0} de 100`)

  const changeLabel = root.querySelector<HTMLElement>('[data-bind="change-label"]')
  changeLabel?.classList.toggle('risk-high', Boolean(summary && summary.variacion_anual_pct > 0))
  changeLabel?.classList.toggle('risk-low', !summary || summary.variacion_anual_pct <= 0)

  const series = summary?.serie ?? []
  renderMiniLine(root, 'score-sparkline', series)
  renderMiniLine(root, 'change-sparkline', series)
  renderRiskTrend(root, summary)
}

function setApiNotice(root: HTMLElement, message: string): void {
  const notice = root.querySelector<HTMLElement>('[data-bind="api-notice"]')
  if (!notice) return
  notice.textContent = message
  notice.style.display = message ? 'block' : 'none'
}

function Dashboard() {
  const mountId = useId()

  useEffect(() => {
    const mount = document.getElementById(mountId)
    if (!mount) return

    const parsedHtml = new DOMParser().parseFromString(dashboardHtml, 'text/html')
    const template = parsedHtml.querySelector<HTMLTemplateElement>('#dashboard-template')
    if (!template) throw new Error('No se encontró la plantilla HTML del dashboard.')
    mount.replaceChildren(template.content.cloneNode(true))

    const root = mount.querySelector<HTMLElement>('.dashboard-shell')
    const countyPicker = mount.querySelector<HTMLSelectElement>('[data-bind="county-picker"]')
    const mapHost = mount.querySelector<HTMLElement>('[data-bind="map-root"]')
    if (!root || !countyPicker || !mapHost) throw new Error('La plantilla del dashboard está incompleta.')
    const mapRoot = createRoot(mapHost)

    const catalogController = new AbortController()
    let activeController: AbortController | null = null
    let selectedFips = DEFAULT_FIPS
    let availableCounties: County[] = []
    let selectedDistrictId: string | null = null
    let currentAlerts: AlertsResponse | null = null
    let alertsLoading = false

    // Recibe un FIPS, consulta el resumen y las secciones asociadas, y muestra sus resultados.
    const loadCounty = async (fips: string): Promise<void> => {
      selectedFips = fips
      selectedDistrictId = null
      currentAlerts = null
      alertsLoading = true
      countyPicker.value = fips
      activeController?.abort()
      activeController = new AbortController()
      const { signal } = activeController
      const selectedOption = Array.from(countyPicker.options).find((option) => option.value === fips)
      const countyLabel = selectedOption?.textContent ?? 'Condado seleccionado'

      mapRoot.render(createElement(
        Suspense,
        {
          fallback: createElement('div', { className: 'county-map-loading', role: 'status' }, 'Cargando el mapa del condado…'),
        },
        createElement(CountyDistrictMap, {
          fips: Number(fips),
          countyLabel,
          availableCounties,
          apiBaseUrl: API_ORIGIN,
          onSelectCounty: (selectedFips: number) => {
            void loadCounty(String(selectedFips))
          },
          onSelectDistrict: (districtId: string | null) => {
            selectedDistrictId = districtId
            renderAlerts(root, currentAlerts, alertsLoading, selectedDistrictId)
          },
        }),
      ))
      renderSummary(root, null, countyLabel)
      renderAlerts(root, null, true)
      renderInsurance(root, null, null, countyLabel, true)
      renderRiskTrend(root, null)
      setText(root, 'forecast-probability', '—')
      setText(root, 'forecast-confidence', '—')
      setText(root, 'forecast-title', 'Pronóstico no disponible')
      setText(
        root,
        'forecast-summary',
        fips === DEFAULT_FIPS
          ? 'La estimación aparecerá cuando el backend esté disponible.'
          : 'La simulación hidrológica local solo está configurada para Harris County, TX.',
      )
      setVisible(root, 'insurance-body', false)
      setApiNotice(root, '')

      const [summaryResult, alertsResult, forecastResult] = await Promise.allSettled([
        getCountySummary(fips, signal),
        getCountyDashboardAlerts(fips, signal),
        getCountyForecast(fips, signal),
      ])
      if (signal.aborted) return

      const summary = summaryResult.status === 'fulfilled' ? summaryResult.value : null
      const alerts = alertsResult.status === 'fulfilled' ? alertsResult.value : null
      const forecast = forecastResult.status === 'fulfilled' ? forecastResult.value : null
      currentAlerts = alerts
      alertsLoading = false
      let failed = !summary || !alerts || !forecast

      renderSummary(root, summary, summary?.condado ?? countyLabel)
      renderAlerts(root, alerts, false, selectedDistrictId)
      renderInsurance(root, null, summary, summary?.condado ?? countyLabel, true)

      if (forecast) {
        setText(root, 'forecast-probability', `${formatNumber(forecast.probabilidad_inundacion_pct, 1)}%`)
        setText(root, 'forecast-confidence', `${formatNumber(forecast.confianza_modelo_pct, 1)}%`)
        setText(root, 'forecast-title', forecast.titulo_tendencia)
        setText(
          root,
          'forecast-summary',
          fips === DEFAULT_FIPS
            ? forecast.resumen_hidrologico
            : 'La simulación hidrológica local solo está configurada para Harris County, TX.',
        )
        const probabilityMeter = root.querySelector<HTMLElement>('[data-bind="probability-meter"]')
        const confidenceMeter = root.querySelector<HTMLElement>('[data-bind="confidence-meter"]')
        if (probabilityMeter) {
          probabilityMeter.style.width = `${Math.min(Math.max(forecast.probabilidad_inundacion_pct, 0), 100)}%`
        }
        if (confidenceMeter) {
          confidenceMeter.style.width = `${Math.min(Math.max(forecast.confianza_modelo_pct, 0), 100)}%`
        }
      }

      let insurance: InsurancePlan | null = null
      if (summary) {
        try {
          insurance = await getInsurancePlan(
            summary.categoria,
            fips === DEFAULT_FIPS ? 'Brays Bayou' : null,
            signal,
          )
        } catch {
          if (signal.aborted) return
          failed = true
        }
      }
      if (signal.aborted) return

      renderInsurance(root, insurance, summary, summary?.condado ?? countyLabel, false)
      setApiNotice(
        root,
        failed
          ? 'Algunos datos no están disponibles. Revisa que el backend y el modelo estén activos.'
          : '',
      )
    }

    const onCountyChange = () => {
      void loadCounty(countyPicker.value)
    }
    countyPicker.addEventListener('change', onCountyChange)

    // Recibe los catálogos del backend, llena el selector y carga Harris County al iniciar.
    const loadCatalog = async (): Promise<void> => {
      const [catalog, harris] = await Promise.all([
        getCountyCatalog(catalogController.signal),
        searchCounties('Harris', 'TX', 5, catalogController.signal),
      ])
      if (catalogController.signal.aborted) return

      const uniqueCounties = Array.from(
        new Map([...catalog.items, ...harris.items].map((county) => [county.fips, county])).values(),
      )
      availableCounties = uniqueCounties
      setText(root, 'map-subtitle', `Estados Unidos · ${uniqueCounties.length} regiones con información`)
      const options = uniqueCounties.map((county) => {
        const option = document.createElement('option')
        option.value = String(county.fips)
        option.textContent = county.etiqueta
        return option
      })
      countyPicker.replaceChildren(...options)
      countyPicker.disabled = false

      if (!uniqueCounties.some((county) => String(county.fips) === DEFAULT_FIPS) && uniqueCounties[0]) {
        selectedFips = String(uniqueCounties[0].fips)
      }
      countyPicker.value = selectedFips
      await loadCounty(selectedFips)
    }

    void loadCatalog().catch(() => {
      if (catalogController.signal.aborted) return
      setApiNotice(root, 'No se pudo conectar con el backend. Inicia FastAPI para cargar los datos.')
      renderSummary(root, null, 'Condado de Harris, TX')
      renderAlerts(root, null, false)
      renderInsurance(root, null, null, 'Condado de Harris, TX', false)
      renderRiskTrend(root, null)
    })

    return () => {
      catalogController.abort()
      activeController?.abort()
      countyPicker.removeEventListener('change', onCountyChange)
      queueMicrotask(() => mapRoot.unmount())
      mount.replaceChildren()
    }
  }, [mountId])

  return createElement('div', { id: mountId })
}

export default Dashboard
