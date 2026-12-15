# Tangle for Jira

**Jira shows you links. Tangle shows you the blockage.**

Tangle builds your project's full blocker graph from Jira's "Blocks"
issue links and answers the questions standup never can: which single
issue is quietly holding up eleven others, what the real critical
chain is, which blockers form a circle that can never clear on its
own, and which blocker has sat untouched for weeks while its
dependents stall.

For every open issue, Tangle computes:

- **Blast radius** — how many issues it holds up in total, directly
  and transitively (cycle-safe).
- **Chain depth** — the longest chain of blockers standing in front
  of it.
- **Circular blocks** — groups of issues blocking each other in a
  loop, found with strongly-connected-component analysis.
- **Staleness** — blockers untouched for N days (per-project setting,
  default 7) while other work waits.
- **Blocker risk (0–100)** — a transparent, deterministic score that
  ranks what to unblock first.

## Where it lives

| Surface | What you get |
|---|---|
| **Issue panel** | This issue's risk grade, who blocks it, what it holds up, circular-block and critical-chain flags |
| **Project Blocker Board** | Project stats, top blockers ranked by risk, the critical chain, circular blocks, stale blockers, rescan + settings |
| **JQL** | Every scan writes `{risk, blast, depth}` to the issue's `tangle` entity property — search `tangleRisk >= 70`, build filters and dashboard gadgets on it |
| **Tangle Guide (Rovo agent)** | Ask "What should we unblock first in project ABC?" — answered from the same stored graph |
| **MCP tools** | The same four read-only actions exposed via `rovo:mcp` for custom agents in Rovo Studio and third-party MCP clients |

Scores stay fresh on their own: issue events rescan the project
(debounced), and a nightly rescan covers every project whose board
has been opened.

## The risk formula

Deterministic — no black box, no model calls. Anyone can reproduce a score by
hand:

| Component | Points |
|---|---|
| Blast radius | 3.5 per held-up issue, capped at 10 issues → up to 35 |
| Chain depth | 4 per level, capped at 5 → up to 20 |
| Staleness | Idle days vs the project threshold, scaled → up to 20 (only when the issue holds something up) |
| Circular block | In a cycle → 15 |
| Priority | Highest 10 · High 7 · Medium 4 · Low 1 · other 2 (only when the issue is part of a chain) |

Grades: **Critical ≥ 70 · High ≥ 45 · Watch ≥ 20 · Low < 20**.
A resolved issue never counts as a blocker — Done blocks nothing.

## For judges — setup (≈3 minutes)

1. Install Tangle from the installation link in the submission.
2. Open any software project and choose **Tangle — Blocker Board**
   from the project navigation.
3. Click **Rescan project**. The board fills in: stats, top blockers,
   critical chain, circular blocks, stale blockers.
4. Open any issue — the **Tangle** panel on the right shows its place
   in the graph.
5. Optional, on a Rovo-enabled site: ask **Tangle Guide** "What is
   blocking this project?", or add Tangle's tools to a Rovo Studio
   agent via the Tangle MCP server.

### Demo data (reproduces the video exactly)

Create a project `DEMO` and these issues, then link them with
**Blocks** links as shown (issue → issue it blocks):

| Issue | Summary | Priority | Link |
|---|---|---|---|
| DEMO-1 | Finalise the API contract | Highest | blocks DEMO-2, DEMO-3 |
| DEMO-2 | Build the billing service | Medium | blocks DEMO-4 |
| DEMO-3 | Write integration tests | Medium | blocks DEMO-10 |
| DEMO-4 | Wire up checkout | Medium | blocks DEMO-5 |
| DEMO-5 | Launch pricing page | Medium | — |
| DEMO-6 | Approve the data schema | Medium | blocks DEMO-7 |
| DEMO-7 | Migrate the database | Medium | blocks DEMO-6 (a circle) |
| DEMO-8 | Set up staging | Medium | blocked by any open issue outside the project |
| DEMO-9 | Provision load-test env | Medium | blocks any open issue outside the project |
| DEMO-10 | Tidy the backlog | Medium | — |

Leave DEMO-1 untouched after creating it — its age is what makes it
the stale, top-ranked blocker. On a fresh seed it scores **risk 28
(grade Watch, blast radius 5, idle 0d)**; once it has sat idle past
the 7-day stale threshold the staleness component takes it to
**risk 48, grade High** — same graph, older data.
Expected board: critical chain **DEMO-1 → DEMO-2 → DEMO-4 → DEMO-5**,
one circular block (**DEMO-6 ↔ DEMO-7**), 8 of 10 issues blocked.

## Privacy & architecture

All data stays on Atlassian. Tangle stores only its computed
snapshots and settings in Forge KVS, reads Jira through the standard
REST API (`read:jira-work`), and its single write is the `tangle`
entity property on issues (`write:jira-work`). There is no external
backend, no data egress, and **no LLM usage anywhere** — the graph
engine is deterministic TypeScript, so the app costs nothing to run
and every number it shows can be verified by hand. See `PRIVACY.md`.

## Development

```bash
npm install
npm test              # vitest unit suite (graph engine, risk, scan, actions)
npm run typecheck     # tsc --noEmit
npm run lint:manifest # static manifest assertions
forge lint            # real manifest schema validation (Forge CLI)
forge deploy          # after `forge register` assigns the app id
```

Layout: pure engine in `src/lib/` (`graph.ts`, `risk.ts`),
dependency-injected handlers in `src/functions/`, UI Kit frontends in
`src/frontend/`, wiring in `src/index.ts`. Design notes live in
`../DESIGN.md`.
