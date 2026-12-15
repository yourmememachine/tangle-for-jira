/**
 * The scan pipeline: fetch a project's open issues, rebuild the
 * blocker graph, persist the snapshot, and refresh the `tangle`
 * entity properties that make risk searchable from JQL.
 *
 * Bounds that keep a scan inside Forge's invocation limits:
 * - interactive scans stop after {@link MAX_SCAN_PAGES} pages
 *   (100 issues each) and flag the snapshot `truncated`;
 * - entity properties are written only for issues whose numbers
 *   changed since the previous snapshot, capped per scan — the rest
 *   are picked up by the next scan, since they still differ.
 * A failed property write never fails the scan: the snapshot is the
 * source of truth, the property is a search convenience.
 */
import { analyzeProject } from '../lib/graph';
import { isValidProjectKey, parseIssue, type JiraAdapter } from '../lib/jira';
import type { GraphStore } from '../lib/store';
import type { ProjectAnalysis, TangleProperty } from '../lib/types';

export interface ScanDeps {
  jira: JiraAdapter;
  store: GraphStore;
  now?: () => Date;
}

export const MAX_SCAN_PAGES = 10;
export const SCHEDULED_MAX_SCAN_PAGES = 50;
export const MAX_PROPERTY_WRITES = 200;

export async function scanProject(
  deps: ScanDeps,
  projectKey: string,
  options?: { maxPages?: number },
): Promise<ProjectAnalysis> {
  const key = projectKey.toUpperCase();
  if (!isValidProjectKey(key)) {
    throw new Error(`Tangle: invalid project key "${projectKey}"`);
  }
  const now = deps.now ? deps.now() : new Date();
  await deps.store.markScanStarted(key, now.getTime());

  const maxPages = options?.maxPages ?? MAX_SCAN_PAGES;
  const rawIssues = [];
  let pageToken: string | undefined;
  let truncated = false;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await deps.jira.searchOpenIssues(key, pageToken);
    rawIssues.push(...result.issues);
    if (result.isLast || !result.nextPageToken) break;
    pageToken = result.nextPageToken;
    if (page === maxPages - 1) truncated = true;
  }

  const settings = await deps.store.getSettings(key);
  const previous = await deps.store.getSnapshot(key);
  const snapshot = analyzeProject(key, rawIssues.map(parseIssue), settings, now.toISOString(), truncated);
  await deps.store.saveSnapshot(snapshot);

  let writes = 0;
  for (const stats of Object.values(snapshot.issues)) {
    if (writes >= MAX_PROPERTY_WRITES) break;
    const property: TangleProperty = {
      risk: stats.risk,
      blast: stats.blastRadius,
      depth: stats.chainDepth,
    };
    const before = previous?.issues[stats.key];
    if (
      before &&
      before.risk === property.risk &&
      before.blastRadius === property.blast &&
      before.chainDepth === property.depth
    ) {
      continue;
    }
    try {
      await deps.jira.setTangleProperty(stats.key, property);
      writes += 1;
    } catch (error) {
      console.error(`Tangle: entity property write failed for ${stats.key}: ${String(error)}`);
    }
  }

  return snapshot;
}
