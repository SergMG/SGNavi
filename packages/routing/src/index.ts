import type { ModuleApi, ModuleContext } from '@maps/core';
import { buildRouteUrl } from '@maps/maps';

export interface Route {
  id: string;
  name: string;
  from: string;
  to: string;
  via?: string[];
  geometry?: { latitude: number; longitude: number }[];
  distance?: number;
  duration?: number;
  fromLabel?: string;
  toLabel?: string;
  viaLabels?: string[];
  url: string;
  createdAt: number;
  updatedAt: number;
}

export const ROUTING_SERVICE = 'routing';
export const RoutingEvents = { changed: 'routing:changed' } as const;

const STORE = 'routes';
const KEY = 'list';

export function parseYandexRouteUrl(
  url: string,
): { from?: string; to?: string; via?: string[]; url: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }

  if (u.protocol === 'yandexnavi:') {
    const sp = u.searchParams;
    const latFrom = sp.get('lat_from');
    const lonFrom = sp.get('lon_from');
    const latTo = sp.get('lat_to');
    const lonTo = sp.get('lon_to');
    if (!latFrom || !lonFrom || !latTo || !lonTo) return null;
    const vias: string[] = [];
    for (let i = 0; ; i++) {
      const la = sp.get(`lat_via_${i}`);
      const lo = sp.get(`lon_via_${i}`);
      if (!la || !lo) break;
      vias.push(`${la},${lo}`);
    }
    return {
      from: `${latFrom},${lonFrom}`,
      to: `${latTo},${lonTo}`,
      via: vias,
      url: u.toString(),
    };
  }

  if (!u.hostname.includes('yandex')) return null;
  const rtext = u.searchParams.get('rtext');
  if (!rtext) return null;
  const parts = rtext.split('~').filter(Boolean);
  if (parts.length < 2) return null;
  return { from: parts[0], to: parts[parts.length - 1], via: parts.slice(1, -1), url: u.toString() };
}

function makeId(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Старые ссылки собраны через URLSearchParams и содержат %7E вместо «~» —
// Яндекс такие ссылки не распознаёт как маршрут. Пересобираем из from/to.
function normalizeRoute(route: Route): Route {
  if (/%7E/i.test(route.url) && route.url.startsWith('https://yandex.ru/maps/')) {
    return { ...route, url: buildRouteUrl(route.from, route.to, route.via ?? []) };
  }
  return route;
}

export class RoutingService {
  private routes: Route[] = [];

  constructor(private readonly ctx: ModuleContext) {}

  get list(): Route[] {
    return [...this.routes];
  }

  async load(): Promise<void> {
    const saved = await this.ctx.storage.get<Route[]>(STORE, KEY);
    this.routes = (saved ?? []).map(normalizeRoute);
  }

  async create(input: { from: string; to: string; name?: string; via?: string[] }): Promise<Route> {
    const via = (input.via ?? []).map((v) => v.trim()).filter(Boolean);
    const route: Route = {
      id: makeId(),
      name: input.name?.trim() || `${input.from} → ${input.to}`,
      from: input.from,
      to: input.to,
      via: via.length > 0 ? via : undefined,
      url: buildRouteUrl(input.from, input.to, via),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.routes.unshift(route);
    await this.persist();
    return route;
  }

  async import(url: string): Promise<Route | null> {
    const parsed = parseYandexRouteUrl(url);
    if (!parsed?.from || !parsed.to) return null;
    const via = parsed.via ?? [];
    const route: Route = {
      id: makeId(),
      name: `${parsed.from} → ${parsed.to}`,
      from: parsed.from,
      to: parsed.to,
      via: via.length > 0 ? via : undefined,
      url: parsed.url,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.routes.unshift(route);
    await this.persist();
    return route;
  }

  async importGeometry(input: {
    name?: string;
    geometry: { latitude: number; longitude: number }[];
    distance: number;
    duration?: number;
  }): Promise<Route> {
    const first = input.geometry[0];
    const last = input.geometry[input.geometry.length - 1];
    const from = `${first.latitude.toFixed(6)},${first.longitude.toFixed(6)}`;
    const to = `${last.latitude.toFixed(6)},${last.longitude.toFixed(6)}`;
    const route: Route = {
      id: makeId(),
      name: input.name?.trim() || 'GPX-маршрут',
      from,
      to,
      geometry: input.geometry,
      distance: input.distance,
      duration: input.duration,
      url: buildRouteUrl(from, to),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.routes.unshift(route);
    await this.persist();
    return route;
  }

  async remove(id: string): Promise<void> {
    this.routes = this.routes.filter((r) => r.id !== id);
    await this.persist();
  }

  async update(id: string, patch: Partial<Route>): Promise<Route | null> {
    const idx = this.routes.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const next: Route = { ...this.routes[idx], ...patch, updatedAt: Date.now() };
    this.routes = this.routes.map((r, i) => (i === idx ? next : r));
    await this.persist();
    return next;
  }

  private async persist(): Promise<void> {
    await this.ctx.storage.set(STORE, KEY, this.routes);
    this.ctx.events.emit(RoutingEvents.changed, this.list);
  }
}

let service: RoutingService | null = null;

export const routingModule: ModuleApi = {
  async init(ctx: ModuleContext): Promise<void> {
    service = new RoutingService(ctx);
    await service.load();
    ctx.services.register(ROUTING_SERVICE, service);
  },
  stop(): void {
    service = null;
  },
};
