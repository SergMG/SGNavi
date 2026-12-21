import { useCallback, useEffect, useRef } from 'react';
import { buildWidgetUrl, createMapFrame, MapsEvents } from '@maps/maps';
import type { MapCenter, Placemark } from '@maps/maps';
import { GEOLOCATION_SERVICE } from '@maps/geolocation';
import type { GeoPosition } from '@maps/geolocation';
import type { Station } from '@maps/stations';
import type { BootResult } from './bootstrap';

const DEFAULT_CENTER: MapCenter = { latitude: 55.7558, longitude: 37.6173, zoom: 11 };

export function MapView({ boot, stations }: { boot: BootResult; stations: Station[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const centerRef = useRef<MapCenter>(DEFAULT_CENTER);
  const stationsRef = useRef<Station[]>(stations);
  stationsRef.current = stations;

  const render = useCallback(() => {
    if (!frameRef.current) return;
    const geo = boot.ctx.services.get<{ currentPosition: GeoPosition | null }>(GEOLOCATION_SERVICE);
    const p = geo?.currentPosition;
    const placemarks: Placemark[] = [];
    if (p) placemarks.push({ latitude: p.latitude, longitude: p.longitude, style: 'pm2blm' });
    for (const s of stationsRef.current) {
      placemarks.push({ latitude: s.latitude, longitude: s.longitude, style: 'pm2rdm' });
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
  }, [render]);

  return <div className="map" ref={containerRef} />;
}
