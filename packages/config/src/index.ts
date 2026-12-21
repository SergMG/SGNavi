import type { ConfigLike } from '@maps/core';

type ConfigData = Record<string, unknown>;

const STORAGE_KEY = 'maps.config';

export class Config implements ConfigLike {
  private data: ConfigData;
  private readonly persist: (data: ConfigData) => void;

  private constructor(initial: ConfigData, persist: (data: ConfigData) => void) {
    this.data = { ...initial };
    this.persist = persist;
  }

  static load(initial: ConfigData = {}): Config {
    let stored: ConfigData = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw) as ConfigData;
    } catch {
      // повреждённое хранилище игнорируем
    }
    const persist = (data: ConfigData) => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch {
        // переполнение/приватный режим — не фатально
      }
    };
    return new Config({ ...initial, ...stored }, persist);
  }

  get<T>(key: string, fallback?: T): T | undefined {
    return (key in this.data ? this.data[key] : fallback) as T | undefined;
  }

  set<T>(key: string, value: T): void {
    this.data[key] = value;
    this.persist(this.data);
  }

  isModuleEnabled(id: string): boolean {
    return this.get<boolean>(`modules.${id}`, true) === true;
  }
}
