import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Route } from '@maps/routing';
import type { Point, RouteVariant } from '@maps/georoute';
import {
  distanceMeters,
  formatDistance,
  formatDuration,
  pointAtDistance,
  routeProgress,
} from '@maps/georoute';
import { FUEL_SOURCE_SERVICE } from '@maps/fuel-source-osm';
import type { FuelSource, StationData } from '@maps/fuel-source-osm';
import { FUEL_TYPES } from '@maps/fuel-types';
import { buildNavigatorUrl, buildNavigatorUrlTo } from '@maps/maps';
import type { BootResult } from './bootstrap';
import { freshnessColor, updatedAtLabel } from './freshness';
import { CandidateMap } from './CandidateMap';
import { encodeTrip } from './tripTransfer';

interface TripStation {
  id: string;
  name: string;
  brand?: string;
  latitude: number;
  longitude: number;
  fuelTypes: string[];
  updatedAt?: number;
}

interface TripStop {
  order: number;
  preferred: TripStation;
  alternatives: TripStation[];
  distanceAlong: number;
  done: boolean;
  doneAt?: number;
}

interface TripPlan {
  routeId: string;
  routeName: string;
  variantIndex: number;
  stepMode: 'km' | 'hours';
  stepValue: number;
  radiusKm: number;
  stops: TripStop[];
  finished: boolean;
  updatedAt: number;
}

interface TripDraft {
  routeId: string;
  variantIndex: number;
  savedAt: number;
  candidatePoint: Point | null;
  candidateInfo: { distance: number; time: number } | null;
  candidates: StationData[];
  preferredId: string | null;
  altIds: string[];
}

interface TripPanelProps {
  boot: BootResult;
  route: Route | null;
  variants: RouteVariant[];
  variantIndex: number;
  fuelType: string;
  brandFilter: string[];
  viaCoords?: (Point | null)[];
  onAddVia?: (p: Point) => void;
  onMoveVia?: (index: number, p: Point) => void;
  onRemoveVia?: (index: number) => void;
  onCandidates: (list: StationData[]) => void;
  onPlanPoints: (pts: { step: number; latitude: number; longitude: number; distance: number; time: number }[]) => void;
}

function toTripStation(s: StationData): TripStation {
  return {
    id: s.id,
    name: s.name,
    brand: s.brand,
    latitude: s.latitude,
    longitude: s.longitude,
    fuelTypes: s.fuelTypes,
    updatedAt: s.osmUpdatedAt,
  };
}

