export const FRESH_WINDOW_MS = 3 * 60 * 60 * 1000; // за 3 часа цвет «выцветает» от ярко-зелёного до серого

export function freshnessColor(updatedAt: number | undefined, now: number = Date.now()): string {
  if (!updatedAt) return '#9ca3af';
  const age = Math.max(0, now - updatedAt);
  if (age >= FRESH_WINDOW_MS) return '#9ca3af';
  const t = age / FRESH_WINDOW_MS;
  // от ярко-зелёного (34,197,94) к серому (156,163,175)
  const r = Math.round(34 + (156 - 34) * t);
  const g = Math.round(197 + (163 - 197) * t);
  const b = Math.round(94 + (175 - 94) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

export function freshnessLevel(
  updatedAt: number | undefined,
  now: number = Date.now(),
): 'fresh' | 'mid' | 'old' {
  if (!updatedAt) return 'old';
  const age = Math.max(0, now - updatedAt);
  if (age <= 60 * 60 * 1000) return 'fresh';
  if (age < FRESH_WINDOW_MS) return 'mid';
  return 'old';
}

export function formatUpdatedAt(updatedAt: number | undefined): string {
  if (!updatedAt) return '';
  const d = new Date(updatedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatAge(updatedAt: number | undefined, now: number = Date.now()): string {
  if (!updatedAt) return 'нет данных';
  const diff = Math.max(0, now - updatedAt);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.floor(hours / 24);
  return `${days} дн назад`;
}

export function updatedAtLabel(updatedAt: number | undefined): string {
  if (!updatedAt) return 'время обновления неизвестно';
  return `${formatUpdatedAt(updatedAt)} · ${formatAge(updatedAt)}`;
}
