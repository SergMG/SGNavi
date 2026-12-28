import { useCallback, useEffect, useState } from 'react';
import type { BootResult } from './bootstrap';
import { buildNavigatorUrl, buildNavigatorUrlTo } from '@maps/maps';
import { formatDistance } from '@maps/georoute';
import { decodeTrip } from './tripTransfer';
import type { MobileTrip, TransferStation } from './tripTransfer';

interface Props {
  boot: BootResult;
}

export function MobileApp({ boot }: Props) {
  const [trips, setTrips] = useState<MobileTrip[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await boot.ctx.storage.get<MobileTrip[]>('mobile', 'trips');
        if (!cancelled && Array.isArray(saved) && saved.length > 0) {
          setTrips(saved);
          setActiveId(saved[0].id);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boot]);

  const persist = useCallback(
    async (list: MobileTrip[]) => {
      setTrips(list);
      await boot.ctx.storage.set('mobile', 'trips', list);
    },
    [boot],
  );

  const doImport = useCallback(async () => {
    const raw = code.trim();
    if (!raw) return;
    const trip = await decodeTrip(raw);
    if (!trip) {
      setMsg('Не удалось распознать код. Скопируйте его целиком из десктопной версии.');
      return;
    }
    const next = [trip, ...trips];
    await persist(next);
    setActiveId(trip.id);
    setCode('');
    setMsg(`Маршрут «${trip.name}» импортирован`);
  }, [code, trips, persist]);

  const removeTrip = useCallback(
    async (id: string) => {
      const next = trips.filter((t) => t.id !== id);
      await persist(next);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
    },
    [trips, activeId, persist],
  );

  const markDone = useCallback(
    async (tripId: string, index: number) => {
      const next = trips.map((t) => {
        if (t.id !== tripId) return t;
        const stops = t.stops.map((s, i) =>
          i === index
            ? s.done
              ? { ...s, done: false, doneAt: undefined }
              : { ...s, done: true, doneAt: Date.now() }
            : s,
        );
        return { ...t, stops, updatedAt: Date.now() };
      });
      await persist(next);
    },
    [trips, persist],
  );

  const openNavigator = useCallback(
    (to: { latitude: number; longitude: number }, from?: TransferStation | null) => {
      window.location.href = from
        ? buildNavigatorUrl({ latitude: from.latitude, longitude: from.longitude }, to)
        : buildNavigatorUrlTo(to);
    },
    [],
  );

  const trip = trips.find((t) => t.id === activeId) ?? trips[0] ?? null;
  const stops = trip?.stops ?? [];
  const activeIndex = stops.findIndex((s) => !s.done);

  return (
    <main className="shell mobile">
      <header>
        <h1>Карты + заправки</h1>
        <span className="badge online">телефон</span>
      </header>

      {msg && (
        <p className="banner">
          {msg}
          <button type="button" className="mini" onClick={() => setMsg(null)}>
            ×
          </button>
        </p>
      )}

      <section className="card">
        <h2>Маршрут с компьютера</h2>
        <p className="muted">
          На десктопной версии соберите маршрут и нажмите «Экспорт для телефона», затем вставьте сюда код (SGN1…).
        </p>
        <textarea
          className="transfer-code-input"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          rows={3}
          placeholder="Вставьте код маршрута…"
        />
        <div className="actions">
          <button type="button" onClick={() => void doImport()} disabled={!code.trim()}>
            Импортировать
          </button>
        </div>
      </section>

      {trips.length > 1 && (
        <section className="card">
          <h2>Мои маршруты</h2>
          <div className="chips">
            {trips.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`chip ${t.id === trip?.id ? 'chip-on' : ''}`}
                onClick={() => setActiveId(t.id)}
              >
                {t.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {trip ? (
        <section className="card">
          <h2>{trip.name}</h2>
          <p className="muted">
            Заправок: {stops.length} · отмечено: {stops.filter((s) => s.done).length}
          </p>
          {stops.length === 0 && <p className="muted">В маршруте нет заправок.</p>}
          <ul className="stations trip-stops">
            {stops.map((st, i) => {
              const isActive = i === activeIndex;
              const fromLabel = i === 0 ? trip.start : stops[i - 1].preferred.name;
              const prev = i > 0 ? stops[i - 1] : null;
              const options = [st.preferred, ...st.alternatives];
              return (
                <li
                  key={i}
                  className={`station trip-stop ${isActive ? 'trip-stop-active' : ''} ${st.done ? 'trip-stop-done' : ''}`}
                >
                  <div className="station-head">
                    <span className="station-name">
                      {st.done ? '✓ ' : ''}
                      {st.order}. {fromLabel} → {st.preferred.name}
                    </span>
                    {isActive && (
                      <button type="button" className="mini" onClick={() => void markDone(trip.id, i)}>
                        ✓ Заправился
                      </button>
                    )}
                  </div>
                  {st.distanceAlong ? <div className="muted">{formatDistance(st.distanceAlong)} от старта</div> : null}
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
                            onClick={() => openNavigator(opt)}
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
                  {st.done && (
                    <div className="actions">
                      <button type="button" className="mini" onClick={() => void markDone(trip.id, i)}>
                        ↺ Отменить отметку
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {stops.length > 0 && activeIndex === -1 && <p className="hit">Поездка завершена ✓</p>}

          <div className="actions">
            <button type="button" className="mini" onClick={() => void removeTrip(trip.id)}>
              Удалить маршрут
            </button>
          </div>
        </section>
      ) : (
        <p className="muted">Пока нет импортированных маршрутов.</p>
      )}

      <p className="muted">
        Это мобильная версия для поездки. <a href="?mode=desktop">Десктопная версия</a> — для планирования.
      </p>
    </main>
  );
}
