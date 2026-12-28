export interface Point {
  latitude: number;
  longitude: number;
}

// Принимаем "lat,lon" (как выдаёт кнопка «Моё место» и как Яндекс хранит rtext),
// но если первый элемент явно не похож на широту — считаем порядок обратным.
export function parseCoordinates(input: string): Point | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(input.trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { latitude: a, longitude: b };
  if (Math.abs(b) <= 90 && Math.abs(a) <= 180) return { latitude: b, longitude: a };
  return null;
}

export async function geocode(text: string): Promise<Point | null> {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=1`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const json = JSON.parse(await res.text()) as {
      features?: Array<{ geometry?: { coordinates?: [number, number] } }>;
    };
    const c = json.features?.[0]?.geometry?.coordinates;
    if (c && c.length >= 2) return { latitude: c[1], longitude: c[0] };
    return null;
  } catch {
    return null;
  }
}

export async function resolvePoint(input: string): Promise<Point | null> {
  const coords = parseCoordinates(input);
  if (coords) return coords;
  return geocode(input);
}

export interface RouteVariant {
  geometry: Point[];
  distance: number; // meters
  duration: number; // seconds
}

// Декодер Google/Valhalla polyline (precision 6).
export function decodePolyline(encoded: string, precision = 6): Point[] {
  const factor = Math.pow(10, precision);
  const coords: Point[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push({ latitude: lat / factor, longitude: lng / factor });
  }
  return coords;
}

interface ValhallaLeg {
  shape?: string;
}

interface ValhallaTrip {
  legs?: ValhallaLeg[];
  summary?: { length?: number; time?: number } | null;
}

interface ValhallaResponse {
  trip?: ValhallaTrip;
  alternates?: Array<{ trip?: ValhallaTrip }>;
}

export interface RouteOptions {
  avoidTolls?: boolean;
  avoidFerries?: boolean;
  avoidHighways?: boolean;
}

async function fetchValhallaVariants(
  from: Point,
  to: Point,
  via: Point[],
  timeoutMs = 5000,
  options: RouteOptions = {},
): Promise<RouteVariant[]> {
  const locations = [from, ...via, to].map((p) => ({ lat: p.latitude, lon: p.longitude }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const costing: Record<string, number> = {};
  if (options.avoidTolls) costing.use_tolls = 0;
  if (options.avoidFerries) costing.use_ferry = 0;
  if (options.avoidHighways) costing.use_highways = 0;
  const payload: Record<string, unknown> = {
    locations,
    costing: 'auto',
    alternates: 3,
    units: 'kilometers',
  };
  if (Object.keys(costing).length > 0) payload.costing_options = { auto: costing };
  let res: Response;
  try {
    res = await fetch('https://valhalla1.openstreetmap.de/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`Valhalla HTTP ${res.status}`);

  let json: ValhallaResponse;
  try {
    json = JSON.parse(await res.text()) as ValhallaResponse;
  } catch {
    throw new Error('Valhalla вернул некорректный ответ');
  }
  if (!json.trip) throw new Error('Маршрут не найден');

  const trips: ValhallaTrip[] = [json.trip];
  for (const alt of json.alternates ?? []) {
    if (alt?.trip) trips.push(alt.trip);
  }

  const variants: RouteVariant[] = [];
  for (const trip of trips) {
    const geometry: Point[] = [];
    for (const leg of trip.legs ?? []) {
      if (!leg.shape) continue;
      for (const p of decodePolyline(leg.shape, 6)) {
        const last = geometry[geometry.length - 1];
        if (last && last.latitude === p.latitude && last.longitude === p.longitude) continue;
        geometry.push(p);
      }
    }
    if (geometry.length < 2) continue;
    variants.push({
      geometry,
      distance: (trip.summary?.length ?? 0) * 1000,
      duration: trip.summary?.time ?? 0,
    });
  }
  if (variants.length === 0) throw new Error('Маршрут не найден');
  return variants;
}

interface OsrmRoute {
  geometry?: { coordinates?: [number, number][] };
  distance?: number;
  duration?: number;
}

const OSRM_BASES = [
  'https://router.project-osrm.org/route/v1/driving',
  'https://routing.openstreetmap.de/routed-car/route/v1/driving',
];

async function fetchOsrmVariants(from: Point, to: Point, via: Point[]): Promise<RouteVariant[]> {
  const pts = [from, ...via, to].map((p) => `${p.longitude},${p.latitude}`).join(';');
  let lastError: unknown = null;
  for (const base of OSRM_BASES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const url = `${base}/${pts}?overview=full&geometries=geojson&alternatives=3`;
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
      let json: { code?: string; routes?: OsrmRoute[] };
      try {
        json = JSON.parse(await res.text()) as { code?: string; routes?: OsrmRoute[] };
      } catch {
        throw new Error('OSRM вернул некорректный ответ');
      }
      if (json.code !== 'Ok' || !json.routes?.length) throw new Error('Маршрут не найден');

      const variants: RouteVariant[] = [];
      for (const r of json.routes) {
        const coords = r.geometry?.coordinates;
        if (!coords || coords.length < 2) continue;
        variants.push({
          geometry: coords.map(([lon, lat]) => ({ latitude: lat, longitude: lon })),
          distance: r.distance ?? 0,
          duration: r.duration ?? 0,
        });
      }
      if (variants.length === 0) throw new Error('Маршрут не найден');
      return variants;
    } catch (e) {
      lastError = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('OSRM недоступен');
}

function variantSignature(v: RouteVariant): string {
  const g = v.geometry;
  if (g.length < 4) return '';
  return [0.25, 0.5, 0.75]
    .map((f) => g[Math.floor((g.length - 1) * f)])
    .map((p) => `${p.latitude.toFixed(1)},${p.longitude.toFixed(1)}`)
    .join('|');
}

function mergeVariants(base: RouteVariant[], extra: RouteVariant[]): RouteVariant[] {
  const out = [...base];
  const seen = new Set(out.map((v) => `${Math.round(v.distance / 1000)}:${variantSignature(v)}`));
  for (const v of extra) {
    const key = `${Math.round(v.distance / 1000)}:${variantSignature(v)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

// Все доступные варианты: OSRM отвечает быстро (обычно 2 шт.), Valhalla — когда доступна (до 3-4 шт.).
// Варианты обеих служб объединяются без дублей; onUpdate вызывается по мере поступления результатов.
export async function fetchAllRouteVariants(
  from: Point,
  to: Point,
  via: Point[] = [],
  onUpdate?: (variants: RouteVariant[]) => void,
  options: RouteOptions = {},
): Promise<RouteVariant[]> {
  let result: RouteVariant[] = [];
  const mergeAndNotify = (extra: RouteVariant[]) => {
    if (!extra || extra.length === 0) return;
    result = mergeVariants(result, extra);
    onUpdate?.([...result]);
  };

  await Promise.all([
    fetchOsrmVariants(from, to, via).then(mergeAndNotify).catch(() => {}),
    fetchValhallaVariants(from, to, via, 20000, options).then(mergeAndNotify).catch(() => {}),
  ]);
  if (result.length === 0) throw new Error('Не удалось построить маршрут: сервисы маршрутизации недоступны');
  return result;
}

export async function fetchRouteVariants(
  from: Point,
  to: Point,
  via: Point[] = [],
): Promise<RouteVariant[]> {
  try {
    return await fetchOsrmVariants(from, to, via);
  } catch {
    return fetchValhallaVariants(from, to, via, 15000);
  }
}

export async function fetchRouteGeometry(
  from: Point,
  to: Point,
  via: Point[] = [],
): Promise<Point[]> {
  const variants = await fetchRouteVariants(from, to, via);
  return variants[0].geometry;
}

export function formatDistance(meters: number): string {
  if (!meters) return '';
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} км` : `${Math.round(meters)} м`;
}

export function formatDuration(seconds: number): string {
  if (!seconds) return '';
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  return `${h} ч ${min % 60} мин`;
}

export interface RouteProgress {
  total: number; // meters
  distanceFromStart: number; // meters along the route
  remaining: number; // meters
  percent: number; // 0..100
  offRouteMeters: number; // distance to the nearest point of the route
  snapped: Point; // nearest point on the route
}

export function routeProgress(point: Point, polyline: Point[]): RouteProgress | null {
  if (polyline.length < 2) return null;

  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < polyline.length; i++) {
    total += distanceMeters(polyline[i - 1], polyline[i]);
    cum.push(total);
  }
  if (total <= 0) return null;

  let bestDist = Infinity;
  let bestAlong = 0;
  let snapped: Point = polyline[0];

  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const dx = b.longitude - a.longitude;
    const dy = b.latitude - a.latitude;
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 0) {
      t = ((point.longitude - a.longitude) * dx + (point.latitude - a.latitude) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
    }
    const proj = { latitude: a.latitude + t * dy, longitude: a.longitude + t * dx };
    const d = distanceMeters(point, proj);
    if (d < bestDist) {
      bestDist = d;
      bestAlong = cum[i] + t * distanceMeters(a, b);
      snapped = proj;
    }
  }

  const remaining = Math.max(0, total - bestAlong);
  return {
    total,
    distanceFromStart: bestAlong,
    remaining,
    percent: Math.min(100, Math.max(0, (bestAlong / total) * 100)),
    offRouteMeters: bestDist,
    snapped,
  };
}

export interface AlongRoutePoint {
  point: Point;
  distance: number; // meters from the start
}

export function pointAtDistance(polyline: Point[], distance: number): AlongRoutePoint | null {
  if (polyline.length === 0) return null;
  if (distance <= 0) return { point: polyline[0], distance: 0 };

  let acc = 0;
  for (let i = 1; i < polyline.length; i++) {
    const seg = distanceMeters(polyline[i - 1], polyline[i]);
    if (acc + seg >= distance) {
      const t = seg > 0 ? (distance - acc) / seg : 0;
      return {
        point: {
          latitude: polyline[i - 1].latitude + (polyline[i].latitude - polyline[i - 1].latitude) * t,
          longitude: polyline[i - 1].longitude + (polyline[i].longitude - polyline[i - 1].longitude) * t,
        },
        distance,
      };
    }
    acc += seg;
  }
  return { point: polyline[polyline.length - 1], distance: acc };
}

export interface GpxTrack {
  points: Point[];
  duration?: number; // seconds, if <time> is present in trkpt
}

export function polylineLengthMeters(polyline: Point[]): number {
  let d = 0;
  for (let i = 1; i < polyline.length; i++) d += distanceMeters(polyline[i - 1], polyline[i]);
  return d;
}

export function parseGpxTrack(gpxText: string): GpxTrack | null {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(gpxText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return null;

  const collect = (localName: string): Element[] => {
    let list = Array.from(doc.getElementsByTagNameNS('*', localName));
    if (list.length === 0) list = Array.from(doc.getElementsByTagName(localName));
    return list;
  };

  let nodes = collect('trkpt');
  if (nodes.length < 2) nodes = collect('rtept');
  if (nodes.length < 2) nodes = collect('wpt');
  if (nodes.length < 2) return null;

  const points: Point[] = [];
  let tStart: number | null = null;
  let tEnd: number | null = null;
  for (const n of nodes) {
    const lat = Number(n.getAttribute('lat'));
    const lon = Number(n.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    points.push({ latitude: lat, longitude: lon });
    const timeEl = n.getElementsByTagName('time')[0];
    const t = timeEl?.textContent ? Date.parse(timeEl.textContent) : NaN;
    if (Number.isFinite(t)) {
      if (tStart === null) tStart = t;
      tEnd = t;
    }
  }
  if (points.length < 2) return null;
  let duration: number | undefined;
  if (tStart !== null && tEnd !== null && tEnd > tStart) duration = (tEnd - tStart) / 1000;
  return { points, duration };
}

// Обратное геокодирование координат в человекочитаемое название (адрес / объект).
export async function reverseGeocode(point: Point): Promise<string | null> {
  try {
    const url = `https://photon.komoot.io/reverse?lat=${point.latitude}&lon=${point.longitude}&limit=1`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const json = JSON.parse(await res.text()) as {
      features?: Array<{ properties?: Record<string, unknown> }>;
    };
    const p = json.features?.[0]?.properties;
    if (!p) return null;
    const parts: string[] = [];
    const add = (v: unknown) => {
      const t = typeof v === 'string' ? v.trim() : '';
      if (t && !parts.includes(t)) parts.push(t);
    };
    add(p.name);
    const street = typeof p.street === 'string' ? p.street.trim() : '';
    const house = typeof p.housenumber === 'string' ? p.housenumber.trim() : '';
    if (street) add(house ? `${street}, ${house}` : street);
    add(p.district);
    add(p.city ?? p.town ?? p.village ?? p.municipality);
    add(p.state);
    return parts.length > 0 ? parts.join(', ') : null;
  } catch {
    return null;
  }
}

export function distanceMeters(a: Point, b: Point): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function samplePolyline(polyline: Point[], maxGapMeters: number): Point[] {
  const out: Point[] = [];
  for (const p of polyline) {
    if (out.length === 0) {
      out.push(p);
      continue;
    }
    if (distanceMeters(out[out.length - 1], p) >= maxGapMeters) out.push(p);
  }
  const last = polyline[polyline.length - 1];
  if (last && out[out.length - 1] !== last) out.push(last);
  return out;
}

function distanceToSegmentMeters(p: Point, a: Point, b: Point): number {
  const dx = b.longitude - a.longitude;
  const dy = b.latitude - a.latitude;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return distanceMeters(p, a);
  let t = ((p.longitude - a.longitude) * dx + (p.latitude - a.latitude) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return distanceMeters(p, { latitude: a.latitude + t * dy, longitude: a.longitude + t * dx });
}

export function distanceToPolylineMeters(point: Point, polyline: Point[]): number {
  if (polyline.length === 0) return Infinity;
  if (polyline.length === 1) return distanceMeters(point, polyline[0]);
  let min = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    min = Math.min(min, distanceToSegmentMeters(point, polyline[i], polyline[i + 1]));
  }
  return min;
}
