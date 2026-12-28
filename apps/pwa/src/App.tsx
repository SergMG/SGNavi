import { useCallback, useEffect, useMemo, useState } from 'react';
import { bootstrap } from './bootstrap';
import type { BootResult } from './bootstrap';
import { GeolocationEvents, GEOLOCATION_SERVICE } from '@maps/geolocation';
import type { GeoPosition, GeolocationStatus } from '@maps/geolocation';
import { buildSiteUrl } from '@maps/maps';
import { FUEL_TYPES } from '@maps/fuel-types';
import { STATIONS_SERVICE, StationsEvents } from '@maps/stations';
import type { StationsService, Station } from '@maps/stations';
import { FUEL_SOURCE_SERVICE } from '@maps/fuel-source-osm';
import type { FuelSource, StationData } from '@maps/fuel-source-osm';
import { ROUTING_SERVICE, RoutingEvents } from '@maps/routing';
import type { RoutingService, Route } from '@maps/routing';
import { FuelPollingEvents } from '@maps/fuel-polling';
import type { PollResult } from '@maps/fuel-polling';
import { fetchAllRouteVariants, parseCoordinates, polylineLengthMeters, resolvePoint, routeProgress } from '@maps/georoute';
import type { Point, RouteOptions, RouteVariant } from '@maps/georoute';
import { PLACES_SERVICE, PlacesEvents } from '@maps/places';
import type { PlacesService, Place } from '@maps/places';
import { RoutesPanel } from './RoutesPanel';
import { RouteMapView } from './RouteMapView';
import { TripPanel } from './TripPanel';
import { MobileApp } from './MobileApp';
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

const variantsCache = new Map<string, RouteVariant[]>();

