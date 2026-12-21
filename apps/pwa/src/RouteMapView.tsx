import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Route } from '@maps/routing';
import type { GeoPosition } from '@maps/geolocation';
import type { Station } from '@maps/stations';
import { fetchRouteGeometry, resolvePoint } from '@maps/georoute';

interface Props {
  route: Route;
  pos: GeoPosition | null;
  stations: Station[];
}

const DEFAULT_CENTER: [number, number] = [55.7558, 37.6173];

export function RouteMapView({ route, pos, stations }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const posRef = useRef<GeoPosition | null>(pos);
  const stationsRef = useRef<Station[]>(stations);
  posRef.current = pos;
  stationsRef.current = stations;

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');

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
    let cancelled = false;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    setStatus('loading');
    setMessage('');
    layer.clearLayers();

    (async () => {
      try {
        const from = await resolvePoint(route.from);
        const to = await resolvePoint(route.to);
        if (!from || !to) {
          if (!cancelled) {
            setStatus('error');
            setMessage('Не удалось определить координаты маршрута');
          }
          return;
        }
        const geometry = await fetchRouteGeometry(from, to);
        if (cancelled) return;

        const latlngs = geometry.map((p) => [p.latitude, p.longitude] as [number, number]);
        L.polyline(latlngs, { color: '#2f7ef7', weight: 5, opacity: 0.9 }).addTo(layer);
        L.circleMarker([from.latitude, from.longitude], {
          radius: 7,
          color: '#fff',
          weight: 2,
          fillColor: '#16a34a',
          fillOpacity: 1,
        })
          .addTo(layer)
          .bindTooltip('Старт');
        L.circleMarker([to.latitude, to.longitude], {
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
        for (const s of stationsRef.current) {
          L.circleMarker([s.latitude, s.longitude], {
            radius: 5,
            color: '#7a5b00',
            weight: 1,
            fillColor: '#facc15',
            fillOpacity: 1,
          })
            .addTo(layer)
            .bindTooltip(s.name);
        }

        map.fitBounds(L.latLngBounds(latlngs), { padding: [24, 24] });
        if (!cancelled) setStatus('ready');
      } catch (e) {
        if (!cancelled) {
          setStatus('error');
          setMessage(e instanceof Error ? e.message : String(e));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [route]);

  return (
    <div className="route-map-wrap">
      <div className="route-map" ref={containerRef} />
      {status === 'loading' && <div className="route-map-note">Строим маршрут…</div>}
      {status === 'error' && <div className="route-map-note err">{message}</div>}
    </div>
  );
}
