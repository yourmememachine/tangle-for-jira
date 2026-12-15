import { describe, expect, it } from 'vitest';
import { isValidProjectKey, parseIssue, projectKeyOf, type RawJiraIssue } from '../src/lib/jira';

describe('parseIssue', () => {
  it('extracts Blocks links in both directions and marks resolved ones done', () => {
    const raw: RawJiraIssue = {
      key: 'ABC-1',
      fields: {
        summary: 'Do the thing',
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'High' },
        assignee: { displayName: 'Pat Example' },
        updated: '2026-12-14T12:00:00.000Z',
        issuelinks: [
          {
            type: { name: 'Blocks' },
            outwardIssue: { key: 'ABC-2', fields: { status: { statusCategory: { key: 'indeterminate' } } } },
          },
          {
            type: { name: 'Blocks' },
            inwardIssue: { key: 'ABC-3', fields: { status: { statusCategory: { key: 'done' } } } },
          },
          {
            type: { name: 'Relates' },
            outwardIssue: { key: 'ABC-4', fields: { status: { statusCategory: { key: 'indeterminate' } } } },
          },
        ],
      },
    };
    const parsed = parseIssue(raw);
    expect(parsed.blocks).toEqual([{ key: 'ABC-2', done: false }]);
    expect(parsed.blockedBy).toEqual([{ key: 'ABC-3', done: true }]);
    expect(parsed.priorityName).toBe('High');
    expect(parsed.assigneeName).toBe('Pat Example');
    expect(parsed.statusName).toBe('In Progress');
  });

  it('pins the Jira Blocks convention on a realistic payload (both sides of one link)', () => {
    // Jira semantics, verified live against the REST API: creating a
    // link with POST /rest/api/3/issueLink
    //   { type: Blocks, outwardIssue: X, inwardIssue: Y }
    // results in "Y blocks X" (X's page shows "is blocked by Y") —
    // the INWARD issue is the blocker. So for "DEMO-1 blocks DEMO-2"
    // the create call carries outwardIssue=DEMO-2, inwardIssue=DEMO-1,
    // and afterwards the SAME link shows up on DEMO-1's payload with
    // outwardIssue=DEMO-2 and on DEMO-2's payload with
    // inwardIssue=DEMO-1. parseIssue must read those as
    // DEMO-1.blocks=[DEMO-2] and DEMO-2.blockedBy=[DEMO-1].
    const blocksType = {
      id: '10000',
      name: 'Blocks',
      inward: 'is blocked by',
      outward: 'blocks',
      self: 'https://example.atlassian.net/rest/api/3/issueLinkType/10000',
    };
    const linked = (id: string, key: string) => ({
      id,
      key,
      self: `https://example.atlassian.net/rest/api/3/issue/${id}`,
      fields: {
        summary: `Summary of ${key}`,
        status: {
          name: 'To Do',
          statusCategory: { id: 2, key: 'new', name: 'To Do' },
        },
        priority: { name: 'Medium' },
      },
    });
    const onBlocker: RawJiraIssue = {
      key: 'DEMO-1',
      fields: {
        summary: 'Finalise the API contract',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        issuelinks: [
          { id: '10001', type: blocksType, outwardIssue: linked('10002', 'DEMO-2') },
        ],
      },
    };
    const onBlocked: RawJiraIssue = {
      key: 'DEMO-2',
      fields: {
        summary: 'Build the billing service',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        issuelinks: [
          { id: '10001', type: blocksType, inwardIssue: linked('10001', 'DEMO-1') },
        ],
      },
    };
    const blocker = parseIssue(onBlocker);
    expect(blocker.blocks).toEqual([{ key: 'DEMO-2', done: false }]);
    expect(blocker.blockedBy).toEqual([]);
    const blocked = parseIssue(onBlocked);
    expect(blocked.blocks).toEqual([]);
    expect(blocked.blockedBy).toEqual([{ key: 'DEMO-1', done: false }]);
  });

  it('tolerates a sparse payload', () => {
    const parsed = parseIssue({ key: 'ABC-9', fields: {} });
    expect(parsed.summary).toBe('');
    expect(parsed.statusName).toBe('Unknown');
    expect(parsed.priorityName).toBeUndefined();
    expect(parsed.assigneeName).toBeNull();
    expect(parsed.blocks).toEqual([]);
    expect(parsed.blockedBy).toEqual([]);
  });
});

describe('project key helpers', () => {
  it('validates project keys strictly (they are composed into JQL)', () => {
    expect(isValidProjectKey('ABC')).toBe(true);
    expect(isValidProjectKey('A1_B')).toBe(true);
    expect(isValidProjectKey('ABC OR 1=1')).toBe(false);
    expect(isValidProjectKey('')).toBe(false);
    expect(isValidProjectKey('1ABC')).toBe(false);
  });

  it('derives the project key from an issue key', () => {
    expect(projectKeyOf('ABC-123')).toBe('ABC');
    expect(projectKeyOf('a1-7')).toBe('A1');
    expect(projectKeyOf('not-a-key')).toBeUndefined();
    expect(projectKeyOf('ABC')).toBeUndefined();
  });
});
