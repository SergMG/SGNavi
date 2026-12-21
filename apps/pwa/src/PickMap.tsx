import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoPosition } from '@maps/geolocation';
import type { Place } from '@maps/places';

export interface PickPoint {
  latitude: number;
  longitude: number;
}

interface Props {
  points: PickPoint[];
  places: Place[];
  pos: GeoPosition | null;
  onAddPoint: (p: PickPoint) => void;
  onPickPlace: (place: Place) => void;
}

const DEFAULT_CENTER: [number, number] = [55.7558, 37.6173];

export function PickMap({ points, places, pos, onAddPoint, onPickPlace }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const addRef = useRef(onAddPoint);
  const pickRef = useRef(onPickPlace);
  addRef.current = onAddPoint;
  pickRef.current = onPickPlace;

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
    map.on('click', (e: L.LeafletMouseEvent) => {
      addRef.current({ latitude: e.latlng.lat, longitude: e.latlng.lng });
    });
    const t = window.setTimeout(() => map.invalidateSize(), 50);
    return () => {
      window.clearTimeout(t);
      map.off();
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

    if (pos) {
      L.circleMarker([pos.latitude, pos.longitude], {
        radius: 6,
        color: '#fff',
        weight: 2,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip('Я');
    }

    for (const pl of places) {
      const m = L.circleMarker([pl.latitude, pl.longitude], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: '#facc15',
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip(`★ ${pl.name}`);
      m.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        pickRef.current(pl);
      });
    }

    points.forEach((p, i) => {
      const icon = L.divIcon({
        className: 'pick-div-icon',
        html: `<div class="pick-dot">${i + 1}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      const m = L.marker([p.latitude, p.longitude], { icon }).addTo(layer);
      m.on('click', (ev) => L.DomEvent.stopPropagation(ev));
    });
  }, [points, places, pos]);

  return <div className="pick-map" ref={containerRef} />;
}
