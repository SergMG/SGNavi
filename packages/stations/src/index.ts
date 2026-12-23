import type { ModuleApi, ModuleContext } from '@maps/core';

export interface Station {
  id: string;
  name: string;
  brand?: string;
  latitude: number;
  longitude: number;
  fuelTypes: string[];
  source: 'osm';
  updatedAt: number;
  osmUpdatedAt?: number;
}

export const STATIONS_SERVICE = 'stations';
export const StationsEvents = { changed: 'stations:changed' } as const;

const STORE = 'stations';
const KEY = 'selected';

export class StationsService {
  private selected: Station[] = [];

  constructor(private readonly ctx: ModuleContext) {}

  get list(): Station[] {
    return [...this.selected];
  }

  has(id: string): boolean {
    return this.selected.some((s) => s.id === id);
  }

  async load(): Promise<void> {
    const saved = await this.ctx.storage.get<Station[]>(STORE, KEY);
    this.selected = saved ?? [];
  }

  async add(station: Station): Promise<void> {
    if (!this.has(station.id)) {
      this.selected.push(station);
      await this.persist();
    }
  }

  async remove(id: string): Promise<void> {
    this.selected = this.selected.filter((s) => s.id !== id);
    await this.persist();
  }

  async update(id: string, patch: Partial<Station>): Promise<void> {
    const idx = this.selected.findIndex((s) => s.id === id);
    if (idx < 0) return;
    this.selected = this.selected.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    await this.persist();
  }

  private async persist(): Promise<void> {
    await this.ctx.storage.set(STORE, KEY, this.selected);
    this.ctx.events.emit(StationsEvents.changed, this.list);
  }
}

let service: StationsService | null = null;

export const stationsModule: ModuleApi = {
  async init(ctx: ModuleContext): Promise<void> {
    service = new StationsService(ctx);
    await service.load();
    ctx.services.register(STATIONS_SERVICE, service);
  },
  stop(): void {
    service = null;
  },
};
