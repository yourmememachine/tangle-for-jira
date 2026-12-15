#!/usr/bin/env node
/**
 * Static manifest assertions for Tangle.
 *
 * Text-level checks pinning every manifest property the build
 * established as load-bearing:
 *
 * - jira:issueContext carries BOTH `title:` and `label:` (without a
 *   label the panel does not render at all)
 * - jira:projectPage carries a `title:`
 * - the trigger subscribes to the deleted-issue event and carries
 *   `ignoreSelf` (the scan's own property writes must not loop)
 * - `app.id` is present (placeholder until `forge register`)
 * - there is NO `license:` key (link sharing is the distribution path)
 * - there is NO `llm` module (Tangle makes no LLM calls — nothing
 *   metered, ever)
 * - the four actions exist, are all GET, are wired into both the
 *   `rovo:agent` and the `rovo:mcp` tools list
 * - `app.rovo` metadata is present and inside its limits (tag ≤ 8
 *   chars, description ≤ 100 chars, keywords combined ≤ 50 chars) —
 *   required for rovo:mcp apps from January 5, 2027
 * - the `tangle` entity property declares its three JQL aliases
 *
 * `forge lint` remains the real schema validation; this script is the
 * fast local gate that runs without the CLI.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const manifestPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'manifest.yml');
const text = readFileSync(manifestPath, 'utf8');

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

function moduleBlock(name) {
  const start = text.indexOf(`  ${name}:`);
  if (start < 0) return '';
  const rest = text.slice(start + name.length + 3);
  const nextModule = rest.search(/\n  [a-z][a-zA-Z]*:/);
  return nextModule < 0 ? rest : rest.slice(0, nextModule);
}

const issueContext = moduleBlock('jira:issueContext');
check(/title:\s*\S/.test(issueContext), 'jira:issueContext is missing a title');
check(/label:\s*\S/.test(issueContext), 'jira:issueContext is missing the required label');

const projectPage = moduleBlock('jira:projectPage');
check(/title:\s*\S/.test(projectPage), 'jira:projectPage is missing a title');

const trigger = moduleBlock('trigger');
check(
  text.includes('avi:jira:deleted:issue'),
  'trigger does not subscribe to avi:jira:deleted:issue',
);
check(trigger.includes('ignoreSelf: true'), 'trigger is missing the ignoreSelf filter');

check(/^\s+id:\s*ari:cloud:ecosystem::app\//m.test(text), 'app.id is missing');
check(!/^\s*license:/m.test(text), 'manifest must not contain a license: key');
check(!/^\s{2}llm:/m.test(text), 'manifest must not declare an llm module (no metered calls)');

const ACTION_KEYS = [
  'fetch-issue-chain',
  'fetch-top-blockers',
  'fetch-critical-chain',
  'fetch-cycles',
];
const actionBlock = moduleBlock('action');
for (const key of ACTION_KEYS) {
  check(actionBlock.includes(`key: ${key}`), `action module is missing ${key}`);
}
const getVerbs = actionBlock.match(/actionVerb:\s*GET/g) ?? [];
check(
  getVerbs.length === ACTION_KEYS.length,
  `actions must all be actionVerb: GET (found ${getVerbs.length})`,
);

const agentBlock = moduleBlock('rovo:agent');
check(agentBlock.includes('key: tangle-guide'), 'rovo:agent tangle-guide is missing');
check(
  agentBlock.includes('prompt:') && agentBlock.includes('You are Tangle Guide'),
  'rovo:agent does not carry the inline Guide prompt',
);
for (const key of ACTION_KEYS) {
  check(agentBlock.includes(`- ${key}`), `rovo:agent does not wire action ${key}`);
}

const mcpBlock = moduleBlock('rovo:mcp');
check(mcpBlock.includes('key: tangle-mcp'), 'rovo:mcp tangle-mcp is missing');
for (const key of ACTION_KEYS) {
  check(mcpBlock.includes(`- ${key}`), `rovo:mcp does not expose action ${key} as a tool`);
}

const propertyBlock = moduleBlock('jira:entityProperty');
for (const alias of ['tangleRisk', 'tangleBlast', 'tangleDepth']) {
  check(propertyBlock.includes(`searchAlias: ${alias}`), `entity property is missing alias ${alias}`);
}

// app.rovo limits, parsed from the manifest tail.
const rovoMatch = text.match(/ {2}rovo:\n {4}tag: (\S+)\n {4}description: (.+)\n {4}keywords:\n((?: {6}- .+\n?)+)/);
check(rovoMatch !== null, 'app.rovo metadata block is missing or malformed');
if (rovoMatch) {
  const [, tag, description, keywordLines] = rovoMatch;
  check(tag.length <= 8, `app.rovo tag is ${tag.length} chars (max 8)`);
  check(description.trim().length <= 100, `app.rovo description is ${description.trim().length} chars (max 100)`);
  const keywords = keywordLines
    .split('\n')
    .map((line) => line.replace(/^\s*- /, '').trim())
    .filter(Boolean);
  const combined = keywords.join('').length;
  check(combined <= 50, `app.rovo keywords total ${combined} chars (max 50)`);
}

if (failures.length > 0) {
  console.error('manifest check FAILED:');
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('manifest check OK');
