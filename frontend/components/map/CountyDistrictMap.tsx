
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { GeoJsonLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { getCountyAlerts, getCountyDistricts } from "../../services/countyDistrictService";
import { COUNTY_MAP_STYLE_URL } from "../../services/mapService";
import type {
  AlertsResponse,
  CountyAlert,
  DistrictFeatureCollection,
  RiskCategory,
} from "../../services/countyDistrictService";
import { loadRivers, type RiverCollection } from "../../services/hydrographyService";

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
  apiBaseUrl?: string;
  riversGeoJson?: RiverCollection | null;
  onSelectDistrict?: (districtId: string | null) => void;
}

const RGBA_BY_CATEGORY: Record<RiskCategory, [number, number, number]> = {
  Bajo: [46, 160, 102],
  Moderado: [224, 172, 40],
  Alto: [232, 112, 36],
  "Muy alto": [214, 54, 54],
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
  apiBaseUrl,
  riversGeoJson = null,
  onSelectDistrict,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);

  const [rawCollection, setRawCollection] = useState<DistrictFeatureCollection | null>(null);
  const [alertsByDistrict, setAlertsByDistrict] = useState<Map<string, CountyAlert[]>>(new Map());
  const [riverResult, setRiverResult] = useState<{
    source: DistrictFeatureCollection;
    features: RiverCollection;
  } | null>(null);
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
  const [is3D, setIs3D] = useState<boolean>(false);
  const [labelRevision, setLabelRevision] = useState(0);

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
      setRawCollection(null);
      setAlertsByDistrict(new Map());
      try {
        const [distData, alertsData]: [DistrictFeatureCollection, AlertsResponse] = await Promise.all([
          getCountyDistricts(fips, controller.signal, apiBaseUrl),
          getCountyAlerts(fips, controller.signal, apiBaseUrl),
        ]);

        const mapAlerts = new Map<string, CountyAlert[]>();
        for (const al of alertsData.alertas ?? []) {
          const arr = mapAlerts.get(al.distrito_id) ?? [];
          arr.push(al);
          mapAlerts.set(al.distrito_id, arr);
        }

        if (!cancelled) {
          setRawCollection(distData);
          setAlertsByDistrict(mapAlerts);
        }
      } catch (err) {
        if (!cancelled) {
          setRawCollection(null);
          setAlertsByDistrict(new Map());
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
      : `<div class="county-map-popup__no-alerts">Sin alertas activas en este distrito.</div>`;

    const factorsHtml = d.factores.length
      ? `<ul class="county-map-popup__factors">
           ${d.factores.map((f: string) => `<li>${escapeHtml(f)}</li>`).join("")}
         </ul>`
      : "";

    popupRef.current = new maplibregl.Popup({ closeButton: true, offset: 14, maxWidth: "340px" })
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
      )
      .addTo(map);

    if (shouldFly) {
      map.flyTo({
        center: d.center,
        zoom: Math.max(map.getZoom(), 10.6),
        duration: 750,
      });
    }
  }, [fips, onSelectDistrict]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: COUNTY_MAP_STYLE_URL,
      center: [-95.46, 29.75],
      zoom: 9.5,
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.ScaleControl(), "bottom-right");
    const updateLabels = () => setLabelRevision((revision) => revision + 1);
    map.on("moveend", updateLabels);

    const overlay = new MapboxOverlay({
      interleaved: false,
      useDevicePixels: true,
      layers: [],
      getTooltip: ({ object }: { object?: unknown }) => {
        if (!object || typeof object !== "object") return null;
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

    return () => {
      if (popupRef.current) popupRef.current.remove();
      map.off("moveend", updateLabels);
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !districts.length) return;
    const bounds = computeBounds(districts);
    if (bounds) {
      map.fitBounds(bounds, { padding: 60, duration: 750 });
    }
  }, [districts]);

  useEffect(() => {
    mapRef.current?.easeTo({
      pitch: is3D ? 55 : 0,
      bearing: is3D ? -18 : 0,
      duration: 600,
    });
  }, [is3D]);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;

    const polygonFeatures = districts.map((d) => ({
      type: "Feature" as const,
      id: d.id,
      geometry: d.geometry,
      properties: d,
    }));

    const layers = [
      new GeoJsonLayer({
        id: "districts-polygons",
        data: { type: "FeatureCollection", features: polygonFeatures },
        pickable: true,
        visible: showDistricts,
        extruded: is3D,
        getElevation: (f: { properties?: NormalizedDistrict | null }) =>
          (f.properties?.score ?? 0) * 90,
        getFillColor: (f: { properties?: NormalizedDistrict | null }) => {
          const d = f.properties;
          if (!d) return [46, 160, 102, 210];
          const [r, g, b] = getDistrictColor(d);
          const alpha = d.id === selectedId ? 245 : d.alerts.length > 0 ? 225 : 210;
          return [r, g, b, alpha];
        },
        getLineColor: (f: { properties?: NormalizedDistrict | null }) => {
          const d = f.properties;
          if (!d) return [46, 160, 102, 230];
          if (d.id === selectedId) return [14, 116, 144, 255];
          if (d.hasSevereAlert) return [185, 28, 28, 255];
          const [r, g, b] = getDistrictColor(d);
          return [r, g, b, 230];
        },
        getLineWidth: (f: { properties?: NormalizedDistrict | null }) => {
          const d = f.properties;
          if (!d) return 1.5;
          return d.id === selectedId ? 4 : d.alerts.length > 0 ? 2.5 : 1.5;
        },
        lineWidthUnits: "pixels",
        transitions: { getElevation: 450 },
        updateTriggers: {
          getFillColor: [selectedId, relativeScale, scoreRange],
          getLineColor: [selectedId, relativeScale, scoreRange],
          getLineWidth: [selectedId],
          extruded: [is3D],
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
        visible: showRivers,
        getLineColor: [14, 165, 233, 210],
        getLineWidth: 3,
        lineWidthUnits: "pixels",
      }),

      new ScatterplotLayer({
        id: "district-centroids",
        data: districts,
        pickable: true,
        visible: showPoints,
        getPosition: (d: NormalizedDistrict) => d.center,
        getRadius: (d: NormalizedDistrict) =>
          d.id === selectedId ? 10 : d.alerts.length > 0 ? 8 : 6,
        radiusUnits: "pixels",
        getFillColor: (d: NormalizedDistrict) => [...getDistrictColor(d), 255],
        stroked: true,
        getLineColor: (d: NormalizedDistrict) =>
          d.hasSevereAlert ? [220, 38, 38, 255] : [255, 255, 255, 255],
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
          if (!map || !showPoints) return [];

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
        visible: showPoints,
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
    ];

    overlay.setProps({ layers });
  }, [
    districts,
    riverData,
    selectedId,
    focusDistrict,
    showDistricts,
    showRivers,
    showPoints,
    relativeScale,
    is3D,
    getDistrictColor,
    scoreRange,
    labelRevision,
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

  return (
    <div className="dashboard-county-map">
      <div className="county-map-toolbar">
        <div className="county-map-summary">
          <span className="county-map-county">
            {countyLabel ?? `FIPS ${fips}`}
          </span>
          <span>·</span>
          <span>{districts.length} distritos</span>
          <span>·</span>
          <span className="county-map-alert-count">
            {totalCountyAlerts} {totalCountyAlerts === 1 ? "alerta activa" : "alertas activas"}
          </span>
          <span className="county-map-simulated">Riesgo y alertas simulados</span>
        </div>

        <div className="county-map-controls">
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
          <button
            type="button"
            onClick={() => setIs3D((v) => !v)}
            className={`county-map-toggle${is3D ? " is-active" : ""}`}
          >
            3D
          </button>
        </div>
      </div>

      <div className="county-map-stage">
        <form onSubmit={handleSearchSubmit} className="county-map-search">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchState({ fips, query: e.target.value })}
            placeholder="Buscar distrito o río (Enter)"
            className="w-full rounded-lg border border-slate-300 bg-white/95 px-3 py-1.5 text-xs text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </form>

        {loading && (
          <div className="county-map-loading">
            Cargando distritos, ríos y alertas del condado…
          </div>
        )}

        {error && !loading && (
          <div className="county-map-error" role="alert">
            {error}
          </div>
        )}

        {riverError && !loading && (
          <div className="county-map-river-warning" role="status">{riverError}</div>
        )}
        <div ref={containerRef} className="county-map-canvas" />
      </div>

      <div className="county-map-legend">
        <div className="county-map-legend-items">
          <span><i className="county-map-swatch is-low" /> Bajo (&lt;40)</span>
          <span><i className="county-map-swatch is-moderate" /> Moderado (40–59)</span>
          <span><i className="county-map-swatch is-high" /> Alto (60–79)</span>
          <span><i className="county-map-swatch is-very-high" /> Muy alto (≥80)</span>
        </div>
        <span className="county-map-legend-note">
          Ríos del NHD (USGS) · Haz clic en un distrito para ver exposición y alertas.
        </span>
      </div>
    </div>
  );
};