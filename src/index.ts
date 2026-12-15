/**
 * Forge function entry points (manifest handlers: index.handler,
 * index.eventHandler, index.scheduledHandler, and the four action
 * handlers).
 *
 * This file only wires production adapters to the dependency-injected
 * handlers in `src/functions/` — all logic lives there and in
 * `src/lib/`, where it is unit-tested with fakes.
 *
 * Adapter modes: UI resolver functions and the actions read through
 * an asUser adapter for visibility-checked single-issue reads; scans,
 * triggers and the scheduled rescan run asApp, where no user context
 * exists.
 */
import Resolver from '@forge/resolver';
import { ForgeJiraAdapter } from './lib/forge-jira';
import { ForgeKV } from './lib/forge-store';
import { GraphStore } from './lib/store';
import type { ProjectSettings } from './lib/types';
import {
  fetchCriticalChain,
  fetchCycles,
  fetchIssueChain,
  fetchTopBlockers,
  type ActionDeps,
} from './functions/actions';
import { handleIssueEvent, type JiraIssueEvent } from './functions/events';
import { handleScheduledRescan } from './functions/rescan';
import {
  getIssuePanel,
  getProjectBoard,
  rescanProject,
  saveSettings,
  type ResolverDeps,
} from './functions/resolver';
import type { ScanDeps } from './functions/scan';

const store = new GraphStore(new ForgeKV());

const uiDeps: ResolverDeps = {
  jira: new ForgeJiraAdapter('app'),
  jiraUser: new ForgeJiraAdapter('user'),
  store,
};

const backgroundDeps: ScanDeps = {
  jira: new ForgeJiraAdapter('app'),
  store,
};

const actionDeps: ActionDeps = {
  jiraUser: new ForgeJiraAdapter('user'),
  store,
};

const resolver = new Resolver();

resolver.define(
  'getIssuePanel',
  async (request: { payload: { issueKey: string } }) => getIssuePanel(uiDeps, request.payload),
);

resolver.define(
  'getProjectBoard',
  async (request: { payload: { projectKey: string } }) =>
    getProjectBoard(uiDeps, request.payload),
);

resolver.define(
  'rescanProject',
  async (request: { payload: { projectKey: string } }) => rescanProject(uiDeps, request.payload),
);

resolver.define(
  'saveSettings',
  async (request: { payload: { projectKey: string; settings: ProjectSettings } }) =>
    saveSettings(uiDeps, request.payload),
);

export const handler = resolver.getDefinitions();

export async function fetchIssueChainAction(payload: { issueKey: string }) {
  return fetchIssueChain(actionDeps, payload);
}

export async function fetchTopBlockersAction(payload: { projectKey: string; limit?: number }) {
  return fetchTopBlockers(actionDeps, payload);
}

export async function fetchCriticalChainAction(payload: { projectKey: string }) {
  return fetchCriticalChain(actionDeps, payload);
}

export async function fetchCyclesAction(payload: { projectKey: string }) {
  return fetchCycles(actionDeps, payload);
}

/** Trigger entry point: issue created/updated/deleted events. */
export async function eventHandler(event: JiraIssueEvent): Promise<void> {
  await handleIssueEvent(backgroundDeps, event);
}

/** Scheduled entry point: nightly rescan of every known project. */
export async function scheduledHandler(): Promise<void> {
  await handleScheduledRescan(backgroundDeps);
}
