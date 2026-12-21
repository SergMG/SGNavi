import type { ModuleApi, ModuleContext, ModuleDefinition } from './types';

export type ModuleState = 'registered' | 'enabled' | 'running' | 'stopped' | 'error';

interface ModuleRecord {
  def: ModuleDefinition;
  api?: ModuleApi;
  state: ModuleState;
  error?: unknown;
}

export class ModuleRegistry {
  private records = new Map<string, ModuleRecord>();

  register(def: ModuleDefinition): void {
    if (this.records.has(def.id)) {
      throw new Error(`Модуль "${def.id}" уже зарегистрирован`);
    }
    this.records.set(def.id, { def, state: 'registered' });
  }

  get ids(): string[] {
    return [...this.records.keys()];
  }

  has(id: string): boolean {
    return this.records.has(id);
  }

  state(id: string): ModuleState | undefined {
    return this.records.get(id)?.state;
  }

  async enable(id: string, ctx: ModuleContext): Promise<void> {
    const rec = this.require(id);
    if (rec.state === 'enabled' || rec.state === 'running') return;

    for (const dep of rec.def.dependencies ?? []) {
      if (!this.records.has(dep)) {
        throw new Error(`Модуль "${id}" зависит от неизвестного "${dep}"`);
      }
      await this.enable(dep, ctx);
    }

    if (!rec.api) {
      rec.api = await rec.def.load();
      await rec.api.init?.(ctx);
    }
    rec.state = 'enabled';
  }

  async start(id: string, ctx: ModuleContext): Promise<void> {
    const rec = this.require(id);
    await this.enable(id, ctx);
    if (rec.state === 'running') return;
    try {
      await rec.api?.start?.(ctx);
      rec.state = 'running';
    } catch (err) {
      rec.state = 'error';
      rec.error = err;
      throw err;
    }
  }

  async startMany(ids: string[], ctx: ModuleContext): Promise<void> {
    for (const id of ids) await this.start(id, ctx);
  }

  async stop(id: string): Promise<void> {
    const rec = this.records.get(id);
    if (!rec || !rec.api) return;
    await rec.api.stop?.();
    rec.state = 'stopped';
  }

  async stopAll(): Promise<void> {
    for (const id of this.ids) await this.stop(id);
  }

  private require(id: string): ModuleRecord {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`Неизвестный модуль "${id}"`);
    return rec;
  }
}
