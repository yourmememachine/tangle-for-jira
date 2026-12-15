import { describe, expect, it } from 'vitest';
import { riskGrade, riskScore, type RiskInputs } from '../src/lib/risk';

const base: RiskInputs = {
  blastRadius: 0,
  chainDepth: 0,
  inCycle: false,
  idleDays: 0,
  staleDays: 7,
  priorityName: 'Medium',
  isBlocked: false,
};

describe('riskScore', () => {
  it('scores an unlinked, unblocked issue at zero', () => {
    expect(riskScore(base)).toBe(0);
  });

  it('caps at 100 when every component maxes out', () => {
    expect(
      riskScore({
        blastRadius: 12,
        chainDepth: 8,
        inCycle: true,
        idleDays: 30,
        staleDays: 7,
        priorityName: 'Highest',
        isBlocked: true,
      }),
    ).toBe(100);
  });

  it('weights blast radius at 3.5 points per held-up issue, capped at 10', () => {
    expect(riskScore({ ...base, blastRadius: 4 })).toBe(14 + 4); // + Medium priority, in a chain
    expect(riskScore({ ...base, blastRadius: 40 })).toBe(35 + 4);
  });

  it('weights chain depth at 4 points per level, capped at 5', () => {
    expect(riskScore({ ...base, chainDepth: 3, isBlocked: true })).toBe(12 + 4);
    expect(riskScore({ ...base, chainDepth: 9, isBlocked: true })).toBe(20 + 4);
  });

  it('applies staleness only when the issue holds something up', () => {
    expect(riskScore({ ...base, idleDays: 30 })).toBe(0);
    expect(riskScore({ ...base, blastRadius: 1, idleDays: 7 })).toBe(28);
  });

  it('scales staleness linearly up to the threshold', () => {
    // Half the threshold → half the 20 points.
    const score = riskScore({ ...base, blastRadius: 1, idleDays: 3.5, staleDays: 7 });
    expect(score).toBe(Math.round(3.5 + 10 + 4));
  });

  it('adds 15 for a circular block', () => {
    expect(riskScore({ ...base, inCycle: true, isBlocked: true })).toBe(15 + 4);
  });

  it('maps priority names to points, defaulting unknown names to 2', () => {
    const inChain = { ...base, blastRadius: 1 };
    expect(riskScore({ ...inChain, priorityName: 'Highest' })).toBe(4 + 10);
    expect(riskScore({ ...inChain, priorityName: 'High' })).toBe(4 + 7);
    expect(riskScore({ ...inChain, priorityName: 'Lowest' })).toBe(4 + 0);
    expect(riskScore({ ...inChain, priorityName: 'Blocker' })).toBe(4 + 2);
    expect(riskScore({ ...inChain, priorityName: undefined })).toBe(4 + 2);
  });
});

describe('riskGrade', () => {
  it('places scores on the published boundaries', () => {
    expect(riskGrade(100)).toBe('critical');
    expect(riskGrade(70)).toBe('critical');
    expect(riskGrade(69)).toBe('high');
    expect(riskGrade(45)).toBe('high');
    expect(riskGrade(44)).toBe('watch');
    expect(riskGrade(20)).toBe('watch');
    expect(riskGrade(19)).toBe('low');
    expect(riskGrade(0)).toBe('low');
  });
});
