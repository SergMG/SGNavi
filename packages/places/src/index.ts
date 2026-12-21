import type { ModuleApi, ModuleContext } from '@maps/core';

export interface Place {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  createdAt: number;
}

export const PLACES_SERVICE = 'places';
export const PlacesEvents = { changed: 'places:changed' } as const;

const STORE = 'places';
const KEY = 'list';

export class PlacesService {
  private places: Place[] = [];

  constructor(private readonly ctx: ModuleContext) {}

  get list(): Place[] {
    return [...this.places];
  }

  async load(): Promise<void> {
    const saved = await this.ctx.storage.get<Place[]>(STORE, KEY);
    this.places = saved ?? [];
  }

  async add(input: { name: string; latitude: number; longitude: number }): Promise<Place> {
    const place: Place = {
      id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: input.name.trim() || 'Моё место',
      latitude: input.latitude,
      longitude: input.longitude,
      createdAt: Date.now(),
    };
    this.places.unshift(place);
    await this.persist();
    return place;
  }

  async remove(id: string): Promise<void> {
    this.places = this.places.filter((p) => p.id !== id);
    await this.persist();
  }

  private async persist(): Promise<void> {
    await this.ctx.storage.set(STORE, KEY, this.places);
    this.ctx.events.emit(PlacesEvents.changed, this.list);
  }
}

let service: PlacesService | null = null;

export const placesModule: ModuleApi = {
  async init(ctx: ModuleContext): Promise<void> {
    service = new PlacesService(ctx);
    await service.load();
    ctx.services.register(PLACES_SERVICE, service);
  },
  stop(): void {
    service = null;
  },
};
