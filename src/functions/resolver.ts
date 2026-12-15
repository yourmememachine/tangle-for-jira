/**
 * UI resolver functions: the issue panel and the project board.
 *
 * Reads are served from the stored snapshot (computed by scans), so
 * the UI is instant and every surface tells the same story. The panel
 * additionally probes the issue through the asUser adapter: if the
 * viewing user cannot see the issue in Jira, the panel says so and
 * serves nothing.
 */
import { projectKeyOf, type JiraAdapter } from '../lib/jira';
import type { GraphStore } from '../lib/store';
import type { IssueStats, ProjectAnalysis, ProjectSettings } from '../lib/types';
import { scanProject, type ScanDeps } from './scan';

export interface ResolverDeps extends ScanDeps {
  /** asUser adapter for visibility-checked UI reads. */
  jiraUser: JiraAdapter;
}

export interface IssuePanelPayload {
  status: 'ok' | 'unscanned' | 'not-found';
  issueKey: string;
  projectKey?: string;
  stats?: IssueStats;
  /** Summaries for in-project blockers, when the snapshot knows them. */
  blockerSummaries?: Record<string, string>;
  /** The circular block this issue belongs to, if any. */
  cyclePeers?: string[];
  /** True when this issue is on the project's critical chain. */
  onCriticalChain?: boolean;
  /** ISO timestamp of the snapshot the numbers came from. */
  computedAt?: string;
}

export async function getIssuePanel(
  deps: ResolverDeps,
  payload: { issueKey: string },
): Promise<IssuePanelPayload> {
  const issueKey = payload.issueKey.toUpperCase();
  const projectKey = projectKeyOf(issueKey);
  if (!projectKey) return { status: 'not-found', issueKey };

  try {
    await deps.jiraUser.getIssue(issueKey);
  } catch {
    return { status: 'not-found', issueKey, projectKey };
  }

  const snapshot = await deps.store.getSnapshot(projectKey);
  const stats = snapshot?.issues[issueKey];
  if (!snapshot || !stats) {
    return { status: 'unscanned', issueKey, projectKey };
  }

  const blockerSummaries: Record<string, string> = {};
  for (const blockerKey of stats.blockedByOpen) {
    const blocker = snapshot.issues[blockerKey];
    if (blocker) blockerSummaries[blockerKey] = blocker.summary;
  }
  const cycle = snapshot.cycles.find((group) => group.keys.includes(issueKey));
  return {
    status: 'ok',
    issueKey,
    projectKey,
    stats,
    blockerSummaries,
    cyclePeers: cycle?.keys,
    onCriticalChain: snapshot.criticalChain.includes(issueKey),
    computedAt: snapshot.computedAt,
  };
}

export interface ProjectBoardPayload {
  status: 'ok' | 'empty';
  projectKey: string;
  settings: ProjectSettings;
  snapshot?: ProjectAnalysis;
}

export async function getProjectBoard(
  deps: ResolverDeps,
  payload: { projectKey: string },
): Promise<ProjectBoardPayload> {
  const projectKey = payload.projectKey.toUpperCase();
  // Opening the board registers the project for the nightly rescan.
  await deps.store.registerProject(projectKey);
  const [settings, snapshot] = await Promise.all([
    deps.store.getSettings(projectKey),
    deps.store.getSnapshot(projectKey),
  ]);
  if (!snapshot) return { status: 'empty', projectKey, settings };
  return { status: 'ok', projectKey, settings, snapshot };
}

export interface RescanPayload {
  status: 'ok';
  projectKey: string;
  computedAt: string;
  openIssueCount: number;
  truncated: boolean;
}

export async function rescanProject(
  deps: ResolverDeps,
  payload: { projectKey: string },
): Promise<RescanPayload> {
  const snapshot = await scanProject(deps, payload.projectKey);
  return {
    status: 'ok',
    projectKey: snapshot.projectKey,
    computedAt: snapshot.computedAt,
    openIssueCount: snapshot.openIssueCount,
    truncated: snapshot.truncated,
  };
}

export async function saveSettings(
  deps: ResolverDeps,
  payload: { projectKey: string; settings: ProjectSettings },
): Promise<{ status: 'ok'; settings: ProjectSettings }> {
  const projectKey = payload.projectKey.toUpperCase();
  const staleDays = Math.max(1, Math.min(90, Math.round(payload.settings.staleDays) || 7));
  const settings: ProjectSettings = { staleDays };
  await deps.store.saveSettings(projectKey, settings);
  // Staleness feeds the risk model, so a settings change rescans.
  await scanProject(deps, projectKey);
  return { status: 'ok', settings };
}
