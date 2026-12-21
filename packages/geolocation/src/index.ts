import type { ModuleApi, ModuleContext } from '@maps/core';
import { GeolocationService } from './service';

export * from './service';

export const GEOLOCATION_SERVICE = 'geolocation';

let service: GeolocationService | null = null;

export const geolocationModule: ModuleApi = {
  init(ctx: ModuleContext): void {
    service = new GeolocationService(ctx);
    ctx.services.register(GEOLOCATION_SERVICE, service);
  },
  async start(): Promise<void> {
    try {
      await service?.getCurrentPosition();
    } catch {
      // статус уже выставлен; продолжаем следить
    }
    service?.watch();
  },
  stop(): void {
    service?.stop();
    service = null;
  },
};
