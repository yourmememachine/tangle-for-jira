#!/usr/bin/env node
/**
 * Seed the Tangle demo data on a Jira Cloud site (README "Demo data"
 * table, reproduced exactly). Idempotent-ish: if project DEMO already
 * has issues, it reports them and stops before creating duplicates.
 *
 * `--repair-links` mode: on a site seeded while the link direction
 * was inverted, delete every Blocks link touching the demo set and
 * recreate the README links the right way round (issues untouched).
 *
 * Auth: Jira REST basic auth from env — JIRA_EMAIL + JIRA_API_TOKEN,
 * site from JIRA_BASE_URL (e.g. https://readyset-dev.atlassian.net).
 * In CI these come from the ATLASSIAN_EMAIL / ATLASSIAN_API_TOKEN
 * repo secrets; the token is never printed.
 */
const base = process.env.JIRA_BASE_URL;
const email = process.env.JIRA_EMAIL;
const token = process.env.JIRA_API_TOKEN;
if (!base || !email || !token) {
  console.error('JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN are required');
  process.exit(1);
}
const auth = 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');

async function api(path, options = {}) {
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

let leadAccountId = null;
async function getLeadAccountId() {
  if (leadAccountId) return leadAccountId;
  const me = await api('/rest/api/3/myself');
  if (me.status !== 200 || !me.body.accountId) {
    console.error('could not resolve own accountId for project lead:', me.status);
    process.exit(1);
  }
  leadAccountId = me.body.accountId;
  return leadAccountId;
}

async function ensureProject(key, name) {
  const existing = await api(`/rest/api/3/project/${key}`);
  if (existing.status === 200) {
    console.log(`project ${key} already exists`);
    return existing.body;
  }
  const created = await api('/rest/api/3/project', {
    method: 'POST',
    body: JSON.stringify({
      key,
      name,
      projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-scrum-template',
      description: 'Seeded demo data for the Tangle for Jira demo.',
      assigneeType: 'UNASSIGNED',
      leadAccountId: await getLeadAccountId(),
    }),
  });
  if (created.status !== 201) {
    console.error(`creating project ${key} failed: HTTP ${created.status}`, JSON.stringify(created.body).slice(0, 400));
    process.exit(1);
  }
  console.log(`project ${key} created (id ${created.body.id})`);
  return created.body;
}

async function projectIssueCount(key) {
  // The current /search/jql endpoint returns no total; a 1-row page is
  // enough for the has-any test this is used for.
  const res = await api(`/rest/api/3/search/jql?jql=${encodeURIComponent(`project = ${key}`)}&maxResults=1&fields=summary`);
  if (res.status !== 200) return -1;
  return res.body.issues ? res.body.issues.length : -1;
}

async function createIssue(projectKey, summary, priority) {
  const res = await api('/rest/api/3/issue', {
    method: 'POST',
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary,
        issuetype: { name: 'Task' },
        priority: { name: priority },
      },
    }),
  });
  if (res.status !== 201) {
    console.error(`creating "${summary}" failed: HTTP ${res.status}`, JSON.stringify(res.body).slice(0, 400));
    process.exit(1);
  }
  console.log(`created ${res.body.key} — ${summary}`);
  return res.body.key;
}

async function link(blocksKey, blockedKey) {
  // Jira semantics, verified live: POST /rest/api/3/issueLink
  // { type: Blocks, outwardIssue: X, inwardIssue: Y } results in
  // "Y blocks X" (X's page shows "is blocked by Y") — the INWARD
  // issue is the blocker. So the blocker goes in inwardIssue and
  // the issue it blocks in outwardIssue. (An earlier version of
  // this helper had the two swapped, which seeded every link
  // backwards; --repair-links below fixes a site seeded that way.)
  const res = await api('/rest/api/3/issueLink', {
    method: 'POST',
    body: JSON.stringify({
      type: { name: 'Blocks' },
      outwardIssue: { key: blockedKey },
      inwardIssue: { key: blocksKey },
    }),
  });
  if (res.status !== 201) {
    console.error(`link ${blocksKey} -> ${blockedKey} failed: HTTP ${res.status}`, JSON.stringify(res.body).slice(0, 300));
    process.exit(1);
  }
  console.log(`link: ${blocksKey} blocks ${blockedKey}`);
}

const demoIssues = [
  ['Finalise the API contract', 'Highest'],
  ['Build the billing service', 'Medium'],
  ['Write integration tests', 'Medium'],
  ['Wire up checkout', 'Medium'],
  ['Launch pricing page', 'Medium'],
  ['Approve the data schema', 'Medium'],
  ['Migrate the database', 'Medium'],
  ['Set up staging', 'Medium'],
  ['Provision load-test env', 'Medium'],
  ['Tidy the backlog', 'Medium'],
];

