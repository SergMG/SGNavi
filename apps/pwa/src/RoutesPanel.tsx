import { useCallback, useEffect, useState } from 'react';
import { ROUTING_SERVICE, RoutingEvents } from '@maps/routing';
import type { RoutingService, Route } from '@maps/routing';
import type { GeoPosition } from '@maps/geolocation';
import { buildRouteUrl } from '@maps/maps';
import { PLACES_SERVICE, PlacesEvents } from '@maps/places';
import type { PlacesService, Place } from '@maps/places';
import type { BootResult } from './bootstrap';
import { PickMap } from './PickMap';
import type { PickPoint } from './PickMap';

export function RoutesPanel({
  boot,
  pos,
  onShowRoute,
}: {
  boot: BootResult;
  pos: GeoPosition | null;
  onShowRoute: (id: string) => void;
}) {
  const svc = boot.ctx.services.get<RoutingService>(ROUTING_SERVICE);
  const placesSvc = boot.ctx.services.get<PlacesService>(PLACES_SERVICE);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [viaText, setViaText] = useState('');
  const [name, setName] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [routes, setRoutes] = useState<Route[]>(svc?.list ?? []);
  const [msg, setMsg] = useState<string | null>(null);

  const [places, setPlaces] = useState<Place[]>(placesSvc?.list ?? []);
  const [placeName, setPlaceName] = useState('');
  const [picked, setPicked] = useState<PickPoint[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    return boot.ctx.events.on<Route[]>(RoutingEvents.changed, (list) => setRoutes(list));
  }, [boot]);

  useEffect(() => {
    return boot.ctx.events.on<Place[]>(PlacesEvents.changed, (list) => setPlaces(list));
  }, [boot]);

  const useMyLocation = useCallback(() => {
    if (pos) setFrom(`${pos.latitude.toFixed(6)},${pos.longitude.toFixed(6)}`);
  }, [pos]);

  const build = useCallback(async () => {
    if (!svc) return;
    if (!from.trim() || !to.trim()) {
      setMsg('Укажите «откуда» и «куда»');
      return;
    }
    const via = viaText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    // window.open — синхронно в обработчике клика, иначе Safari блокирует всплывалку
    window.open(buildRouteUrl(from.trim(), to.trim(), via), '_blank', 'noopener,noreferrer');
    const route = await svc.create({ from: from.trim(), to: to.trim(), name, via });
    onShowRoute(route.id);
    setFrom('');
    setTo('');
    setViaText('');
    setName('');
    setMsg(`Маршрут «${route.name}» сохранён`);
  }, [svc, from, to, viaText, name, onShowRoute]);

  const doImport = useCallback(async () => {
    if (!svc || !importUrl.trim()) return;
    const route = await svc.import(importUrl.trim());
    if (route) {
      setImportUrl('');
      setMsg(`Импортирован маршрут «${route.name}»`);
      onShowRoute(route.id);
    } else {
      setMsg('Не удалось распознать ссылку Яндекс.Карт');
    }
  }, [svc, importUrl, onShowRoute]);

  // ---- избранные места ----
  const addCurrentPlace = useCallback(async () => {
    if (!placesSvc || !pos) return;
    await placesSvc.add({
      name: placeName.trim() || `Моё место ${places.length + 1}`,
      latitude: pos.latitude,
      longitude: pos.longitude,
    });
    setPlaceName('');
  }, [placesSvc, pos, placeName, places.length]);

  // ---- выбор точек на карте ----
  const addPoint = useCallback((p: PickPoint) => {
    setPicked((prev) => [...prev, p]);
  }, []);

  const addPlaceToRoute = useCallback((pl: Place) => {
    setPicked((prev) => [...prev, { latitude: pl.latitude, longitude: pl.longitude }]);
    setPickerOpen(true);
  }, []);

  const removePicked = useCallback((index: number) => {
    setPicked((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const buildFromPicked = useCallback(async () => {
    if (!svc) return;
    if (picked.length < 2) {
      setMsg('Выберите минимум две точки: старт и финиш');
      return;
    }
    const fmt = (p: PickPoint) => `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`;
    const route = await svc.create({
      from: fmt(picked[0]),
      to: fmt(picked[picked.length - 1]),
      via: picked.slice(1, -1).map(fmt),
      name: name.trim() || 'Маршрут по карте',
    });
    setPicked([]);
    setName('');
    setMsg(`Маршрут «${route.name}» построен`);
    onShowRoute(route.id);
  }, [svc, picked, name, onShowRoute]);

  return (
    <section className="card">
      <h2>Маршрут</h2>

      <label className="field">
        <span>Откуда</span>
        <div className="row">
          <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Адрес или координаты" />
          <button type="button" className="mini" onClick={useMyLocation} disabled={!pos}>
            Моё место
          </button>
        </div>
      </label>

      <label className="field">
        <span>Куда</span>
        <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Адрес или координаты" />
      </label>

      <label className="field">
        <span>Через точки (необязательно, по одной в строке)</span>
        <textarea
          value={viaText}
          onChange={(e) => setViaText(e.target.value)}
          placeholder="Адрес или координаты промежуточной точки"
          rows={2}
        />
      </label>

      <label className="field">
        <span>Название (необязательно)</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Например: На дачу" />
      </label>

      <div className="actions">
        <button type="button" onClick={build}>
          Построить в Яндекс.Картах
        </button>
      </div>

      <label className="field">
        <span>Импорт по ссылке</span>
        <div className="row">
          <input
            value={importUrl}
            onChange={(e) => setImportUrl(e.target.value)}
            placeholder="Вставьте ссылку Яндекс.Карт"
          />
          <button type="button" className="mini" onClick={doImport}>
            Импорт
          </button>
        </div>
      </label>

      <div className="field">
        <span>Избранные места</span>
        <div className="row">
          <input
            value={placeName}
            onChange={(e) => setPlaceName(e.target.value)}
            placeholder="Название (например, Дача)"
          />
          <button type="button" className="mini" onClick={addCurrentPlace} disabled={!pos}>
            Сохранить моё место
          </button>
        </div>
      </div>

      {places.length > 0 && (
        <ul className="stations">
          {places.map((pl) => (
            <li key={pl.id} className="station">
              <div className="station-head">
                <div>
                  <div className="station-name">★ {pl.name}</div>
                  <div className="muted">
                    {pl.latitude.toFixed(5)}, {pl.longitude.toFixed(5)}
                  </div>
                </div>
                <div className="row">
                  <button type="button" className="mini" onClick={() => addPlaceToRoute(pl)}>
                    В маршрут
                  </button>
                  <button type="button" className="mini" onClick={() => void placesSvc?.remove(pl.id)}>
                    Удалить
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="actions">
        <button type="button" onClick={() => setPickerOpen((v) => !v)}>
          {pickerOpen ? 'Скрыть карту' : 'Строить маршрут по карте'}
        </button>
      </div>

      {pickerOpen && (
        <>
          <PickMap points={picked} places={places} pos={pos} onAddPoint={addPoint} onPickPlace={addPlaceToRoute} />
          <p className="muted">
            Нажмите на карту, чтобы добавить точку. Первая точка — «откуда», последняя — «куда»,
            остальные — через них. Жёлтые метки — избранные места (нажмите, чтобы добавить).
          </p>
          {picked.length > 0 && (
            <ul className="stations">
              {picked.map((p, i) => (
                <li key={i} className="station">
                  <div className="station-head">
                    <span className="station-name">
                      {i === 0 ? 'Старт' : i === picked.length - 1 ? 'Финиш' : `Через ${i}`} ·{' '}
                      {p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}
                    </span>
                    <button type="button" className="mini" onClick={() => removePicked(i)}>
                      ×
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="actions">
            <button type="button" onClick={buildFromPicked} disabled={picked.length < 2}>
              Построить маршрут
            </button>
            {picked.length > 0 && (
              <button type="button" className="mini" onClick={() => setPicked([])}>
                Очистить точки
              </button>
            )}
          </div>
        </>
      )}

      {msg && <p className="muted">{msg}</p>}

      {routes.length > 0 && (
        <>
          <h3>Сохранённые маршруты</h3>
          <ul className="stations">
            {routes.map((r) => (
              <li key={r.id} className="station">
                <div className="station-head">
                  <div>
                    <div className="station-name">{r.name}</div>
                    <div className="muted">
                      {r.from}
                      {r.via && r.via.length > 0 ? ` → ${r.via.join(' → ')}` : ''} → {r.to}
                    </div>
                  </div>
                  <div className="row">
                    <button type="button" className="mini" onClick={() => onShowRoute(r.id)}>
                      На карте
                    </button>
                    <button type="button" className="mini" onClick={() => window.open(r.url, '_blank', 'noopener,noreferrer')}>
                      Открыть
                    </button>
                    <button type="button" className="mini" onClick={() => void svc?.remove(r.id)}>
                      Удалить
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
