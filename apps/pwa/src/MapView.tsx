import { useCallback, useEffect, useRef } from 'react';
import { buildWidgetUrl, createMapFrame, MapsEvents } from '@maps/maps';
import type { MapCenter, Placemark } from '@maps/maps';
import { GEOLOCATION_SERVICE } from '@maps/geolocation';
import type { GeoPosition } from '@maps/geolocation';
import type { Station } from '@maps/stations';
import type { Place } from '@maps/places';
import type { StationData } from '@maps/fuel-source-osm';
import type { BootResult } from './bootstrap';
import { freshnessLevel } from './freshness';

const DEFAULT_CENTER: MapCenter = { latitude: 55.7558, longitude: 37.6173, zoom: 11 };

function stationStyle(updatedAt?: number): string {
  const level = freshnessLevel(updatedAt);
  if (level === 'fresh') return 'pm2gnm';
  if (level === 'mid') return 'pm2ywm';
  return 'pm2grm';
}

export function MapView({
  boot,
  stations,
  places,
  nearby,
}: {
  boot: BootResult;
  stations: Station[];
  places: Place[];
  nearby: StationData[];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const centerRef = useRef<MapCenter>(DEFAULT_CENTER);
  const stationsRef = useRef<Station[]>(stations);
  stationsRef.current = stations;
  const placesRef = useRef<Place[]>(places);
  placesRef.current = places;
  const nearbyRef = useRef<StationData[]>(nearby);
  nearbyRef.current = nearby;

  const render = useCallback(() => {
    if (!frameRef.current) return;
    const geo = boot.ctx.services.get<{ currentPosition: GeoPosition | null }>(GEOLOCATION_SERVICE);
    const p = geo?.currentPosition;
    const placemarks: Placemark[] = [];
    if (p) placemarks.push({ latitude: p.latitude, longitude: p.longitude, style: 'pm2blm' });
    for (const s of stationsRef.current) {
      placemarks.push({ latitude: s.latitude, longitude: s.longitude, style: stationStyle(s.osmUpdatedAt) });
    }
    for (const pl of placesRef.current) {
      placemarks.push({ latitude: pl.latitude, longitude: pl.longitude, style: 'pm2vvm' });
    }
    const savedIds = new Set(stationsRef.current.map((s) => s.id));
    for (const n of nearbyRef.current) {
      if (savedIds.has(n.id)) continue;
      placemarks.push({ latitude: n.latitude, longitude: n.longitude, style: stationStyle(n.osmUpdatedAt) });
    }
    frameRef.current.src = buildWidgetUrl(centerRef.current, placemarks);
  }, [boot]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const geo = boot.ctx.services.get<{ currentPosition: GeoPosition | null }>(GEOLOCATION_SERVICE);
    const p = geo?.currentPosition;
    if (p) centerRef.current = { latitude: p.latitude, longitude: p.longitude, zoom: 15 };

    const frame = createMapFrame(container, buildWidgetUrl(centerRef.current, []));
    frameRef.current = frame;

    const offCenter = boot.ctx.events.on<MapCenter>(MapsEvents.center, (c) => {
      centerRef.current = c;
      render();
    });

    return () => {
      offCenter();
      frame.remove();
      frameRef.current = null;
    };
  }, [boot, render]);

  useEffect(() => {
    render();
  }, [render, stations, places, nearby]);

  return <div className="map" ref={containerRef} />;
}
