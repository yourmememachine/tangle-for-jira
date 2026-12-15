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
