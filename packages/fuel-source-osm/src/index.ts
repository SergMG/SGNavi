import type { ModuleApi, ModuleContext } from '@maps/core';
import { fuelTypeIdsFromOsmTags } from '@maps/fuel-types';
import { distanceToPolylineMeters, samplePolyline } from '@maps/georoute';

export interface StationData {
  id: string;
  name: string;
  brand?: string;
  latitude: number;
  longitude: number;
  fuelTypes: string[];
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
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

function parseOverpass(json: { elements?: OverpassElement[] }): StationData[] {
  const result: StationData[] = [];
  for (const el of json.elements ?? []) {
    if (el.type !== 'node' || !el.tags || typeof el.lat !== 'number' || typeof el.lon !== 'number') {
      continue;
    }
    const tags = el.tags;
    result.push({
      id: `osm:n${el.id}`,
      name: tags['name'] ?? tags['brand'] ?? 'АЗС',
      brand: tags['brand'],
      latitude: el.lat,
      longitude: el.lon,
      fuelTypes: fuelTypeIdsFromOsmTags(tags),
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
    const query = `[out:json][timeout:25];node["amenity"="fuel"](around:${radiusMeters},${center.latitude},${center.longitude});out body;`;
    return this.runQuery(query);
  }

  async fetchStationsAlongRoute(
    polyline: { latitude: number; longitude: number }[],
    radiusMeters: number,
  ): Promise<StationData[]> {
    if (polyline.length === 0) return [];
    const samples = samplePolyline(polyline, Math.max(150, Math.round(radiusMeters / 2)));
    const around = samples.map((p) => `${p.latitude},${p.longitude}`).join(',');
    const queryRadius = Math.round(radiusMeters * 1.5);
    const query = `[out:json][timeout:25];node["amenity"="fuel"](around:${queryRadius},${around});out body;`;
    const list = await this.runQuery(query);
    return list.filter(
      (s) =>
        distanceToPolylineMeters({ latitude: s.latitude, longitude: s.longitude }, polyline) <=
        radiusMeters,
    );
  }

  async fetchStation(id: string): Promise<StationData | null> {
    const m = /^osm:n(\d+)$/.exec(id);
    if (!m) return null;
    const query = `[out:json][timeout:25];node(${m[1]});out body;`;
    const list = await this.runQuery(query);
    return list[0] ?? null;
  }

  private async runQuery(query: string): Promise<StationData[]> {
    let lastError: unknown = null;
    for (const endpoint of ENDPOINTS) {
      try {
        const url = `${endpoint}?data=${encodeURIComponent(query)}`;
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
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
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Overpass недоступен');
  }
}

export const osmFuelSource = new OsmFuelSource();

export const fuelSourceOsmModule: ModuleApi = {
  init(ctx: ModuleContext): void {
    ctx.services.register(FUEL_SOURCE_SERVICE, osmFuelSource);
  },
};
