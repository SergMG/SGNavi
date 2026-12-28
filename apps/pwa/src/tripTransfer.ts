// Компактный формат передачи итогового маршрута с десктопа на телефон.
// Код: "SGN1." + base64url(deflate(JSON)) — компактно; если браузер не умеет CompressionStream,
// используется "SGN1J." + base64url(JSON) без сжатия.
// JSON: { v:1, n: имя, f: старт, s: [ [ [имя, lat, lon], [[имя, lat, lon], ...], дистанция_м, doneAt ], ... ] }

export interface TransferStation {
  id: string;
  name: string;
  brand?: string;
  latitude: number;
  longitude: number;
  fuelTypes?: string[];
}

export interface TransferStop {
  order: number;
  preferred: TransferStation;
  alternatives: TransferStation[];
  distanceAlong?: number;
  done: boolean;
  doneAt?: number;
}

export interface TransferInput {
  name: string;
  start?: string;
  stops: TransferStop[];
}

export interface MobileTrip {
  id: string;
  name: string;
  start: string;
  stops: TransferStop[];
  createdAt: number;
  updatedAt: number;
}

type CompactStation = [string, number, number];
type CompactStop = [CompactStation, CompactStation[], number, number];
interface CompactTrip {
  v: 1;
  n: string;
  f: string;
  s: CompactStop[];
}

const PREFIX_DEFLATE = 'SGN1.';
const PREFIX_RAW = 'SGN1J.';
const round5 = (x: number) => Math.round(x * 1e5) / 1e5;

function toCompact(input: TransferInput): CompactTrip {
  return {
    v: 1,
    n: input.name,
    f: input.start ?? 'Старт',
    s: input.stops.map((st) => {
      const pref: CompactStation = [
        st.preferred.name,
        round5(st.preferred.latitude),
        round5(st.preferred.longitude),
      ];
      const alts: CompactStation[] = (st.alternatives ?? []).map((a) => [
        a.name,
        round5(a.latitude),
        round5(a.longitude),
      ]);
      const doneAt = st.done ? st.doneAt ?? Date.now() : 0;
      return [pref, alts, Math.round(st.distanceAlong ?? 0), doneAt];
    }),
  };
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function blobFromBytes(bytes: Uint8Array): Blob {
  return new Blob([bytes as unknown as BlobPart]);
}

export async function encodeTrip(input: TransferInput): Promise<string> {
  const json = JSON.stringify(toCompact(input));
  const bytes = new TextEncoder().encode(json);
  const CS = (globalThis as any).CompressionStream as (new (format: string) => any) | undefined;
  if (typeof CS === 'function') {
    try {
      const stream = blobFromBytes(bytes).stream().pipeThrough(new CS('deflate'));
      const buf = await new Response(stream).arrayBuffer();
      return PREFIX_DEFLATE + b64urlEncode(new Uint8Array(buf));
    } catch {
      // fall back to raw JSON
    }
  }
  return PREFIX_RAW + b64urlEncode(bytes);
}

function parseCompact(json: string): MobileTrip | null {
  let c: unknown;
  try {
    c = JSON.parse(json);
  } catch {
    return null;
  }
  const trip = c as Partial<CompactTrip> | null;
  if (!trip || trip.v !== 1 || !Array.isArray(trip.s)) return null;
  const now = Date.now();
  const stops: TransferStop[] = [];
  for (let i = 0; i < trip.s.length; i++) {
    const raw = trip.s[i] as unknown;
    if (!Array.isArray(raw) || !Array.isArray(raw[0])) return null;
    const p = raw[0] as unknown[];
    if (typeof p[0] !== 'string' || typeof p[1] !== 'number' || typeof p[2] !== 'number') return null;
    const altsRaw = Array.isArray(raw[1]) ? (raw[1] as unknown[]) : [];
    const alts: TransferStation[] = [];
    for (let j = 0; j < altsRaw.length; j++) {
      const a = altsRaw[j] as unknown[];
      if (!Array.isArray(a) || typeof a[0] !== 'string' || typeof a[1] !== 'number' || typeof a[2] !== 'number') {
        continue;
      }
      alts.push({ id: `m${i}a${j}`, name: a[0], latitude: a[1], longitude: a[2] });
    }
    const doneAt = typeof raw[3] === 'number' && raw[3] > 0 ? raw[3] : undefined;
    stops.push({
      order: i + 1,
      preferred: { id: `m${i}p`, name: p[0], latitude: p[1], longitude: p[2] },
      alternatives: alts,
      distanceAlong: typeof raw[2] === 'number' ? raw[2] : undefined,
      done: !!doneAt,
      doneAt,
    });
  }
  return {
    id: `trip-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name: typeof trip.n === 'string' && trip.n.trim() ? trip.n : 'Маршрут',
    start: typeof trip.f === 'string' && trip.f.trim() ? trip.f : 'Старт',
    stops,
    createdAt: now,
    updatedAt: now,
  };
}

export async function decodeTrip(code: string): Promise<MobileTrip | null> {
  const s = code.trim();
  if (!s) return null;
  try {
    if (s.startsWith(PREFIX_DEFLATE)) {
      const DS = (globalThis as any).DecompressionStream as (new (format: string) => any) | undefined;
      if (typeof DS !== 'function') return null;
      const stream = blobFromBytes(b64urlDecode(s.slice(PREFIX_DEFLATE.length))).stream().pipeThrough(
        new DS('deflate'),
      );
      const text = await new Response(stream).text();
      return parseCompact(text);
    }
    if (s.startsWith(PREFIX_RAW)) {
      const text = new TextDecoder().decode(b64urlDecode(s.slice(PREFIX_RAW.length)));
      return parseCompact(text);
    }
    return null;
  } catch {
    return null;
  }
}
