import type { ServiceRegistryLike } from './types';

export function createServiceRegistry(): ServiceRegistryLike {
  const services = new Map<string, unknown>();
  return {
    register<T>(name: string, service: T): void {
      services.set(name, service);
    },
    get<T>(name: string): T | undefined {
      return services.get(name) as T | undefined;
    },
  };
}
