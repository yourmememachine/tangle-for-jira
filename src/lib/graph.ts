/**
 * The blocker graph engine — pure, deterministic, no I/O.
 *
 * Input: the open issues of one project, reduced to {@link
 * GraphIssueInput} (see `jira.ts` for payload parsing). Output: a
 * {@link ProjectAnalysis} snapshot — per-issue stats plus project
 * aggregates — that every Tangle surface reads.
 *
 * Method:
 *  1. Live edges. An edge A → B ("A blocks B") exists only when the
 *     blocker is unresolved — a Done issue blocks nothing. Edges come
 *     from both directions of the Jira payload and are deduplicated.
 *     Links pointing outside the scanned set are counted as external
 *     dependents (they are real held-up work) but never traversed,
 *     because their own links are unknown.
 *  2. Cycles. Tarjan's algorithm finds strongly connected components;
 *     a component with more than one issue — or a single issue that
 *     blocks itself — is a circular block. The graph is then condensed
 *     to a DAG of components, which makes every later computation
 *     cycle-safe.
 *  3. Chain depth. The longest blocker chain in front of each issue is
 *     the longest path ending at its component in the condensed DAG.
 *     The project's critical chain is the longest such path overall.
 *  4. Blast radius. The number of issues held up in total is the size
 *     of the reachable set in the condensed DAG (component sizes
 *     summed, so diamonds are not double-counted), plus the external
 *     dependents hanging off every reached issue.
 *
 * All orderings are fully deterministic (ties break on issue key), so
 * the same project always produces the same snapshot.
 */
import { riskGrade, riskScore } from './risk';
import type {
  CycleGroup,
  GraphIssueInput,
  IssueStats,
  ProjectAnalysis,
  ProjectSettings,
} from './types';

const MS_PER_DAY = 86_400_000;

/** Whole days from `fromIso` to `toIso`, never negative. */
export function wholeDaysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.max(0, Math.floor((to - from) / MS_PER_DAY));
}

function sortedKeys(set: Iterable<string>): string[] {
  return [...set].sort((a, b) => a.localeCompare(b));
}

