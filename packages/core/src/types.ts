export interface EventBus {
  on<T = unknown>(topic: string, handler: (payload: T) => void): () => void;
  off<T = unknown>(topic: string, handler: (payload: T) => void): void;
  emit<T = unknown>(topic: string, payload: T): void;
}

export interface ConfigLike {
  get<T>(key: string, fallback?: T): T | undefined;
  set<T>(key: string, value: T): void;
  isModuleEnabled(id: string): boolean;
}

export interface StorageLike {
  get<T>(store: string, key: string): Promise<T | undefined>;
  set<T>(store: string, key: string, value: T): Promise<void>;
  remove(store: string, key: string): Promise<void>;
}

export interface ServiceRegistryLike {
  register<T>(name: string, service: T): void;
  get<T>(name: string): T | undefined;
}

export interface ModuleContext {
  events: EventBus;
  services: ServiceRegistryLike;
  config: ConfigLike;
  storage: StorageLike;
  log: (message: string) => void;
}

export interface ModuleApi {
  init?: (ctx: ModuleContext) => Promise<void> | void;
  start?: (ctx: ModuleContext) => Promise<void> | void;
  stop?: () => Promise<void> | void;
}

export interface ModuleDefinition {
  id: string;
  version: string;
  dependencies?: string[];
  load: () => Promise<ModuleApi>;
}
