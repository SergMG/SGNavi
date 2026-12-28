import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoPosition } from '@maps/geolocation';
import type { Station } from '@maps/stations';
import type { Place } from '@maps/places';
import type { StationData } from '@maps/fuel-source-osm';
import type { Point, RouteVariant } from '@maps/georoute';
import { formatDistance, formatDuration, routeProgress } from '@maps/georoute';
import { freshnessColor, updatedAtLabel } from './freshness';

interface Props {
  variants: RouteVariant[];
  variantIndex: number;
  status: 'idle' | 'loading' | 'ready' | 'error';
  message: string;
  pos: GeoPosition | null;
  stations: Station[];
  places: Place[];
  nearby: StationData[];
  focus: { latitude: number; longitude: number } | null;
  planPoints: { step: number; latitude: number; longitude: number }[];
  viaCoords?: (Point | null)[];
  onAddVia?: (p: Point) => void;
  onMoveVia?: (index: number, p: Point) => void;
  onRemoveVia?: (index: number) => void;
  onPickStation?: (s: StationData) => void;
  onSelectVariant: (index: number) => void;
}

const DEFAULT_CENTER: [number, number] = [55.7558, 37.6173];

export function RouteMapView({
  variants,
  variantIndex,
  status,
  message,
  pos,
  stations,
  places,
  nearby,
  focus,
  planPoints,
  viaCoords,
  onAddVia,
  onMoveVia,
  onRemoveVia,
  onPickStation,
  onSelectVariant,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const liveMarkerRef = useRef<L.CircleMarker | null>(null);
  const posRef = useRef<GeoPosition | null>(pos);
  const stationsRef = useRef<Station[]>(stations);
  posRef.current = pos;
  stationsRef.current = stations;
  const onAddViaRef = useRef(onAddVia);
  const onMoveViaRef = useRef(onMoveVia);
  const onRemoveViaRef = useRef(onRemoveVia);
  const onPickStationRef = useRef(onPickStation);
  onAddViaRef.current = onAddVia;
  onMoveViaRef.current = onMoveVia;
  onRemoveViaRef.current = onRemoveVia;
  onPickStationRef.current = onPickStation;
  const lastFitGeomRef = useRef<Point[] | null>(null);

  const [follow, setFollow] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const map = L.map(el, { center: DEFAULT_CENTER, zoom: 11 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = layer;
    const t = window.setTimeout(() => map.invalidateSize(), 50);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      liveMarkerRef.current = null;
    };
  }, []);

  // Route + static markers
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    liveMarkerRef.current = null;

    const v = variants[variantIndex];
    if (v && v.geometry.length >= 2) {
      const latlngs = v.geometry.map((p) => [p.latitude, p.longitude] as [number, number]);
      const routeLine = L.polyline(latlngs, { color: '#2f7ef7', weight: 5, opacity: 0.9 }).addTo(layer);
      routeLine.on('click', (e: L.LeafletMouseEvent) => {
        onAddViaRef.current?.({ latitude: e.latlng.lat, longitude: e.latlng.lng });
      });

      const start = v.geometry[0];
      const end = v.geometry[v.geometry.length - 1];
      L.circleMarker([start.latitude, start.longitude], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: '#16a34a',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip('Старт');
      L.circleMarker([end.latitude, end.longitude], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: '#dc2626',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip('Финиш');

      const savedIds = new Set(stationsRef.current.map((s) => s.id));
      for (const s of stationsRef.current) {
        const savedMarker = L.circleMarker([s.latitude, s.longitude], {
          radius: 7,
          color: '#fff',
          weight: 2,
          fillColor: freshnessColor(s.osmUpdatedAt),
          fillOpacity: 1,
        })
          .addTo(layer)
          .bindTooltip(`${s.name} · обновлено: ${updatedAtLabel(s.osmUpdatedAt)} · клик — через неё`);
        savedMarker.on('click', () => onPickStationRef.current?.(s));
      }
      for (const n of nearby) {
        if (savedIds.has(n.id)) continue;
        const stMarker = L.circleMarker([n.latitude, n.longitude], {
          radius: 5,
          color: '#fff',
          weight: 1,
          fillColor: freshnessColor(n.osmUpdatedAt),
          fillOpacity: 1,
        })
          .addTo(layer)
          .bindTooltip(`${n.name} · обновлено: ${updatedAtLabel(n.osmUpdatedAt)} · клик — через неё`);
        stMarker.on('click', () => onPickStationRef.current?.(n));
      }
      for (const pl of places) {
        L.circleMarker([pl.latitude, pl.longitude], {
          radius: 6,
          color: '#ffffff',
          weight: 2,
          fillColor: '#7c3aed',
          fillOpacity: 1,
        })
          .addTo(layer)
          .bindTooltip(`★ ${pl.name}`);
      }
      for (const pp of planPoints) {
        const icon = L.divIcon({
          className: 'plan-div-icon',
          html: `<div class="plan-dot">${pp.step}</div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });
        L.marker([pp.latitude, pp.longitude], { icon })
          .addTo(layer)
          .bindTooltip(`Контрольная точка ${pp.step}`);
      }
      if (viaCoords) {
        viaCoords.forEach((vc, vi) => {
          if (!vc) return;
          const viaIcon = L.divIcon({
            className: 'via-div-icon',
            html: `<div class="via-dot">⇄</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13],
          });
          const vm = L.marker([vc.latitude, vc.longitude], { icon: viaIcon, draggable: true }).addTo(layer);
          vm.bindTooltip(`Промежуточная точка ${vi + 1}: перетащите, чтобы изменить маршрут; двойной клик — удалить`);
          vm.on('dragend', () => {
            const ll = vm.getLatLng();
            onMoveViaRef.current?.(vi, { latitude: ll.lat, longitude: ll.lng });
          });
          vm.on('dblclick', (ev: L.LeafletMouseEvent) => {
            if (ev.originalEvent) L.DomEvent.stopPropagation(ev.originalEvent);
            onRemoveViaRef.current?.(vi);
          });
        });
      }

      if (lastFitGeomRef.current !== v.geometry) {
        lastFitGeomRef.current = v.geometry;
        map.fitBounds(L.latLngBounds(latlngs), { padding: [24, 24] });
      }
    }

    // live position marker (blue)
    const p = posRef.current;
    if (p) {
      liveMarkerRef.current = L.circleMarker([p.latitude, p.longitude], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip('Я');
    }
  }, [variants, variantIndex, places, nearby, planPoints, viaCoords]);

  // Live position updates + follow mode
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    if (!pos) {
      if (liveMarkerRef.current) {
        layer.removeLayer(liveMarkerRef.current);
        liveMarkerRef.current = null;
      }
      return;
    }
    if (liveMarkerRef.current) {
      liveMarkerRef.current.setLatLng([pos.latitude, pos.longitude]);
    } else {
      liveMarkerRef.current = L.circleMarker([pos.latitude, pos.longitude], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip('Я');
    }
    if (follow) {
      map.setView([pos.latitude, pos.longitude], Math.max(map.getZoom(), 15));
    }
  }, [pos, follow]);

  // Focus from list («На карте»)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    map.setView([focus.latitude, focus.longitude], Math.max(map.getZoom(), 15));
  }, [focus]);

  const variant = variants[variantIndex];
  const progress = useMemo(
    () => (variant && pos ? routeProgress(pos, variant.geometry) : null),
    [variant, pos],
  );
  const offRoute = !!progress && progress.offRouteMeters > 150;
  const etaSeconds =
    variant && progress && progress.total > 0
      ? variant.duration * (progress.remaining / progress.total)
      : 0;

  return (
    <div className="route-map-wrap">
      <div className="route-map" ref={containerRef} />
      {status === 'loading' && <div className="route-map-note">Строим маршрут…</div>}
      {status === 'error' && <div className="route-map-note err">{message}</div>}
      <div className="route-overlay-bottom">
        {progress && (
          <div className={`route-progress ${offRoute ? 'route-progress-off' : ''}`}>
            <span>
              {offRoute
                ? `Вы в ${Math.round(progress.offRouteMeters)} м от маршрута`
                : `По маршруту · осталось ${formatDistance(progress.remaining)}${
                    etaSeconds > 0 ? ` · ~${formatDuration(etaSeconds)}` : ''
                  } · ${Math.round(progress.percent)}%`}
            </span>
            <button
              type="button"
              className={`mini ${follow ? 'follow-on' : ''}`}
              onClick={() => setFollow((f) => !f)}
            >
              {follow ? 'Следовать: вкл' : 'Следовать'}
            </button>
          </div>
        )}
        {variants.length > 1 && (
          <div className="route-variants">
            {variants.map((v, i) => (
              <button
                key={i}
                type="button"
                className={`variant-chip ${i === variantIndex ? 'variant-chip-on' : ''}`}
                onClick={() => onSelectVariant(i)}
              >
                Вариант {i + 1}
                {v.distance > 0 ? ` · ${formatDistance(v.distance)}` : ''}
                {v.duration > 0 ? ` · ${formatDuration(v.duration)}` : ''}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
