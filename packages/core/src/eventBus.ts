import type { EventBus } from './types';

export function createEventBus(): EventBus {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();

  return {
    on<T>(topic: string, handler: (payload: T) => void): () => void {
      let set = handlers.get(topic);
      if (!set) {
        set = new Set();
        handlers.set(topic, set);
      }
      const h = handler as (payload: unknown) => void;
      set.add(h);
      return () => set.delete(h);
    },
    off<T>(topic: string, handler: (payload: T) => void): void {
      handlers.get(topic)?.delete(handler as (payload: unknown) => void);
    },
    emit<T>(topic: string, payload: T): void {
      const set = handlers.get(topic);
      if (!set) return;
      for (const h of [...set]) {
        try {
          h(payload);
        } catch (err) {
          console.error(`[eventBus] handler for "${topic}" failed`, err);
        }
      }
    },
  };
}
