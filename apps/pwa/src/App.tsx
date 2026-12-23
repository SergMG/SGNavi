import { useCallback, useEffect, useMemo, useState } from 'react';
import { bootstrap } from './bootstrap';
import type { BootResult } from './bootstrap';
import { GeolocationEvents, GEOLOCATION_SERVICE } from '@maps/geolocation';
import type { GeoPosition, GeolocationStatus } from '@maps/geolocation';
import { MAPS_SERVICE, buildNavigatorUrl, buildRouteUrl, buildSiteUrl } from '@maps/maps';
import type { MapsService } from '@maps/maps';
import { FUEL_TYPES } from '@maps/fuel-types';
import { STATIONS_SERVICE, StationsEvents } from '@maps/stations';
import type { StationsService, Station } from '@maps/stations';
import { FUEL_SOURCE_SERVICE } from '@maps/fuel-source-osm';
import type { FuelSource, StationData } from '@maps/fuel-source-osm';
import { ROUTING_SERVICE, RoutingEvents } from '@maps/routing';
import type { RoutingService, Route } from '@maps/routing';
import { FuelPollingEvents } from '@maps/fuel-polling';
import type { PollResult } from '@maps/fuel-polling';
import {
  distanceMeters,
  fetchRouteVariants,
  formatDistance,
  formatDuration,
  pointAtDistance,
  resolvePoint,
} from '@maps/georoute';
import type { Point, RouteVariant } from '@maps/georoute';
import { PLACES_SERVICE, PlacesEvents } from '@maps/places';
import type { PlacesService, Place } from '@maps/places';
import { MapView } from './MapView';
import { RoutesPanel } from './RoutesPanel';
import { RouteMapView } from './RouteMapView';
import { freshnessColor, updatedAtLabel } from './freshness';

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function statusText(s: GeolocationStatus): string {
  switch (s) {
    case 'granted':
      return 'Доступ к геолокации разрешён';
    case 'denied':
      return 'Доступ к геолокации запрещён';
    case 'unavailable':
      return 'Позиция недоступна';
    case 'prompt':
      return 'Запрашиваем разрешение…';
    case 'unsupported':
      return 'Геолокация не поддерживается';
    default:
      return s;
  }
}

function humanizeError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/did not match the expected pattern|Unexpected token|Unexpected end|JSON/i.test(msg)) {
    return 'Сервис данных вернул некорректный ответ. Попробуйте ещё раз.';
  }
  if (/Load failed|Failed to fetch|NetworkError|network/i.test(msg)) {
    return 'Нет соединения с сервисом данных. Проверьте интернет и повторите.';
  }
  if (/abort/i.test(msg)) {
    return 'Сервис данных не ответил вовремя. Попробуйте ещё раз чуть позже.';
  }
  return msg || 'Неизвестная ошибка';
}

interface PlanPoint {
  step: number;
  latitude: number;
  longitude: number;
  distance: number;
  time: number;
}

