import { describe, expect, it } from 'vitest';
import { analyzeProject } from '../src/lib/graph';
import { GraphStore, InMemoryKV } from '../src/lib/store';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import { demoGraphIssues, NOW_ISO } from './fixtures';

describe('InMemoryKV', () => {
  it('round-trips values with JSON-clone isolation', async () => {
    const kv = new InMemoryKV();
    const value = { nested: { n: 1 } };
    await kv.set('k', value);
    value.nested.n = 99;
    const read = await kv.get<{ nested: { n: number } }>('k');
    expect(read?.nested.n).toBe(1);
  });

  it('lists keys by prefix with cursors', async () => {
    const kv = new InMemoryKV();
    await kv.set('proj:B', 1);
    await kv.set('proj:A', 1);
    await kv.set('graph:A', {});
    const page1 = await kv.list('proj:', 1);
    expect(page1.keys).toEqual(['proj:A']);
    const page2 = await kv.list('proj:', 1, page1.nextCursor);
    expect(page2.keys).toEqual(['proj:B']);
    expect(page2.nextCursor).toBeUndefined();
  });

  it('honours TTL expiry', async () => {
    const kv = new InMemoryKV();
    await kv.set('short', 1, { ttlSeconds: -1 });
    expect(await kv.get('short')).toBeUndefined();
  });
});

describe('GraphStore', () => {
  it('saves and loads a snapshot, and registers the project', async () => {
    const store = new GraphStore(new InMemoryKV());
    const snapshot = analyzeProject('DEMO', demoGraphIssues(), DEFAULT_SETTINGS, NOW_ISO);
    await store.saveSnapshot(snapshot);
    const loaded = await store.getSnapshot('demo'); // case-insensitive
    expect(loaded?.openIssueCount).toBe(10);
    expect(await store.listProjects()).toEqual(['DEMO']);
  });

  it('returns default settings, then stored ones', async () => {
    const store = new GraphStore(new InMemoryKV());
    expect(await store.getSettings('DEMO')).toEqual(DEFAULT_SETTINGS);
    await store.saveSettings('DEMO', { staleDays: 21 });
    expect(await store.getSettings('DEMO')).toEqual({ staleDays: 21 });
  });

  it('tracks scan start markers for the debounce', async () => {
    const store = new GraphStore(new InMemoryKV());
    expect(await store.lastScanStartedAt('DEMO')).toBeUndefined();
    await store.markScanStarted('DEMO', 1234);
    expect(await store.lastScanStartedAt('DEMO')).toBe(1234);
  });
});
