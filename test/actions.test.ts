import { beforeEach, describe, expect, it } from 'vitest';
import {
  fetchCriticalChain,
  fetchCycles,
  fetchIssueChain,
  fetchTopBlockers,
  type ActionDeps,
} from '../src/functions/actions';
import { analyzeProject } from '../src/lib/graph';
import { GraphStore, InMemoryKV } from '../src/lib/store';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import { demoGraphIssues, demoRawIssues, FakeJira, NOW_ISO } from './fixtures';

let deps: ActionDeps;
let jira: FakeJira;

beforeEach(async () => {
  jira = new FakeJira();
  jira.pages = [demoRawIssues()];
  jira.visibleKeys = new Set(demoGraphIssues().map((issue) => issue.key));
  const store = new GraphStore(new InMemoryKV());
  await store.saveSnapshot(analyzeProject('DEMO', demoGraphIssues(), DEFAULT_SETTINGS, NOW_ISO));
  deps = { store, jiraUser: jira };
});

describe('fetchIssueChain', () => {
  it('returns the full chain analysis for a mid-chain issue', async () => {
    const result = await fetchIssueChain(deps, { issueKey: 'DEMO-4' });
    expect(result.found).toBe(true);
    expect(result.blastRadius).toBe(1);
    expect(result.chainDepth).toBe(2);
    expect(result.blockedBy).toEqual(['DEMO-2']);
    expect(result.holdsUpDirectly).toEqual(['DEMO-5']);
    expect(result.inCycle).toBe(false);
  });

  it('reports circular membership for a cycle member', async () => {
    const result = await fetchIssueChain(deps, { issueKey: 'DEMO-6' });
    expect(result.inCycle).toBe(true);
    expect(result.cyclePeers).toEqual(['DEMO-6', 'DEMO-7']);
  });

  it('hides issues the asker cannot see', async () => {
    jira.visibleKeys.delete('DEMO-4');
    const result = await fetchIssueChain(deps, { issueKey: 'DEMO-4' });
    expect(result.found).toBe(false);
  });

  it('says plainly when the project has not been scanned', async () => {
    jira.visibleKeys.add('OTHER-1');
    jira.pages = [[{ key: 'OTHER-1', fields: {} }]];
    const result = await fetchIssueChain(deps, { issueKey: 'OTHER-1' });
    expect(result.found).toBe(false);
    expect(String(result.reason)).toContain('has not scanned project OTHER yet');
  });
});

describe('fetchTopBlockers', () => {
  it('ranks the stale root blocker first and honours the limit', async () => {
    const result = await fetchTopBlockers(deps, { projectKey: 'DEMO', limit: 2 });
    expect(result.found).toBe(true);
    const blockers = result.blockers as { issueKey: string }[];
    expect(blockers.map((b) => b.issueKey)).toEqual(['DEMO-1', 'DEMO-6']);
  });

  it('clamps an out-of-range limit', async () => {
    const result = await fetchTopBlockers(deps, { projectKey: 'DEMO', limit: 500 });
    const blockers = result.blockers as unknown[];
    expect(blockers.length).toBeLessThanOrEqual(25);
    expect(blockers.length).toBeGreaterThan(0);
  });

  it('reports an unscanned project', async () => {
    const result = await fetchTopBlockers(deps, { projectKey: 'NOPE' });
    expect(result.found).toBe(false);
  });
});

describe('fetchCriticalChain', () => {
  it('returns the chain in order with per-issue risk', async () => {
    const result = await fetchCriticalChain(deps, { projectKey: 'DEMO' });
    expect(result.chainLength).toBe(4);
    const chain = result.chain as { issueKey: string }[];
    expect(chain.map((entry) => entry.issueKey)).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-4', 'DEMO-5']);
  });
});

describe('fetchCycles', () => {
  it('returns the circular block with summaries', async () => {
    const result = await fetchCycles(deps, { projectKey: 'DEMO' });
    expect(result.cycleCount).toBe(1);
    const cycles = result.cycles as { issues: { issueKey: string }[] }[];
    expect(cycles[0]?.issues.map((issue) => issue.issueKey)).toEqual(['DEMO-6', 'DEMO-7']);
  });
});
