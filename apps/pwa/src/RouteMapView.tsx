import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoPosition } from '@maps/geolocation';
import type { Station } from '@maps/stations';
import type { Place } from '@maps/places';
import type { StationData } from '@maps/fuel-source-osm';
import type { RouteVariant } from '@maps/georoute';
import { formatDistance, formatDuration } from '@maps/georoute';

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
  onSelectVariant,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const posRef = useRef<GeoPosition | null>(pos);
  const stationsRef = useRef<Station[]>(stations);
  posRef.current = pos;
  stationsRef.current = stations;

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
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const v = variants[variantIndex];
    if (!v || v.geometry.length < 2) return;

    const latlngs = v.geometry.map((p) => [p.latitude, p.longitude] as [number, number]);
    L.polyline(latlngs, { color: '#2f7ef7', weight: 5, opacity: 0.9 }).addTo(layer);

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

    const cur = posRef.current;
    if (cur) {
      L.circleMarker([cur.latitude, cur.longitude], {
        radius: 6,
        color: '#fff',
        weight: 2,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip('Я');
    }

    const savedIds = new Set(stationsRef.current.map((s) => s.id));
    for (const s of stationsRef.current) {
      L.circleMarker([s.latitude, s.longitude], {
        radius: 6,
        color: '#fff',
        weight: 2,
        fillColor: '#ef4444',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip(s.name);
    }
    for (const n of nearby) {
      if (savedIds.has(n.id)) continue;
      L.circleMarker([n.latitude, n.longitude], {
        radius: 5,
        color: '#7a5b00',
        weight: 1,
        fillColor: '#facc15',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip(n.name);
    }
    for (const pl of places) {
      L.circleMarker([pl.latitude, pl.longitude], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#16a34a',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip(`★ ${pl.name}`);
    }

    map.fitBounds(L.latLngBounds(latlngs), { padding: [24, 24] });
  }, [variants, variantIndex, places, nearby]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    map.setView([focus.latitude, focus.longitude], Math.max(map.getZoom(), 15));
  }, [focus]);

  return (
    <div className="route-map-wrap">
      <div className="route-map" ref={containerRef} />
      {status === 'loading' && <div className="route-map-note">Строим маршрут…</div>}
      {status === 'error' && <div className="route-map-note err">{message}</div>}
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
  );
}
