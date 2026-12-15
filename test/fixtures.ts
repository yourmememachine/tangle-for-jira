/**
 * Shared test fixtures: builders for graph inputs and raw Jira
 * payloads, the canonical demo project, and a fake Jira adapter.
 *
 * The demo project (keys DEMO-1…DEMO-10) is the same graph the demo
 * video and the README's seed script use:
 *
 *   DEMO-1 ──blocks──▶ DEMO-2 ──blocks──▶ DEMO-4 ──blocks──▶ DEMO-5
 *     │                  (chain depth of DEMO-5 is 3; DEMO-1's blast
 *     └──blocks──▶ DEMO-3 ──blocks──▶ DEMO-10   radius is 5; DEMO-1
 *   DEMO-6 ◀──blocks──▶ DEMO-7   (a circular block)   is stale + Highest)
 *   DEMO-99 (outside) ──blocks──▶ DEMO-8; DEMO-100 is Done and blocks
 *   nothing. DEMO-9 blocks DEMO-98 (outside).
 */
import type { JiraAdapter, RawIssueLink, RawJiraIssue, SearchPage } from '../src/lib/jira';
import type { GraphIssueInput, TangleProperty } from '../src/lib/types';

export const NOW_ISO = '2026-12-15T12:00:00.000Z';

export function graphIssue(
  key: string,
  overrides: Partial<GraphIssueInput> = {},
): GraphIssueInput {
  return {
    key,
    summary: `Summary of ${key}`,
    statusName: 'In Progress',
    priorityName: 'Medium',
    assigneeName: 'Pat Example',
    updatedAt: '2026-12-14T12:00:00.000Z',
    blocks: [],
    blockedBy: [],
    ...overrides,
  };
}

export function demoGraphIssues(): GraphIssueInput[] {
  return [
    graphIssue('DEMO-1', {
      summary: 'Finalise the API contract',
      priorityName: 'Highest',
      updatedAt: '2026-11-26T12:00:00.000Z', // 19 days idle at NOW
      blocks: [
        { key: 'DEMO-2', done: false },
        { key: 'DEMO-3', done: false },
      ],
    }),
    graphIssue('DEMO-2', {
      blocks: [{ key: 'DEMO-4', done: false }],
      blockedBy: [{ key: 'DEMO-1', done: false }],
    }),
    graphIssue('DEMO-3', {
      blocks: [{ key: 'DEMO-10', done: false }],
      blockedBy: [{ key: 'DEMO-1', done: false }],
    }),
    graphIssue('DEMO-4', {
      blocks: [{ key: 'DEMO-5', done: false }],
      blockedBy: [{ key: 'DEMO-2', done: false }],
    }),
    graphIssue('DEMO-5', { blockedBy: [{ key: 'DEMO-4', done: false }] }),
    graphIssue('DEMO-6', {
      blocks: [{ key: 'DEMO-7', done: false }],
      blockedBy: [{ key: 'DEMO-7', done: false }],
    }),
    graphIssue('DEMO-7', {
      blocks: [{ key: 'DEMO-6', done: false }],
      blockedBy: [{ key: 'DEMO-6', done: false }],
    }),
    graphIssue('DEMO-8', {
      blockedBy: [
        { key: 'DEMO-99', done: false },
        { key: 'DEMO-100', done: true },
      ],
    }),
    graphIssue('DEMO-9', { blocks: [{ key: 'DEMO-98', done: false }] }),
    graphIssue('DEMO-10', { blockedBy: [{ key: 'DEMO-3', done: false }] }),
  ];
}

function linkedIssue(key: string, done: boolean) {
  return {
    key,
    fields: { status: { statusCategory: { key: done ? 'done' : 'indeterminate' } } },
  };
}

export function rawIssue(key: string, input: GraphIssueInput): RawJiraIssue {
  const issuelinks: RawIssueLink[] = [
    ...input.blocks.map((ref) => ({
      type: { name: 'Blocks' },
      outwardIssue: linkedIssue(ref.key, ref.done),
    })),
    ...input.blockedBy.map((ref) => ({
      type: { name: 'Blocks' },
      inwardIssue: linkedIssue(ref.key, ref.done),
    })),
  ];
  return {
    key,
    fields: {
      summary: input.summary,
      status: { name: input.statusName, statusCategory: { key: 'indeterminate' } },
      priority: input.priorityName ? { name: input.priorityName } : null,
      assignee: input.assigneeName ? { displayName: input.assigneeName } : null,
      updated: input.updatedAt,
      issuelinks,
    },
  };
}

export function demoRawIssues(): RawJiraIssue[] {
  return demoGraphIssues().map((input) => rawIssue(input.key, input));
}

/** In-memory JiraAdapter: canned search pages, recorded property writes. */
export class FakeJira implements JiraAdapter {
  pages: RawJiraIssue[][] = [];
  visibleKeys = new Set<string>();
  propertyWrites: { issueKey: string; property: TangleProperty }[] = [];
  failingPropertyKeys = new Set<string>();
  searchCalls = 0;

  async getIssue(issueKey: string): Promise<RawJiraIssue> {
    const found = this.pages.flat().find((issue) => issue.key === issueKey);
    if (!found || !this.visibleKeys.has(issueKey)) {
      throw new Error(`FakeJira: getIssue(${issueKey}) failed with HTTP 404`);
    }
    return found;
  }

  async searchOpenIssues(_projectKey: string, pageToken?: string): Promise<SearchPage> {
    this.searchCalls += 1;
    const index = pageToken ? Number.parseInt(pageToken, 10) : 0;
    const issues = this.pages[index] ?? [];
    const isLast = index >= this.pages.length - 1;
    return {
      issues,
      isLast,
      ...(isLast ? {} : { nextPageToken: String(index + 1) }),
    };
  }

  async setTangleProperty(issueKey: string, property: TangleProperty): Promise<void> {
    if (this.failingPropertyKeys.has(issueKey)) {
      throw new Error(`FakeJira: setTangleProperty(${issueKey}) failed with HTTP 500`);
    }
    this.propertyWrites.push({ issueKey, property });
  }
}
