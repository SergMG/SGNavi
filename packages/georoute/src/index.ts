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

export async function fetchRouteGeometry(from: Point, to: Point): Promise<Point[]> {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${from.longitude},${from.latitude};${to.longitude},${to.latitude}` +
    `?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  type OsrmResponse = {
    code?: string;
    routes?: Array<{ geometry?: { coordinates?: [number, number][] } }>;
  };
  let json: OsrmResponse;
  try {
    json = JSON.parse(await res.text()) as OsrmResponse;
  } catch {
    throw new Error('OSRM вернул некорректный ответ');
  }
  if (json.code !== 'Ok' || !json.routes?.[0]?.geometry?.coordinates) {
    throw new Error('Маршрут не найден');
  }
  return json.routes[0].geometry.coordinates.map(([lon, lat]) => ({ latitude: lat, longitude: lon }));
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
