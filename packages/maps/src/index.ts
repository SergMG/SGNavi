import type { ModuleApi, ModuleContext } from '@maps/core';

export interface MapCenter {
  latitude: number;
  longitude: number;
  zoom?: number;
}

export interface Placemark {
  latitude: number;
  longitude: number;
  style?: string;
}

export function buildWidgetUrl(center?: MapCenter, placemarks: Placemark[] = []): string {
  const params = new URLSearchParams();
  if (center) {
    params.set('ll', `${center.longitude},${center.latitude}`);
    params.set('z', String(center.zoom ?? 13));
  }
  if (placemarks.length > 0) {
    params.set(
      'pt',
      placemarks.map((p) => `${p.longitude},${p.latitude},${p.style ?? 'pm2blm'}`).join('~'),
    );
  }
  const qs = params.toString();
  return `https://yandex.ru/map-widget/v1/${qs ? `?${qs}` : ''}`;
}

export function buildSiteUrl(center?: MapCenter): string {
  const params = new URLSearchParams();
  if (center) {
    params.set('ll', `${center.longitude},${center.latitude}`);
    params.set('z', String(center.zoom ?? 13));
  }
  const qs = params.toString();
  return `https://yandex.ru/maps/${qs ? `?${qs}` : ''}`;
}

export function buildRouteUrl(from: string, to: string, via: string[] = []): string {
  // Яндекс ждёт literal-разделитель «~» между точками (URLSearchParams кодирует его в %7E,
  // и такая ссылка открывается без маршрута). Запятые в координатах тоже оставляем как есть.
  const rtext = [from, ...via, to]
    .map((p) => encodeURIComponent(p).replace(/%2C/gi, ','))
    .join('~');
  return `https://yandex.ru/maps/?rtext=${rtext}&rtt=auto`;
}

export interface NavPoint {
  latitude: number;
  longitude: number;
}

// Deep-link Яндекс.Навигатора «построить маршрут по точкам».
// Без подписи приложения Навигатор ограничивает запуски по URL: 5 за 24 часа на устройство,
// дальше откроется веб-версия Навигатора.
export function buildNavigatorUrl(from: NavPoint, to: NavPoint, via: NavPoint[] = []): string {
  const parts: string[] = [
    `lat_from=${from.latitude.toFixed(6)}`,
    `lon_from=${from.longitude.toFixed(6)}`,
    `lat_to=${to.latitude.toFixed(6)}`,
    `lon_to=${to.longitude.toFixed(6)}`,
  ];
  via.forEach((p, i) => {
    parts.push(`lat_via_${i}=${p.latitude.toFixed(6)}`, `lon_via_${i}=${p.longitude.toFixed(6)}`);
  });
  return `yandexnavi://build_route_on_map?${parts.join('&')}`;
}

// Маршрут до точки «от текущего местоположения» — Навигатор сам возьмёт текущие координаты.
export function buildNavigatorUrlTo(to: NavPoint): string {
  return `yandexnavi://build_route_on_map?lat_to=${to.latitude.toFixed(6)}&lon_to=${to.longitude.toFixed(6)}`;
}

export function createMapFrame(container: HTMLElement, url: string): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('allow', 'geolocation; fullscreen');
  iframe.setAttribute('title', 'Карта Яндекс');
  iframe.allowFullscreen = true;
  iframe.style.cssText = 'width:100%;height:100%;border:0;display:block;';
  iframe.src = url;
  container.appendChild(iframe);
  return iframe;
}

export const MAPS_SERVICE = 'maps';
export const MapsEvents = { center: 'maps:center' } as const;

export interface MapsService {
  readonly currentCenter: MapCenter | null;
  recenter(center: MapCenter): void;
}

export const mapsModule: ModuleApi = {
  init(ctx: ModuleContext): void {
    const state = { center: null as MapCenter | null };
    const service: MapsService = {
      get currentCenter() {
        return state.center;
      },
      recenter(center: MapCenter): void {
        state.center = center;
        ctx.events.emit(MapsEvents.center, center);
      },
    };
    ctx.services.register(MAPS_SERVICE, service);
  },
};