export function App() {
  const online = useOnline();
  const [standalone] = useState(
    () =>
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true,
  );
  const forcedMode = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get('mode');
    } catch {
      return null;
    }
  }, []);
  const autoMobile = useMemo(() => {
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua)) return true;
    return window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 1100;
  }, []);
  const mobileMode = forcedMode === 'mobile' ? true : forcedMode === 'desktop' ? false : autoMobile;
  const [boot, setBoot] = useState<BootResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<GeoPosition | null>(null);
  const [status, setStatus] = useState<GeolocationStatus>('unsupported');
  const [fuelType, setFuelType] = useState<string>('octane_95');
  const [nearby, setNearby] = useState<StationData[]>([]);
  const [selected, setSelected] = useState<Station[]>([]);
  const [brandFilter, setBrandFilter] = useState<string[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const [shownRouteId, setShownRouteId] = useState<string | null>(null);
  const [variants, setVariants] = useState<RouteVariant[]>([]);
  const [variantIndex, setVariantIndex] = useState(0);
  const [routeOptions, setRouteOptions] = useState<RouteOptions>({});
  const [variantsStatus, setVariantsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [variantsError, setVariantsError] = useState('');
  const [focusPoint, setFocusPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [pollBanner, setPollBanner] = useState<string | null>(null);
  const [planPoints, setPlanPoints] = useState<PlanPoint[]>([]);
  const [tripCandidates, setTripCandidates] = useState<StationData[]>([]);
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
        setBrandFilter(b.ctx.config.get<string[]>('brands.filter', []) ?? []);
        setRouteOptions(b.ctx.config.get<RouteOptions>('route.options', {}) ?? {});

        const stationsSvc = b.ctx.services.get<StationsService>(STATIONS_SERVICE);
        setSelected(stationsSvc?.list ?? []);

        const routingSvc = b.ctx.services.get<RoutingService>(ROUTING_SERVICE);
        const routeList = routingSvc?.list ?? [];
        setRoutes(routeList);
        const lastShown = b.ctx.config.get<string>('route.shown', '');
        if (lastShown && routeList.some((r) => r.id === lastShown)) {
          setShownRouteId(lastShown);
          setSelectedRouteId(lastShown);
        }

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

  const toggleBrandFilter = useCallback(
    (brand: string) => {
      const next = brandFilter.includes(brand)
        ? brandFilter.filter((x) => x !== brand)
        : [...brandFilter, brand];
      setBrandFilter(next);
      boot?.ctx.config.set('brands.filter', next);
    },
    [boot, brandFilter],
  );

  const clearBrandFilter = useCallback(() => {
    setBrandFilter([]);
    boot?.ctx.config.set('brands.filter', []);
  }, [boot]);

  const openFullMaps = useCallback(() => {
    const center = pos ? { latitude: pos.latitude, longitude: pos.longitude, zoom: 15 } : undefined;
    window.open(buildSiteUrl(center), '_blank', 'noopener,noreferrer');
  }, [pos]);

  const toggleRouteOption = useCallback(
    (key: keyof RouteOptions) => {
      setRouteOptions((prev) => {
        const next = { ...prev, [key]: !prev[key] };
        boot?.ctx.config.set('route.options', next);
        return next;
      });
    },
    [boot],
  );

  const brandMatches = useCallback(
    (s: { brand?: string }) =>
      brandFilter.length === 0 || (!!s.brand && brandFilter.includes(s.brand)),
    [brandFilter],
  );
  const visibleNearby = useMemo(() => nearby.filter(brandMatches), [nearby, brandMatches]);
  const visibleSelected = useMemo(() => selected.filter(brandMatches), [selected, brandMatches]);
  const visibleTripCandidates = useMemo(
    () => tripCandidates.filter(brandMatches),
    [tripCandidates, brandMatches],
  );
  const mapNearby = useMemo(
    () => [...visibleNearby, ...visibleTripCandidates],
    [visibleNearby, visibleTripCandidates],
  );
  const brands = [
    ...new Set(
      [...nearby, ...selected, ...tripCandidates]
        .map((s) => s.brand)
        .filter((b): b is string => typeof b === 'string' && b.length > 0),
    ),
  ].sort();
  const shownRoute = routes.find((r) => r.id === shownRouteId) ?? null;

  const routeKey = useMemo(() => {
    if (!shownRoute) return '';
    return [
      shownRoute.id,
      shownRoute.from,
      shownRoute.to,
      (shownRoute.via ?? []).join('~'),
      shownRoute.geometry ? 'g' : '',
      shownRoute.distance ?? '',
      shownRoute.duration ?? '',
      routeOptions.avoidTolls ? 'T' : '',
      routeOptions.avoidFerries ? 'F' : '',
      routeOptions.avoidHighways ? 'H' : '',
    ].join('|');
  }, [shownRoute, routeOptions]);

  const focusOnStation = useCallback(
    (s: { latitude: number; longitude: number }) => {
      if (!shownRoute) return;
      setFocusPoint({ latitude: s.latitude, longitude: s.longitude });
      document.querySelector('.map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [shownRoute],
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

    const cached = variantsCache.get(routeKey);
    if (cached) {
      setVariants(cached);
      setVariantIndex(0);
      setVariantsStatus('ready');
      setVariantsError('');
      return;
    }

    setVariantsStatus('loading');
    setVariantsError('');
    setVariants([]);
    setVariantIndex(0);
    (async () => {
      try {
        if (shownRoute.geometry && shownRoute.geometry.length >= 2) {
          const geom = shownRoute.geometry;
          let distance = shownRoute.distance ?? 0;
          if (!distance) distance = polylineLengthMeters(geom);
          if (!cancelled) {
            const gpxVariants: RouteVariant[] = [
              { geometry: geom, distance, duration: shownRoute.duration ?? 0 },
            ];
            variantsCache.set(routeKey, gpxVariants);
            setVariants(gpxVariants);
            setVariantIndex(0);
            setVariantsStatus('ready');
          }
          return;
        }
        const from = await resolvePoint(shownRoute.from);
        const to = await resolvePoint(shownRoute.to);
        if (!from || !to) throw new Error('Не удалось определить координаты маршрута');
        const viaPoints: Point[] = [];
        for (const v of shownRoute.via ?? []) {
          const p = await resolvePoint(v);
          if (!p) throw new Error(`Не найдена точка: ${v}`);
          viaPoints.push(p);
        }
        const list = await fetchAllRouteVariants(
          from,
          to,
          viaPoints,
          (partial) => {
            if (cancelled) return;
            setVariants(partial);
            setVariantIndex((prev) => (prev < partial.length ? prev : 0));
            setVariantsStatus('ready');
          },
          routeOptions,
        );
        if (cancelled) return;
        variantsCache.set(routeKey, list);
        setVariants(list);
        setVariantIndex((prev) => (prev < list.length ? prev : 0));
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
  }, [routeKey]);

  const viaCoords = useMemo(
    () => (shownRoute?.via ?? []).map((v) => parseCoordinates(v)),
    [shownRoute],
  );

  const editVia = useCallback(
    (nextVia: string[]) => {
      if (!boot || !shownRoute) return;
      const svc = boot.ctx.services.get<RoutingService>(ROUTING_SERVICE);
      if (!svc) return;
      void svc.update(shownRoute.id, {
        via: nextVia,
        geometry: undefined,
        distance: undefined,
        duration: undefined,
        viaLabels: undefined,
      });
    },
    [boot, shownRoute],
  );

  const addViaPoint = useCallback(
    (p: Point) => {
      if (!shownRoute) return;
      const via = shownRoute.via ?? [];
      const v = variants[variantIndex];
      let insertAt = via.length;
      if (v && v.geometry.length >= 2) {
        const dNew = routeProgress(p, v.geometry)?.distanceFromStart ?? Infinity;
        for (let i = 0; i < via.length; i++) {
          const c = parseCoordinates(via[i]);
          if (!c) continue;
          const d = routeProgress(c, v.geometry)?.distanceFromStart ?? Infinity;
          if (dNew < d) {
            insertAt = i;
            break;
          }
        }
      }
      const next = [
        ...via.slice(0, insertAt),
        `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`,
        ...via.slice(insertAt),
      ];
      editVia(next);
    },
    [shownRoute, variants, variantIndex, editVia],
  );

  const moveViaPoint = useCallback(
    (index: number, p: Point) => {
      if (!shownRoute) return;
      const via = [...(shownRoute.via ?? [])];
      if (index < 0 || index >= via.length) return;
      via[index] = `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`;
      editVia(via);
    },
    [shownRoute, editVia],
  );

  const removeViaPoint = useCallback(
    (index: number) => {
      if (!shownRoute) return;
      const via = [...(shownRoute.via ?? [])];
      if (index < 0 || index >= via.length) return;
      via.splice(index, 1);
      editVia(via);
    },
    [shownRoute, editVia],
  );

  if (mobileMode) {
    if (!boot) {
      return (
        <main className="shell mobile">
          <p>Загрузка модулей…</p>
        </main>
      );
    }
    return <MobileApp boot={boot} />;
  }

  return (
    <main className={standalone ? 'shell' : 'shell site'}>
      <header>
        <h1>Карты + заправки</h1>
        <span className={`badge ${online ? 'online' : 'offline'}`}>
          {online ? 'сеть есть' : 'нет сети'}
        </span>
      </header>
      <p className="mode-link">
        <a href="?mode=mobile">Открыть мобильную версию (для поездки)</a>
      </p>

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
              <h2>Бренды заправок</h2>
              <p className="muted">
                Нажмите на бренд, чтобы учитывать только выбранные. Ничего не выбрано — показываем все.
              </p>
              <div className="chips">
                <button
                  type="button"
                  className={`chip ${brandFilter.length === 0 ? 'chip-on' : ''}`}
                  onClick={clearBrandFilter}
                >
                  Все
                </button>
                {brands.map((b) => {
                  const on = brandFilter.includes(b);
                  return (
                    <button
                      key={b}
                      type="button"
                      className={`chip ${on ? 'chip-on' : ''}`}
                      onClick={() => toggleBrandFilter(b)}
                    >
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
                  boot.ctx.config.set('route.shown', e.target.value);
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

            {loading && <p className="muted">Загрузка…</p>}
            {!loading && visibleNearby.length === 0 && (
              <p className="muted">Нажмите «Загрузить АЗС рядом», чтобы найти заправки поблизости. План поездки — в блоке «Поездка».</p>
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
              {brandFilter.length > 0 ? ` · учитываются бренды: ${brandFilter.join(', ')}` : ''}
            </p>
          </section>

          <RoutesPanel
            boot={boot}
            pos={pos}
            onShowRoute={(id) => {
              setShownRouteId(id);
              setSelectedRouteId(id);
              boot.ctx.config.set('route.shown', id);
              window.setTimeout(
                () => document.querySelector('.map-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                150,
              );
            }}
          />

          {shownRoute && (
            <section className="map-card">
              <RouteMapView
                variants={variants}
                variantIndex={variantIndex}
                status={variantsStatus}
                message={variantsError}
                pos={pos}
                stations={visibleSelected}
                places={places}
                nearby={mapNearby}
                focus={focusPoint}
                planPoints={planPoints}
                viaCoords={viaCoords}
                onAddVia={addViaPoint}
                onMoveVia={moveViaPoint}
                onRemoveVia={removeViaPoint}
                onPickStation={(s) => addViaPoint({ latitude: s.latitude, longitude: s.longitude })}
                onSelectVariant={setVariantIndex}
              />
              <button
                type="button"
                className="map-back"
                onClick={() => {
                  setShownRouteId(null);
                  boot.ctx.config.set('route.shown', '');
                }}
              >
                Скрыть карту
              </button>
            </section>
          )}

          {shownRoute && (
            <section className="card">
              <h2>Как строить маршрут</h2>
              <div className="chips">
                <button
                  type="button"
                  className={`chip ${routeOptions.avoidTolls ? 'chip-on' : ''}`}
                  onClick={() => toggleRouteOption('avoidTolls')}
                >
                  Без платных дорог
                </button>
                <button
                  type="button"
                  className={`chip ${routeOptions.avoidFerries ? 'chip-on' : ''}`}
                  onClick={() => toggleRouteOption('avoidFerries')}
                >
                  Без паромов
                </button>
                <button
                  type="button"
                  className={`chip ${routeOptions.avoidHighways ? 'chip-on' : ''}`}
                  onClick={() => toggleRouteOption('avoidHighways')}
                >
                  Без автомагистралей
                </button>
              </div>
              <p className="muted">
                Опции применяются при пересчёте маршрута через Valhalla. Если она недоступна, маршрут считается
                через OSRM — без учёта этих опций. Жёлтые точки на линии — промежуточные: клик по линии добавляет
                точку, её можно перетащить; клик по заправке — построить маршрут через неё; двойной клик по
                точке — удалить.
              </p>
            </section>
          )}

          <TripPanel
            boot={boot}
            route={shownRoute}
            variants={variants}
            variantIndex={variantIndex}
            fuelType={fuelType}
            brandFilter={brandFilter}
            viaCoords={viaCoords}
            onAddVia={addViaPoint}
            onMoveVia={moveViaPoint}
            onRemoveVia={removeViaPoint}
            onCandidates={setTripCandidates}
            onPlanPoints={setPlanPoints}
          />
        </>
      )}
    </main>
  );
}
