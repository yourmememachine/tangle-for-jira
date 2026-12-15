/**
 * Shared types for Tangle's blocker graph.
 *
 * The graph engine (`graph.ts`) and the risk model (`risk.ts`) are pure:
 * they consume {@link GraphIssueInput} values parsed from Jira payloads
 * (see `jira.ts`) and produce {@link ProjectAnalysis} snapshots that the
 * store persists and every surface (panel, board, actions, MCP tools)
 * reads. Nothing in this file performs I/O.
 */

/** One issue link endpoint, as parsed from a Jira issue payload. */
export interface LinkRef {
  /** Issue key of the linked issue. */
  key: string;
  /**
   * True when the linked issue is resolved (status category Done).
   * A resolved issue blocks nothing, so done refs never become edges.
   */
  done: boolean;
}

/** One open issue, reduced to exactly what the graph engine needs. */
export interface GraphIssueInput {
  key: string;
  summary: string;
  /** Jira status name, e.g. "In Progress". */
  statusName: string;
  /** Priority name, e.g. "Highest"; undefined when unset. */
  priorityName?: string;
  /** Display name of the assignee; null when unassigned. */
  assigneeName?: string | null;
  /** ISO timestamp of the last update. */
  updatedAt: string;
  /** Issues this issue blocks (outward "Blocks" links). */
  blocks: LinkRef[];
  /** Issues blocking this issue (inward "Blocks" links). */
  blockedBy: LinkRef[];
}

/** Per-project knobs that shape the analysis. */
export interface ProjectSettings {
  /**
   * A blocker untouched for at least this many days counts as stale.
   * Default 7.
   */
  staleDays: number;
}

export const DEFAULT_SETTINGS: ProjectSettings = { staleDays: 7 };

export type RiskGrade = 'critical' | 'high' | 'watch' | 'low';

/** Computed analysis for one issue inside a project snapshot. */
export interface IssueStats {
  key: string;
  summary: string;
  statusName: string;
  priorityName?: string;
  assigneeName?: string | null;
  updatedAt: string;
  /** Whole days since the issue was last updated, at scan time. */
  idleDays: number;
  /** Open issues blocking this one, directly (keys, sorted). */
  blockedByOpen: string[];
  /** Open issues this one blocks, directly, inside the scanned set. */
  blockingOpen: string[];
  /**
   * How many issues this one holds up in total — direct and transitive
   * dependents inside the scanned set, plus linked dependents outside
   * it (counted, but not traversed). Cycle-safe.
   */
  blastRadius: number;
  /**
   * Longest chain of blockers standing in front of this issue
   * (0 = nothing blocks it). Computed on the cycle-condensed graph.
   */
  chainDepth: number;
  /** True when this issue sits in a circular block. */
  inCycle: boolean;
  /**
   * True when this issue holds up at least one open issue and has been
   * untouched for at least the project's stale threshold.
   */
  staleBlocker: boolean;
  /** Deterministic blocker risk, 0–100 (see risk.ts). */
  risk: number;
  grade: RiskGrade;
}

/** A group of issues blocking each other in a circle. */
export interface CycleGroup {
  /** Issue keys in the group, sorted. */
  keys: string[];
}

/** The full computed snapshot for one project. */
export interface ProjectAnalysis {
  projectKey: string;
  /** ISO timestamp of the scan that produced this snapshot. */
  computedAt: string;
  /** True when the scan hit its page cap and the graph may be partial. */
  truncated: boolean;
  /** Number of open issues in the snapshot. */
  openIssueCount: number;
  /** Issues with at least one open blocker. */
  blockedIssueCount: number;
  /** Issues that hold up something and are blocked by nothing. */
  rootBlockerCount: number;
  /** Per-issue stats, keyed by issue key. */
  issues: Record<string, IssueStats>;
  /**
   * Highest-risk blockers (blast radius > 0), worst first, capped at 25.
   */
  topBlockers: IssueStats[];
  /** Blockers past the stale threshold, biggest blast radius first. */
  staleBlockers: IssueStats[];
  /**
   * The longest blocker chain in the project, as issue keys in order
   * (blocker first, the work waiting at the end last). Empty when the
   * project has no live "Blocks" links.
   */
  criticalChain: string[];
  /** Circular block groups (each with 2+ issues, or a self-block). */
  cycles: CycleGroup[];
}

/** The subset of stats written to the issue's `tangle` entity property. */
export interface TangleProperty {
  risk: number;
  blast: number;
  depth: number;
}
