import type { ModuleContext } from '@maps/core';

export interface GeoPosition {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  altitudeAccuracy: number | null;
  heading: number | null;
  speed: number | null;
  timestamp: number;
}

export type GeolocationStatus =
  | 'unsupported'
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'unavailable';

export const GeolocationEvents = {
  position: 'geolocation:position',
  error: 'geolocation:error',
  status: 'geolocation:status',
} as const;

function toGeoPosition(pos: GeolocationPosition): GeoPosition {
  return {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    accuracy: pos.coords.accuracy,
    altitude: pos.coords.altitude,
    altitudeAccuracy: pos.coords.altitudeAccuracy,
    heading: pos.coords.heading,
    speed: pos.coords.speed,
    timestamp: pos.timestamp,
  };
}

function statusFromError(err: GeolocationPositionError): GeolocationStatus {
  // 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT
  return err.code === 1 ? 'denied' : 'unavailable';
}

const DEFAULT_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 30000,
};

export class GeolocationService {
  private watchId: number | null = null;
  private position: GeoPosition | null = null;
  private status: GeolocationStatus;

  constructor(private readonly ctx: ModuleContext) {
    this.status = this.supported ? 'prompt' : 'unsupported';
  }

  get supported(): boolean {
    return typeof navigator !== 'undefined' && 'geolocation' in navigator;
  }

  get currentPosition(): GeoPosition | null {
    return this.position;
  }

  get currentStatus(): GeolocationStatus {
    return this.status;
  }

  getCurrentPosition(options: PositionOptions = DEFAULT_OPTIONS): Promise<GeoPosition> {
    if (!this.supported) {
      this.setStatus('unsupported');
      return Promise.reject(new Error('Геолокация не поддерживается'));
    }
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const p = toGeoPosition(pos);
          this.position = p;
          this.setStatus('granted');
          this.ctx.events.emit(GeolocationEvents.position, p);
          resolve(p);
        },
        (err) => {
          this.setStatus(statusFromError(err));
          reject(err);
        },
        options,
      );
    });
  }

  watch(options: PositionOptions = DEFAULT_OPTIONS): void {
    if (!this.supported || this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const p = toGeoPosition(pos);
        this.position = p;
        this.setStatus('granted');
        this.ctx.events.emit(GeolocationEvents.position, p);
      },
      (err) => {
        this.setStatus(statusFromError(err));
        this.ctx.events.emit(GeolocationEvents.error, err);
      },
      options,
    );
  }

  stop(): void {
    if (this.watchId !== null && this.supported) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  private setStatus(status: GeolocationStatus): void {
    if (this.status !== status) {
      this.status = status;
      this.ctx.events.emit(GeolocationEvents.status, status);
    }
  }
}
