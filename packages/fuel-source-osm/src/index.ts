import type { ModuleApi, ModuleContext } from '@maps/core';
import { fuelTypeIdsFromOsmTags } from '@maps/fuel-types';
import { distanceMeters, distanceToPolylineMeters, samplePolyline } from '@maps/georoute';

export interface StationData {
  id: string;
  name: string;
  brand?: string;
  latitude: number;
  longitude: number;
  fuelTypes: string[];
  osmUpdatedAt?: number; // время последнего изменения объекта в OSM (timestamp / check_date)
}

export interface FuelSource {
  id: string;
  fetchStations(
    center: { latitude: number; longitude: number },
    radiusMeters: number,
  ): Promise<StationData[]>;
  fetchStationsAlongRoute(
    polyline: { latitude: number; longitude: number }[],
    radiusMeters: number,
  ): Promise<StationData[]>;
  fetchStation(id: string): Promise<StationData | null>;
}

export const FUEL_SOURCE_SERVICE = 'fuelSource';

const ENDPOINTS = [
  // проверенное рабочее зеркало; остальные — запасные (могут быть временно недоступны)
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  timestamp?: string;
  tags?: Record<string, string>;
}

function parseOverpass(json: { elements?: OverpassElement[] }): StationData[] {
  const result: StationData[] = [];
  for (const el of json.elements ?? []) {
    if (el.type !== 'node' || !el.tags || typeof el.lat !== 'number' || typeof el.lon !== 'number') {
      continue;
    }
    const tags = el.tags;
    let osmUpdatedAt: number | undefined;
    if (typeof el.timestamp === 'string') {
      const t = Date.parse(el.timestamp);
      if (Number.isFinite(t)) osmUpdatedAt = t;
    }
    const checkDate = tags['check_date'];
    if (checkDate) {
      const t = Date.parse(checkDate);
      if (Number.isFinite(t) && (osmUpdatedAt === undefined || t > osmUpdatedAt)) osmUpdatedAt = t;
    }
    result.push({
      id: `osm:n${el.id}`,
      name: tags['name'] ?? tags['brand'] ?? 'АЗС',
      brand: tags['brand'],
      latitude: el.lat,
      longitude: el.lon,
      fuelTypes: fuelTypeIdsFromOsmTags(tags),
      osmUpdatedAt,
    });
  }
  return result;
}

export class OsmFuelSource implements FuelSource {
  readonly id = 'osm';

  async fetchStations(
    center: { latitude: number; longitude: number },
    radiusMeters: number,
  ): Promise<StationData[]> {
    const query = `[out:json][timeout:25];node["amenity"="fuel"](around:${radiusMeters},${center.latitude},${center.longitude});out meta;`;
    return this.runQuery(query);
  }

  async fetchStationsAlongRoute(
    polyline: { latitude: number; longitude: number }[],
    radiusMeters: number,
  ): Promise<StationData[]> {
    if (polyline.length === 0) return [];

    let total = 0;
    for (let i = 1; i < polyline.length; i++) total += distanceMeters(polyline[i - 1], polyline[i]);

    // На длинных маршрутах шаг выборки увеличиваем, чтобы не слать гигантский запрос.
    const MAX_SAMPLES = 160;
    let gap = Math.max(400, Math.round(radiusMeters / 2));
    if (total / gap > MAX_SAMPLES) gap = Math.ceil(total / MAX_SAMPLES);
    const samples = samplePolyline(polyline, gap);
    const queryRadius = Math.round(radiusMeters + gap / 2);

    const CHUNK = 25;
    const found = new Map<string, StationData>();
    let firstError: unknown = null;

    for (let i = 0; i < samples.length; i += CHUNK) {
      const part = samples.slice(i, i + CHUNK);
      const around = part.map((p) => `${p.latitude},${p.longitude}`).join(',');
      const query = `[out:json][timeout:25];node["amenity"="fuel"](around:${queryRadius},${around});out meta;`;
      try {
        const list = await this.runQuery(query);
        for (const s of list) {
          if (found.has(s.id)) continue;
          const dist = distanceToPolylineMeters(
            { latitude: s.latitude, longitude: s.longitude },
            polyline,
          );
          if (dist <= radiusMeters) found.set(s.id, s);
        }
      } catch (e) {
        firstError = firstError ?? e;
      }
    }

    if (found.size === 0 && firstError) throw firstError;
    return [...found.values()];
  }

  async fetchStation(id: string): Promise<StationData | null> {
    const m = /^osm:n(\d+)$/.exec(id);
    if (!m) return null;
    const query = `[out:json][timeout:25];node(${m[1]});out meta;`;
    const list = await this.runQuery(query);
    return list[0] ?? null;
  }

  private async runQuery(query: string): Promise<StationData[]> {
    let lastError: unknown = null;
    for (const endpoint of ENDPOINTS) {
      try {
        const url = `${endpoint}?data=${encodeURIComponent(query)}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
          const res = await fetch(url, {
            headers: { Accept: 'application/json' },
            signal: controller.signal,
          });
          if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
            lastError = new Error(`Overpass занят (${res.status}), пробуем другое зеркало…`);
            continue;
          }
          if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
          let json: { elements?: OverpassElement[] };
          try {
            json = JSON.parse(await res.text()) as { elements?: OverpassElement[] };
          } catch {
            lastError = new Error('Overpass вернул некорректный ответ, пробуем другое зеркало…');
            continue;
          }
          if (!Array.isArray(json.elements)) {
            lastError = new Error('Overpass вернул неожиданный ответ');
            continue;
          }
          return parseOverpass(json);
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        lastError = e;
      }
    }
    console.warn('Overpass: все зеркала недоступны', lastError);
    throw new Error('Overpass временно недоступен (все зеркала). Попробуйте позже.');
  }
}

export const osmFuelSource = new OsmFuelSource();

export const fuelSourceOsmModule: ModuleApi = {
  init(ctx: ModuleContext): void {
    ctx.services.register(FUEL_SOURCE_SERVICE, osmFuelSource);
  },
};
