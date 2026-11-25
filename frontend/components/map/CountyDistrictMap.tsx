
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { GeoJsonLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import {
  getDetailedCounties,
  getStates,
  type CountyCollection,
  type CountyProperties,
  type StateCollection,
  type StateProperties,
} from "../../services/mapService";
import { getCountyAlerts, getCountyDistricts } from "../../services/countyDistrictService";
import { COUNTY_MAP_STYLE_URL } from "../../services/mapService";
import type {
  AlertsResponse,
  CountyAlert,
  DistrictFeatureCollection,
  RiskCategory,
} from "../../services/countyDistrictService";
import { loadRivers, type RiverCollection } from "../../services/hydrographyService";
import type { County } from "../../services/dashboardService";

export type {
  AlertsResponse,
  CountyAlert,
  DistrictFeature,
  DistrictFeatureCollection,
  DistrictProperties,
  RiskCategory,
} from "../../services/countyDistrictService";

interface NormalizedDistrict {
  id: string;
  nombre: string;
  bayou: string;
  score: number;
  category: RiskCategory;
  factores: string[];
  center: [number, number];
  geometry: GeoJSON.Geometry;
  alerts: CountyAlert[];
  hasSevereAlert: boolean;
}

interface CountyDistrictMapProps {
  fips: number;
  countyLabel?: string;
  availableCounties?: County[];
  apiBaseUrl?: string;
  riversGeoJson?: RiverCollection | null;
  onSelectDistrict?: (districtId: string | null) => void;
  onSelectCounty?: (fips: number) => void;
}

type MapRegion = County & { center: [number, number] };
type MapRegionLabel = MapRegion & { labelOffset: [number, number] };

const COUNTY_MAP_CENTERS: Record<number, [number, number]> = {
  12086: [-80.5, 25.6],
  17031: [-87.7, 41.8],
  22071: [-90.1, 30.0],
  37129: [-77.9, 34.2],
  45019: [-79.9, 32.8],
  48113: [-96.8, 32.8],
  48201: [-95.4, 29.8],
  51710: [-76.3, 36.9],
};
const COUNTY_LABEL_OFFSETS: Record<number, [number, number]> = {
  12086: [0, 22],
  17031: [0, -20],
  22071: [0, -30],
  37129: [0, -30],
  45019: [-42, -18],
  48113: [-30, -20],
  48201: [0, 30],
  51710: [42, -18],
};
const REGION_LABEL_FALLBACK_OFFSETS: [number, number][] = [
  [0, -36],
  [40, 0],
  [-40, 0],
  [0, 36],
  [50, -22],
  [-50, -22],
  [50, 22],
  [-50, 22],
  [68, -36],
  [-68, -36],
  [68, 36],
  [-68, 36],
  [0, -54],
  [0, 54],
];
const COUNTY_BOUNDARIES_MIN_ZOOM = 5;
const AUTO_DETAIL_MIN_ZOOM = 6.2;

function layoutRegionLabels(regions: MapRegion[], map?: maplibregl.Map): MapRegionLabel[] {
  if (!map) {
    return regions.map((region) => ({
      ...region,
      labelOffset: COUNTY_LABEL_OFFSETS[region.fips] ?? [0, -18],
    }));
  }

  const occupied: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  const { clientWidth, clientHeight } = map.getCanvas();
  return [...regions]
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .map((region) => {
      const label = region.nombre.replace(/\s+(County|Parish|city)$/i, "");
      const point = map.project(region.center);
      const width = Math.max(label.length * 6.5, 28) + 10;
      const height = 18;
      const offsets = [
        COUNTY_LABEL_OFFSETS[region.fips] ?? [0, -18],
        ...REGION_LABEL_FALLBACK_OFFSETS,
      ];
      let labelOffset = offsets[offsets.length - 1];

      for (const [offsetX, offsetY] of offsets) {
        const bounds = {
          left: point.x + offsetX - width / 2,
          right: point.x + offsetX + width / 2,
          top: point.y + offsetY - height / 2,
          bottom: point.y + offsetY + height / 2,
        };
        if (
          bounds.left >= 0 &&
          bounds.right <= clientWidth &&
          bounds.top >= 0 &&
          bounds.bottom <= clientHeight &&
          !occupied.some(
            (other) =>
              bounds.left < other.right &&
              bounds.right > other.left &&
              bounds.top < other.bottom &&
              bounds.bottom > other.top,
          )
        ) {
          occupied.push(bounds);
          labelOffset = [offsetX, offsetY];
          break;
        }
      }

      return { ...region, labelOffset };
    });
}

const RGBA_BY_CATEGORY: Record<RiskCategory, [number, number, number]> = {
  Bajo: [183, 213, 190],
  Moderado: [240, 223, 171],
  Alto: [242, 189, 132],
  "Muy alto": [222, 153, 150],
};

const BADGE_CLASSES: Record<RiskCategory, string> = {
  Bajo: "county-map-badge--low",
  Moderado: "county-map-badge--moderate",
  Alto: "county-map-badge--high",
  "Muy alto": "county-map-badge--very-high",
};

function normalizeCategory(rawCat: string | undefined, score: number): RiskCategory {
  if (rawCat) {
    const clean = rawCat
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase();
    if (clean.includes("muy alto") || clean.includes("crit")) return "Muy alto";
    if (clean.startsWith("alt")) return "Alto";
    if (clean.startsWith("mod") || clean.startsWith("med")) return "Moderado";
    if (clean.startsWith("baj")) return "Bajo";
  }
  if (score < 40) return "Bajo";
  if (score < 60) return "Moderado";
  if (score < 80) return "Alto";
  return "Muy alto";
}

function isActiveAlert(alert: CountyAlert): boolean {
  const severity = alert.severidad.toLowerCase();
  return severity === "severa" || severity === "moderada";
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function extractCoords(geometry: GeoJSON.Geometry): [number, number][] {
  const pts: [number, number][] = [];
  const walk = (coords: unknown) => {
    if (!Array.isArray(coords)) return;
    if (coords.length >= 2 && typeof coords[0] === "number" && typeof coords[1] === "number") {
      pts.push([coords[0], coords[1]]);
      return;
    }
    for (const item of coords) walk(item);
  };
  if ("coordinates" in geometry) walk(geometry.coordinates);
  return pts;
}

function computeCenter(geometry: GeoJSON.Geometry, fallback?: [number, number]): [number, number] {
  if (Array.isArray(fallback) && fallback.length === 2) {
    return [Number(fallback[0]), Number(fallback[1])];
  }
  const pts = extractCoords(geometry);
  if (!pts.length) return [-95.46, 29.75];
  const [sx, sy] = pts.reduce<[number, number]>(
    (acc, [x, y]) => [acc[0] + x, acc[1] + y],
    [0, 0]
  );
  return [sx / pts.length, sy / pts.length];
}

function computeBounds(districts: NormalizedDistrict[]): [[number, number], [number, number]] | null {
  return computeGeometryBounds(districts.map((district) => district.geometry));
}

function computeGeometryBounds(
  geometries: GeoJSON.Geometry[],
): [[number, number], [number, number]] | null {
  const allPts: [number, number][] = [];
  for (const geometry of geometries) {
    const geomPts = extractCoords(geometry);
    if (geomPts.length) allPts.push(...geomPts);
  }
  if (!allPts.length) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of allPts) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

function lerpColor(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * clamped),
    Math.round(a[1] + (b[1] - a[1]) * clamped),
    Math.round(a[2] + (b[2] - a[2]) * clamped),
  ];
}

