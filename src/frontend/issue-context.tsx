/**
 * Tangle issue panel (jira:issueContext, UI Kit).
 *
 * Shows this issue's place in the project's blocker graph: its risk
 * grade, who blocks it, what it holds up (directly and in total),
 * whether it sits in a circular block or on the critical chain, and
 * whether it has gone stale while others wait. Data comes from the
 * `getIssuePanel` resolver function, which serves the stored snapshot
 * after a visibility probe.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  useProductContext,
} from '@forge/react';
import type { IssuePanelPayload } from '../functions/resolver';
import { GRADE_LABELS } from '../lib/risk';
import type { RiskGrade } from '../lib/types';

const GRADE_APPEARANCE: Record<RiskGrade, 'removed' | 'inprogress' | 'new' | 'default'> = {
  critical: 'removed',
  high: 'inprogress',
  watch: 'new',
  low: 'default',
};

interface IssueContext {
  extension?: { issue?: { key?: string } };
}

function Panel() {
  const context = useProductContext() as unknown as IssueContext | undefined;
  const issueKey = context?.extension?.issue?.key;
  const [payload, setPayload] = useState<IssuePanelPayload | undefined>();
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!issueKey) return;
    try {
      const result = await invoke<IssuePanelPayload>('getIssuePanel', { issueKey });
      setPayload(result);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [issueKey]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!issueKey) {
    return (
      <SectionMessage title="Tangle" appearance="error">
        <Text>This panel could not determine which issue it is on.</Text>
      </SectionMessage>
    );
  }
  if (failed) {
    return (
      <SectionMessage title="Tangle" appearance="error">
        <Text>Tangle could not load the blocker graph just now. Try again in a moment.</Text>
      </SectionMessage>
    );
  }
  if (!payload) {
    return (
      <Box>
        <Spinner size="medium" />
      </Box>
    );
  }
  if (payload.status === 'not-found') {
    return (
      <SectionMessage title="Tangle" appearance="information">
        <Text>This issue is not visible to you in Jira, so Tangle shows nothing for it.</Text>
      </SectionMessage>
    );
  }
  if (payload.status === 'unscanned' || !payload.stats) {
    return (
      <Stack space="space.100">
        <Heading size="medium">Tangle</Heading>
        <Text>
          Project {payload.projectKey} has not been scanned yet. Open the project's Tangle
          Blocker Board and run the first scan — this panel then shows who blocks this issue
          and what it holds up.
        </Text>
      </Stack>
    );
  }

  const stats = payload.stats;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Heading size="medium">Blocker risk</Heading>
        <Lozenge appearance={GRADE_APPEARANCE[stats.grade]}>
          {`${GRADE_LABELS[stats.grade]} · ${stats.risk}`}
        </Lozenge>
        {stats.staleBlocker ? <Lozenge appearance="removed">Stale blocker</Lozenge> : null}
        {stats.inCycle ? <Lozenge appearance="removed">Circular block</Lozenge> : null}
      </Inline>

      {stats.blastRadius > 0 ? (
        <Text>
          This issue holds up <Strong>{stats.blastRadius}</Strong>{' '}
          {stats.blastRadius === 1 ? 'issue' : 'issues'} in total
          {stats.blockingOpen.length > 0
            ? ` (${stats.blockingOpen.length} directly: ${stats.blockingOpen.join(', ')})`
            : ''}
          .
        </Text>
      ) : (
        <Text>This issue is not holding up any open work.</Text>
      )}

      {stats.blockedByOpen.length > 0 ? (
        <Stack space="space.050">
          <Text>
            <Strong>Blocked by {stats.blockedByOpen.length}:</Strong>
          </Text>
          {stats.blockedByOpen.map((blockerKey) => (
            <Text key={blockerKey}>
              <Link href={`/browse/${blockerKey}`}>{blockerKey}</Link>
              {payload.blockerSummaries?.[blockerKey]
                ? ` — ${payload.blockerSummaries[blockerKey]}`
                : ''}
            </Text>
          ))}
          <Text>Chain depth: {stats.chainDepth} — every level must clear before this one.</Text>
        </Stack>
      ) : (
        <Text>Nothing open is blocking this issue.</Text>
      )}

      {stats.inCycle && payload.cyclePeers ? (
        <SectionMessage title="Circular block" appearance="warning">
          <Text>
            {payload.cyclePeers.join(' → ')} — these issues block each other in a circle and
            can never clear on their own. Someone has to break the loop deliberately.
          </Text>
        </SectionMessage>
      ) : null}

      {payload.onCriticalChain ? (
        <Text>
          This issue is on the project's <Strong>critical chain</Strong> — the longest blocker
          chain in {payload.projectKey}.
        </Text>
      ) : null}

      {stats.staleBlocker ? (
        <Text>
          Untouched for {stats.idleDays} days while other work waits on it.
        </Text>
      ) : null}

      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" onClick={() => void load()}>
          Refresh
        </Button>
        <Text>From the project scan at {payload.computedAt?.slice(0, 10) ?? '—'}.</Text>
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
