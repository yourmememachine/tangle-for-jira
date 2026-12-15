/**
 * The four read-only actions behind Tangle Guide (the `rovo:agent`)
 * and the Tangle MCP tools (`rovo:mcp`). Both surfaces share these
 * functions, so an agent and an MCP client always get the same answer.
 *
 * Every answer comes from the stored graph snapshot — the actions
 * never estimate, extrapolate, or call an LLM. When no snapshot
 * exists, they say so plainly (`found: false`). The single-issue
 * action additionally probes visibility through the asUser adapter,
 * exactly like the issue panel: an issue the asker cannot see in Jira
 * is reported as not found. Project-level answers serve the stored
 * aggregates; they expose keys and numbers, never issue content
 * beyond summaries the board already shows.
 */
import { projectKeyOf, type JiraAdapter } from '../lib/jira';
import { GRADE_LABELS } from '../lib/risk';
import type { GraphStore } from '../lib/store';
import type { IssueStats } from '../lib/types';

export interface ActionDeps {
  store: GraphStore;
  jiraUser: JiraAdapter;
}

function blockerLine(stats: IssueStats): Record<string, unknown> {
  return {
    issueKey: stats.key,
    summary: stats.summary,
    risk: stats.risk,
    grade: GRADE_LABELS[stats.grade],
    blastRadius: stats.blastRadius,
    chainDepth: stats.chainDepth,
    idleDays: stats.idleDays,
    assignee: stats.assigneeName,
  };
}

export async function fetchIssueChain(
  deps: ActionDeps,
  payload: { issueKey: string },
): Promise<Record<string, unknown>> {
  const issueKey = payload.issueKey.toUpperCase();
  const projectKey = projectKeyOf(issueKey);
  if (!projectKey) return { found: false, issueKey, reason: 'Not a Jira issue key.' };

  try {
    await deps.jiraUser.getIssue(issueKey);
  } catch {
    return { found: false, issueKey, reason: 'Issue not found or not visible to you.' };
  }

  const snapshot = await deps.store.getSnapshot(projectKey);
  const stats = snapshot?.issues[issueKey];
  if (!snapshot || !stats) {
    return {
      found: false,
      issueKey,
      reason: `Tangle has not scanned project ${projectKey} yet. Open the project's Tangle Blocker Board to run the first scan.`,
    };
  }
  const cycle = snapshot.cycles.find((group) => group.keys.includes(issueKey));
  return {
    found: true,
    ...blockerLine(stats),
    status: stats.statusName,
    blockedBy: stats.blockedByOpen,
    holdsUpDirectly: stats.blockingOpen,
    inCycle: stats.inCycle,
    cyclePeers: cycle?.keys ?? [],
    onCriticalChain: snapshot.criticalChain.includes(issueKey),
    staleBlocker: stats.staleBlocker,
    scannedAt: snapshot.computedAt,
  };
}

export async function fetchTopBlockers(
  deps: ActionDeps,
  payload: { projectKey: string; limit?: number },
): Promise<Record<string, unknown>> {
  const projectKey = payload.projectKey.toUpperCase();
  const snapshot = await deps.store.getSnapshot(projectKey);
  if (!snapshot) {
    return {
      found: false,
      projectKey,
      reason: `Tangle has not scanned project ${projectKey} yet. Open the project's Tangle Blocker Board to run the first scan.`,
    };
  }
  const limit = Math.max(1, Math.min(25, Math.round(payload.limit ?? 5) || 5));
  return {
    found: true,
    projectKey,
    scannedAt: snapshot.computedAt,
    blockers: snapshot.topBlockers.slice(0, limit).map(blockerLine),
  };
}

export async function fetchCriticalChain(
  deps: ActionDeps,
  payload: { projectKey: string },
): Promise<Record<string, unknown>> {
  const projectKey = payload.projectKey.toUpperCase();
  const snapshot = await deps.store.getSnapshot(projectKey);
  if (!snapshot) {
    return {
      found: false,
      projectKey,
      reason: `Tangle has not scanned project ${projectKey} yet. Open the project's Tangle Blocker Board to run the first scan.`,
    };
  }
  return {
    found: true,
    projectKey,
    scannedAt: snapshot.computedAt,
    chainLength: snapshot.criticalChain.length,
    chain: snapshot.criticalChain.map((key) => {
      const stats = snapshot.issues[key];
      return stats
        ? { issueKey: key, summary: stats.summary, risk: stats.risk, grade: GRADE_LABELS[stats.grade] }
        : { issueKey: key };
    }),
  };
}

export async function fetchCycles(
  deps: ActionDeps,
  payload: { projectKey: string },
): Promise<Record<string, unknown>> {
  const projectKey = payload.projectKey.toUpperCase();
  const snapshot = await deps.store.getSnapshot(projectKey);
  if (!snapshot) {
    return {
      found: false,
      projectKey,
      reason: `Tangle has not scanned project ${projectKey} yet. Open the project's Tangle Blocker Board to run the first scan.`,
    };
  }
  return {
    found: true,
    projectKey,
    scannedAt: snapshot.computedAt,
    cycleCount: snapshot.cycles.length,
    cycles: snapshot.cycles.map((group) => ({
      issues: group.keys.map((key) => ({
        issueKey: key,
        summary: snapshot.issues[key]?.summary ?? '',
      })),
    })),
  };
}