export function App() {
  const online = useOnline();
  const [boot, setBoot] = useState<BootResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<GeoPosition | null>(null);
  const [status, setStatus] = useState<GeolocationStatus>('unsupported');
  const [fuelType, setFuelType] = useState<string>('octane_95');
  const [nearby, setNearby] = useState<StationData[]>([]);
  const [selected, setSelected] = useState<Station[]>([]);
  const [hiddenBrands, setHiddenBrands] = useState<string[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const [shownRouteId, setShownRouteId] = useState<string | null>(null);
  const [variants, setVariants] = useState<RouteVariant[]>([]);
  const [variantIndex, setVariantIndex] = useState(0);
  const [variantsStatus, setVariantsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [variantsError, setVariantsError] = useState('');
  const [focusPoint, setFocusPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [pollBanner, setPollBanner] = useState<string | null>(null);
  const [segMode, setSegMode] = useState<'km' | 'hours'>('km');
  const [segValue, setSegValue] = useState('100');
  const [segRadiusKm, setSegRadiusKm] = useState('2');
  const [planStep, setPlanStep] = useState(0);
  const [planInfo, setPlanInfo] = useState<{ step: number; distance: number; time: number } | null>(null);
  const [planPoints, setPlanPoints] = useState<PlanPoint[]>([]);

  useEffect(() => {
    let cancelled = false;
    const offs: Array<() => void> = [];
    (async () => {
      try {
        const b: BootResult = await bootstrap();
        if (cancelled) return;
        setBoot(b);

        const geo = b.ctx.services.get<{
          currentPosition: GeoPosition | null;
          currentStatus: GeolocationStatus;
        }>(GEOLOCATION_SERVICE);
        if (geo) {
          setPos(geo.currentPosition);
          setStatus(geo.currentStatus);
        }

        setFuelType(b.ctx.config.get<string>('fuel.type', 'octane_95') ?? 'octane_95');
        setHiddenBrands(b.ctx.config.get<string[]>('brands.hidden', []) ?? []);

        const stationsSvc = b.ctx.services.get<StationsService>(STATIONS_SERVICE);
        setSelected(stationsSvc?.list ?? []);

        const routingSvc = b.ctx.services.get<RoutingService>(ROUTING_SERVICE);
        setRoutes(routingSvc?.list ?? []);

        const placesSvc = b.ctx.services.get<PlacesService>(PLACES_SERVICE);
        setPlaces(placesSvc?.list ?? []);

        offs.push(b.ctx.events.on<GeoPosition>(GeolocationEvents.position, (p) => setPos(p)));
        offs.push(b.ctx.events.on<GeolocationStatus>(GeolocationEvents.status, (s) => setStatus(s)));
        offs.push(b.ctx.events.on<Station[]>(StationsEvents.changed, (list) => setSelected(list)));
        offs.push(b.ctx.events.on<Route[]>(RoutingEvents.changed, (list) => setRoutes(list)));
        offs.push(b.ctx.events.on<Place[]>(PlacesEvents.changed, (list) => setPlaces(list)));
        offs.push(
          b.ctx.events.on<PollResult>(FuelPollingEvents.result, (res) => {
            if (res.changes.length === 0) return;
            const added = res.changes.filter((c) => c.available).map((c) => c.stationName);
            const removed = res.changes.filter((c) => !c.available).map((c) => c.stationName);
            const parts: string[] = [];
            if (added.length) parts.push(`Появилось на: ${added.join(', ')}`);
            if (removed.length) parts.push(`Пропало на: ${removed.join(', ')}`);
            setPollBanner(parts.join(' · '));
          }),
        );
      } catch (e) {
        if (!cancelled) setError(humanizeError(e));
      }
    })();
    return () => {
      cancelled = true;
      offs.forEach((off) => off());
    };
  }, []);

  const onFuelType = useCallback(
    (id: string) => {
      setFuelType(id);
      boot?.ctx.config.set('fuel.type', id);
    },
    [boot],
  );

  const loadNearby = useCallback(async () => {
    if (!boot || !pos) return;
    const source = boot.ctx.services.get<FuelSource>(FUEL_SOURCE_SERVICE);
    if (!source) return;
    setLoading(true);
    setError(null);
    try {
      const list = await source.fetchStations(
        { latitude: pos.latitude, longitude: pos.longitude },
        5000,
      );
      setNearby(list);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setLoading(false);
    }
  }, [boot, pos]);

  const runSegment = useCallback(
    async (step: number) => {
      if (!boot || !selectedRouteId) return;
      const route = routes.find((r) => r.id === selectedRouteId);
      const source = boot.ctx.services.get<FuelSource>(FUEL_SOURCE_SERVICE);
      if (!route || !source) return;

      const value = Number(String(segValue).replace(',', '.'));
      const radiusKm = Number(String(segRadiusKm).replace(',', '.')) || 2;
      if (!Number.isFinite(value) || value <= 0) {
        setError('Укажите положительный параметр отрезка');
        return;
      }

      setLoading(true);
      setError(null);
      try {
        let geometry: Point[] | null = null;
        let total = 0;
        let duration = 0;

        if (shownRouteId === selectedRouteId && variants.length > 0) {
          const v = variants[Math.min(variantIndex, variants.length - 1)];
          geometry = v.geometry;
          total = v.distance;
          duration = v.duration;
        } else {
          const from = await resolvePoint(route.from);
          const to = await resolvePoint(route.to);
          if (!from || !to) {
            setError('Не удалось определить координаты маршрута (укажите координаты «lat,lon» или точный адрес)');
            return;
          }
          const viaPoints: Point[] = [];
          for (const v of route.via ?? []) {
            const p = await resolvePoint(v);
            if (!p) {
              setError(`Не найдена точка: ${v}`);
              return;
            }
            viaPoints.push(p);
          }
          const list = await fetchRouteVariants(from, to, viaPoints);
          geometry = list[0].geometry;
          total = list[0].distance;
          duration = list[0].duration;
        }

        if (!geometry || geometry.length < 2) {
          setError('Не удалось построить маршрут');
          return;
        }
        if (!total) {
          for (let i = 1; i < geometry.length; i++) total += distanceMeters(geometry[i - 1], geometry[i]);
        }

        let targetDist: number;
        let targetTime: number;
        if (segMode === 'km') {
          targetDist = value * 1000 * step;
          targetTime = duration > 0 && total > 0 ? duration * (targetDist / total) : 0;
        } else {
          if (duration <= 0) {
            setError('Для расчёта по времени нужна длительность маршрута — она не получена');
            return;
          }
          targetTime = value * 3600 * step;
          targetDist = total * (targetTime / duration);
        }

        if (targetDist > total * 1.001) {
          setError(`Точка ${step} за пределами маршрута (длина маршрута ${formatDistance(total)})`);
          return;
        }
        const along = pointAtDistance(geometry, Math.min(targetDist, total));
        if (!along) {
          setError('Не удалось определить точку на маршруте');
          return;
        }
        const list = await source.fetchStations(
          { latitude: along.point.latitude, longitude: along.point.longitude },
          radiusKm * 1000,
        );
        setNearby(list);
        setPlanStep(step);
        setPlanInfo({ step, distance: along.distance, time: Math.min(targetTime, duration) });
        setPlanPoints((prev) => {
          const kept = prev.filter((p) => p.step < step);
          kept.push({
            step,
            latitude: along.point.latitude,
            longitude: along.point.longitude,
            distance: along.distance,
            time: Math.min(targetTime, duration),
          });
          return kept;
        });
      } catch (e) {
        setError(humanizeError(e));
      } finally {
        setLoading(false);
      }
    },
    [
      boot,
      selectedRouteId,
      routes,
      shownRouteId,
      variants,
      variantIndex,
      segMode,
      segValue,
      segRadiusKm,
    ],
  );

  const computeAllPlanPoints = useCallback(() => {
    if (variants.length === 0) {
      setError('Сначала постройте маршрут');
      return;
    }
    const v = variants[Math.min(variantIndex, variants.length - 1)];
    const value = Number(String(segValue).replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) {
      setError('Укажите положительный параметр отрезка');
      return;
    }
    const total = v.distance;
    const dur = v.duration;
    let count: number;
    if (segMode === 'km') {
      count = Math.floor(total / (value * 1000));
    } else {
      if (!(dur > 0)) {
        setError('Для расчёта по времени нужна длительность маршрута — она не получена');
        return;
      }
      count = Math.floor(dur / (value * 3600));
    }
    const pts: PlanPoint[] = [];
    for (let step = 1; step <= count; step++) {
      const targetDist = segMode === 'km' ? value * 1000 * step : total * ((value * 3600 * step) / dur);
      if (targetDist >= total - 1) break;
      const along = pointAtDistance(v.geometry, targetDist);
      if (!along) continue;
      pts.push({
        step,
        latitude: along.point.latitude,
        longitude: along.point.longitude,
        distance: along.distance,
        time: dur * (targetDist / total),
      });
    }
    setPlanPoints(pts);
    setError(null);
  }, [variants, variantIndex, segMode, segValue]);

  const applyPlanToRoute = useCallback(async () => {
    if (!boot || !shownRouteId || planPoints.length === 0) return;
    const svc = boot.ctx.services.get<RoutingService>(ROUTING_SERVICE);
    const route = routes.find((r) => r.id === shownRouteId);
    if (!svc || !route) return;
    const via = planPoints.map((p) => `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`);
    await svc.update(shownRouteId, {
      via,
      url: buildRouteUrl(route.from, route.to, via),
    });
    setError(null);
  }, [boot, shownRouteId, planPoints, routes]);

  const openInNavigator = useCallback(() => {
    if (variants.length === 0) {
      setError('Сначала постройте маршрут');
      return;
    }
    const v = variants[Math.min(variantIndex, variants.length - 1)];
    if (!v || v.geometry.length < 2) {
      setError('Сначала постройте маршрут');
      return;
    }
    const from = v.geometry[0];
    const to = v.geometry[v.geometry.length - 1];
    const via = planPoints.map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
    window.location.href = buildNavigatorUrl(from, to, via);
  }, [variants, variantIndex, planPoints]);

  const toggleStation = useCallback(
    (s: StationData) => {
      if (!boot) return;
      const svc = boot.ctx.services.get<StationsService>(STATIONS_SERVICE);
      if (!svc) return;
      if (svc.has(s.id)) {
        void svc.remove(s.id);
      } else {
        void svc.add({ ...s, source: 'osm', updatedAt: Date.now() });
      }
    },
    [boot],
  );

  const toggleBrand = useCallback(
    (brand: string) => {
      const next = hiddenBrands.includes(brand)
        ? hiddenBrands.filter((x) => x !== brand)
        : [...hiddenBrands, brand];
      setHiddenBrands(next);
      boot?.ctx.config.set('brands.hidden', next);
    },
    [boot, hiddenBrands],
  );

  const recenter = useCallback(() => {
    if (!boot || !pos) return;
    const maps = boot.ctx.services.get<MapsService>(MAPS_SERVICE);
    maps?.recenter({ latitude: pos.latitude, longitude: pos.longitude, zoom: 15 });
  }, [boot, pos]);

  const openFullMaps = useCallback(() => {
    const center = pos ? { latitude: pos.latitude, longitude: pos.longitude, zoom: 15 } : undefined;
    window.open(buildSiteUrl(center), '_blank', 'noopener,noreferrer');
  }, [pos]);

  const visibleNearby = useMemo(
    () => nearby.filter((s) => !s.brand || !hiddenBrands.includes(s.brand)),
    [nearby, hiddenBrands],
  );
  const visibleSelected = useMemo(
    () => selected.filter((s) => !s.brand || !hiddenBrands.includes(s.brand)),
    [selected, hiddenBrands],
  );
  const brands = [
    ...new Set(
      [...nearby, ...selected]
        .map((s) => s.brand)
        .filter((b): b is string => typeof b === 'string' && b.length > 0),
    ),
  ].sort();
  const shownRoute = routes.find((r) => r.id === shownRouteId) ?? null;

  const focusOnStation = useCallback(
    (s: { latitude: number; longitude: number }) => {
      if (!boot) return;
      if (shownRoute) {
        setFocusPoint({ latitude: s.latitude, longitude: s.longitude });
      } else {
        const maps = boot.ctx.services.get<MapsService>(MAPS_SERVICE);
        maps?.recenter({ latitude: s.latitude, longitude: s.longitude, zoom: 15 });
      }
      document.querySelector('.map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [boot, shownRoute],
  );

  useEffect(() => {
    let cancelled = false;
    if (!shownRoute) {
      setVariants([]);
      setVariantIndex(0);
      setVariantsStatus('idle');
      setVariantsError('');
      return;
    }
    setVariantsStatus('loading');
    setVariantsError('');
    setVariants([]);
    setVariantIndex(0);
    (async () => {
      try {
        const from = await resolvePoint(shownRoute.from);
        const to = await resolvePoint(shownRoute.to);
        if (!from || !to) throw new Error('Не удалось определить координаты маршрута');
        const viaPoints: Point[] = [];
        for (const v of shownRoute.via ?? []) {
          const p = await resolvePoint(v);
          if (!p) throw new Error(`Не найдена точка: ${v}`);
          viaPoints.push(p);
        }
        const list = await fetchRouteVariants(from, to, viaPoints);
        if (cancelled) return;
        setVariants(list);
        setVariantIndex(0);
        setVariantsStatus('ready');
      } catch (e) {
        if (!cancelled) {
          setVariantsStatus('error');
          setVariantsError(humanizeError(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shownRoute]);

  return (
    <main className="shell">
      <header>
        <h1>Карты + заправки</h1>
        <span className={`badge ${online ? 'online' : 'offline'}`}>
          {online ? 'сеть есть' : 'нет сети'}
        </span>
      </header>

      {error && (
        <p className="err">
          Ошибка: {error}
          <button type="button" className="mini" onClick={() => setError(null)} style={{ marginLeft: 8 }}>
            ×
          </button>
        </p>
      )}
      {pollBanner && (
        <p className="banner">
          {pollBanner}
          <button type="button" className="mini" onClick={() => setPollBanner(null)}>
            ×
          </button>
        </p>
      )}
      {!boot && !error && <p>Загрузка модулей…</p>}

      {boot && (
        <>
          <section className="map-card">
            {shownRoute ? (
              <>
                <RouteMapView
                  variants={variants}
                  variantIndex={variantIndex}
                  status={variantsStatus}
                  message={variantsError}
                  pos={pos}
                  stations={visibleSelected}
                  places={places}
                  nearby={visibleNearby}
                  focus={focusPoint}
                  planPoints={planPoints}
                  onSelectVariant={setVariantIndex}
                />
                <button type="button" className="map-back" onClick={() => setShownRouteId(null)}>
                  ← Карта Яндекса
                </button>
              </>
            ) : (
              <MapView
                boot={boot}
                stations={visibleSelected}
                places={places}
                nearby={visibleNearby}
              />
            )}
          </section>

          <section className="card">
            <h2>Местоположение</h2>
            <p className="status">{statusText(status)}</p>
            {pos ? (
              <p className="coords">
                {pos.latitude.toFixed(6)}, {pos.longitude.toFixed(6)}
                <span className="muted"> · ±{Math.round(pos.accuracy)} м</span>
              </p>
            ) : (
              <p className="muted">Координаты пока не получены</p>
            )}
            <div className="actions">
              <button type="button" onClick={recenter} disabled={!pos}>
                Показать меня на карте
              </button>
              <button type="button" onClick={openFullMaps}>
                Открыть Яндекс.Карты
              </button>
            </div>
          </section>

          <section className="card">
            <h2>Тип топлива</h2>
            <div className="chips">
              {FUEL_TYPES.map((ft) => (
                <button
                  key={ft.id}
                  type="button"
                  className={`chip ${fuelType === ft.id ? 'chip-on' : ''}`}
                  onClick={() => onFuelType(ft.id)}
                >
                  {ft.name}
                </button>
              ))}
            </div>
          </section>

          {brands.length > 0 && (
            <section className="card">
              <h2>Бренды (скрыть с карты)</h2>
              <p className="muted">Нажмите на бренд, чтобы скрыть его с карты. Скрытые можно вернуть.</p>
              <div className="chips">
                {brands.map((b) => {
                  const hidden = hiddenBrands.includes(b);
                  return (
                    <button
                      key={b}
                      type="button"
                      className={`chip ${hidden ? 'chip-hidden' : ''}`}
                      onClick={() => toggleBrand(b)}
                    >
                      {hidden ? '⊘ ' : ''}
                      {b}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="card">
            <h2>Заправки</h2>
            <div className="actions">
              <button type="button" onClick={loadNearby} disabled={!pos || loading}>
                Загрузить АЗС рядом
              </button>
            </div>

            <div className="row">
              <select
                className="select"
                value={selectedRouteId}
                onChange={(e) => {
                  setSelectedRouteId(e.target.value);
                  if (e.target.value) setShownRouteId(e.target.value);
                  setPlanStep(0);
                  setPlanInfo(null);
                  setPlanPoints([]);
                }}
              >
                <option value="">— выберите маршрут —</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <span className="muted">Заправки через:</span>
              <button
                type="button"
                className={`chip ${segMode === 'km' ? 'chip-on' : ''}`}
                onClick={() => setSegMode('km')}
              >
                км
              </button>
              <button
                type="button"
                className={`chip ${segMode === 'hours' ? 'chip-on' : ''}`}
                onClick={() => setSegMode('hours')}
              >
                часы
              </button>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={segValue}
                onChange={(e) => setSegValue(e.target.value)}
                style={{ width: 90 }}
              />
              <span className="muted">радиус, км</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={segRadiusKm}
                onChange={(e) => setSegRadiusKm(e.target.value)}
                style={{ width: 70 }}
              />
            </div>

            {planInfo && (
              <p className="muted">
                Точка {planInfo.step}: {formatDistance(planInfo.distance)} от старта
                {planInfo.time > 0 ? ` · ~${formatDuration(planInfo.time)}` : ''}
              </p>
            )}

            {planPoints.length > 0 && (

              <p className="muted">Контрольных точек на маршруте: {planPoints.length}</p>

            )}

            <div className="actions">
              <button
                type="button"
                onClick={() => void runSegment(1)}
                disabled={!selectedRouteId || loading}
              >
                АЗС по маршруту
              </button>
              {planStep > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => void runSegment(planStep + 1)}
                    disabled={loading}
                  >
                    Следующий отрезок →
                  </button>
                  <button
                    type="button"
                    className="mini"
                    onClick={() => {
                      setPlanStep(0);
                      setPlanInfo(null);
                      setPlanPoints([]);
                    }}
                  >
                    С начала
                  </button>
                </>
              )}
              {variants.length > 0 && (
                <>
                  <button type="button" className="mini" onClick={computeAllPlanPoints}>
                    Разбить весь маршрут
                  </button>
                  <button
                    type="button"
                    className="mini"
                    onClick={() => void applyPlanToRoute()}
                    disabled={planPoints.length === 0}
                  >
                    Точки → промежуточные
                  </button>
                  <button type="button" className="mini" onClick={openInNavigator}>
                    Открыть в Навигаторе
                  </button>
                </>
              )}
            </div>

            {loading && <p className="muted">Загрузка…</p>}
            {!loading && visibleNearby.length === 0 && (
              <p className="muted">Нажмите «Загрузить АЗС рядом» или выберите маршрут и нажмите «АЗС по маршруту».</p>
            )}

            <ul className="stations">
              {visibleNearby.map((s) => {
                const saved = selected.some((x) => x.id === s.id);
                const has = s.fuelTypes.includes(fuelType);
                return (
                  <li key={s.id} className="station">
                    <div className="station-head">
                      <span className="station-name">
                        <span
                          className="fresh-dot"
                          style={{ background: freshnessColor(s.osmUpdatedAt) }}
                        />
                        {s.name}
                      </span>
                      <div className="row">
                        <button type="button" className="mini" onClick={() => focusOnStation(s)}>
                          На карте
                        </button>
                        <button type="button" className="mini" onClick={() => toggleStation(s)}>
                          {saved ? 'Убрать' : 'Сохранить'}
                        </button>
                      </div>
                    </div>
                    <div className="chips">
                      {s.fuelTypes.length === 0 && (
                        <span className="muted">типы топлива не указаны</span>
                      )}
                      {s.fuelTypes.map((fid) => (
                        <span
                          key={fid}
                          className={`chip chip-static ${fid === fuelType ? 'chip-hit' : ''}`}
                        >
                          {FUEL_TYPES.find((f) => f.id === fid)?.name ?? fid}
                        </span>
                      ))}
                    </div>
                    <div className="muted">
                      {s.osmUpdatedAt
                        ? `Обновлено: ${updatedAtLabel(s.osmUpdatedAt)}`
                        : 'Время обновления неизвестно'}
                    </div>
                    {has && <span className="hit">Есть выбранное топливо</span>}
                  </li>
                );
              })}
            </ul>

            <p className="muted">
              Сохранено заправок: {selected.length}
              {hiddenBrands.length > 0 ? ` · скрыто брендов: ${hiddenBrands.length}` : ''}
            </p>
          </section>

          <RoutesPanel
            boot={boot}
            pos={pos}
            onShowRoute={(id) => {
              setShownRouteId(id);
              setSelectedRouteId(id);
              setPlanStep(0);
              setPlanInfo(null);
              setPlanPoints([]);
            }}
          />
        </>
      )}
    </main>
  );
}