export function analyzeProject(
  projectKey: string,
  issues: readonly GraphIssueInput[],
  settings: ProjectSettings,
  nowIso: string,
  truncated = false,
): ProjectAnalysis {
  const nodes = new Map<string, GraphIssueInput>();
  for (const issue of issues) nodes.set(issue.key, issue);
  const keys = sortedKeys(nodes.keys());

  // --- Step 1: live edges + external dependents ---------------------
  const dependents = new Map<string, Set<string>>(); // blocker -> blocked (in-set)
  const externalDependents = new Map<string, Set<string>>(); // blocker -> held-up keys outside the set
  const selfBlocked = new Set<string>();
  for (const key of keys) {
    dependents.set(key, new Set());
    externalDependents.set(key, new Set());
  }
  const addEdge = (blocker: string, blocked: string) => {
    if (blocker === blocked) {
      selfBlocked.add(blocker);
      return;
    }
    dependents.get(blocker)?.add(blocked);
  };
  for (const issue of issues) {
    for (const ref of issue.blocks) {
      if (ref.done) continue;
      if (nodes.has(ref.key)) addEdge(issue.key, ref.key);
      else externalDependents.get(issue.key)?.add(ref.key);
    }
    for (const ref of issue.blockedBy) {
      if (ref.done) continue;
      if (nodes.has(ref.key)) addEdge(ref.key, issue.key);
      // External blockers are not dependents of anything in-set; they
      // show up in this issue's blockedByOpen list (below) only.
    }
  }

  // --- Step 2: strongly connected components (Tarjan) ---------------
  const indexOf = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let nextIndex = 0;

  const strongConnect = (v: string) => {
    indexOf.set(v, nextIndex);
    lowlink.set(v, nextIndex);
    nextIndex += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of sortedKeys(dependents.get(v) ?? [])) {
      if (!indexOf.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indexOf.get(w)!));
      }
    }
    if (lowlink.get(v) === indexOf.get(v)) {
      const component: string[] = [];
      for (;;) {
        const w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      components.push(component.sort((a, b) => a.localeCompare(b)));
    }
  };
  for (const key of keys) {
    if (!indexOf.has(key)) strongConnect(key);
  }

  const compOf = new Map<string, number>();
  components.forEach((members, compId) => {
    for (const key of members) compOf.set(key, compId);
  });
  const inCycle = new Set<string>();
  const cycles: CycleGroup[] = [];
  for (const members of components) {
    if (members.length > 1 || (members.length === 1 && selfBlocked.has(members[0]!))) {
      for (const key of members) inCycle.add(key);
      cycles.push({ keys: members });
    }
  }
  cycles.sort((a, b) => a.keys[0]!.localeCompare(b.keys[0]!));

  // --- Condensed DAG -------------------------------------------------
  const compSuccessors = new Map<number, Set<number>>();
  const compPredecessors = new Map<number, Set<number>>();
  components.forEach((_, compId) => {
    compSuccessors.set(compId, new Set());
    compPredecessors.set(compId, new Set());
  });
  for (const [blocker, blockedSet] of dependents) {
    const from = compOf.get(blocker)!;
    for (const blocked of blockedSet) {
      const to = compOf.get(blocked)!;
      if (from !== to) {
        compSuccessors.get(from)!.add(to);
        compPredecessors.get(to)!.add(from);
      }
    }
  }

  // --- Step 3: chain depth + critical chain (longest paths in DAG) --
  const compDepth = new Map<number, number>();
  const compBestPred = new Map<number, number | undefined>();
  const compOrder = components
    .map((members, compId) => ({ compId, firstKey: members[0]! }))
    .sort((a, b) => a.firstKey.localeCompare(b.firstKey))
    .map((entry) => entry.compId);
  // Topological order via Kahn on the deterministic comp order.
  const indegree = new Map<number, number>();
  components.forEach((_, compId) => indegree.set(compId, compPredecessors.get(compId)!.size));
  const topo: number[] = [];
  const ready = compOrder.filter((compId) => indegree.get(compId) === 0);
  while (ready.length > 0) {
    const compId = ready.shift()!;
    topo.push(compId);
    for (const succ of sortedCompIds(compSuccessors.get(compId)!, components)) {
      indegree.set(succ, indegree.get(succ)! - 1);
      if (indegree.get(succ) === 0) ready.push(succ);
    }
  }
  for (const compId of topo) {
    let depth = 0;
    let bestPred: number | undefined;
    for (const pred of sortedCompIds(compPredecessors.get(compId)!, components)) {
      const candidate = compDepth.get(pred)! + 1;
      if (candidate > depth) {
        depth = candidate;
        bestPred = pred;
      }
    }
    compDepth.set(compId, depth);
    compBestPred.set(compId, bestPred);
  }
  // Critical chain: the deepest component's path, expanded to keys.
  let deepestComp: number | undefined;
  let deepestDepth = -1;
  for (const compId of compOrder) {
    const depth = compDepth.get(compId) ?? 0;
    if (depth > deepestDepth) {
      deepestDepth = depth;
      deepestComp = compId;
    }
  }
  const criticalChain: string[] = [];
  if (deepestComp !== undefined && deepestDepth > 0) {
    const compPath: number[] = [];
    let cursor: number | undefined = deepestComp;
    while (cursor !== undefined) {
      compPath.unshift(cursor);
      cursor = compBestPred.get(cursor);
    }
    for (const compId of compPath) criticalChain.push(...components[compId]!);
  }

  // --- Step 4: blast radius (reachable sets on the condensed DAG) ---
  const compBlast = new Map<number, Set<number>>(); // comp -> reachable comps
  for (const compId of [...topo].reverse()) {
    const reached = new Set<number>();
    for (const succ of compSuccessors.get(compId)!) {
      reached.add(succ);
      for (const beyond of compBlast.get(succ)!) reached.add(beyond);
    }
    compBlast.set(compId, reached);
  }
  const blastRadiusOf = (key: string): number => {
    const ownComp = compOf.get(key)!;
    const reached = compBlast.get(ownComp)!;
    let total = 0;
    const visited = new Set<string>([key]);
    // Fellow members of a circular block are held up by this issue
    // too — condensation removes the intra-cycle edges, so they are
    // added back explicitly.
    for (const member of components[ownComp]!) visited.add(member);
    total += components[ownComp]!.length - 1;
    for (const compId of reached) {
      total += components[compId]!.length;
      for (const member of components[compId]!) visited.add(member);
    }
    // External dependents hang off every visited issue, self included.
    for (const member of visited) total += externalDependents.get(member)?.size ?? 0;
    return total;
  };

  // --- Per-issue stats ------------------------------------------------
  const stats: Record<string, IssueStats> = {};
  for (const issue of issues) {
    const blockedByOpen = sortedKeys(
      new Set(issue.blockedBy.filter((ref) => !ref.done).map((ref) => ref.key)),
    );
    const blockingOpen = sortedKeys(
      new Set(issue.blocks.filter((ref) => !ref.done).map((ref) => ref.key)),
    );
    const blastRadius = blastRadiusOf(issue.key);
    const chainDepth = compDepth.get(compOf.get(issue.key)!) ?? 0;
    const idleDays = wholeDaysBetween(issue.updatedAt, nowIso);
    const staleBlocker = blastRadius > 0 && idleDays >= settings.staleDays;
    const risk = riskScore({
      blastRadius,
      chainDepth,
      inCycle: inCycle.has(issue.key),
      idleDays,
      staleDays: settings.staleDays,
      priorityName: issue.priorityName,
      isBlocked: blockedByOpen.length > 0,
    });
    stats[issue.key] = {
      key: issue.key,
      summary: issue.summary,
      statusName: issue.statusName,
      priorityName: issue.priorityName,
      assigneeName: issue.assigneeName ?? null,
      updatedAt: issue.updatedAt,
      idleDays,
      blockedByOpen,
      blockingOpen,
      blastRadius,
      chainDepth,
      inCycle: inCycle.has(issue.key),
      staleBlocker,
      risk,
      grade: riskGrade(risk),
    };
  }

  const all = Object.values(stats);
  const byRisk = (a: IssueStats, b: IssueStats) =>
    b.risk - a.risk || b.blastRadius - a.blastRadius || a.key.localeCompare(b.key);
  const topBlockers = all
    .filter((entry) => entry.blastRadius > 0)
    .sort(byRisk)
    .slice(0, 25);
  const staleBlockers = all
    .filter((entry) => entry.staleBlocker)
    .sort(
      (a, b) =>
        b.blastRadius - a.blastRadius || b.idleDays - a.idleDays || a.key.localeCompare(b.key),
    )
    .slice(0, 25);

  return {
    projectKey,
    computedAt: nowIso,
    truncated,
    openIssueCount: issues.length,
    blockedIssueCount: all.filter((entry) => entry.blockedByOpen.length > 0).length,
    rootBlockerCount: all.filter(
      (entry) => entry.blastRadius > 0 && entry.blockedByOpen.length === 0,
    ).length,
    issues: stats,
    topBlockers,
    staleBlockers,
    criticalChain,
    cycles,
  };
}

function sortedCompIds(ids: Iterable<number>, components: string[][]): number[] {
  return [...ids].sort((a, b) => components[a]![0]!.localeCompare(components[b]![0]!));
}