async function main() {
  await ensureProject('DEMO', 'Tangle Demo');
  const count = await projectIssueCount('DEMO');
  if (count > 0) {
    console.log(`project DEMO already has ${count} issues — not seeding duplicates.`);
    return;
  }
  const keys = [];
  for (const [summary, priority] of demoIssues) {
    keys.push(await createIssue('DEMO', summary, priority));
  }
  const [d1, d2, d3, d4, , d6, d7, d8, d9, d10] = keys;
  // External issue for the two cross-project links.
  await ensureProject('EXT', 'External Project');
  let extKey;
  if ((await projectIssueCount('EXT')) > 0) {
    const res = await api(`/rest/api/3/search/jql?jql=${encodeURIComponent('project = EXT ORDER BY created ASC')}&maxResults=1&fields=summary`);
    extKey = res.body.issues[0].key;
    console.log(`using existing external issue ${extKey}`);
  } else {
    extKey = await createIssue('EXT', 'External dependency', 'Medium');
  }
  await link(d1, d2);
  await link(d1, d3);
  await link(d2, d4);
  await link(d3, d10);
  await link(keys[3], keys[4]); // DEMO-4 blocks DEMO-5
  await link(d6, d7);
  await link(d7, d6); // the circle
  await link(extKey, d8); // DEMO-8 blocked by an outside issue
  await link(d9, extKey); // DEMO-9 blocks an outside issue
  console.log('seed complete');
}

/** The README table's links, as [blocker, blocked] pairs over the
 * resolved demo keys (d1…d10 in creation order, plus the EXT issue). */
function demoLinkPairs([d1, d2, d3, d4, d5, d6, d7, d8, d9, d10], extKey) {
  return [
    [d1, d2],
    [d1, d3],
    [d2, d4],
    [d3, d10],
    [d4, d5],
    [d6, d7],
    [d7, d6], // the circle
    [extKey, d8], // DEMO-8 blocked by an outside issue
    [d9, extKey], // DEMO-9 blocks an outside issue
  ];
}

async function searchProjectKeys(projectKey) {
  const jql = `project = ${projectKey} ORDER BY created ASC`;
  const res = await api(
    `/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=100&fields=summary`,
  );
  if (res.status !== 200 || !res.body.issues) {
    console.error(`searching project ${projectKey} failed: HTTP ${res.status}`);
    process.exit(1);
  }
  return res.body.issues.map((issue) => issue.key);
}

/**
 * Repair mode (`--repair-links`): for sites seeded while link() had
 * the direction swapped. Deletes every Blocks link touching the
 * demo issue set (DEMO + EXT), then recreates the README table's
 * links in the correct direction. Issues, projects and summaries
 * are NOT touched — only links. Afterwards, rescan the projects in
 * Tangle (Blocker Board → Rescan project) to refresh the scores.
 */
async function repairLinks() {
  const demoKeys = await searchProjectKeys('DEMO');
  const extKeys = await searchProjectKeys('EXT');
  if (demoKeys.length < 10 || extKeys.length < 1) {
    console.error(
      `expected at least 10 DEMO issues and 1 EXT issue, found ${demoKeys.length} DEMO / ${extKeys.length} EXT — not repairing.`,
    );
    process.exit(1);
  }
  const demoSet = new Set([...demoKeys, ...extKeys]);

  // Collect every Blocks link id touching the demo set. The same
  // link appears on both endpoints' payloads, so dedupe by id.
  const linkIds = new Map();
  for (const key of demoSet) {
    const res = await api(`/rest/api/3/issue/${key}?fields=issuelinks`);
    if (res.status !== 200) {
      console.error(`fetching ${key} failed: HTTP ${res.status}`);
      process.exit(1);
    }
    for (const entry of res.body.fields?.issuelinks ?? []) {
      if ((entry.type?.name ?? '').toLowerCase() !== 'blocks' || !entry.id) continue;
      const other = entry.outwardIssue?.key ?? entry.inwardIssue?.key;
      linkIds.set(entry.id, `${key} <-> ${other ?? '?'}`);
    }
  }
  console.log(`found ${linkIds.size} Blocks links touching the demo set`);
  for (const [id, label] of linkIds) {
    const res = await api(`/rest/api/3/issueLink/${id}`, { method: 'DELETE' });
    if (res.status !== 204) {
      console.error(`deleting link ${id} (${label}) failed: HTTP ${res.status}`, JSON.stringify(res.body).slice(0, 300));
      process.exit(1);
    }
    console.log(`deleted link ${id} (${label})`);
  }

  for (const [blocker, blocked] of demoLinkPairs(demoKeys, extKeys[0])) {
    await link(blocker, blocked);
  }
  console.log('repair complete — now rescan DEMO in Tangle (Blocker Board → Rescan project) to refresh scores.');
}

const run = process.argv.includes('--repair-links') ? repairLinks : main;
run().catch((err) => {
  console.error('seed failed:', err);
  process.exit(1);
});
