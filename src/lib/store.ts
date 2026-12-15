/**
 * Snapshot/settings persistence over a minimal key-value interface.
 *
 * Key scheme:
 *   graph:{projectKey}    → ProjectAnalysis (the scan snapshot every
 *                           surface reads)
 *   settings:{projectKey} → ProjectSettings
 *   proj:{projectKey}     → 1 (project registered for the nightly
 *                          rescan; written when a scan completes or
 *                          the board is opened)
 *   scanat:{projectKey}   → epoch ms the last scan started (the event
 *                          handler's debounce marker)
 *
 * Production binds {@link KeyValueStore} to Forge KVS
 * (`forge-store.ts`); tests bind it to {@link InMemoryKV}, which
 * JSON-clones values so accidental shared references — impossible
 * through real KVS — fail loudly in tests.
 */
import { DEFAULT_SETTINGS, type ProjectAnalysis, type ProjectSettings } from './types';

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, options?: { ttlSeconds?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(
    prefix: string,
    limit: number,
    cursor?: string,
  ): Promise<{ keys: string[]; nextCursor?: string }>;
}

export class InMemoryKV implements KeyValueStore {
  private readonly map = new Map<string, unknown>();
  private readonly expiries = new Map<string, number>();

  async get<T>(key: string): Promise<T | undefined> {
    const expiry = this.expiries.get(key);
    if (expiry !== undefined && Date.now() > expiry) {
      this.map.delete(key);
      this.expiries.delete(key);
      return undefined;
    }
    const value = this.map.get(key);
    return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as T);
  }

  async set(key: string, value: unknown, options?: { ttlSeconds?: number }): Promise<void> {
    this.map.set(key, JSON.parse(JSON.stringify(value)));
    if (options?.ttlSeconds !== undefined) {
      this.expiries.set(key, Date.now() + options.ttlSeconds * 1000);
    } else {
      this.expiries.delete(key);
    }
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
    this.expiries.delete(key);
  }

  async list(
    prefix: string,
    limit: number,
    cursor?: string,
  ): Promise<{ keys: string[]; nextCursor?: string }> {
    const all = [...this.map.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? Number.parseInt(cursor, 10) : 0;
    const page = all.slice(start, start + limit);
    const next = start + limit;
    return {
      keys: page,
      ...(next < all.length ? { nextCursor: String(next) } : {}),
    };
  }
}

const graphKey = (projectKey: string) => `graph:${projectKey.toUpperCase()}`;
const settingsKey = (projectKey: string) => `settings:${projectKey.toUpperCase()}`;
const projectMarkerKey = (projectKey: string) => `proj:${projectKey.toUpperCase()}`;
const scanAtKey = (projectKey: string) => `scanat:${projectKey.toUpperCase()}`;

export class GraphStore {
  constructor(private readonly kv: KeyValueStore) {}

  async getSnapshot(projectKey: string): Promise<ProjectAnalysis | undefined> {
    return this.kv.get<ProjectAnalysis>(graphKey(projectKey));
  }

  async saveSnapshot(snapshot: ProjectAnalysis): Promise<void> {
    await this.kv.set(graphKey(snapshot.projectKey), snapshot);
    await this.registerProject(snapshot.projectKey);
  }

  async getSettings(projectKey: string): Promise<ProjectSettings> {
    const stored = await this.kv.get<ProjectSettings>(settingsKey(projectKey));
    return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
  }

  async saveSettings(projectKey: string, settings: ProjectSettings): Promise<void> {
    await this.kv.set(settingsKey(projectKey), settings);
    await this.registerProject(projectKey);
  }

  async registerProject(projectKey: string): Promise<void> {
    await this.kv.set(projectMarkerKey(projectKey), 1);
  }

  /** Every project registered for the nightly rescan. */
  async listProjects(): Promise<string[]> {
    const projects: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.kv.list('proj:', 100, cursor);
      for (const key of page.keys) projects.push(key.slice('proj:'.length));
      cursor = page.nextCursor;
    } while (cursor);
    return projects.sort();
  }

  async lastScanStartedAt(projectKey: string): Promise<number | undefined> {
    return this.kv.get<number>(scanAtKey(projectKey));
  }

  async markScanStarted(projectKey: string, epochMs: number): Promise<void> {
    await this.kv.set(scanAtKey(projectKey), epochMs);
  }
}