export const CountyDistrictMap: React.FC<CountyDistrictMapProps> = ({
  fips,
  countyLabel,
  availableCounties = [],
  apiBaseUrl,
  riversGeoJson = null,
  onSelectDistrict,
  onSelectCounty,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFipsRef = useRef(fips);
  const loadedFipsRef = useRef<number | null>(null);
  const suppressAutoDetailRef = useRef(false);

  const [rawCollection, setRawCollection] = useState<DistrictFeatureCollection | null>(null);
  const [alertsByDistrict, setAlertsByDistrict] = useState<Map<string, CountyAlert[]>>(new Map());
  const [alertsFeedAvailable, setAlertsFeedAvailable] = useState<boolean | null>(null);
  const [riverResult, setRiverResult] = useState<{
    source: DistrictFeatureCollection;
    features: RiverCollection;
  } | null>(null);
  const [stateGeography, setStateGeography] = useState<StateCollection | null>(null);
  const [countyGeography, setCountyGeography] = useState<{
    bounds: string;
    collection: CountyCollection;
  } | null>(null);
  const [overviewMapError, setOverviewMapError] = useState<string | null>(null);
  const [countyBoundaryError, setCountyBoundaryError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [riverError, setRiverError] = useState<string | null>(null);

  const [selection, setSelection] = useState<{ fips: number; id: string } | null>(null);
  const [searchState, setSearchState] = useState<{ fips: number; query: string }>({
    fips,
    query: "",
  });
  const selectedId = selection?.fips === fips ? selection.id : null;
  const searchQuery = searchState.fips === fips ? searchState.query : "";
  const [showDistricts, setShowDistricts] = useState<boolean>(true);
  const [showRivers, setShowRivers] = useState<boolean>(true);
  const [showPoints, setShowPoints] = useState<boolean>(true);
  const [relativeScale, setRelativeScale] = useState<boolean>(false);
  const [showNationalOverview, setShowNationalOverview] = useState(availableCounties.length > 1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [labelRevision, setLabelRevision] = useState(0);
  const [mapRegionLabels, setMapRegionLabels] = useState<MapRegionLabel[]>([]);

  useEffect(() => {
    if (!isFullscreen) return;

    const previousOverflow = document.body.style.overflow;
    const resizeMap = () => mapRef.current?.resize();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsFullscreen(false);
    };

    document.body.style.overflow = "hidden";
    window.addEventListener("resize", resizeMap);
    window.addEventListener("keydown", handleKeyDown);
    const frame = window.requestAnimationFrame(resizeMap);
    fullscreenButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("resize", resizeMap);
      window.removeEventListener("keydown", handleKeyDown);
      window.cancelAnimationFrame(frame);
      window.requestAnimationFrame(resizeMap);
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (availableCounties.length < 2) return;
    const controller = new AbortController();
    getStates(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setStateGeography(data);
          setOverviewMapError(null);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setOverviewMapError(
            err instanceof Error ? err.message : "No se pudieron cargar los límites estatales.",
          );
        }
      });

    return () => controller.abort();
  }, [availableCounties.length]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (popupRef.current) {
      popupRef.current.remove();
      popupRef.current = null;
    }

    async function loadCountyData() {
      setLoading(true);
      setError(null);
      setRiverError(null);
      loadedFipsRef.current = null;
      setRawCollection(null);
      setAlertsByDistrict(new Map());
      setAlertsFeedAvailable(null);
      try {
        const [distData, alertsData]: [DistrictFeatureCollection, AlertsResponse] = await Promise.all([
          getCountyDistricts(fips, controller.signal, apiBaseUrl),
          getCountyAlerts(fips, controller.signal, apiBaseUrl),
        ]);

        const mapAlerts = new Map<string, CountyAlert[]>();
        for (const al of (alertsData.alertas ?? []).filter(isActiveAlert)) {
          const arr = mapAlerts.get(al.distrito_id) ?? [];
          arr.push(al);
          mapAlerts.set(al.distrito_id, arr);
        }

        if (!cancelled) {
          loadedFipsRef.current = fips;
          setRawCollection(distData);
          setAlertsByDistrict(mapAlerts);
          setAlertsFeedAvailable(alertsData.fuente_disponible === true);
        }
      } catch (err) {
        if (!cancelled) {
          setRawCollection(null);
          setAlertsByDistrict(new Map());
          setAlertsFeedAvailable(null);
          setError(err instanceof Error ? err.message : "Error cargando datos del mapa");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadCountyData();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [fips, apiBaseUrl]);

  useEffect(() => {
    if (riversGeoJson || !rawCollection) return;
    const controller = new AbortController();
    const source = rawCollection;
    const bounds = source.features.length
      ? computeGeometryBounds(source.features.map((feature) => feature.geometry))
      : null;
    if (!bounds) return () => controller.abort();

    loadRivers(bounds, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setRiverResult({ source, features: data });
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setRiverError(err instanceof Error ? err.message : "No se pudieron cargar los ríos.");
        }
      });

    return () => controller.abort();
  }, [rawCollection, riversGeoJson]);

  const districts = useMemo<NormalizedDistrict[]>(() => {
    if (!rawCollection?.features?.length) return [];
    return rawCollection.features.map((feat, idx) => {
      const p = feat.properties;
      const id = String(p.id ?? feat.id ?? `dist-${idx}`);
      const score = Number.isFinite(Number(p.score)) ? Number(p.score) : 0;
      const category = normalizeCategory(p.categoria, score);
      const center = computeCenter(feat.geometry, p.centroide);
      const alerts = alertsByDistrict.get(id) ?? [];
      const hasSevereAlert = alerts.some((al: CountyAlert) =>
        al.severidad.toLowerCase().startsWith("sev")
      );
      return {
        id,
        nombre: p.nombre || id,
        bayou: p.bayou || "Cauce no especificado",
        score,
        category,
        factores: Array.isArray(p.factores) ? p.factores : [],
        center,
        geometry: feat.geometry,
        alerts,
        hasSevereAlert,
      };
    });
  }, [rawCollection, alertsByDistrict]);

  const scoreRange = useMemo<[number, number]>(() => {
    if (!districts.length) return [0, 100];
    const scores = districts.map((d) => d.score);
    return [Math.min(...scores), Math.max(...scores)];
  }, [districts]);

  const riverData = useMemo<GeoJSON.FeatureCollection>(
    () => riversGeoJson ?? (
      riverResult?.source === rawCollection
        ? riverResult.features
        : { type: "FeatureCollection", features: [] }
    ),
    [rawCollection, riverResult, riversGeoJson],
  );

  const mapRegions = useMemo<MapRegion[]>(
    () =>
      availableCounties.flatMap((county) => {
        const center = COUNTY_MAP_CENTERS[county.fips];
        return center ? [{ ...county, center }] : [];
      }),
    [availableCounties],
  );

  useEffect(() => {
    setMapRegionLabels(layoutRegionLabels(mapRegions, mapRef.current ?? undefined));
  }, [labelRevision, mapRegions]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || map.getZoom() < COUNTY_BOUNDARIES_MIN_ZOOM) {
      setCountyGeography(null);
      setCountyBoundaryError(null);
      return;
    }

    const [[west, south], [east, north]] = map.getBounds().toArray();
    const countyBounds = [
      Math.max(-125, west),
      Math.max(24, south),
      Math.min(-66, east),
      Math.min(50, north),
    ].map((value) => value.toFixed(5)).join(",");
    const [clippedWest, clippedSouth, clippedEast, clippedNorth] = countyBounds
      .split(",")
      .map(Number);
    if (clippedWest >= clippedEast || clippedSouth >= clippedNorth) {
      setCountyGeography(null);
      setCountyBoundaryError(null);
      return;
    }

    const controller = new AbortController();
    const zoom = map.getZoom();
    const offset = Math.max(0.0001, 0.008 / 2 ** (zoom - 2)).toFixed(6);
    setCountyGeography(null);
    setCountyBoundaryError(null);

    const timeout = window.setTimeout(() => {
      getDetailedCounties(countyBounds, offset, controller.signal)
        .then((collection) => {
          if (!controller.signal.aborted) {
            setCountyGeography({ bounds: countyBounds, collection });
          }
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) {
            setCountyBoundaryError(
              err instanceof Error
                ? `No se pudieron cargar las divisiones de condados: ${err.message}`
                : "No se pudieron cargar las divisiones de condados.",
            );
          }
        });
    }, 250);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [labelRevision]);

  useEffect(() => {
    if (previousFipsRef.current !== fips) {
      previousFipsRef.current = fips;
      setShowNationalOverview(false);
    }
  }, [fips]);

  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      suppressAutoDetailRef.current ||
      !showNationalOverview ||
      map.getZoom() < AUTO_DETAIL_MIN_ZOOM
    ) return;

    const canvas = map.getCanvas();
    const centerX = canvas.clientWidth / 2;
    const centerY = canvas.clientHeight / 2;
    const closestRegion = mapRegions
      .map((region) => {
        const point = map.project(region.center);
        const deltaX = point.x - centerX;
        const deltaY = point.y - centerY;
        return { region, deltaX, deltaY, point };
      })
      .filter(({ point }) =>
        point.x >= 0 &&
        point.x <= canvas.clientWidth &&
        point.y >= 0 &&
        point.y <= canvas.clientHeight,
      )
      .sort((a, b) =>
        a.deltaX ** 2 + a.deltaY ** 2 - (b.deltaX ** 2 + b.deltaY ** 2),
      )[0]?.region;

    if (!closestRegion) return;
    setShowNationalOverview(false);
    if (closestRegion.fips !== fips) onSelectCounty?.(closestRegion.fips);
  }, [fips, labelRevision, mapRegions, onSelectCounty, showNationalOverview]);

  const getDistrictColor = useMemo(() => {
    return (d: NormalizedDistrict): [number, number, number] => {
      if (!relativeScale) return RGBA_BY_CATEGORY[d.category];
      const span = scoreRange[1] - scoreRange[0] || 1;
      const t = (d.score - scoreRange[0]) / span;
      return t < 0.5
        ? lerpColor(RGBA_BY_CATEGORY.Bajo, RGBA_BY_CATEGORY.Moderado, t * 2)
        : lerpColor(RGBA_BY_CATEGORY.Moderado, RGBA_BY_CATEGORY["Muy alto"], (t - 0.5) * 2);
    };
  }, [relativeScale, scoreRange]);

  const focusDistrict = useCallback((d: NormalizedDistrict, shouldFly = true) => {
    setSelection({ fips, id: d.id });
    onSelectDistrict?.(d.id);

    const map = mapRef.current;
    if (!map) return;

    if (popupRef.current) popupRef.current.remove();

    const alertsHtml = d.alerts.length
      ? `<div class="county-map-popup__alerts-section">
           <div class="county-map-popup__section-title">Alertas activas (${d.alerts.length})</div>
           <ul class="county-map-popup__alerts">
             ${d.alerts
               .map(
                 (item: CountyAlert) => `<li class="county-map-popup__alert">
                   <div class="county-map-popup__alert-heading">
                     <span class="${item.severidad === "Severa" ? "county-map-popup__severe" : "county-map-popup__moderate"}">${escapeHtml(item.severidad)}</span>
                     <span class="county-map-popup__time">${escapeHtml(item.hora_local)} · ${item.hace_minutos}m</span>
                   </div>
                   <div>${escapeHtml(item.descripcion)}</div>
                 </li>`
               )
               .join("")}
           </ul>
         </div>`
      : `<div class="county-map-popup__no-alerts">${
          alertsFeedAvailable === false
            ? "El backend no proporciona una fuente de alertas activas."
            : "No se pudo verificar si hay alertas activas en este distrito."
        }</div>`;

    const factorsHtml = d.factores.length
      ? `<ul class="county-map-popup__factors">
           ${d.factores.map((f: string) => `<li>${escapeHtml(f)}</li>`).join("")}
         </ul>`
      : "";

    const mapSize = map.getContainer();
    const popup = new maplibregl.Popup({
      anchor: "bottom",
      closeButton: true,
      offset: 14,
      maxWidth: `${Math.max(180, Math.min(340, mapSize.clientWidth - 24))}px`,
    })
      .setLngLat(d.center)
      .setHTML(
        `<div class="county-map-popup">
          <div class="county-map-popup__header">
            <div>
              <div class="county-map-popup__title">${escapeHtml(d.nombre)}</div>
              <div class="county-map-popup__river">Río / Cauce: ${escapeHtml(d.bayou)}</div>
            </div>
            <span class="county-map-popup__badge ${BADGE_CLASSES[d.category]}">${d.category}</span>
          </div>
          <div class="county-map-popup__exposure">
            Exposición: <strong>${d.score} / 100</strong>
          </div>
          <div class="county-map-popup__river-note">Trazado hidrográfico de referencia; la relación río-distrito proviene del catálogo del distrito.</div>
          ${factorsHtml}
          ${alertsHtml}
        </div>`
      );
    popupRef.current = popup.addTo(map);

    const popupElement = popup.getElement();
    const popupContent = popupElement.querySelector<HTMLElement>(".maplibregl-popup-content");
    if (popupContent) {
      popupContent.style.maxHeight = `${Math.max(120, mapSize.clientHeight - 24)}px`;
      popupContent.style.overflowY = "auto";
    }
    const popupHeight = popupElement.getBoundingClientRect().height;

    if (shouldFly) {
      map.flyTo({
        center: d.center,
        zoom: Math.max(map.getZoom(), 10.6),
        offset: [
          0,
          Math.min(
            popupHeight / 2 + 14,
            Math.max(0, mapSize.clientHeight / 2 - 16),
          ),
        ],
        duration: 750,
      });
    }
  }, [alertsFeedAvailable, fips, onSelectDistrict]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: COUNTY_MAP_STYLE_URL,
      center: availableCounties.length > 1 ? [-98.5, 39.5] : [-95.46, 29.75],
      zoom: availableCounties.length > 1 ? 3.2 : 9.5,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");
    map.addControl(new maplibregl.ScaleControl(), "bottom-right");
    const updateLabels = () => setLabelRevision((revision) => revision + 1);
    map.on("moveend", updateLabels);

    const overlay = new MapboxOverlay({
      interleaved: false,
      useDevicePixels: true,
      layers: [],
      getTooltip: ({ object }: { object?: unknown }) => {
        if (!object || typeof object !== "object") return null;
        if ("fips" in object && "etiqueta" in object) {
          const region = object as (typeof mapRegions)[number];
          return {
            html: `<div><strong>${escapeHtml(region.nombre)}, ${escapeHtml(region.estado)}</strong><br>Riesgo: ${escapeHtml(region.categoria ?? "Sin categoría")}</div>`,
          };
        }
        if ("properties" in object && object.properties && typeof object.properties === "object") {
          const props = object.properties as Record<string, unknown>;
          if ("nombre" in props && !("score" in props)) {
            const riverName = escapeHtml(String(props.nombre));
            return {
              html: `<div class="text-xs"><strong>Río / Cauce: ${riverName}</strong>${
                props.distritos ? `<div class="text-[11px] opacity-85">${escapeHtml(String(props.distritos))}</div>` : ""
              }</div>`,
            };
          }
          if ("GNIS_NAME" in props || "FTYPE" in props) {
            const riverName = escapeHtml(String(props.GNIS_NAME || props.FTYPE || "Río sin nombre"));
            return { html: `<div class="text-xs"><strong>${riverName}</strong></div>` };
          }
          if ("id" in props && "score" in props) {
            const d = props as unknown as NormalizedDistrict;
            return {
              html: `<div class="text-xs">
                <div class="font-semibold">${escapeHtml(d.nombre)}</div>
                <div>Exposición: <strong>${d.category}</strong> (${d.score}/100)</div>
                <div>Río: ${escapeHtml(d.bayou)}</div>
                <div>Alertas activas: <strong>${d.alerts?.length ?? 0}</strong></div>
              </div>`,
            };
          }
        }
        if ("nombre" in object && "score" in object) {
          const d = object as NormalizedDistrict;
          return {
            html: `<div class="text-xs">
              <div class="font-semibold">${escapeHtml(d.nombre)}</div>
              <div>Exposición: <strong>${d.category}</strong> (${d.score}/100)</div>
              <div>Río: ${escapeHtml(d.bayou)}</div>
              <div>Alertas activas: <strong>${d.alerts?.length ?? 0}</strong></div>
            </div>`,
          };
        }
        return null;
      },
    });

    map.addControl(overlay);
    mapRef.current = map;
    overlayRef.current = overlay;
    setLabelRevision((revision) => revision + 1);

    return () => {
      if (popupRef.current) popupRef.current.remove();
      map.off("moveend", updateLabels);
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, [availableCounties.length]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || showNationalOverview || !districts.length || loadedFipsRef.current !== fips) return;
    const bounds = computeBounds(districts);
    if (bounds) {
      map.fitBounds(bounds, { padding: 60, maxZoom: 10.5, duration: 750 });
    }
  }, [districts, fips, showNationalOverview]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || alertsFeedAvailable !== true) return;

    const markers = districts
      .filter((district) => district.alerts.some(isActiveAlert))
      .map((district) => {
        const element = document.createElement("div");
        element.className = `county-map-alert-marker${
          district.hasSevereAlert ? " county-map-alert-marker--severe" : " county-map-alert-marker--moderate"
        }`;
        element.setAttribute("aria-hidden", "true");
        return new maplibregl.Marker({ element, anchor: "center" })
          .setLngLat(district.center)
          .addTo(map);
      });

    return () => markers.forEach((marker) => marker.remove());
  }, [alertsFeedAvailable, districts]);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;

    const polygonFeatures = districts.map((d) => ({
      type: "Feature" as const,
      id: d.id,
      geometry: d.geometry,
      properties: d,
    }));

    const layers = [];
    if (stateGeography) {
      layers.push(
        new GeoJsonLayer<StateProperties>({
          id: "us-state-boundaries",
          data: stateGeography,
          filled: showNationalOverview,
          stroked: true,
          getFillColor: [238, 243, 238, 255],
          getLineColor: [122, 151, 139, 230],
          getLineWidth: 1,
          lineWidthMinPixels: 0.8,
          pickable: false,
        }),
      );
    }

    const map = mapRef.current;
    const zoom = map?.getZoom() ?? 0;
    if (
      map &&
      zoom >= COUNTY_BOUNDARIES_MIN_ZOOM &&
      countyGeography
    ) {
      const [[west, south], [east, north]] = map.getBounds().toArray();
      const visibleBounds = [
        Math.max(-125, west),
        Math.max(24, south),
        Math.min(-66, east),
        Math.min(50, north),
      ].map((value) => value.toFixed(5)).join(",");
      if (countyGeography.bounds === visibleBounds) {
        layers.push(
          new GeoJsonLayer<CountyProperties>({
            id: "census-county-boundaries",
            data: countyGeography.collection,
            filled: false,
            stroked: true,
            getLineColor: [98, 132, 120, 175],
            getLineWidth: 0.8,
            lineWidthMinPixels: 0.65,
            pickable: false,
          }),
        );
      }
    }

    layers.push(
      new ScatterplotLayer({
        id: "available-county-regions",
        data: mapRegions,
        pickable: true,
        visible: showNationalOverview,
        getPosition: (region: (typeof mapRegions)[number]) => region.center,
        getRadius: (region: (typeof mapRegions)[number]) => region.fips === fips ? 13 : 11,
        radiusUnits: "pixels",
        getFillColor: (region: (typeof mapRegions)[number]) => [
          ...RGBA_BY_CATEGORY[normalizeCategory(region.categoria, region.score ?? 50)],
          255,
        ],
        stroked: true,
        getLineColor: [255, 255, 255, 255],
        lineWidthMinPixels: 2,
        autoHighlight: true,
        onClick: (info) => {
          const region = info.object as (typeof mapRegions)[number] | undefined;
          if (!region) return;
          setShowNationalOverview(false);
          setSelection(null);
          onSelectCounty?.(region.fips);
        },
      }),

      new TextLayer({
        id: "available-county-labels",
        data: mapRegionLabels,
        pickable: false,
        visible: showNationalOverview,
        getPosition: (region: (typeof mapRegionLabels)[number]) => region.center,
        getText: (region: (typeof mapRegionLabels)[number]) =>
          region.nombre.replace(/\s+(County|Parish|city)$/i, ""),
        getSize: 13,
        getPixelOffset: (region: (typeof mapRegionLabels)[number]) => region.labelOffset,
        getColor: [15, 23, 42, 255],
        getTextAnchor: "middle",
        getAlignmentBaseline: "center",
        fontFamily: "Arial, sans-serif",
        fontWeight: 700,
        outlineWidth: 4,
        outlineColor: [255, 255, 255, 255],
        fontSettings: { sdf: true, fontSize: 64, buffer: 8 },
      }),

      new GeoJsonLayer({
        id: "districts-polygons",
        data: { type: "FeatureCollection", features: polygonFeatures },
        pickable: true,
        visible: showDistricts && !showNationalOverview,
        getFillColor: (f: { properties?: NormalizedDistrict | null }) => {
          const d = f.properties;
          if (!d) return [183, 213, 190, 210];
          const [r, g, b] = getDistrictColor(d);
          const alpha = d.id === selectedId ? 245 : d.alerts.length > 0 ? 225 : 210;
          return [r, g, b, alpha];
        },
        getLineColor: (f: { properties?: NormalizedDistrict | null }) => {
          const d = f.properties;
          if (!d) return [183, 213, 190, 230];
          if (d.id === selectedId) return [14, 116, 144, 255];
          if (d.hasSevereAlert) return [193, 103, 101, 255];
          if (d.alerts.length > 0) return [211, 139, 48, 255];
          const [r, g, b] = getDistrictColor(d);
          return [r, g, b, 230];
        },
        getLineWidth: (f: { properties?: NormalizedDistrict | null }) => {
          const d = f.properties;
          if (!d) return 1.5;
          return d.id === selectedId ? 4 : d.alerts.length > 0 ? 2.5 : 1.5;
        },
        lineWidthUnits: "pixels",
        updateTriggers: {
          getFillColor: [selectedId, relativeScale, scoreRange],
          getLineColor: [selectedId, relativeScale, scoreRange],
          getLineWidth: [selectedId],
        },
        onClick: (info) => {
          const obj = info.object as { properties?: NormalizedDistrict | null } | undefined;
          if (obj && obj.properties) {
            focusDistrict(obj.properties);
          }
        },
      }),

      new GeoJsonLayer({
        id: "rivers-corridors",
        data: riverData,
        pickable: true,
        visible: showRivers && !showNationalOverview,
        getLineColor: [112, 177, 196, 220],
        getLineWidth: 3,
        lineWidthUnits: "pixels",
      }),

      new ScatterplotLayer({
        id: "district-centroids",
        data: districts,
        pickable: true,
        visible: showPoints && !showNationalOverview,
        getPosition: (d: NormalizedDistrict) => d.center,
        getRadius: (d: NormalizedDistrict) =>
          d.id === selectedId ? 10 : d.alerts.length > 0 ? 8 : 6,
        radiusUnits: "pixels",
        getFillColor: (d: NormalizedDistrict) => [...getDistrictColor(d), 255],
        stroked: true,
        getLineColor: (d: NormalizedDistrict) =>
          d.hasSevereAlert ? [193, 103, 101, 255] : [255, 255, 255, 255],
        lineWidthMinPixels: 2,
        updateTriggers: {
          getRadius: [selectedId],
          getFillColor: [relativeScale, scoreRange],
        },
        onClick: (info) => {
          if (info.object) focusDistrict(info.object as NormalizedDistrict);
        },
      }),

      new TextLayer({
        id: "district-labels",
        data: (() => {
          const map = mapRef.current;
          if (!map || !showPoints || showNationalOverview) return [];

          const occupied: Array<{ left: number; right: number; top: number; bottom: number }> = [];
          const visible: NormalizedDistrict[] = [];
          const candidates = [...districts].sort(
            (a, b) =>
              Number(b.id === selectedId) - Number(a.id === selectedId) ||
              Number(b.hasSevereAlert) - Number(a.hasSevereAlert) ||
              b.alerts.length - a.alerts.length ||
              b.score - a.score,
          );
          const { clientWidth, clientHeight } = map.getCanvas();

          for (const district of candidates) {
            if (visible.length >= 30) break;
            const point = map.project(district.center);
            const text = district.alerts.length > 0
              ? `${district.nombre} (${district.alerts.length}⚠)`
              : district.nombre;
            const halfWidth = Math.max(text.length * 7.5, 16) + 5;
            const halfHeight = 13;
            const bounds = {
              left: point.x - halfWidth,
              right: point.x + halfWidth,
              top: point.y - halfHeight,
              bottom: point.y + halfHeight,
            };

            if (
              bounds.left < 0 ||
              bounds.right > clientWidth ||
              bounds.top < 0 ||
              bounds.bottom > clientHeight ||
              occupied.some(
                (other) =>
                  bounds.left < other.right &&
                  bounds.right > other.left &&
                  bounds.top < other.bottom &&
                  bounds.bottom > other.top,
              )
            ) {
              continue;
            }

            occupied.push(bounds);
            visible.push(district);
          }

          return visible;
        })(),
        pickable: false,
        visible: showPoints && !showNationalOverview,
        getPosition: (d: NormalizedDistrict) => d.center,
        getText: (d: NormalizedDistrict) =>
          d.alerts.length > 0 ? `${d.nombre} (${d.alerts.length}⚠)` : d.nombre,
        getSize: 14,
        getPixelOffset: [0, -18],
        getColor: [15, 23, 42, 255],
        getTextAnchor: "middle",
        getAlignmentBaseline: "center",
        fontFamily: "Arial, sans-serif",
        fontWeight: 700,
        outlineWidth: 4,
        outlineColor: [255, 255, 255, 255],
        fontSettings: { sdf: true, fontSize: 64, buffer: 8 },
      }),
    );

    overlay.setProps({ layers });
  }, [
    districts,
    riverData,
    stateGeography,
    countyGeography,
    mapRegions,
    mapRegionLabels,
    selectedId,
    focusDistrict,
    showDistricts,
    showRivers,
    showPoints,
    showNationalOverview,
    relativeScale,
    getDistrictColor,
    scoreRange,
    labelRevision,
    fips,
    onSelectCounty,
  ]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    const found = districts.find(
      (d) =>
        d.nombre.toLowerCase().includes(q) ||
        d.bayou.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
    );
    if (found) focusDistrict(found);
  };

  const totalCountyAlerts = useMemo(
    () => districts.reduce((acc, d) => acc + d.alerts.length, 0),
    [districts]
  );

  const returnToNationalOverview = () => {
    setSelection(null);
    popupRef.current?.remove();
    onSelectDistrict?.(null);
    const map = mapRef.current;
    if (!map) {
      setShowNationalOverview(true);
      return;
    }

    suppressAutoDetailRef.current = true;
    map.once("moveend", () => {
      suppressAutoDetailRef.current = false;
      setShowNationalOverview(true);
    });
    map.flyTo({
      center: [-98.5, 39.5],
      zoom: 3.2,
      pitch: 0,
      bearing: 0,
      duration: 750,
    });
  };

  return (
    <div
      className={`dashboard-county-map${isFullscreen ? " is-fullscreen" : ""}`}
      role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen || undefined}
      aria-label={isFullscreen ? "Mapa de riesgo a pantalla completa" : undefined}
    >
      <div className="county-map-toolbar">
        <div className="county-map-summary">
          <span className="county-map-county">
            {showNationalOverview ? "Estados Unidos" : countyLabel ?? `FIPS ${fips}`}
          </span>
          <span>·</span>
          {showNationalOverview ? (
            <span>{mapRegions.length} regiones con información</span>
          ) : (
            <>
              <span>{districts.length} distritos</span>
              <span>·</span>
              <span className="county-map-alert-count">
                {alertsFeedAvailable === true
                  ? `${totalCountyAlerts} ${totalCountyAlerts === 1 ? "alerta activa" : "alertas activas"}`
                  : alertsFeedAvailable === false
                    ? "Fuente de alertas no disponible"
                    : "Alertas sin verificar"}
              </span>
            </>
          )}
          <span className="county-map-simulated">Riesgo y alertas simulados</span>
        </div>

        {showNationalOverview ? (
          <span className="county-map-overview-hint">Selecciona un punto para ver el mapa de riesgo</span>
        ) : (
          <div className="county-map-controls">
            {availableCounties.length > 1 && (
              <button type="button" onClick={returnToNationalOverview} className="county-map-toggle">
                Estados Unidos
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowDistricts((v) => !v)}
              className={`county-map-toggle${showDistricts ? " is-active" : ""}`}
            >
              Distritos
            </button>
            <button
              type="button"
              onClick={() => setShowRivers((v) => !v)}
              className={`county-map-toggle${showRivers ? " is-active" : ""}`}
            >
              Ríos / Cauces
            </button>
            <button
              type="button"
              onClick={() => setShowPoints((v) => !v)}
              className={`county-map-toggle${showPoints ? " is-active" : ""}`}
            >
              Puntos y alertas
            </button>
            <button
              type="button"
              onClick={() => setRelativeScale((v) => !v)}
              className={`county-map-toggle${relativeScale ? " is-active" : ""}`}
            >
              Escala relativa
            </button>
          </div>
        )}
      </div>

      <div className="county-map-stage">
        {!showNationalOverview && (
          <form onSubmit={handleSearchSubmit} className="county-map-search">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchState({ fips, query: e.target.value })}
              placeholder="Buscar distrito o río (Enter)"
              className="w-full rounded-lg border border-slate-300 bg-white/95 px-3 py-1.5 text-xs text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </form>
        )}

        {loading && !showNationalOverview && (
          <div className="county-map-loading">
            Cargando distritos, ríos y alertas del condado…
          </div>
        )}

        {error && !loading && !showNationalOverview && (
          <div className="county-map-error" role="alert">
            {error}
          </div>
        )}

        {riverError && !loading && !showNationalOverview && (
          <div className="county-map-river-warning" role="status">{riverError}</div>
        )}
        {overviewMapError && showNationalOverview && (
          <div className="county-map-river-warning" role="status">{overviewMapError}</div>
        )}
        {countyBoundaryError && (
          <div className="county-map-river-warning" role="status">{countyBoundaryError}</div>
        )}
        <div ref={containerRef} className="county-map-canvas" />
        <button
          ref={fullscreenButtonRef}
          type="button"
          className="county-map-fullscreen-toggle"
          onClick={() => setIsFullscreen((fullscreen) => !fullscreen)}
          aria-pressed={isFullscreen}
          aria-label={isFullscreen ? "Cerrar pantalla completa del mapa" : "Abrir mapa a pantalla completa"}
          title={isFullscreen ? "Cerrar pantalla completa" : "Abrir pantalla completa"}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3" />
          </svg>
        </button>
      </div>

      <div className="county-map-legend">
        <div className="county-map-legend-items">
          <span><i className="county-map-swatch is-low" /> Bajo (&lt;40)</span>
          <span><i className="county-map-swatch is-moderate" /> Moderado (40–59)</span>
          <span><i className="county-map-swatch is-high" /> Alto (60–79)</span>
          <span><i className="county-map-swatch is-very-high" /> Muy alto (≥80)</span>
        </div>
        <span className="county-map-legend-note">
          {showNationalOverview
            ? "Selecciona un condado para ver distritos, ríos, alertas y exposición."
            : "Ríos del NHD (USGS) · Haz clic en un distrito para ver exposición y alertas."}
        </span>
      </div>
    </div>
  );
};