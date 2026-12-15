/**
 * Production {@link KeyValueStore} backed by `@forge/kvs` — the
 * current Forge storage module (the legacy `@forge/api` storage
 * module is frozen). All Tangle data stays on Atlassian; there is no
 * external backend.
 */
import { kvs, WhereConditions } from '@forge/kvs';
import type { KeyValueStore } from './store';

export class ForgeKV implements KeyValueStore {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }

  async set(key: string, value: unknown, options?: { ttlSeconds?: number }): Promise<void> {
    if (options?.ttlSeconds !== undefined) {
      await kvs.set(key, value, {
        ttl: { value: options.ttlSeconds, unit: 'SECONDS' as const },
      });
      return;
    }
    await kvs.set(key, value);
  }

  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }

  async list(
    prefix: string,
    limit: number,
    cursor?: string,
  ): Promise<{ keys: string[]; nextCursor?: string }> {
    // KVS query is eventually consistent: a marker written a moment
    // ago can be missing from one listing. Accepted — the roster
    // self-heals on the next nightly run.
    const builder = kvs
      .query()
      .where('key', WhereConditions.beginsWith(prefix))
      .limit(limit);
    if (cursor) builder.cursor(cursor);
    const page = await builder.getMany();
    return {
      keys: page.results.map((result) => result.key),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    };
  }
}
