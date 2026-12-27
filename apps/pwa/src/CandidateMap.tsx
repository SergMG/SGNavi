import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Point } from '@maps/georoute';
import type { StationData } from '@maps/fuel-source-osm';
import { freshnessColor, updatedAtLabel } from './freshness';

interface Props {
  point: Point;
  stations: StationData[];
  preferredId: string | null;
  onMovePoint: (p: Point) => void;
  onPickStation: (s: StationData) => void;
}

export function CandidateMap({ point, stations, preferredId, onMovePoint, onPickStation }: Props) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pointMarkerRef = useRef<L.Marker | null>(null);
  const stationLayerRef = useRef<L.LayerGroup | null>(null);
  const onMoveRef = useRef(onMovePoint);
  const onPickRef = useRef(onPickStation);
  onMoveRef.current = onMovePoint;
  onPickRef.current = onPickStation;

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const map = L.map(el, { center: [point.latitude, point.longitude], zoom: 13 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    const icon = L.divIcon({
      className: 'cand-div-icon',
      html: '<div class="cand-dot">◎</div>',
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    const marker = L.marker([point.latitude, point.longitude], { icon, draggable: true }).addTo(map);
    marker.on('dragend', () => {
      const ll = marker.getLatLng();
      onMoveRef.current({ latitude: ll.lat, longitude: ll.lng });
    });
    pointMarkerRef.current = marker;
    stationLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const t = window.setTimeout(() => map.invalidateSize(), 50);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      pointMarkerRef.current = null;
      stationLayerRef.current = null;
    };
    // only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // move the draggable point marker when point changes (drag end / station click)
  useEffect(() => {
    const m = pointMarkerRef.current;
    const map = mapRef.current;
    if (!m) return;
    m.setLatLng([point.latitude, point.longitude]);
    map?.panTo([point.latitude, point.longitude]);
  }, [point.latitude, point.longitude]);

  // station markers (clickable → pick as preferred)
  useEffect(() => {
    const layer = stationLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const s of stations) {
      const isPref = s.id === preferredId;
      const m = L.circleMarker([s.latitude, s.longitude], {
        radius: isPref ? 10 : 6,
        color: '#fff',
        weight: isPref ? 3 : 1,
        fillColor: freshnessColor(s.osmUpdatedAt),
        fillOpacity: 1,
      })
        .addTo(layer)
        .bindTooltip(`${s.name} · ${updatedAtLabel(s.osmUpdatedAt)}`);
      m.on('click', () => onPickRef.current(s));
    }
  }, [stations, preferredId]);

  return <div className="cand-map" ref={elRef} />;
}
