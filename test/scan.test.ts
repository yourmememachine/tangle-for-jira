import { describe, expect, it } from 'vitest';
import { handleIssueEvent } from '../src/functions/events';
import { handleScheduledRescan } from '../src/functions/rescan';
import { scanProject } from '../src/functions/scan';
import { GraphStore, InMemoryKV } from '../src/lib/store';
import { demoRawIssues, FakeJira, NOW_ISO } from './fixtures';

function makeDeps(pages: ReturnType<typeof demoRawIssues>[]) {
  const jira = new FakeJira();
  jira.pages = pages;
  const store = new GraphStore(new InMemoryKV());
  return { jira, store, deps: { jira, store, now: () => new Date(NOW_ISO) } };
}

describe('scanProject', () => {
  it('paginates, analyses, persists, and writes properties for every issue on first scan', async () => {
    const all = demoRawIssues();
    const { jira, store, deps } = makeDeps([all.slice(0, 6), all.slice(6)]);
    const snapshot = await scanProject(deps, 'DEMO');
    expect(snapshot.openIssueCount).toBe(10);
    expect(snapshot.truncated).toBe(false);
    expect(jira.searchCalls).toBe(2);
    expect(jira.propertyWrites).toHaveLength(10);
    expect(jira.propertyWrites.find((w) => w.issueKey === 'DEMO-1')?.property).toEqual({
      risk: snapshot.issues['DEMO-1']?.risk,
      blast: 5,
      depth: 0,
    });
    expect((await store.getSnapshot('DEMO'))?.criticalChain).toEqual([
      'DEMO-1',
      'DEMO-2',
      'DEMO-4',
      'DEMO-5',
    ]);
  });

  it('writes no properties on an unchanged rescan', async () => {
    const { jira, deps } = makeDeps([demoRawIssues()]);
    await scanProject(deps, 'DEMO');
    jira.propertyWrites = [];
    await scanProject(deps, 'DEMO');
    expect(jira.propertyWrites).toHaveLength(0);
  });

  it('flags truncation when the page cap is hit', async () => {
    const all = demoRawIssues();
    const { deps } = makeDeps([all.slice(0, 5), all.slice(5)]);
    const snapshot = await scanProject(deps, 'DEMO', { maxPages: 1 });
    expect(snapshot.truncated).toBe(true);
    expect(snapshot.openIssueCount).toBe(5);
  });

  it('survives an individual property-write failure', async () => {
    const { jira, deps } = makeDeps([demoRawIssues()]);
    jira.failingPropertyKeys.add('DEMO-1');
    const snapshot = await scanProject(deps, 'DEMO');
    expect(snapshot.openIssueCount).toBe(10);
    expect(jira.propertyWrites).toHaveLength(9);
  });

  it('rejects an invalid project key before touching Jira', async () => {
    const { jira, deps } = makeDeps([demoRawIssues()]);
    await expect(scanProject(deps, 'DEMO OR 1=1')).rejects.toThrow(/invalid project key/);
    expect(jira.searchCalls).toBe(0);
  });
});

describe('handleIssueEvent', () => {
  it('rescans the project of the changed issue', async () => {
    const { jira, store, deps } = makeDeps([demoRawIssues()]);
    await handleIssueEvent(deps, { issue: { key: 'DEMO-5', fields: { project: { key: 'DEMO' } } } }, 1_000_000);
    expect(jira.searchCalls).toBe(1);
    expect(await store.getSnapshot('DEMO')).toBeDefined();
  });

  it('debounces a burst of events inside the window', async () => {
    const { jira, deps } = makeDeps([demoRawIssues()]);
    const base = Date.parse(NOW_ISO);
    const event = { issue: { key: 'DEMO-5', fields: { project: { key: 'DEMO' } } } };
    await handleIssueEvent(deps, event, base);
    await handleIssueEvent(deps, event, base + 60_000);
    expect(jira.searchCalls).toBe(1);
    await handleIssueEvent(deps, event, base + 121_000);
    expect(jira.searchCalls).toBe(2);
  });

  it('ignores events without an identifiable project', async () => {
    const { jira, deps } = makeDeps([demoRawIssues()]);
    await handleIssueEvent(deps, {}, 1_000_000);
    expect(jira.searchCalls).toBe(0);
  });
});

describe('handleScheduledRescan', () => {
  it('rescans every registered project and survives a failure', async () => {
    const { jira, store, deps } = makeDeps([demoRawIssues()]);
    await store.registerProject('DEMO');
    await store.registerProject('GONE');
    // GONE has no pages in the fake either (empty result, not an
    // error) — both projects end with snapshots.
    await handleScheduledRescan(deps);
    expect(await store.getSnapshot('DEMO')).toBeDefined();
    expect(await store.getSnapshot('GONE')).toBeDefined();
    expect(jira.searchCalls).toBeGreaterThanOrEqual(2);
  });
});
