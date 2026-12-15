import { describe, expect, it } from 'vitest';
import { analyzeProject, wholeDaysBetween } from '../src/lib/graph';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import { demoGraphIssues, graphIssue, NOW_ISO } from './fixtures';

const analysis = analyzeProject('DEMO', demoGraphIssues(), DEFAULT_SETTINGS, NOW_ISO);

describe('analyzeProject — chains and blast radius', () => {
  it('computes transitive blast radius along the chain', () => {
    expect(analysis.issues['DEMO-1']?.blastRadius).toBe(5);
    expect(analysis.issues['DEMO-2']?.blastRadius).toBe(2);
    expect(analysis.issues['DEMO-4']?.blastRadius).toBe(1);
    expect(analysis.issues['DEMO-5']?.blastRadius).toBe(0);
    expect(analysis.issues['DEMO-3']?.blastRadius).toBe(1);
    expect(analysis.issues['DEMO-10']?.blastRadius).toBe(0);
  });

  it('computes chain depth as the longest blocker chain in front', () => {
    expect(analysis.issues['DEMO-1']?.chainDepth).toBe(0);
    expect(analysis.issues['DEMO-2']?.chainDepth).toBe(1);
    expect(analysis.issues['DEMO-3']?.chainDepth).toBe(1);
    expect(analysis.issues['DEMO-4']?.chainDepth).toBe(2);
    expect(analysis.issues['DEMO-5']?.chainDepth).toBe(3);
  });

  it('returns the critical chain in order, blocker first', () => {
    expect(analysis.criticalChain).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-4', 'DEMO-5']);
  });

  it('counts project aggregates', () => {
    expect(analysis.openIssueCount).toBe(10);
    // Blocked: DEMO-2, 3, 4, 5, 6, 7, 8, 10.
    expect(analysis.blockedIssueCount).toBe(8);
    // Root blockers (hold something up, blocked by nothing): DEMO-1, DEMO-9.
    expect(analysis.rootBlockerCount).toBe(2);
  });
});

describe('analyzeProject — circular blocks', () => {
  it('detects the two-issue circle and marks both members', () => {
    expect(analysis.cycles).toEqual([{ keys: ['DEMO-6', 'DEMO-7'] }]);
    expect(analysis.issues['DEMO-6']?.inCycle).toBe(true);
    expect(analysis.issues['DEMO-7']?.inCycle).toBe(true);
    expect(analysis.issues['DEMO-1']?.inCycle).toBe(false);
  });

  it('counts fellow cycle members in the blast radius', () => {
    expect(analysis.issues['DEMO-6']?.blastRadius).toBe(1);
    expect(analysis.issues['DEMO-7']?.blastRadius).toBe(1);
  });

  it('detects a self-block as a circular block', () => {
    const result = analyzeProject(
      'SELF',
      [graphIssue('SELF-1', { blocks: [{ key: 'SELF-1', done: false }] })],
      DEFAULT_SETTINGS,
      NOW_ISO,
    );
    expect(result.cycles).toEqual([{ keys: ['SELF-1'] }]);
    expect(result.issues['SELF-1']?.inCycle).toBe(true);
    expect(result.issues['SELF-1']?.blastRadius).toBe(0);
  });
});

describe('analyzeProject — external and resolved links', () => {
  it('counts an external dependent in the blast radius without traversing it', () => {
    expect(analysis.issues['DEMO-9']?.blastRadius).toBe(1);
    expect(analysis.issues['DEMO-9']?.blockingOpen).toEqual(['DEMO-98']);
  });

  it('lists a live external blocker but ignores a resolved one', () => {
    expect(analysis.issues['DEMO-8']?.blockedByOpen).toEqual(['DEMO-99']);
  });

  it('treats a resolved in-project blocker as no block at all', () => {
    const result = analyzeProject(
      'DONE',
      [
        graphIssue('DONE-1', { blocks: [{ key: 'DONE-2', done: false }] }),
        graphIssue('DONE-2', { blockedBy: [{ key: 'DONE-1', done: true }] }),
      ],
      DEFAULT_SETTINGS,
      NOW_ISO,
    );
    // The only payload claiming the link marks the blocker Done, so
    // DONE-2 is not blocked; DONE-1's own outward claim still counts
    // it as holding up DONE-2 — Jira payloads are the source of truth
    // per issue, and a Done blocker never appears in a scan because
    // scans fetch open issues only. Here both are in the input, so
    // DONE-1 keeps its dependent.
    expect(result.issues['DONE-2']?.blockedByOpen).toEqual([]);
    expect(result.issues['DONE-1']?.blastRadius).toBe(1);
  });
});

describe('analyzeProject — staleness and ranking', () => {
  it('flags the stale root blocker and ranks it first', () => {
    const demo1 = analysis.issues['DEMO-1'];
    expect(demo1?.idleDays).toBe(19);
    expect(demo1?.staleBlocker).toBe(true);
    expect(analysis.staleBlockers.map((entry) => entry.key)).toEqual(['DEMO-1']);
    expect(analysis.topBlockers[0]?.key).toBe('DEMO-1');
  });

  it('does not flag a fresh blocker as stale', () => {
    expect(analysis.issues['DEMO-2']?.staleBlocker).toBe(false);
  });

  it('respects a custom stale threshold', () => {
    const result = analyzeProject('DEMO', demoGraphIssues(), { staleDays: 30 }, NOW_ISO);
    expect(result.issues['DEMO-1']?.staleBlocker).toBe(false);
    expect(result.staleBlockers).toEqual([]);
  });

  it('an unlinked issue scores zero risk', () => {
    const result = analyzeProject(
      'SOLO',
      [graphIssue('SOLO-1', {})],
      DEFAULT_SETTINGS,
      NOW_ISO,
    );
    expect(result.issues['SOLO-1']?.risk).toBe(0);
    expect(result.issues['SOLO-1']?.grade).toBe('low');
  });
});

describe('analyzeProject — degenerate inputs', () => {
  it('handles an empty project', () => {
    const result = analyzeProject('EMPTY', [], DEFAULT_SETTINGS, NOW_ISO);
    expect(result.openIssueCount).toBe(0);
    expect(result.criticalChain).toEqual([]);
    expect(result.topBlockers).toEqual([]);
    expect(result.cycles).toEqual([]);
  });

  it('deduplicates links claimed from both sides', () => {
    const result = analyzeProject(
      'DUP',
      [
        graphIssue('DUP-1', { blocks: [{ key: 'DUP-2', done: false }] }),
        graphIssue('DUP-2', { blockedBy: [{ key: 'DUP-1', done: false }] }),
      ],
      DEFAULT_SETTINGS,
      NOW_ISO,
    );
    expect(result.issues['DUP-1']?.blastRadius).toBe(1);
    expect(result.issues['DUP-2']?.chainDepth).toBe(1);
  });
});

describe('wholeDaysBetween', () => {
  it('counts whole days and never goes negative', () => {
    expect(wholeDaysBetween('2026-12-14T12:00:00.000Z', NOW_ISO)).toBe(1);
    expect(wholeDaysBetween('2026-12-15T13:00:00.000Z', NOW_ISO)).toBe(0);
    expect(wholeDaysBetween('not-a-date', NOW_ISO)).toBe(0);
  });
});
