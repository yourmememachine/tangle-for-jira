/**
 * Tangle Blocker Board (jira:projectPage, UI Kit).
 *
 * The project-wide view Jira does not have: how blocked the project
 * is, the blockers ranked by risk, the critical chain, the circular
 * blocks, and the stale blockers — all from the stored snapshot the
 * scan pipeline computes. Rescan and the stale-days setting live here
 * too.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import type { ProjectBoardPayload, RescanPayload } from '../functions/resolver';
import { GRADE_LABELS } from '../lib/risk';
import type { IssueStats, RiskGrade } from '../lib/types';

const GRADE_APPEARANCE: Record<RiskGrade, 'removed' | 'inprogress' | 'new' | 'default'> = {
  critical: 'removed',
  high: 'inprogress',
  watch: 'new',
  low: 'default',
};

interface ProjectContext {
  extension?: { project?: { key?: string } };
}

function blockerRows(issues: IssueStats[]) {
  return issues.map((stats) => ({
    key: stats.key,
    cells: [
      {
        key: 'issue',
        content: (
          <Link href={`/browse/${stats.key}`}>
            {stats.key} — {stats.summary}
          </Link>
        ),
      },
      {
        key: 'risk',
        content: (
          <Lozenge appearance={GRADE_APPEARANCE[stats.grade]}>
            {`${GRADE_LABELS[stats.grade]} · ${stats.risk}`}
          </Lozenge>
        ),
      },
      { key: 'blast', content: String(stats.blastRadius) },
      { key: 'depth', content: String(stats.chainDepth) },
      { key: 'idle', content: `${stats.idleDays}d` },
      { key: 'assignee', content: stats.assigneeName ?? 'Unassigned' },
    ],
  }));
}

const BLOCKER_HEAD = {
  cells: [
    { key: 'issue', content: 'Issue' },
    { key: 'risk', content: 'Risk' },
    { key: 'blast', content: 'Holds up' },
    { key: 'depth', content: 'Chain depth' },
    { key: 'idle', content: 'Idle' },
    { key: 'assignee', content: 'Assignee' },
  ],
};

function Board() {
  const context = useProductContext() as unknown as ProjectContext | undefined;
  const projectKey = context?.extension?.project?.key;
  const [payload, setPayload] = useState<ProjectBoardPayload | undefined>();
  const [failed, setFailed] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [staleDaysInput, setStaleDaysInput] = useState('');

  const load = useCallback(async () => {
    if (!projectKey) return;
    try {
      const result = await invoke<ProjectBoardPayload>('getProjectBoard', { projectKey });
      setPayload(result);
      setStaleDaysInput(String(result.settings.staleDays));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [projectKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const rescan = useCallback(async () => {
    if (!projectKey || scanning) return;
    setScanning(true);
    try {
      await invoke<RescanPayload>('rescanProject', { projectKey });
      await load();
    } catch {
      setFailed(true);
    } finally {
      setScanning(false);
    }
  }, [projectKey, scanning, load]);

  const saveSettings = useCallback(async () => {
    if (!projectKey) return;
    const staleDays = Number.parseInt(staleDaysInput, 10);
    if (Number.isNaN(staleDays)) return;
    try {
      await invoke('saveSettings', { projectKey, settings: { staleDays } });
      await load();
    } catch {
      setFailed(true);
    }
  }, [projectKey, staleDaysInput, load]);

  if (!projectKey) {
    return (
      <SectionMessage title="Tangle" appearance="error">
        <Text>This page could not determine which project it is on.</Text>
      </SectionMessage>
    );
  }
  if (failed) {
    return (
      <SectionMessage title="Tangle" appearance="error">
        <Text>Tangle could not load the Blocker Board just now. Try again in a moment.</Text>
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

  const snapshot = payload.snapshot;
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Heading size="large">Tangle — Blocker Board</Heading>
        <Button appearance="primary" onClick={() => void rescan()} isDisabled={scanning}>
          {scanning ? 'Scanning…' : 'Rescan project'}
        </Button>
      </Inline>

      {!snapshot ? (
        <SectionMessage title="No scan yet" appearance="information">
          <Text>
            Tangle has not scanned {projectKey} yet. Run the first scan to build the blocker
            graph from this project's "Blocks" issue links — it takes a few seconds.
          </Text>
        </SectionMessage>
      ) : (
        <Stack space="space.200">
          <Inline space="space.200">
            <Text>
              <Strong>{snapshot.openIssueCount}</Strong> open issues
            </Text>
            <Text>
              <Strong>{snapshot.blockedIssueCount}</Strong> blocked
            </Text>
            <Text>
              <Strong>{snapshot.rootBlockerCount}</Strong> root blockers
            </Text>
            <Text>
              <Strong>{snapshot.cycles.length}</Strong> circular{' '}
              {snapshot.cycles.length === 1 ? 'block' : 'blocks'}
            </Text>
            <Text>Scanned {snapshot.computedAt.slice(0, 10)}</Text>
          </Inline>
          {snapshot.truncated ? (
            <SectionMessage title="Large project" appearance="warning">
              <Text>
                This scan hit its size cap, so the graph may be partial. The nightly rescan
                covers the full project.
              </Text>
            </SectionMessage>
          ) : null}

          <Stack space="space.100">
            <Heading size="medium">Top blockers — unblock in this order</Heading>
            {snapshot.topBlockers.length > 0 ? (
              <DynamicTable head={BLOCKER_HEAD} rows={blockerRows(snapshot.topBlockers)} />
            ) : (
              <Text>No open issue is holding up other work. Nothing is tangled.</Text>
            )}
          </Stack>

          {snapshot.criticalChain.length > 1 ? (
            <Stack space="space.050">
              <Heading size="medium">Critical chain</Heading>
              <Text>
                The longest blocker chain in the project — every link must clear, in order,
                before the last one can start:
              </Text>
              <Text>{snapshot.criticalChain.join(' → ')}</Text>
            </Stack>
          ) : null}

          {snapshot.cycles.length > 0 ? (
            <Stack space="space.050">
              <Heading size="medium">Circular blocks</Heading>
              <Text>These issues block each other in a circle. They can never clear on their own:</Text>
              {snapshot.cycles.map((group) => (
                <Text key={group.keys.join('-')}>{group.keys.join(' → ')}</Text>
              ))}
            </Stack>
          ) : null}

          {snapshot.staleBlockers.length > 0 ? (
            <Stack space="space.100">
              <Heading size="medium">Stale blockers</Heading>
              <Text>
                Untouched for at least {payload.settings.staleDays} days while other work
                waits on them:
              </Text>
              <DynamicTable head={BLOCKER_HEAD} rows={blockerRows(snapshot.staleBlockers)} />
            </Stack>
          ) : null}
        </Stack>
      )}

      <Stack space="space.100">
        <Heading size="medium">Settings</Heading>
        <Text>
          A blocker counts as stale after this many days without an update (1–90). Saving
          rescans the project with the new threshold.
        </Text>
        <Inline space="space.100" alignBlock="center">
          <Box>
            <Label labelFor="tangle-stale-days">Stale after (days)</Label>
            <Textfield
              id="tangle-stale-days"
              type="number"
              value={staleDaysInput}
              onChange={(event) => setStaleDaysInput(event.target.value)}
            />
          </Box>
          <Button onClick={() => void saveSettings()}>Save settings</Button>
        </Inline>
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Board />
  </React.StrictMode>,
);
