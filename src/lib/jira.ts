/**
 * Jira payload parsing and the {@link JiraAdapter} contract.
 *
 * Everything Jira-shaped lives here and in `forge-jira.ts`; the graph
 * engine consumes only the reduced {@link GraphIssueInput}. The link
 * semantics that matter: for the "Blocks" link type, an issue's
 * `outwardIssue` is work this issue blocks, and its `inwardIssue` is a
 * blocker of this issue. Linked-issue payloads carry the linked issue's
 * status, which is how a resolved blocker is recognised without a
 * second fetch: a Done issue blocks nothing.
 */
import type { GraphIssueInput, LinkRef, TangleProperty } from './types';

export interface RawLinkedIssue {
  key: string;
  fields?: {
    status?: { statusCategory?: { key?: string } };
  };
}

export interface RawIssueLink {
  /** The link's own id (present in real REST payloads; the seed
   * script's repair mode deletes links by this id). */
  id?: string;
  type?: { name?: string; inward?: string; outward?: string };
  outwardIssue?: RawLinkedIssue;
  inwardIssue?: RawLinkedIssue;
}

export interface RawJiraIssue {
  key: string;
  fields?: {
    summary?: string;
    status?: { name?: string; statusCategory?: { key?: string } };
    priority?: { name?: string } | null;
    assignee?: { displayName?: string } | null;
    updated?: string;
    issuelinks?: RawIssueLink[];
  };
}

export interface SearchPage {
  issues: RawJiraIssue[];
  nextPageToken?: string;
  isLast: boolean;
}

/** The fields every graph read requests — exactly what parsing consumes. */
export const GRAPH_FIELD_KEYS: readonly string[] = [
  'summary',
  'status',
  'priority',
  'assignee',
  'updated',
  'issuelinks',
];

function isBlocksLink(link: RawIssueLink): boolean {
  const name = (link.type?.name ?? '').toLowerCase();
  return name === 'blocks';
}

function toRef(linked: RawLinkedIssue): LinkRef {
  return {
    key: linked.key,
    done: linked.fields?.status?.statusCategory?.key === 'done',
  };
}

/** Reduce a raw Jira issue payload to the graph engine's input shape. */
export function parseIssue(raw: RawJiraIssue): GraphIssueInput {
  const blocks: LinkRef[] = [];
  const blockedBy: LinkRef[] = [];
  for (const link of raw.fields?.issuelinks ?? []) {
    if (!isBlocksLink(link)) continue;
    if (link.outwardIssue) blocks.push(toRef(link.outwardIssue));
    if (link.inwardIssue) blockedBy.push(toRef(link.inwardIssue));
  }
  return {
    key: raw.key,
    summary: raw.fields?.summary ?? '',
    statusName: raw.fields?.status?.name ?? 'Unknown',
    priorityName: raw.fields?.priority?.name ?? undefined,
    assigneeName: raw.fields?.assignee?.displayName ?? null,
    updatedAt: raw.fields?.updated ?? new Date(0).toISOString(),
    blocks,
    blockedBy,
  };
}

/** Project keys are the only user input ever composed into JQL. */
export function isValidProjectKey(projectKey: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]*$/.test(projectKey);
}

/** Extract the project key from an issue key (ABC-123 → ABC). */
export function projectKeyOf(issueKey: string): string | undefined {
  const match = /^([A-Za-z][A-Za-z0-9_]*)-\d+$/.exec(issueKey);
  return match?.[1]?.toUpperCase();
}

/**
 * The Jira boundary. Production binds it to `forge-jira.ts`
 * (requestJira); tests bind it to fakes. UI reads run through an
 * asUser adapter so panels never surface issues the viewer cannot see;
 * scans and triggers run asApp, where no user context exists.
 */
export interface JiraAdapter {
  getIssue(issueKey: string): Promise<RawJiraIssue>;
  /** One page of a project's open issues, newest page token last. */
  searchOpenIssues(projectKey: string, pageToken?: string): Promise<SearchPage>;
  /** The app's only Jira write: the `tangle` entity property. */
  setTangleProperty(issueKey: string, property: TangleProperty): Promise<void>;
}
