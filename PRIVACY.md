# Privacy — Tangle for Jira

Tangle runs entirely on Atlassian Forge. There is no external
backend, no third-party service, and no data egress.

**Data Tangle reads** (via the Jira REST API, scope
`read:jira-work`): issue summary, status, priority, assignee display
name, last-updated timestamp, and "Blocks" issue links — for open
issues in projects where Tangle is used.

**Data Tangle stores** (Forge KVS, scope `storage:app`): the computed
blocker-graph snapshot per project (issue keys, summaries, and the
computed risk / blast radius / chain depth numbers), per-project
settings (the stale threshold), and a roster of projects to rescan
nightly. Snapshots are replaced wholesale on every scan.

**Data Tangle writes to Jira** (scope `write:jira-work`): exactly one
thing — the `tangle` entity property on scanned issues, containing
`{risk, blast, depth}` so the numbers are searchable from JQL. Tangle
never edits issue fields, comments, or links.

**Model calls:** none. Tangle makes no LLM calls and sends no data to
any external service. The Rovo agent and MCP tools read the same stored
snapshots through read-only actions when a site has Rovo enabled;
they cannot modify anything.

**Retention:** uninstalling the app removes its stored data with the
installation, per Forge platform behaviour.
