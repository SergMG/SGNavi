import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ROUTING_SERVICE, RoutingEvents } from '@maps/routing';
import type { RoutingService, Route } from '@maps/routing';
import type { GeoPosition } from '@maps/geolocation';
import { PLACES_SERVICE, PlacesEvents } from '@maps/places';
import type { PlacesService, Place } from '@maps/places';
import { parseCoordinates, parseGpxTrack, polylineLengthMeters, reverseGeocode } from '@maps/georoute';
import type { BootResult } from './bootstrap';
import { YANDEX_GPX_BOOKMARKLET } from './yandexGpxBookmarklet';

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

  const [importUrl, setImportUrl] = useState('');
  const [routes, setRoutes] = useState<Route[]>(svc?.list ?? []);
  const [msg, setMsg] = useState<string | null>(null);

  const [places, setPlaces] = useState<Place[]>(placesSvc?.list ?? []);
  const [placeName, setPlaceName] = useState('');

  useEffect(() => {
    return boot.ctx.events.on<Route[]>(RoutingEvents.changed, (list) => setRoutes(list));
  }, [boot]);

  useEffect(() => {
    return boot.ctx.events.on<Place[]>(PlacesEvents.changed, (list) => setPlaces(list));
  }, [boot]);

  const doImport = useCallback(async () => {
    if (!svc || !importUrl.trim()) return;
    const route = await svc.import(importUrl.trim());
    if (route) {
      setImportUrl('');
      setMsg(`Импортирован маршрут «${route.name}»`);
      onShowRoute(route.id);
      void (async () => {
        try {
          const pts = [route.from, ...(route.via ?? []), route.to];
          const labels: (string | null)[] = [];
          for (const p of pts) {
            const c = parseCoordinates(p);
            labels.push(c ? await reverseGeocode(c) : p);
          }
          const fromLabel = labels[0] ?? undefined;
          const toLabel = labels[labels.length - 1] ?? undefined;
          const viaLabels = labels.slice(1, -1).map((x) => x ?? '');
          await svc.update(route.id, {
            fromLabel,
            toLabel,
            viaLabels: viaLabels.length ? viaLabels : undefined,
          });
        } catch {
          // не критично
        }
      })();
    } else {
      setMsg('Не удалось распознать ссылку Яндекс.Карт / Навигатора');
    }
  }, [svc, importUrl, onShowRoute]);

  const onGpxFile = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!svc || !file) return;
      try {
        const text = await file.text();
        const track = parseGpxTrack(text);
        if (!track) {
          setMsg('Не удалось разобрать GPX-файл (нужен трек с точками trkpt/rtept)');
          return;
        }
        const distance = polylineLengthMeters(track.points);
        const route = await svc.importGeometry({
          name: file.name.replace(/\.gpx$/i, '') || undefined,
          geometry: track.points,
          distance,
          duration: track.duration,
        });
        setMsg(`Импортирован GPX-трек «${route.name}» · ${Math.round(distance / 1000)} км · точек: ${track.points.length}`);
        onShowRoute(route.id);
        void (async () => {
          try {
            const [fromLabel, toLabel] = await Promise.all([
              reverseGeocode(track.points[0]),
              reverseGeocode(track.points[track.points.length - 1]),
            ]);
            await svc.update(route.id, {
              fromLabel: fromLabel ?? undefined,
              toLabel: toLabel ?? undefined,
            });
          } catch {
            // некритично
          }
        })();
      } catch (err) {
        setMsg('Ошибка чтения GPX: ' + (err instanceof Error ? err.message : String(err)));
      }
    },
    [svc, onShowRoute],
  );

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

  const copyBookmarklet = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(YANDEX_GPX_BOOKMARKLET);
      setMsg('Код закладки скопирован — вставь его в адрес новой закладки');
    } catch {
      setMsg('Не удалось скопировать — перетащи ссылку «GPX из Яндекс.Карт» на панель закладок');
    }
  }, []);

  return (
    <section className="card">
      <h2>Маршрут</h2>

      <label className="field">
        <span>Импорт по ссылке (Яндекс.Карты / Навигатор)</span>
        <div className="row">
          <input
            value={importUrl}
            onChange={(e) => setImportUrl(e.target.value)}
            placeholder="Вставьте ссылку с rtext=… или yandexnavi://…"
          />
          <button type="button" className="mini" onClick={doImport}>
            Импорт
          </button>
        </div>
      </label>

      <label className="field">
        <span>Импорт GPX-трека</span>
        <input
          type="file"
          accept=".gpx,application/gpx+xml,application/xml,text/xml"
          onChange={(e) => void onGpxFile(e)}
        />
      </label>

      <details className="gpx-help">
        <summary>Как получить GPX из Яндекс.Карт</summary>
        <ol>
          <li>Построй маршрут на Яндекс.Картах и выбери нужный вариант.</li>
          <li>
            Перетащи ссылку{' '}
            <a
              href={YANDEX_GPX_BOOKMARKLET}
              draggable
              onClick={(e) => e.preventDefault()}
              title="Перетащите на панель закладок"
            >
              📥 GPX из Яндекс.Карт
            </a>{' '}
            на панель закладок браузера.
          </li>
          <li>
            На вкладке с построенным маршрутом нажми эту закладку → выбери номер варианта в окне → скачается
            файл .gpx.
          </li>
          <li>Здесь: «Импорт GPX-трека» → выбери скачанный файл.</li>
        </ol>
        <div className="row">
          <button type="button" className="mini" onClick={() => void copyBookmarklet()}>
            Скопировать код закладки
          </button>
        </div>
        <p className="muted">
          Альтернатива — расширение Chrome{' '}
          <a href="https://github.com/IgorShadurin/yandex-maps-gpx" target="_blank" rel="noreferrer">
            Yandex Maps → GPX
          </a>
          , или скрипт{' '}
          <a
            href="https://github.com/yankovskiy/tampermonkey-scripts"
            target="_blank"
            rel="noreferrer"
          >
            Yandex Maps → GPX Export
          </a>{' '}
          для Tampermonkey (добавляет кнопку «Скачать трек в GPX» прямо на странице маршрута).
        </p>
      </details>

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
                  <button type="button" className="mini" onClick={() => void placesSvc?.remove(pl.id)}>
                    Удалить
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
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
                      {r.geometry && r.distance
                        ? `${r.fromLabel ?? r.from} → ${r.toLabel ?? r.to} · ${(r.distance / 1000).toFixed(1)} км`
                        : `${r.fromLabel ?? r.from}${
                            r.via && r.via.length > 0
                              ? ` → ${r.via.map((v, i) => r.viaLabels?.[i] || v).join(' → ')}`
                              : ''
                          } → ${r.toLabel ?? r.to}`}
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