export function TripPanel({
  boot,
  route,
  variants,
  variantIndex,
  fuelType,
  brandFilter,
  viaCoords,
  onAddVia,
  onMoveVia,
  onRemoveVia,
  onCandidates,
  onPlanPoints,
}: TripPanelProps) {
  const [stepMode, setStepMode] = useState<'km' | 'hours'>('km');
  const [stepValue, setStepValue] = useState('150');
  const [radiusKm, setRadiusKm] = useState('3');
  const [plan, setPlan] = useState<TripPlan | null>(null);
  const [candidates, setCandidates] = useState<StationData[]>([]);
  const [candidatePoint, setCandidatePoint] = useState<Point | null>(null);
  const [candidateInfo, setCandidateInfo] = useState<{ distance: number; time: number } | null>(null);
  const [preferredId, setPreferredId] = useState<string | null>(null);
  const [altIds, setAltIds] = useState<string[]>([]);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [exportCode, setExportCode] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<TripDraft | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await boot.ctx.storage.get<TripPlan>('trip', 'plan');
        if (!cancelled && saved) {
          setPlan(saved);
          setStepMode(saved.stepMode);
          setStepValue(String(saved.stepValue));
          setRadiusKm(String(saved.radiusKm));
        }
        const draft = await boot.ctx.storage.get<TripDraft>('trip', 'draft');
        if (
          !cancelled &&
          draft &&
          saved &&
          draft.routeId === saved.routeId &&
          draft.variantIndex === saved.variantIndex
        ) {
          setPendingDraft(draft);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boot]);

  const variant = useMemo(() => {
    if (variants.length === 0) return null;
    return variants[Math.min(variantIndex, variants.length - 1)];
  }, [variants, variantIndex]);

  const activePlan = useMemo(() => {
    if (!plan || !route) return null;
    if (plan.routeId !== route.id || plan.variantIndex !== variantIndex) return null;
    return plan;
  }, [plan, route, variantIndex]);

  useEffect(() => {
    onCandidates(candidates);
  }, [candidates, onCandidates]);

  useEffect(() => {
    const stops = activePlan?.stops ?? [];
    onPlanPoints(
      stops.map((s) => ({
        step: s.order,
        latitude: s.preferred.latitude,
        longitude: s.preferred.longitude,
        distance: s.distanceAlong,
        time: 0,
      })),
    );
  }, [activePlan, onPlanPoints]);

  // при смене маршрута/варианта сбрасываем текущий выбор кандидатов
  useEffect(() => {
    setCandidates([]); setCandidatePoint(null);
    setPreferredId(null);
    setAltIds([]);
    setCandidateInfo(null);
    setHighlightId(null);
    setMsg(null);
  }, [route?.id, variantIndex]);

  // восстановление черновика кнопки «Сохранить маршрут», когда маршрут снова открыт
  useEffect(() => {
    if (!activePlan || !pendingDraft) return;
    if (pendingDraft.routeId !== activePlan.routeId || pendingDraft.variantIndex !== activePlan.variantIndex) return;
    setCandidates(pendingDraft.candidates ?? []);
    setCandidatePoint(pendingDraft.candidatePoint ?? null);
    setCandidateInfo(pendingDraft.candidateInfo ?? null);
    setPreferredId(pendingDraft.preferredId ?? null);
    setAltIds(pendingDraft.altIds ?? []);
    setPendingDraft(null);
  }, [activePlan, pendingDraft]);

  // после перестройки маршрута (via) пересчитать расстояние точки по новой геометрии
  useEffect(() => {
    if (!candidatePoint || !variant) return;
    const pr = routeProgress(candidatePoint, variant.geometry);
    if (!pr) return;
    setCandidateInfo((prev) =>
      prev
        ? {
            distance: pr.distanceFromStart,
            time:
              variant.duration > 0 && variant.distance > 0
                ? variant.duration * (pr.distanceFromStart / variant.distance)
                : 0,
          }
        : prev,
    );
  }, [variant, candidatePoint]);

  const stepMeters = useCallback(
    (v: RouteVariant, value: number): number => {
      if (stepMode === 'km') return value * 1000;
      if (!(v.duration > 0)) return 0;
      return v.distance * ((value * 3600) / v.duration);
    },
    [stepMode],
  );

  const fetchStationsAround = useCallback(
    async (p: Point, append = false) => {
      const source = boot.ctx.services.get<FuelSource>(FUEL_SOURCE_SERVICE);
      if (!source) return;
      const radius = Number(String(radiusKm).replace(',', '.')) || 3;
      setLoading(true);
      setMsg(null);
      try {
        const list = await source.fetchStations(
          { latitude: p.latitude, longitude: p.longitude },
          radius * 1000,
        );
        list.sort(
          (a, b) =>
            distanceMeters(p, { latitude: a.latitude, longitude: a.longitude }) -
            distanceMeters(p, { latitude: b.latitude, longitude: b.longitude }),
        );
        setCandidatePoint(p);
        const pr = variant ? routeProgress(p, variant.geometry) : null;
        setCandidateInfo({
          distance: pr?.distanceFromStart ?? 0,
          time:
            variant && variant.duration > 0 && pr && variant.distance > 0
              ? variant.duration * (pr.distanceFromStart / variant.distance)
              : 0,
        });
        if (append) {
          setCandidates((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...list.filter((x) => !seen.has(x.id))];
          });
        } else {
          setCandidates(list);
          setPreferredId(null);
          setAltIds([]);
          setHighlightId(null);
        }
        if (list.length === 0) {
          setMsg(
            append
              ? 'Дальше по маршруту АЗС не найдено — увеличьте радиус или шаг'
              : 'Рядом с точкой АЗС не найдено — передвиньте точку на карте или измените радиус',
          );
        }
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [boot, radiusKm, variant],
  );

  const loadCandidates = useCallback(
    async (v: RouteVariant, targetDist: number) => {
      const along = pointAtDistance(v.geometry, targetDist);
      if (!along) return;
      await fetchStationsAround(along.point);
    },
    [fetchStationsAround],
  );

  const moveCandidate = useCallback(
    (p: Point) => {
      void fetchStationsAround(p);
    },
    [fetchStationsAround],
  );

  const highlightStation = useCallback((s: StationData) => {
    setHighlightId(s.id);
  }, []);

  useEffect(() => {
    if (!highlightId) return;
    document.getElementById(`cand-row-${highlightId}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [highlightId]);

  const searchFurther = useCallback(async () => {
    if (!activePlan || !variant || !candidateInfo) return;
    const sm = stepMeters(variant, activePlan.stepValue);
    if (!(sm > 0)) {
      setMsg('Не удалось рассчитать шаг');
      return;
    }
    const target = Math.min(candidateInfo.distance + sm, variant.distance - 1);
    if (target <= candidateInfo.distance + 1) {
      setMsg('Достигнут конец маршрута');
      return;
    }
    const along = pointAtDistance(variant.geometry, target);
    if (!along) return;
    await fetchStationsAround(along.point, true);
  }, [activePlan, variant, candidateInfo, stepMeters, fetchStationsAround]);

  const startPlanning = useCallback(async () => {
    if (!route) {
      setMsg('Сначала выберите маршрут');
      return;
    }
    if (!variant) {
      setMsg('Сначала постройте маршрут');
      return;
    }
    const value = Number(String(stepValue).replace(',', '.'));
    if (!(value > 0)) {
      setMsg('Укажите положительный параметр отрезка');
      return;
    }
    const radius = Number(String(radiusKm).replace(',', '.')) || 3;
    const next: TripPlan = {
      routeId: route.id,
      routeName: route.name,
      variantIndex,
      stepMode,
      stepValue: value,
      radiusKm: radius,
      stops: [],
      finished: false,
      updatedAt: Date.now(),
    };
    setPlan(next);
    await boot.ctx.storage.set('trip', 'plan', next);

    const sm = stepMeters(variant, value);
    if (!(sm > 0)) {
      setMsg('Не удалось рассчитать отрезок (нет длительности маршрута)');
      return;
    }
    if (sm >= variant.distance - 1) {
      setMsg('Отрезок больше длины маршрута');
      return;
    }
    await loadCandidates(variant, sm);
  }, [route, variant, variantIndex, stepMode, stepValue, radiusKm, boot, stepMeters, loadCandidates]);

  const planNextSegment = useCallback(async () => {
    if (!activePlan || !variant) return;
    const value = Number(String(stepValue).replace(',', '.'));
    if (!(value > 0)) {
      setMsg('Укажите положительный параметр отрезка');
      return;
    }
    const radius = Number(String(radiusKm).replace(',', '.')) || 3;
    const sm = stepMeters(variant, value);
    if (!(sm > 0)) {
      setMsg('Не удалось рассчитать отрезок (для «часов» нужна длительность маршрута)');
      return;
    }
    const last = activePlan.stops.length > 0 ? activePlan.stops[activePlan.stops.length - 1] : null;
    const anchor = last ? last.distanceAlong : 0;
    const target = anchor + sm;
    const updated: TripPlan = {
      ...activePlan,
      stepMode,
      stepValue: value,
      radiusKm: radius,
      updatedAt: Date.now(),
    };
    setPlan(updated);
    await boot.ctx.storage.set('trip', 'plan', updated);
    if (target >= variant.distance - 1) {
      const done: TripPlan = { ...updated, finished: true, updatedAt: Date.now() };
      setPlan(done);
      await boot.ctx.storage.set('trip', 'plan', done);
      setCandidates([]); setCandidatePoint(null);
      setCandidateInfo(null);
      setMsg('Конец маршрута — планирование завершено');
      return;
    }
    await loadCandidates(variant, target);
  }, [activePlan, variant, stepMode, stepValue, radiusKm, boot, stepMeters, loadCandidates]);

  const confirmStop = useCallback(async () => {
    if (!activePlan || !variant || !preferredId) return;
    const pref = candidates.find((c) => c.id === preferredId);
    if (!pref) return;
    const alts = candidates.filter((c) => c.id !== preferredId && altIds.includes(c.id));
    const pr = routeProgress({ latitude: pref.latitude, longitude: pref.longitude }, variant.geometry);
    const distanceAlong = pr?.distanceFromStart ?? candidateInfo?.distance ?? 0;
    const stop: TripStop = {
      order: activePlan.stops.length + 1,
      preferred: toTripStation(pref),
      alternatives: alts.map(toTripStation),
      distanceAlong,
      done: false,
    };
    const withStop: TripPlan = {
      ...activePlan,
      stops: [...activePlan.stops, stop],
      updatedAt: Date.now(),
    };
    setPlan(withStop);
    await boot.ctx.storage.set('trip', 'plan', withStop);

    const sm = stepMeters(variant, activePlan.stepValue);
    const target = distanceAlong + sm;
    if (target >= variant.distance - 1) {
      const done: TripPlan = { ...withStop, finished: true, updatedAt: Date.now() };
      setPlan(done);
      await boot.ctx.storage.set('trip', 'plan', done);
      setCandidates([]); setCandidatePoint(null);
      setPreferredId(null);
      setAltIds([]);
      setCandidateInfo(null);
      setMsg('Это последняя заправка перед финишем — план поездки готов');
    } else {
      setCandidates([]); setCandidatePoint(null);
      setPreferredId(null);
      setAltIds([]);
      setCandidateInfo(null);
      setHighlightId(null);
      setMsg('Отрезок добавлен. Проверьте параметры следующего отрезка и нажмите «Рассчитать следующий отрезок →».');
    }
  }, [activePlan, variant, preferredId, candidates, altIds, candidateInfo, boot, stepMeters]);

  const completeStop = useCallback(
    async (index: number) => {
      if (!activePlan) return;
      const stops = activePlan.stops.map((s, i) =>
        i === index ? { ...s, done: true, doneAt: Date.now() } : s,
      );
      const next: TripPlan = { ...activePlan, stops, updatedAt: Date.now() };
      setPlan(next);
      await boot.ctx.storage.set('trip', 'plan', next);
    },
    [activePlan, boot],
  );

  const resetPlan = useCallback(async () => {
    setPlan(null);
    setCandidates([]); setCandidatePoint(null);
    setPreferredId(null);
    setAltIds([]);
    setCandidateInfo(null);
    setMsg(null);
    try {
      await boot.ctx.storage.remove('trip', 'plan');
      await boot.ctx.storage.remove('trip', 'draft');
    } catch {
      // ignore
    }
  }, [boot]);

  const saveTrip = useCallback(async () => {
    if (!activePlan) return;
    const now = Date.now();
    const updated: TripPlan = { ...activePlan, updatedAt: now };
    setPlan(updated);
    await boot.ctx.storage.set('trip', 'plan', updated);
    const draft: TripDraft = {
      routeId: activePlan.routeId,
      variantIndex: activePlan.variantIndex,
      savedAt: now,
      candidatePoint,
      candidateInfo,
      candidates,
      preferredId,
      altIds,
    };
    await boot.ctx.storage.set('trip', 'draft', draft);
    setMsg(`Маршрут сохранён (${new Date(now).toLocaleTimeString()}) — после перезапуска продолжим с этого места.`);
  }, [activePlan, candidatePoint, candidateInfo, candidates, preferredId, altIds, boot]);

  useEffect(() => {
    setExportCode(null);
    setExportMsg(null);
  }, [activePlan?.updatedAt]);

  const doExport = useCallback(async () => {
    if (!activePlan || activePlan.stops.length === 0) return;
    const code = await encodeTrip({
      name: route?.name ?? activePlan.routeName,
      start: route?.fromLabel ?? route?.from ?? 'Старт',
      stops: activePlan.stops,
    });
    setExportCode(code);
    setExportMsg(`Код готов: ${code.length} символов. Скопируйте его или скачайте файл и отправьте на телефон.`);
  }, [activePlan, route]);

  const copyExport = useCallback(async () => {
    if (!exportCode) return;
    try {
      await navigator.clipboard.writeText(exportCode);
      setExportMsg('Код скопирован в буфер обмена');
    } catch {
      setExportMsg('Не удалось скопировать — выделите текст в поле и скопируйте вручную');
    }
  }, [exportCode]);

  const downloadExport = useCallback(() => {
    if (!exportCode || !activePlan) return;
    const blob = new Blob([exportCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activePlan.routeName || 'route').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)}.sgnavi.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }, [exportCode, activePlan]);

  const openNavigator = useCallback(
    (to: { latitude: number; longitude: number }, from?: { latitude: number; longitude: number } | null) => {
      window.location.href = from
        ? buildNavigatorUrl({ latitude: from.latitude, longitude: from.longitude }, to)
        : buildNavigatorUrlTo(to);
    },
    [],
  );

  const shownCandidates = useMemo(() => {
    const list =
      brandFilter.length === 0
        ? candidates
        : candidates.filter((c) => !!c.brand && brandFilter.includes(c.brand));
    if (!preferredId) return list;
    return [...list].sort((a, b) => (a.id === preferredId ? -1 : 0) - (b.id === preferredId ? -1 : 0));
  }, [candidates, brandFilter, preferredId]);

  const stops = activePlan?.stops ?? [];
  const activeIndex = stops.findIndex((s) => !s.done);
  const allDone = stops.length > 0 && activeIndex === -1;

  return (
    <section className="card">
      <h2>Поездка</h2>
      {!route && (
        <p className="muted">
          Выберите маршрут в блоке «Маршрут» — затем спланируем заправки по отрезкам.
        </p>
      )}

      {route && !activePlan && (
        <>
          <p className="muted">
            Маршрут «{route.name}». Задайте отрезок: приложение рассчитает точку на маршруте, покажет АЗС рядом;
            вы выберете основную и запасные, а следующая точка будет уже от основной заправки.
          </p>
          <div className="row">
            <span className="muted">Заправки через:</span>
            <button
              type="button"
              className={`chip ${stepMode === 'km' ? 'chip-on' : ''}`}
              onClick={() => setStepMode('km')}
            >
              км
            </button>
            <button
              type="button"
              className={`chip ${stepMode === 'hours' ? 'chip-on' : ''}`}
              onClick={() => setStepMode('hours')}
            >
              часы
            </button>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={stepValue}
              onChange={(e) => setStepValue(e.target.value)}
              style={{ width: 90 }}
            />
            <span className="muted">радиус поиска, км</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={radiusKm}
              onChange={(e) => setRadiusKm(e.target.value)}
              style={{ width: 70 }}
            />
          </div>
          <div className="actions">
            <button
              type="button"
              onClick={() => void startPlanning()}
              disabled={loading || variants.length === 0}
            >
              Начать планирование
            </button>
          </div>
        </>
      )}

      {activePlan && (
        <>
          <p className="muted">
            Маршрут «{activePlan.routeName}» · шаг {activePlan.stepValue}{' '}
            {activePlan.stepMode === 'km' ? 'км' : 'ч'} · заправок: {stops.length}
            {activePlan.finished ? ' · план готов' : ''}
          </p>

          {candidates.length > 0 && candidateInfo && (
            <div className="trip-candidates">
              {candidatePoint && (
                <CandidateMap
                  point={candidatePoint}
                  stations={shownCandidates}
                  preferredId={preferredId}
                  routeGeometry={variant?.geometry}
                  viaCoords={viaCoords}
                  onAddVia={onAddVia}
                  onMoveVia={onMoveVia}
                  onRemoveVia={onRemoveVia}
                  onMovePoint={moveCandidate}
                  onPickStation={highlightStation}
                />
              )}
              <div className="status">
                Точка на маршруте: {formatDistance(candidateInfo.distance)} от старта
                {candidateInfo.time > 0 ? ` · ~${formatDuration(candidateInfo.time)}` : ''}
              </div>
              <p className="muted">
                Клик по заправке на карте выделяет её строку в списке — отметьте её кнопками «Основная» или
                «Запасная» (повторный клик по кнопке снимает отметку). Точку ◎ можно перетащить. «Искать дальше
                по маршруту» добавляет заправки дальше. Клик по линии маршрута ставит промежуточную точку
                (жёлтая ⇄, её можно перетащить), двойной клик по ней — удалить; маршрут перестроится через неё —
                и на этой карте тоже.
              </p>
              {shownCandidates.length === 0 && (
                <p className="muted">
                  Нет заправок выбранных брендов рядом с точкой — измените фильтр брендов или радиус.
                </p>
              )}
              <ul className="stations">
                {shownCandidates.map((c) => {
                  const isPref = preferredId === c.id;
                  const isAlt = altIds.includes(c.id);
                  const prC = variant ? routeProgress(c, variant.geometry) : null;
                  const fromStart = prC ? prC.distanceFromStart : null;
                  const prevAnchor = stops.length > 0 ? stops[stops.length - 1].distanceAlong : 0;
                  const fromPrev = fromStart !== null ? Math.max(0, fromStart - prevAnchor) : null;
                  return (
                    <li key={c.id} id={`cand-row-${c.id}`} className={`station ${highlightId === c.id ? 'station-highlight' : ''}`}>
                      <div className="station-head">
                        <span className="station-name">
                          <span
                            className="fresh-dot"
                            style={{ background: freshnessColor(c.osmUpdatedAt) }}
                          />
                          {c.name}
                          {fromStart !== null && (
                            <span className="station-dist">
                              {' '}· {formatDistance(fromStart) || '0 км'} от старта
                              {fromPrev !== null ? ` (${formatDistance(fromPrev) || '0 км'} от предыдущей точки)` : ''}
                            </span>
                          )}
                        </span>
                        <div className="row">
                          <button
                            type="button"
                            className={`chip ${isPref ? 'chip-on' : ''}`}
                            onClick={() => {
                              if (isPref) {
                                setPreferredId(null);
                              } else {
                                setPreferredId(c.id);
                                setAltIds((prev) => prev.filter((x) => x !== c.id));
                              }
                            }}
                          >
                            Основная
                          </button>
                          <button
                            type="button"
                            className={`chip ${isAlt ? 'chip-hit' : ''}`}
                            onClick={() =>
                              setAltIds((prev) =>
                                prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                              )
                            }
                            disabled={isPref}
                          >
                            Запасная
                          </button>
                        </div>
                      </div>
                      <div className="chips">
                        {c.fuelTypes.length === 0 && (
                          <span className="muted">типы топлива не указаны</span>
                        )}
                        {c.fuelTypes.map((fid) => (
                          <span
                            key={fid}
                            className={`chip chip-static ${fid === fuelType ? 'chip-hit' : ''}`}
                          >
                            {FUEL_TYPES.find((f) => f.id === fid)?.name ?? fid}
                          </span>
                        ))}
                      </div>
                      <div className="muted">{updatedAtLabel(c.osmUpdatedAt)}</div>
                    </li>
                  );
                })}
              </ul>
              <div className="actions">
                <button type="button" onClick={() => void confirmStop()} disabled={!preferredId || loading}>
                  Подтвердить и дальше →
                </button>
                <button
                  type="button"
                  className="mini"
                  onClick={() => void searchFurther()}
                  disabled={loading || !candidateInfo}
                >
                  Искать дальше по маршруту →
                </button>
                <button
                  type="button"
                  className="mini"
                  onClick={() => {
                    setCandidates([]); setCandidatePoint(null);
                    setPreferredId(null);
                    setAltIds([]);
                  }}
                >
                  Отмена
                </button>
              </div>
            </div>
          )}

          {loading && <p className="muted">Ищу АЗС…</p>}

          {stops.length > 0 && (
            <ul className="stations trip-stops">
              {stops.map((st, i) => {
                const isActive = i === activeIndex;
                const fromLabel = i === 0 ? (route?.fromLabel ?? route?.from ?? 'Старт') : stops[i - 1].preferred.name;
                const prev = i > 0 ? stops[i - 1] : null;
                const options = [st.preferred, ...st.alternatives];
                return (
                  <li
                    key={st.order}
                    className={`station trip-stop ${isActive ? 'trip-stop-active' : ''} ${st.done ? 'trip-stop-done' : ''}`}
                  >
                    <div className="station-head">
                      <span className="station-name">
                        {st.done ? '✓ ' : ''}
                        {st.order}. {fromLabel} → {st.preferred.name}
                      </span>
                      {isActive && (
                        <button type="button" className="mini" onClick={() => void completeStop(i)}>
                          ✓ Заправился
                        </button>
                      )}
                    </div>
                    <div className="muted">{formatDistance(st.distanceAlong)} от старта</div>
                    {isActive && (
                      <>
                        <div className="muted">
                          Нажмите вариант — откроется Яндекс.Навигатор (от текущего местоположения):
                        </div>
                        <div className="chips">
                          {options.map((opt, oi) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`chip ${oi === 0 ? 'chip-on' : ''}`}
                              onClick={() => openNavigator(opt, null)}
                            >
                              {oi + 1}. {opt.name}
                            </button>
                          ))}
                        </div>
                        {st.alternatives.length > 0 && (
                          <div className="muted">Запасных вариантов: {st.alternatives.length}</div>
                        )}
                        {prev && (
                          <div className="actions">
                            <button
                              type="button"
                              className="mini"
                              onClick={() => openNavigator(st.preferred, prev.preferred)}
                            >
                              От заправки «{prev.preferred.name}»
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {stops.length > 0 && (
            <div className="trip-export">
              <div className="actions">
                <button type="button" onClick={() => void doExport()}>
                  📱 Экспорт для телефона
                </button>
              </div>
              {exportCode && (
                <>
                  <textarea
                    className="export-code"
                    readOnly
                    value={exportCode}
                    rows={4}
                    onFocus={(e) => e.target.select()}
                  />
                  <div className="actions">
                    <button type="button" className="mini" onClick={() => void copyExport()}>
                      Скопировать код
                    </button>
                    <button type="button" className="mini" onClick={downloadExport}>
                      Скачать файлом
                    </button>
                  </div>
                </>
              )}
              {exportMsg && <p className="muted">{exportMsg}</p>}
            </div>
          )}

          {activePlan.finished && allDone && <p className="hit">Поездка завершена ✓</p>}

          {!activePlan.finished && candidates.length === 0 && !loading && (
            <div className="step-form">
              <p className="muted">
                {stops.length === 0
                  ? 'Как считать первый отрезок?'
                  : 'Как считать следующий отрезок? Параметры подставлены от предыдущего — можно изменить.'}
              </p>
              <div className="row">
                <button
                  type="button"
                  className={`chip ${stepMode === 'km' ? 'chip-on' : ''}`}
                  onClick={() => setStepMode('km')}
                >
                  км
                </button>
                <button
                  type="button"
                  className={`chip ${stepMode === 'hours' ? 'chip-on' : ''}`}
                  onClick={() => setStepMode('hours')}
                >
                  часы
                </button>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={stepValue}
                  onChange={(e) => setStepValue(e.target.value)}
                  style={{ width: 90 }}
                />
                <span className="muted">радиус поиска, км</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={radiusKm}
                  onChange={(e) => setRadiusKm(e.target.value)}
                  style={{ width: 70 }}
                />
              </div>
              <div className="actions">
                <button type="button" onClick={() => void planNextSegment()}>
                  {stops.length === 0 ? 'Рассчитать первую точку' : 'Рассчитать следующий отрезок →'}
                </button>
              </div>
            </div>
          )}

          <div className="actions">
            <button type="button" className="mini" onClick={() => void saveTrip()}>
              💾 Сохранить маршрут
            </button>
            <button type="button" className="mini" onClick={() => void resetPlan()}>
              Сбросить план
            </button>
          </div>
        </>
      )}

      {msg && <p className="muted">{msg}</p>}
    </section>
  );
}
