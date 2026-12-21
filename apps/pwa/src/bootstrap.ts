import { createEventBus, createServiceRegistry, ModuleRegistry } from '@maps/core';
import type { ModuleContext } from '@maps/core';
import { Config } from '@maps/config';
import { storage } from '@maps/storage';

export interface BootResult {
  registry: ModuleRegistry;
  ctx: ModuleContext;
}

let bootPromise: Promise<BootResult> | null = null;

export function bootstrap(): Promise<BootResult> {
  if (!bootPromise) {
    bootPromise = (async () => {
      const events = createEventBus();
      const services = createServiceRegistry();
      const config = Config.load();
      const ctx: ModuleContext = {
        events,
        services,
        config,
        storage,
        log: (message: string) => console.info('[core]', message),
      };
      const registry = new ModuleRegistry();

      registry.register({
        id: 'geolocation',
        version: '0.1.0',
        load: async () => (await import('@maps/geolocation')).geolocationModule,
      });

      registry.register({
        id: 'maps',
        version: '0.1.0',
        load: async () => (await import('@maps/maps')).mapsModule,
      });

      registry.register({
        id: 'stations',
        version: '0.1.0',
        load: async () => (await import('@maps/stations')).stationsModule,
      });

      registry.register({
        id: 'fuel-source-osm',
        version: '0.1.0',
        load: async () => (await import('@maps/fuel-source-osm')).fuelSourceOsmModule,
      });

      registry.register({
        id: 'routing',
        version: '0.1.0',
        load: async () => (await import('@maps/routing')).routingModule,
      });

      registry.register({
        id: 'places',
        version: '0.1.0',
        load: async () => (await import('@maps/places')).placesModule,
      });

      registry.register({
        id: 'fuel-polling',
        version: '0.1.0',
        load: async () => (await import('@maps/fuel-polling')).fuelPollingModule,
      });

      const enabled = registry.ids.filter((id) => config.isModuleEnabled(id));
      await registry.startMany(enabled, ctx);

      return { registry, ctx };
    })();
  }
  return bootPromise;
}
