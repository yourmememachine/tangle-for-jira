/**
 * The blocker risk model — pure and deterministic.
 *
 * Every point is accounted for in the README, so a judge (or a team)
 * can reproduce any score by hand from the issue's numbers:
 *
 *   blast radius   min(blast, 10) × 3.5        → up to 35
 *   chain depth    min(depth, 5) × 4           → up to 20
 *   staleness      min(idleDays/staleDays, 1) × 20, only when the
 *                  issue holds something up    → up to 20
 *   circular block in a cycle                  → 15
 *   priority       Highest 10 · High 7 · Medium 4 · Low 1 · else 2,
 *                  only when the issue is part of a chain (it holds
 *                  something up or something blocks it)
 *                                              → up to 10
 *   total                                      → 100 max
 *
 * Grades: Critical ≥ 70 · High ≥ 45 · Watch ≥ 20 · Low < 20.
 */
import type { RiskGrade } from './types';

export interface RiskInputs {
  blastRadius: number;
  chainDepth: number;
  inCycle: boolean;
  idleDays: number;
  staleDays: number;
  priorityName?: string;
  /** True when at least one open issue blocks this one. */
  isBlocked: boolean;
}

const PRIORITY_POINTS: Record<string, number> = {
  highest: 10,
  high: 7,
  medium: 4,
  low: 1,
  lowest: 0,
};

export function riskScore(inputs: RiskInputs): number {
  const blastPoints = Math.min(inputs.blastRadius, 10) * 3.5;
  const depthPoints = Math.min(inputs.chainDepth, 5) * 4;

  const holdsUpWork = inputs.blastRadius > 0;
  const stalePoints = holdsUpWork
    ? Math.min(inputs.idleDays / Math.max(inputs.staleDays, 1), 1) * 20
    : 0;

  const cyclePoints = inputs.inCycle ? 15 : 0;

  const partOfChain = holdsUpWork || inputs.isBlocked || inputs.chainDepth > 0;
  const priorityPoints = partOfChain
    ? (PRIORITY_POINTS[(inputs.priorityName ?? '').toLowerCase()] ?? 2)
    : 0;

  const total = blastPoints + depthPoints + stalePoints + cyclePoints + priorityPoints;
  return Math.max(0, Math.min(100, Math.round(total)));
}

export function riskGrade(score: number): RiskGrade {
  if (score >= 70) return 'critical';
  if (score >= 45) return 'high';
  if (score >= 20) return 'watch';
  return 'low';
}

export const GRADE_LABELS: Record<RiskGrade, string> = {
  critical: 'Critical',
  high: 'High',
  watch: 'Watch',
  low: 'Low',
};
