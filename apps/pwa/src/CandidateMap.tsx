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
  routeGeometry?: Point[];
  viaCoords?: (Point | null)[];
  onMovePoint: (p: Point) => void;
  onPickStation: (s: StationData) => void;
  onAddVia?: (p: Point) => void;
  onMoveVia?: (index: number, p: Point) => void;
  onRemoveVia?: (index: number) => void;
}

export function CandidateMap({
  point,
  stations,
  preferredId,
  routeGeometry,
  viaCoords,
  onMovePoint,
  onPickStation,
  onAddVia,
  onMoveVia,
  onRemoveVia,
}: Props) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pointMarkerRef = useRef<L.Marker | null>(null);
  const stationLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const onMoveRef = useRef(onMovePoint);
  const onPickRef = useRef(onPickStation);
  onMoveRef.current = onMovePoint;
  onPickRef.current = onPickStation;
  const onAddViaRef = useRef(onAddVia);
  const onMoveViaRef = useRef(onMoveVia);
  const onRemoveViaRef = useRef(onRemoveVia);
  const viaLayerRef = useRef<L.LayerGroup | null>(null);
  onAddViaRef.current = onAddVia;
  onMoveViaRef.current = onMoveVia;
  onRemoveViaRef.current = onRemoveVia;

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const map = L.map(el, { center: [point.latitude, point.longitude], zoom: 13 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const routeLine = L.polyline([], {
      color: '#2f7ef7',
      weight: 5,
      opacity: 0.9,
    }).addTo(map);
    routeLine.on('click', (e: L.LeafletMouseEvent) => {
      onAddViaRef.current?.({ latitude: e.latlng.lat, longitude: e.latlng.lng });
    });
    routeLineRef.current = routeLine;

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
    viaLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const t = window.setTimeout(() => map.invalidateSize(), 50);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      pointMarkerRef.current = null;
      stationLayerRef.current = null;
      routeLineRef.current = null;
      viaLayerRef.current = null;
    };
    // only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the main route line, so stations can be judged against the trip route
  useEffect(() => {
    const line = routeLineRef.current;
    if (!line) return;
    if (!routeGeometry || routeGeometry.length < 2) {
      line.setLatLngs([]);
      return;
    }
    line.setLatLngs(routeGeometry.map((p) => [p.latitude, p.longitude] as [number, number]));
  }, [routeGeometry]);

  // via points — same interaction as on the main route map
  useEffect(() => {
    const layer = viaLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    (viaCoords ?? []).forEach((vc, vi) => {
      if (!vc) return;
      const icon = L.divIcon({
        className: 'via-div-icon',
        html: '<div class="via-dot">⇄</div>',
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      const vm = L.marker([vc.latitude, vc.longitude], { icon, draggable: true }).addTo(layer);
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
  }, [viaCoords]);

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
        .bindTooltip(`${s.name} · ${updatedAtLabel(s.osmUpdatedAt)} · клик — выделить строку`);
      m.on('click', () => onPickRef.current(s));
    }
  }, [stations, preferredId]);

  return <div className="cand-map" ref={elRef} />;
}
