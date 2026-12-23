import type { ModuleApi, ModuleContext } from '@maps/core';
import type { FuelSource } from '@maps/fuel-source-osm';
import { FUEL_SOURCE_SERVICE } from '@maps/fuel-source-osm';
import type { StationsService } from '@maps/stations';
import { STATIONS_SERVICE } from '@maps/stations';

export const FUEL_POLLING_SERVICE = 'fuelPolling';
export const FuelPollingEvents = {
  result: 'fuel-polling:result',
  status: 'fuel-polling:status',
} as const;

export interface PollChange {
  stationId: string;
  stationName: string;
  fuelType: string;
  available: boolean;
}

export interface PollResult {
  checkedAt: number;
  changes: PollChange[];
}

const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;

export class FuelPollingService {
  private timer: number | null = null;
  private running = false;
  private lastFuelTypes = new Map<string, string[]>();

  constructor(private readonly ctx: ModuleContext) {}

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.check();
    this.timer = window.setInterval(() => void this.check(), DEFAULT_INTERVAL_MS);
    window.addEventListener('online', this.onOnline);
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    window.removeEventListener('online', this.onOnline);
  }

  private readonly onOnline = (): void => {
    if (this.running) void this.check();
  };

  async check(): Promise<void> {
    const source = this.ctx.services.get<FuelSource>(FUEL_SOURCE_SERVICE);
    const stationsSvc = this.ctx.services.get<StationsService>(STATIONS_SERVICE);
    const fuelType = this.ctx.config.get<string>('fuel.type', 'octane_95') ?? 'octane_95';
    const stations = stationsSvc?.list ?? [];
    if (!source || stations.length === 0) {
      this.ctx.events.emit(FuelPollingEvents.status, 'idle');
      return;
    }

    this.ctx.events.emit(FuelPollingEvents.status, 'checking');
    const changes: PollChange[] = [];
    for (const st of stations) {
      try {
        const fresh = await source.fetchStation(st.id);
        if (!fresh) continue;
        const prev = this.lastFuelTypes.get(st.id) ?? st.fuelTypes;
        const prevHas = prev.includes(fuelType);
        const nowHas = fresh.fuelTypes.includes(fuelType);
        if (prevHas !== nowHas) {
          changes.push({ stationId: st.id, stationName: st.name, fuelType, available: nowHas });
        }
        this.lastFuelTypes.set(st.id, fresh.fuelTypes);
        if (
          st.osmUpdatedAt !== fresh.osmUpdatedAt ||
          st.fuelTypes.join(',') !== fresh.fuelTypes.join(',')
        ) {
          await stationsSvc?.update(st.id, {
            fuelTypes: fresh.fuelTypes,
            osmUpdatedAt: fresh.osmUpdatedAt,
          });
        }
      } catch {
        // отдельную станцию пропускаем при ошибке сети
      }
    }
    this.ctx.events.emit(FuelPollingEvents.result, { checkedAt: Date.now(), changes });
    this.ctx.events.emit(FuelPollingEvents.status, 'idle');
  }
}

let service: FuelPollingService | null = null;

export const fuelPollingModule: ModuleApi = {
  init(ctx: ModuleContext): void {
    service = new FuelPollingService(ctx);
    ctx.services.register(FUEL_POLLING_SERVICE, service);
  },
  start(): void {
    service?.start();
  },
  stop(): void {
    service?.stop();
    service = null;
  },
};
