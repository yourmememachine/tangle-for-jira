/**
 * Production Jira adapter backed by `@forge/api`'s requestJira.
 * This is the ONLY module that performs Jira REST calls; everything
 * else consumes the {@link JiraAdapter} interface (see `jira.ts`).
 *
 * Two modes:
 * - `app` (asApp): scans, triggers and scheduled work, where no user
 *   context exists.
 * - `user` (asUser): UI-invoked single-issue reads, so the panel can
 *   never surface an issue the viewing user cannot see in Jira itself.
 *
 * Scopes: read:jira-work, write:jira-work (the entity property write
 * only), storage:app.
 */
import api, { route } from '@forge/api';
import {
  GRAPH_FIELD_KEYS,
  isValidProjectKey,
  type JiraAdapter,
  type RawJiraIssue,
  type SearchPage,
} from './jira';
import type { TangleProperty } from './types';

interface RestResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}

async function readJson<T>(response: RestResponse, what: string): Promise<T> {
  if (!response.ok) {
    // Raw REST bodies go to the invocation log only — they must never
    // reach the UI. The thrown message stays short and status-coded.
    const body = await response.text().catch(() => '');
    console.error(`Tangle: ${what} failed with HTTP ${response.status}: ${body.slice(0, 500)}`);
    throw new Error(`Tangle: ${what} failed with HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

async function assertOk(response: RestResponse, what: string): Promise<void> {
  if (response.ok) return;
  const body = await response.text().catch(() => '');
  console.error(`Tangle: ${what} failed with HTTP ${response.status}: ${body.slice(0, 500)}`);
  throw new Error(`Tangle: ${what} failed with HTTP ${response.status}`);
}

export class ForgeJiraAdapter implements JiraAdapter {
  constructor(private readonly mode: 'app' | 'user' = 'app') {}

  private requester() {
    return this.mode === 'user' ? api.asUser() : api.asApp();
  }

  async getIssue(issueKey: string): Promise<RawJiraIssue> {
    const query = new URLSearchParams({ fields: GRAPH_FIELD_KEYS.join(',') });
    const response = await this.requester().requestJira(
      route`/rest/api/3/issue/${issueKey}?${query}`,
      { headers: { Accept: 'application/json' } },
    );
    return readJson<RawJiraIssue>(response, `getIssue(${issueKey})`);
  }

  async searchOpenIssues(projectKey: string, pageToken?: string): Promise<SearchPage> {
    if (!isValidProjectKey(projectKey)) {
      throw new Error(`Tangle: invalid project key "${projectKey}"`);
    }
    const body: Record<string, unknown> = {
      jql: `project = ${projectKey.toUpperCase()} AND statusCategory != Done ORDER BY key ASC`,
      fields: [...GRAPH_FIELD_KEYS],
      maxResults: 100,
    };
    if (pageToken) body.nextPageToken = pageToken;
    const response = await this.requester().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const page = await readJson<{
      issues?: RawJiraIssue[];
      nextPageToken?: string;
      isLast?: boolean;
    }>(response, `searchOpenIssues(${projectKey})`);
    return {
      issues: page.issues ?? [],
      nextPageToken: page.nextPageToken,
      isLast: page.isLast ?? !page.nextPageToken,
    };
  }

  async setTangleProperty(issueKey: string, property: TangleProperty): Promise<void> {
    const response = await this.requester().requestJira(
      route`/rest/api/3/issue/${issueKey}/properties/tangle`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(property),
      },
    );
    await assertOk(response, `setTangleProperty(${issueKey})`);
  }
}
