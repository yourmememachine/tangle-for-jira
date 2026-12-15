/**
 * Issue-event handler: an issue being created, updated, or deleted
 * can change the whole project's blocker graph (a link added here is
 * a chain extended there), so the project's graph is rescanned.
 *
 * Two guards keep this cheap and loop-free:
 * - the manifest trigger carries `ignoreSelf`, so the scan's own
 *   entity-property writes never re-trigger the handler;
 * - rescans are debounced per project: an event arriving within
 *   {@link DEBOUNCE_MS} of the last scan start is dropped. A burst of
 *   edits collapses into at most one scan per window, and the nightly
 *   rescan reconciles anything the window skipped.
 */
import { projectKeyOf } from '../lib/jira';
import { scanProject, type ScanDeps } from './scan';

export interface JiraIssueEvent {
  eventType?: string;
  issue?: {
    key?: string;
    fields?: { project?: { key?: string } };
  };
}

export const DEBOUNCE_MS = 120_000;

export async function handleIssueEvent(
  deps: ScanDeps,
  event: JiraIssueEvent,
  nowMs: number = Date.now(),
): Promise<void> {
  const issueKey = event.issue?.key;
  const projectKey =
    event.issue?.fields?.project?.key?.toUpperCase() ??
    (issueKey ? projectKeyOf(issueKey) : undefined);
  if (!projectKey) return;

  const last = await deps.store.lastScanStartedAt(projectKey);
  if (last !== undefined && nowMs - last < DEBOUNCE_MS) return;

  await scanProject(deps, projectKey, {});
}
