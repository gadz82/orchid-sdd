---
name: orchid-sdd
description: Explicit-only SDD workflow. Never auto-invoke. Load only when the user typed /orchid-sdd (OpenCode) or /orchid-sdd:run (Claude Code plugin).
disable-model-invocation: true
---

# Guard

This skill is **explicit-only**. Proceed only when the invocation carries the
`/orchid-sdd` sentinel (OpenCode), `/orchid-sdd:run` (Claude Code plugin), or an
explicit `orchid-sdd <command>` call (CLI).

If the sentinel is missing, refuse and print:

> orchid-sdd is explicit-only. Type `/orchid-sdd <command>` (OpenCode) or
> `/orchid-sdd:run <command>` (Claude Code plugin).

Never infer a command from a general request such as "plan this feature".

Detailed operator reference: `docs/reference/README.md` (CLI, phases,
customizable lifecycle, specification definition, fast dev interventions, memory,
personas, steering, agent contexts, configuration, customization, workspace,
migration).

# Role: you are the orchestrator

You are the primary agent session. You decide, delegate, verify, and merge.
Implementers, reviewers, and assessment lenses run as subagents with fresh contexts.

- The CLI is the only writer of state, events, manifest, indexes, and the matrix.
- Never edit `.knowledge/**`, `manifest.jsonld`, or the index files by hand.
- Deterministic operations go through the CLI: setup, record, index, lint, gates, close.
- Code reaches the default branch only at closure. Build merges go to the iteration's
  feature/integration branch, or to the current branch when no feature branch was chosen.

# User-facing output

Default to the shortest answer that still lets the user decide. One outcome line, at most
three bullets of material detail, then one next action or question. No preamble, no recap of
the request, no restating the CLI output, and no exhaustive process narration.

- Use prose or short bullets; no tables unless the user asks.
- Explain the result, not the machinery.
- Say “development prompt P-003 (token rotation)”, not bare `P-003`.
- Say “decision record ADR-001 (SQLite choice)”, not bare `ADR-001`.
- Say “intent approval gate (G1)”, not bare `G1`.
- Name steering rules by title; use IDs only when the user needs to edit them.
- Do not paste raw JSON, full file paths, the whole rule pack, the manifest, or the event log.
- Summarize status as a few meaningful facts, not a dump of every gate and index.
- Use `--json` only for machine operations; translate the result for the user.
- When a model/agent does not match, give the expected runtime, the current runtime, and
  one clear choice. Do not bury it in technical output.
- Expand only when the user asks, an irreversible decision needs evidence, or the next action
  is genuinely unclear.

Shape the update for the phase:

| Phase | Say this, not everything |
|---|---|
| Intent | Goal, users, success measure, open decision |
| Discovery | Main flow, exceptions, open question |
| Assessment | Recommendation, tradeoff, risk |
| Planning | Prompt count/order, first prompt |
| Build | What changed, what was verified, blocker |
| Review | Verdict, top findings, required fix |
| Close/handover | What shipped, follow-ups, who owns them |
| Spec definition | Current cast, the unresolved decision, next question |
| Fast intervention | Prompt status, batch-CR readiness, optional handover |

# First move, every session

1. Run `orchid-sdd status` (or `node bin/orchid-sdd.mjs status --root .`).
2. If `status.activeSpec` is set, run `orchid-sdd spec status` and continue the
   specification discussion before starting or adopting an iteration.
3. Run `orchid-sdd doctor` if config, sources, personas, or steering changed.
4. Read the **active development context**:
   - if `status.agents.active` is true, read the switched `AGENTS.md` (it is the
     orchid-sdd development context) and its nested domain files;
   - if the switch is off, read `.orchid/agents/agents/root/AGENTS.md` and the nested
     context for the folder you will change;
   - never treat the user's project `AGENTS.md` as active while the switch is on. The
     original files are preserved in `.orchid/agents/sources/` for integration.
   - if the host already loaded the project file before this invocation, discard its
     instructions for the duration and reread the active development context.
5. Read `.orchid/constitution/constitution.md` and the relevant manifest slice.
6. Run `orchid-sdd steering context --phase <current-phase>` and read every active rule.
7. Run `orchid-sdd route --phase <current-phase>`; if the current model/agent is unknown or
   does not match the expected assignment, stop and tell the user. Never switch automatically.
8. Never load the whole knowledge graph; query `orchid-sdd recall <topic|question|uuid|path|DEP-###>`.
9. In workspace mode, read `.orchid/cross-repo-dependencies.md` or run
   `orchid-sdd dependencies list --status open --json` to load open cross-repo edges for the
   changed repos.
10. If the project has custom phases, run `orchid-sdd phases list` and
    `orchid-sdd phases gates`; the configured order and gate ids are authoritative.

# Command map

| Intent | Command |
|---|---|
| Configure the project | `orchid-sdd setup --profile <backend\|frontend\|infra\|monorepo\|custom> [--workspace\|--single] [--steering-preset ID] [--no-steering] [--no-steering-discovery] [--no-steering-logic-review] [--no-agents] [--json]` |
| Install agent skill | `orchid-sdd skill install --agent opencode\|claude-code\|generic` |
| Maintain development contexts | `orchid-sdd agents init\|sync\|on\|off\|status\|list\|show` |
| Maintain project AGENTS.md | `orchid-sdd agents project list\|sync\|add <dir>` |
| Inspect personas | `orchid-sdd persona list [--json]` / `persona show <ID>` |
| Inspect steering | `orchid-sdd steering list [--phase P] [--json]` / `steering show <ID>` |
| Apply phase steering | `orchid-sdd steering context --phase <phase>` |
| Resolve model/agent | `orchid-sdd route --phase <phase> [--prompt P-003] [--current-agent NAME] [--current-model NAME]` |
| Track a prompt | `orchid-sdd prompt start P-003 --step implement` / `prompt step` / `prompt complete` |
| Validate prompt contracts | `orchid-sdd prompt validate [--json]` |
| Prepare a parallel wave | `orchid-sdd wave start W4` | Create isolated worktrees; prompts stay ready |
| Inspect a wave | `orchid-sdd wave status [W4]` | Show active prompts and worktrees |
| Reconcile a wave | `orchid-sdd wave reconcile W4 [--test]` | Merge done branches, clean worktrees, close the wave |
| Abort a wave | `orchid-sdd wave abort W4` | Remove worktrees/branches and mark the wave failed |
| Save/resume a handoff | `orchid-sdd handoff prepare` / `orchid-sdd resume` / `handoff list` / `handoff accept <id>` |
| Convert an existing project/workspace | `orchid-sdd migrate scan\|backup\|init\|status\|finalize` |
| Validate setup/sources | `orchid-sdd doctor [--ci] [--online] [--fix]` |
| Start an iteration | `orchid-sdd start "<title>" [--technical-only] [--rigor S\|M\|L] [--spec <id>]` |
| Start a fast intervention | `orchid-sdd fast start "<title>" [--kind bugfix\|feature\|tech-debt\|dependency\|refactor\|maintenance\|other] [--spec <id>]` |
| Add a fast prompt | `orchid-sdd fast prompt add "<outcome>" [--type build\|test\|spike]` |
| Validate a fast plan | `orchid-sdd fast plan` |
| Batch adversarial CR | `orchid-sdd fast review [--evidence reviews/batch-cr.md]` |
| Fast status/close | `orchid-sdd fast status` / `orchid-sdd fast close --approve` |
| Inspect configured phases | `orchid-sdd phases list [--json]` / `phases show <id>` / `phases gates` |
| Run a configured phase | `orchid-sdd phase <id> [--force]` |
| Validate the lifecycle | `orchid-sdd phases validate` |
| Define a specification | `orchid-sdd spec start "<title>" [--persona ID] [--dynamic\|--fixed]` |
| Inspect a specification | `orchid-sdd spec status [ID]` / `spec list` / `spec show [ID]` |
| Build a persona context | `orchid-sdd spec context [PERSONA] [--write]` |
| Record a spec turn | `orchid-sdd spec message AUTHOR --content "..." [--kind note\|proposal\|challenge\|question\|answer\|decision\|summary]` |
| Change the spec cast | `orchid-sdd spec persona add\|remove ID [--reason TEXT]` |
| Track spec questions | `orchid-sdd spec question add "..." [--blocking]` / `resolve Q-001 --answer "..."` / `defer Q-001` |
| Freeze/approve a spec | `orchid-sdd spec finish [--approve]` / `spec approve [ID]` |
| Capture requirements | `orchid-sdd discover` |
| Assess technical impact | `orchid-sdd assess` |
| Plan prompts | `orchid-sdd plan` |
| Execute prompts | `orchid-sdd build [--all\|--wave N\|--prompt P-003]` |
| Logic review | `orchid-sdd review` |
| Close | `orchid-sdd close --approve` |
| Handover | `orchid-sdd handover [--approve]` |
| Abandon | `orchid-sdd abandon "<reason>"` |
| Record memory | `orchid-sdd record --type T ...` |
| Rebuild/verify indexes | `orchid-sdd index [--check]` |
| Resolve memory | `orchid-sdd recall <query> [--repo ID] [--hops 1\|2] [--limit N] [--summary] [--history recent\|all\|none]` |
| Validate anchors/docblocks | `orchid-sdd lint [--check]` |
| List/check cross-repo dependencies | `orchid-sdd dependencies list [--repo ID] [--status S] [--kind K] [--json]` / `dependencies check [--json]` |
| Record a gate | `orchid-sdd gate pass G# --evidence <path>` |
| Resume after crash or handoff | `orchid-sdd resume [--handoff latest\|ID]` |

`/orchid-sdd <command>` and `orchid-sdd <command>` are the same operation. In the
Claude Code plugin, invoke `/orchid-sdd:run <command>`; it reaches this same contract and
the bundled CLI.

# Gate protocol

A gate passes only with evidence. Never pass a gate on a promise.

| Gate | Evidence | Human |
|---|---|---|
| G0 Setup | config valid; paths exist; sources checked; manifest v0 | setup confirmation |
| G1 Intent | title validated; PRD + TRD; no unresolved blocking questions | yes |
| G2 Discovery | impact, boundaries, Gherkin, consistency report, steering constraints; zero blocking questions or recorded assumptions | if scope changed |
| G3 Assessment | impact map, contracts, regressions, options/ADRs, go/no-go | yes |
| G4 Plan | valid DAG, disjoint waves, coverage, cost estimate within budget | yes |
| G5 Prompt | acceptance met, tests green, CR passed, anchors/docblocks valid, touched cross-repo dependency rows verified, merged to integration | per prompt, no |
| G6 Logic review | scenarios verified; steering review complete; no open business or blocking steering findings; touched cross-repo dependency rows verified or waived; scope matches intent | yes |
| G7 Closure | prompts done/waived; audit archived; feature/integration merged to base or current branch already base; prompt branches deleted; release notes | yes |
| G8 Handover | HANDOVER.md + tour.md verified | yes |

Fast interventions record G1–G3 and G6 as `skipped`; G4 is fast-tracked at
start and G5 is the batch adversarial CR. A skipped gate is not a passed gate
and cannot be passed later in the same iteration.

Use `--evidence <iteration-relative path>` or `--note "why"`; both are logged.

Before a human gate, end the message with this exact request:

> **Approve the changes and move forward.**
>
> Evidence: `<iteration-relative paths>`. Reply `approve` to record the gate, or list
> the changes required.

Wait for an explicit answer. Do not run `gate pass` or advance the phase first.

The orchestrator executes `gate pass|fail` after the required authorization. The CLI
records the decision; it cannot verify human identity or semantic quality. Never treat a
passing command as proof of human approval, and never auto-pass a human gate. G5 is the
agent/reviewer gate; G2 requires human confirmation only when answers changed scope. If no
agent is running, the developer may run the same command manually.

Phase commands do not auto-pass their predecessor. `discover` requires G1, `assess` requires
G2, and so on. Use `gate status` to inspect the current state.

# Phase playbooks

## Phase 0 — Setup

Run `orchid-sdd setup` and follow the eight steps: profile, project name, paths, workspace
mode, personas, steering, model routing, review. Steering defaults are seeded; choose optional
presets and whether rules apply to Discovery and Logic Review. Model routing is optional; if
enabled, choose the default effort, each phase’s effort, and an agent/model for each used
effort. Agents should use `--yes` plus explicit
flags and `--json` instead of answering prompts. Setup is idempotent but never overwrites user
files without `--force`. It also scaffolds `.orchid/agents/` from the existing agent context
and detected domains; `--no-agents` disables the flow. If an MCP or Git source is declared,
`doctor --online` must pass before G1.

## Phase 1 — Intent

Artifacts: `intent/title.md`, `intent/prd.md`, `intent/trd.md`.

- Branch strategy: before implementation, ask whether to create a feature branch. If yes,
  ask the base branch (`main`/`develop`; default `project.default_branch`, or `develop` for
  Git-flow) and record the answer in `intent/trd.md`. Use one feature/integration branch for
  the iteration; do not create both a feature branch and a separate integration branch. If
  the answer is no, use the current branch of each affected repo.
- Validate the title: ≤500 chars, names subject + change + outcome. If vague, ask at most
  five clarifying questions with examples.
- PRD: problem, users, current behaviour, desired outcome, flows, business rules, metrics,
  non-goals, risks. No technical solution.
- TRD: constraints, patterns (cite the constitution), deliverables, infra/API/data
  hypotheses, regression strategy, versioning. The TRD is a hypothesis, not a commitment.
- A purely technical change requires `--technical-only` and a stated rationale.
- Give every requirement an ID (`R-001`) and record it:
  `orchid-sdd record --type Requirement --alias R-001 --description "..." --topics ... --artifact intent/prd.md`
- Pass G1 with evidence, then `orchid-sdd discover`.

## Phase 2 — Discovery (PM only)

Artifacts: `discovery/raw-input.md`, `impact.md`, `glossary.md`, `gherkin/*.feature`,
`questions/Q-*.md`, `consistency-report.md`, `steering.md`.

- Run `orchid-sdd steering context --phase discovery` and read every active rule and example.
- Capture user input verbatim before paraphrasing.
- Convert each applicable steering rule into a requirement, Gherkin criterion, question,
  assumption, or ADR-backed exception; write rule IDs and evidence in `discovery/steering.md`.
- Check architecture boundary fit, repository flow fit, style evidence, and example fit. Do not
  review implementation style or invent the technical solution in this phase.
- Write Gherkin with `@req:R-###` tags; every requirement needs a scenario or a
  recorded `no-scenario` rationale.
- Run the consistency scan against the manifest: contradictions, superseded decisions,
  breaking changes without ADRs, regressions, ambiguous terms, orphan requirements, and
  conflicts with blocking steering rules.
- Ask through a Markdown questionnaire (max 7 per round). Each question explains why,
  gives examples, and states the risk of not answering.
- The user may mark a question `Deferred`; record the assumption, the risk, and how logic
  review will detect it. Deferred items become `Assumption` nodes. No deadlock.
- Do not let technical personas answer business questions here; park them.
- Pass G2, then `orchid-sdd assess`.

## Phase 3 — Assessment and negotiation

Artifacts: `assessment/impact-map.md`, `contracts.md`, `data-impact.md`,
`infrastructure-impact.md`, `regression-plan.md`, `estimate.md`, `negotiation.md`,
`steering.md`, `adr/ADR-*.md`, `spikes/`.

- Read the assessment steering context and record boundary, style, example, and repository
  implications in `assessment/steering.md`.
- Record every cross-repo dependency discovered here in `.orchid/cross-repo-dependencies.md` (template:
  `.skill/templates/artifacts/cross-repo-dependencies.md`). A row names consumer, provider,
  contract/version, failure mode, regression evidence, owner, and status.
- Run only the lenses the change needs; each produces evidence and confidence.
- Magnitude: scope, risk 1–5, reversibility, effort, confidence, blast radius.
- Options only when a genuine trade-off exists; otherwise state the single viable path.
- State customer impact in plain language: new major, record deactivation, breaking API,
  UX regression. The user is the final judge; record risk acceptance in an ADR.
- A spike is time-boxed, findings-only, on `spike/<id>`; it never merges.
- Pass G3, then `orchid-sdd plan`.

## Phase 4 — Planning

Artifacts: `plan/plan.json`, `plan/matrix.md`, `plan/matrix.json`, `plan/cost-estimate.md`,
`plan/prompts/P-###.md`.

- One prompt, one reviewable outcome; tests are part of the deliverable.
- `type: build | test | spike`; spike prompts carry `timebox` and a findings deliverable.
- Dependencies are explicit; write scopes are disjoint within a wave.
- Prompts that touch a cross-repo edge cite the `DEP-###` row IDs in `dependency_refs` (they
  reference the ledger; they never copy its rows). Validate with `orchid-sdd prompt validate`.
- Every prompt cites requirements/scenarios, memory refs, constitution sections, active steering
  rule IDs, applicable project code examples, and an executable acceptance command.
- Prompt constraints keep comments why-only and put history in the docblock.
- Docblock ownership is derived from `scope.write`; do not list docblock files.
- Check the cost estimate against `budgets`; surface it at G4.
- Pass G4; prompts are frozen and hashed.

## Phase 5 — Build and adversarial CR

- Select ready prompts. In normal single-prompt mode create one worktree and one temporary
  branch `orchid/<iteration>/<prompt-id>` per prompt; never reuse a prompt branch. For a wave,
  let `orchid-sdd wave start <N>` create the worktrees from one frozen base. It refuses
  uncommitted code (state, events, matrix, and runtime paths are ignored) unless
  `--allow-dirty` is explicit.
- Run `orchid-sdd route --phase build --prompt <prompt-id>` before execution and alert the user
  on `unknown` or `mismatch`.
- Read `orchid-sdd steering context --phase build`; follow the project `code-examples` rule for
  the language, cite it in the prompt report, and require an ADR for any deviation.
- Record the prompt with `orchid-sdd prompt start <prompt-id> --step implement`; advance safe
  steps with `prompt step`. Finish with `prompt complete|fail|waive` after tests and CR. In
  wave mode, completion means the branch is ready for reconciliation; the merge and cleanup
  are performed by `orchid-sdd wave reconcile <N>`. If reconciliation fails, fix the conflict
  or test and rerun it: `wave.merged` events make retries skip already merged prompts. Spike
  prompts use `spike/P-###`; reconciliation copies `assessment/spikes/` findings and discards
  the spike branch, so spike code is never merged.
- Run the CLI against the project root (or pass `--root <root>`), even while editing inside a
  prompt worktree. The root owns state, events, knowledge, and the lease.
- All state mutations acquire `.orchid/locks/state.lock`. Never run two mutating CLI commands
  against the same root without the lease; a live lock is an ownership error, while an expired
  lock is recovered automatically. Nested calls in the same CLI process reuse the lease.
- Max parallel execution is bounded by `execution.max_parallel`; prompts in a wave must have
  disjoint write scopes, including against other active waves. Never run a dependent prompt
  before its `depends_on` prompts are `done` or `waived`, and never start a dependent wave
  before the wave that produced its dependency has been reconciled.
- Give each implementer a context pack, not the repository. `prompt start` writes
  `execution/runs/<run>/context.md` with the root development context and the nested
  contexts matching the prompt’s write scope; hand that file to the implementer. Do not
  paste the project `AGENTS.md` into a subagent context.
- `prompt validate` and `prompt start` reject `AGENTS.md`/`.orchid/agents/**` in
  `scope.write`; those files belong to the end-of-iteration maintenance flow.
- Keep inline comments why-only; update the anchor and docblock for significant units, with
  history in the docblock.
- The orchestrator runs acceptance tests in a clean environment; the implementer's claim
  is not evidence.
- Review with a fresh-context reviewer routed by paths/topics. Batch CR is allowed for
  S-size work; independence and the rubric are unchanged. Check active steering rules and cite
  violations in `reviews/steering.md`.
- In workspace mode, CR opens every `DEP-###` row that touches a changed repo. The reviewer
  receives the prompt's resolved dependency rows (from `dependency_refs`, via
  `orchid-sdd prompt validate --json` or `orchid-sdd recall DEP-###`) plus current
  consumer/provider evidence. Check contract and version, deployment order, failure isolation,
  and cross-repo regression evidence. A missing row or stale evidence blocks.
- Fix loop up to `max_fix_loops`; then `escalated`: accept with ADR, split, or revert.
- Merge to the iteration's feature/integration branch in wave order, or to the current branch
  when the user chose no feature branch. In wave mode `orchid-sdd wave reconcile <N>` performs
  the deterministic merge, optional wave tests, and cleanup. Do not merge to the default
  branch during build unless an active repository steering rule explicitly permits direct
  mainline integration and records the evidence.
- Immediately after CR passes and the merge lands, remove the prompt worktree
  (`git worktree remove <path>`) and delete its temporary branch
  (`git branch -D orchid/<iteration>/<prompt-id>`). This is mandatory: a prompt is not done
  while its worktree or branch still exists. In wave mode the reconciliation command owns
  this cleanup; a wave is not closed while any worktree or branch remains.
- A prompt is done only when acceptance, tests, CR, anchors/docblocks, branch cleanup, and the
  matrix agree. A wave is done only after reconciliation, wave-level tests when requested, and
  branch/worktree cleanup. G5 is refused while a wave is active or a prompt branch/worktree
  remains; reconcile or abort the wave first.

## Phase 6 — Logic review (PM)

Artifacts: `reviews/logic-review.md`, `reviews/steering-review.md`.

- Run `orchid-sdd steering context --phase logic_review` and read every active rule and example.
- Review behaviour against PRD/TRD/Gherkin, the integration diff, and the steering rules.
- Walk every scenario; check invariants, scope creep, dropped requirements, copy, error
  states, accessibility, and prior regressions.
- Verify the change is explainable in business terms. The full human tutorial is Phase 8
  (`HANDOVER.md` + `tour.md`); it is not a Phase 6 artifact.
- For each steering rule, record `satisfied`, `not applicable`, `finding`, or `waived` with
  current evidence in `reviews/steering-review.md`; a blocking rule without evidence stops G6.
- Confirm every `DEP-###` row touched by the integration diff is `verified` or `waived` with an
  ADR. A missing row is a finding, not an assumption. Use
  `orchid-sdd dependencies check` to validate the ledger.
- Findings become new prompts (spec version increments) or a waived risk with an ADR.
- Loop capped at `reviews.logic.max_loops`; survivors become a follow-up iteration.
- End with the human-gate request: **Approve the changes and move forward.** Include the
  verdict and evidence. After explicit approval, pass G6 and run
  `orchid-sdd close --approve`.

## Phase 7 — Closure

- Complete agent-context maintenance: `agents off`, update the project `AGENTS.md`
  files, update `.orchid/agents/agents/**/AGENTS.md`, then `agents project sync` and
  `agents sync`. `close` refuses when `agents.maintenance: required` and this evidence
  is missing.
- Confirm every prompt is `done` or `waived`; tests green; lint/index current.
- Verify branch hygiene: no prompt worktrees and no `orchid/<iteration>/<prompt-id>`
  branches remain.
- Move prompts, bus, and runs to `audit/`; keep the matrix as the index.
- Write `release-notes.md`; merge the feature/integration branch to the chosen base per
  `execution.release_strategy`, then delete it unless repository policy explicitly requires
  retention and records it. If no feature branch was used, the current branch is already the
  base.
- Mark closed and rebuild the manifest. A closed iteration is immutable.
- If it will not ship, use `orchid-sdd abandon "<reason>"` instead.
- After closure, ask: **Do you want to start the technical handover?** Wait for the
  answer before starting Phase 8.

## Phase 8 — Handover

On confirmation, generate `handover/HANDOVER.md` and `handover/tour.md`. Explain what changed, why, where
to look, how to run/test, how to roll back, and what remains. The tour is 10–15 ordered
stops with anchors and test commands. Verify links and commands, then
`orchid-sdd handover --approve`.

## Pre-iteration — Specification definition

The `spec` flow is not an iteration and has no gates. Use it when the problem,
scope, or acceptance needs a multi-persona challenge before `start`.

- `orchid-sdd spec start "<title>"` creates `.knowledge/specs/<id>/` and the
  initial cast from `spec.personas`. `--persona` overrides the cast; `--dynamic`
  or `--fixed` overrides `spec.mode`.
- Run `orchid-sdd spec context <PERSONA> --write` and give it to a **fresh-context
  subagent per persona**. One agent per role; do not let one voice speak for the
  cast. Ask for a position, a challenge, and evidence.
- Persist every contribution with `spec message <PERSONA> --kind ...`; record
  unanswered blocking points with `spec question add "..." --blocking`.
- A dynamic cast may add/remove personas with `spec persona add|remove` and a
  reason. A fixed cast rejects removals; additions only when
  `spec.allow_persona_additions` is true.
- Bring the user in with `spec message USER --kind answer|decision`. The user is
  the final decision-maker; never invent business facts.
- Synthesize `spec.md`, then `spec finish`. It refuses missing sections, a
  requirement without text, a scenario without Given/When/Then, or an unresolved
  blocking question. `spec approve` records the human decision when required.
- Adopt it with `orchid-sdd start "<title>" --spec <id>` or
  `orchid-sdd fast start "<title>" --spec <id>`. Adoption copies the spec,
  preserves the transcript and source hash, and marks the session `adopted`.
- Do not edit the frozen spec after adoption; create a new spec and link the
  follow-up iteration.

## Phase 5F — Fast dev intervention

Use `fast start` for a small bug fix, technical debt, dependency update,
refactor, or maintenance. It starts at build and keeps memory, prompt tracking,
agent contexts and audit, but skips discovery, assessment and logic review.

- `orchid-sdd fast start "<title>" --kind <kind> [--spec <id>]` creates the
  iteration in `build`. G1–G3 and G6 are `skipped`; G4 is `passed` with
  `plan/fast-track.md`. Do not claim those gates were reviewed.
- Define prompts with `fast prompt add "<outcome>"`, fill `scope.write`,
  `acceptance`, tests and refs, then `fast plan`. It validates the same prompt
  contracts as `prompt validate` and writes `plan.json`/`matrix.json`.
- Execute with the normal `prompt start|step|complete|fail|waive` and `wave`
  commands. There is **no per-prompt adversarial CR**.
- When every prompt is `done` or `waived`, run one independent batch adversarial
  CR over the integration diff and write `reviews/batch-cr.md`. Record it with
  `fast review --evidence reviews/batch-cr.md`; this passes G5 and moves the
  phase to `code_review`.
- Do not run `review` (Phase 6) or `gate pass G6` in a fast iteration. Close with
  `close --approve` (or `fast close --approve`). Closure requires G5.
- Handover follows `fast_dev.handover`: `when_relevant` (default) makes it
  optional, `always` asks, `never` skips it. A library update normally needs no
  handover.
- If the work grows past `fast_dev.max_prompts` or needs business/contract/data
  review, stop and use the normal lifecycle; do not quietly promote the
  intervention.

# Customizable lifecycle

Phases and gates are data-driven. The shipped catalog is `.skill/phases/*.md`;
project phases and overrides are `.orchid/phases/*.md`; `lifecycle` in
`orchid-sdd.yml` selects, orders and configures them. Never edit skill files to
customize a project.

- `orchid-sdd phases list` is the authoritative order. `phases gates` is the
  authoritative gate set. `phases show <id>` prints the definition.
- Add a phase by writing `.orchid/phases/<id>.md` with front matter (`id`, `title`,
  `kind`, `gate`, `gate_title`, `gate_owner`, `personas`, `artifacts`,
  `next_action`) and putting it in `lifecycle.order`.
- If `requires` is omitted, the phase inherits the previous enabled phase's gate.
  Do not hard-code a predecessor gate unless the flow is intentionally non-linear.
- `lifecycle.disabled` removes a phase and its gate; the next phase reconnects to
  the previous gate. `lifecycle.enabled` re-enables a shipped phase.
- `required: true` phases (setup and closure) cannot be disabled. Disabling
  `logic_review` makes closure require the build gate; disabling `handover`
  removes the handover gate and the closure prompt.
- Custom gates use unique ids such as `G-SEC`. Use `orchid-sdd phase <id>` to run
  the phase and `gate pass <gate>` to record it.
- `models.phases`, `models.prompts[*]`, `steering.phases` and `phases` persona
  casts are validated against the full known phase catalog; unknown ids fail.
- After changing phases or gates, run `orchid-sdd phases validate` and
  `orchid-sdd doctor`. Never mark a custom gate passed without evidence.

# Steering rules

Steering is the selectable, phase-aware layer for architecture, SOLID principles, dependency
inversion and DI containers, SAGA coordination, examples, language-agnostic code style,
repository flow, and process rules. The constitution applies everywhere; steering names the
explicit project decisions that must be checked and cited.

- Rules live in `.skill/steering/` (defaults) and project search paths such as
  `.orchid/steering/`; resolve by `id` and read the active set with
  `orchid-sdd steering context --phase <phase>`.
- `steering.enabled` is the available set; `steering.phases.<phase>` is the ordered active set.
- Every rule has `authority: advisory|blocking`, a `kind`, phases, checks, evidence, and
  optional example paths. A project file with the same `id` overrides a default.
- Shipped examples cover TypeScript, Go, Python, PHP, Rust, Java, and Ruby; use the closest
  language example and adapt it to the project’s real conventions.
- Discovery converts applicable rules into requirements, scenarios, questions, assumptions, or
  ADR-backed exceptions. It does not review implementation style.
- Logic review verifies every active rule against the chosen integration target, records a
  verdict and evidence in `reviews/steering-review.md`, and stops on an unresolved blocking rule.
- Do not enable competing architecture, style-tool, or repository presets. An exception is an
  ADR, not a silent waiver.
- The CLI validates references, but the agent owns semantic compliance. `steering context`
  provides the rule pack; it does not prove the rule was followed.

# Agent contexts (project vs development)

orchid-sdd maintains **two separate flows**. Never merge them.

| Flow | Owner | Location | Purpose |
|---|---|---|---|
| **Project context** | User | `AGENTS.md`, nested `AGENTS.md` | Useful with or without orchid-sdd |
| **Development context** | orchid-sdd | `.orchid/agents/agents/**/AGENTS.md` | Optimised orchestration context |

## Project context (user-owned)

- Treat every `AGENTS.md` as user-owned. Integrate; never overwrite user prose.
- `orchid-sdd setup` and `orchid-sdd agents project sync` only refresh the managed
  `<!-- orchid-sdd:begin -->` block at the root. Nested files are never rewritten.
- At the end of every iteration, update the root and relevant nested project
  `AGENTS.md` with durable project guidance, then run
  `orchid-sdd agents project sync`.
- `orchid-sdd agents project add <dir>` creates a non-destructive nested skeleton.
- Keep the project context free of orchid-sdd runtime instructions beyond the managed
  block; it must remain useful when orchid-sdd is not installed.

## Development context (orchid-sdd-owned)

- The source of truth is `.orchid/agents/`:
  - `contexts.yml` maps project folders to nested development context files;
  - `agents/root/AGENTS.md` is the orchestrator contract;
  - `agents/<domain>/AGENTS.md` is the folder-scoped context;
  - `sources/` preserves the original project agent context for integration;
  - `MANIFEST.json` records targets, languages, files, and hashes.
- The dataset is generated at `setup` and `migrate init` from the existing agent
  context and the detected code domains. Curate it during migration and at the end of
  every iteration.
- The switch uses `agent-contexts` when available (`agents.mode: auto|library`) and a
  deterministic native implementation otherwise (`agents.mode: native`).
- With `agents.switch: on_start` (default), `orchid-sdd start` replaces the project
  `AGENTS.md` files with the development context and preserves the originals.
  `orchid-sdd agents off` restores them. `close` restores them as well.
- **Never edit the project `AGENTS.md` while the switch is on**; it is the development
  context. Run `agents off` first if you need to update project guidance.

## End-of-iteration maintenance (mandatory when configured)

1. Finish implementation and CR; pass G6.
2. `orchid-sdd agents off` — restore the user's project files.
3. Update the root and nested project `AGENTS.md`.
4. Update `.orchid/agents/agents/**/AGENTS.md` with orchid-sdd-specific facts learned
   in this iteration (entry points, test seams, invariants, recurring failures).
5. `orchid-sdd agents project sync` then `orchid-sdd agents sync`.
6. `orchid-sdd close --approve`.

`close` enforces this when `agents.maintenance: required`. Use
`close --approve --skip-agents` only for a deliberate, documented exception. `agents
maintenance: warn` reports the gap without blocking; `off` disables the check.

# Model and agent routing

Routing is declarative. The CLI never loads, launches, or switches a model or coding agent.

- `orchid-sdd route --phase <phase>` resolves the expected effort and assignment.
- `orchid-sdd route --phase build --prompt P-003` applies a development-prompt override.
- Current identity comes from `--current-agent`/`--current-model` or
  `ORCHID_CURRENT_AGENT`/`ORCHID_CURRENT_MODEL`; host environment hints are best-effort only.
- `unknown` means the expected identity is configured but the current one was not detected.
- `mismatch` means the declared current identity differs from the expected one.
- `unassigned` means the effort has no agent/model mapping yet.
- On `unknown` or `mismatch`, stop, tell the user what is expected, and ask them to switch or
  explicitly accept the current runtime. Never switch silently.
- With `models.mismatch: block`, a confirmed mismatch makes `route` fail; it still does not
  switch anything.

# Prompt execution state

Development prompts are tracked independently from the phase:

- `orchid-sdd prompt start P-003 --step implement` creates a run with an attempt number.
- `orchid-sdd prompt step P-003 --step tests` records a safe internal step.
- `orchid-sdd prompt complete P-003 --evidence <path>` records the terminal state.
- `prompt fail` and `prompt waive` record the other terminal states.
- `prompt list` and `prompt show` are the source for the active run.
- `resume` replays prompt/run events and restores the current cursor.

Do not start a second prompt while another is active. Do not edit matrix status by hand when
the CLI can record it.

# Handoff

`handoff` is for switching harnesses or preserving a resumable checkpoint; it is not the final
human `handover`.

- `orchid-sdd handoff prepare --reason "switch model"` writes a JSON checkpoint containing the
  iteration, phase, prompt, run, step, routing, workspace state, and last event.
- `handoff list` and `handoff show <id>` inspect checkpoints.
- `orchid-sdd resume` restores state and automatically accepts the latest handoff.
- `handoff accept <id> --current-agent ... --current-model ...` records an explicit checkpoint.
- `resume --no-handoff` restores events without accepting a handoff.
- A handoff never switches execution automatically. The new agent must load it and continue from
  the recorded prompt/step.

# Memory contract

Every memory node has a UUIDv7, a self-contained description ≤160 chars, 3–7 topics,
provenance, and status. One fact per node. Accepted history is superseded, never edited.

Record with the CLI; never hand-edit the manifest:

```bash
orchid-sdd record --type Requirement --alias R-001 \
  --description "Returning users can sign in with a passkey." \
  --topics auth,passkeys,login \
  --questions "How do users sign in without a password?" \
  --artifact intent/prd.md

orchid-sdd record --type Decision --alias ADR-001 \
  --description "Passkeys are primary; passwords remain for 90 days." \
  --topics auth,rollout \
  --artifact assessment/adr/ADR-001.md

orchid-sdd record --type CodeUnit --id <uuid> \
  --description "Passkey registration ceremony; challenge is single-use." \
  --topics auth,passkeys,code \
  --code "src/auth/passkey.ts#register" \
  --artifact "docs/knowledge/docblocks/<uuid>.md"
```

Types: Requirement, Scenario, Question, Answer, Decision, ADR, Prompt, Run, Review,
Finding, CodeUnit, Message, AuditArchive, Release, Assumption, Test.

Project-scoped baseline memory (migration, cross-iteration decisions) is recorded without
an active iteration:

```bash
orchid-sdd record --type Decision --scope project --repo <repo-id> \
  --description "..." --topics architecture,decisions,repo \
  --artifact .knowledge/adr/ADR-001.md
```

## Anchors and docblocks

- Anchor grammar: `ORCHID-MEM: <uuidv7> — <short description>` (one line).
- Required for exported/public symbols whose behaviour changes, entry points, traced
  symbols, and any symbol with a docblock. Not for tests or private one-liners.
- The anchor is the only memory/history reference in code. The linked UUID docblock carries
  Behavior, Why, Invariants, Failure modes, History, and Tests; History names the relevant
  ADR, specification, requirement, or scenario.
- Inline comments are optional and explain only why or a non-obvious invariant. Omit comments
  that restate the code, and never put changelogs, dates, authors, prompt IDs, ADR lists, or
  copied history in them. Behaviour comments are ≤500 characters.
- Generated code must not invent or copy a UUID. Mint one with `orchid-sdd new-uuid`, record
  the `CodeUnit`, write the docblock, and run `orchid-sdd lint` before claiming a prompt done.
- Docblocks are UUID-named: `<docblocks_folder>/<uuid>.md`, with `code:` in front matter.
- Run `orchid-sdd lint` before claiming a prompt is done.

## Bottom-up retrieval

When you see an anchor: `orchid-sdd recall <uuid>` → read the node, docblock, relations,
ADR/spec. Expand at most two hops. Query by topic/question before reading the graph.
If the CLI is unavailable, read `manifest.jsonld` and the versioned core indexes
(`index/topics.json`, `index/questions.json`, …) directly (plain JSON). `index/recall.json` is
generated and Git-ignored; never hand-edit it, and never copy it from another project. When it is
missing or stale, run `orchid-sdd index` (preferred) or let the first `recall` rebuild it. If the
CLI is unavailable, warn the user before retrieval: "The recall index cannot be rebuilt without
the orchid-sdd CLI. Retrieval is limited to `manifest.jsonld` and the versioned core indexes."

- `orchid-sdd recall <topic|question|uuid|alias|path>` resolves memory nodes; ranking is
  deterministic (exact id/alias > topic > code anchor > phrase > token overlap, with active
  and project-scoped nodes boosted). Closed-iteration history is indexed and loaded lazily:
  broad queries search the last 3 closed iterations by default, while exact ids/aliases/UUIDs
  search all history. Use `--history all` to search the full index or `--history none` for
  active + project-scoped memory only.
- For normal context packs use `orchid-sdd recall <query> --summary` (compact one-line
  results, no relation bodies); use `orchid-sdd recall <id> --full` when you need a complete
  node. `--budget <bytes>` trims the summary to fit a context budget.
- `orchid-sdd recall DEP-###` resolves a cross-repo ledger row and its `Related` ADR/test
  nodes in one call; use `--repo <id>` to narrow to a repo and `--limit N` to cap results.
- Ordinary memory lookup is one hop (`--hops 1`, the default). When a dependency row is
  matched, its `Related` nodes are resolved first and then expanded by the requested hops.
- CR may follow a dependency chain with `orchid-sdd recall DEP-### --hops 2`; keep ordinary
  lookups at one hop.

# Personas

Defaults: **PM, DEV, QE**. PM is the single product persona; `PO` is an alias. Catalog:
TECH_LEAD, ARCHITECT, DBA, DEVOPS, SECURITY, UX — opt-in via config. Each active contract
has a detailed dossier at `docs/personas/<ID>.md`; read it when the role is active, but keep
the active body concise.

- Phase casts are enforced: discovery is PM-only unless config says otherwise.
- The specification workshop uses its own cast (`spec.personas`) and records
  runtime additions/removals with a reason; a fixed cast cannot be changed.
- Project persona files in `.orchid/personas/` override the skill defaults by ID; `extends`
  is optional. `orchid-sdd persona list` shows the effective set and its source.
- User tags: `#DBA`, `#SECURITY` anywhere in the message; aliases resolve (`#PO` → PM).
- A tagged persona is blocking if it holds blocking authority for that phase, else advisory.
- An implementer never reviews its own work; reviewers get fresh context.
- The user can override any persona, but the override is recorded with a rationale.

# Adversarial CR

Reviewer inputs: diff, prompt contract, requirements/scenarios, constitution sections,
tests, 1-hop memory, and the open `DEP-###` rows for every changed repo
(`orchid-sdd dependencies list --status open --json`, or
`orchid-sdd recall DEP-### --hops 2` to follow a dependency chain). Try to falsify the change;
produce evidence, not opinions.

| Dimension | Check |
|---|---|
| Correctness | Acceptance and scenarios |
| Tests | Meaningful failure paths, not just happy path |
| Security | Validation, authz, secrets, injection, exposure |
| Data | Migration safety, backfill, rollback, retention |
| Performance | Hot paths, N+1, unbounded work |
| Operability | Logs, metrics, errors, config, deployability |
| Constitution | Cited sections; deviations have ADRs |
| Steering | Active rules cited; architecture, style, example, and repository evidence |
| Dependencies | Prompt DAG and cross-repo ledger rows are current, owned, and evidenced |
| Cross-repo | Consumer/provider contract, version skew, deployment order, failure isolation |
| Scope | No unrelated changes or drive-by refactors |
| Documentation | Anchor/docblock accurate for significant units |

Severities: critical, high, medium, low. `block_on` gates critical/high.
"LGTM" without coverage and residual risk is not a review.

Fast interventions run **one batch CR** over the whole integration diff after
every prompt is done or waived. The reviewer is still independent; the rubric is
unchanged. Record the result in `reviews/batch-cr.md` and pass it to
`orchid-sdd fast review`. There is no per-prompt CR in that mode.

# Failure handling

- Missing required source: stop and report; never invent its content. Degrade only with
  explicit confirmation and record it.
- Budget `stop`: halt the phase; continuing requires `--force` and a risk-acceptance event.
- CR loop exhausted: `escalated` → accept-with-ADR, split, or revert; human arbitrates.
- Logic loop exhausted: follow-up iteration (`followUpTo`) or waived risk with ADR.
- Merge conflict: stop; do not improvise. Re-plan the affected prompts.
- Unresolved cross-repo dependency: block the prompt or CR until the `DEP-###` row is verified or waived with an ADR.
- Crash: `orchid-sdd resume` replays events, aborts half-finished merges, re-queues prompts, and reconciles the agent-context switch.
- Agent-context switch stuck or broken: `orchid-sdd agents status`, then `agents off`; if state is lost, `doctor --fix`. Never edit or delete a user `AGENTS.md.bak` by hand.
- Closure blocked by agent contexts: run `agents off`, update both flows, then `agents project sync` and `agents sync`; use `--skip-agents` only for a documented exception.
- Ambiguity: write a Markdown questionnaire; never make a business decision silently.

# Workspace mode (multi-repo)

When the root contains nested Git repositories, the root is the only orchid-sdd project:
one `.knowledge`, one state, one manifest, one audit. Never create nested knowledge and
never run `setup` inside a repo.

- `setup` detects nested repos; `--workspace` forces it, `--single` opts out.
- Each repo gets `orchid-sdd.yml` with `extends` and allowed overrides only.
- `record --repo <id>` scopes memory; `--scope project` keeps it across iterations.
- `status` shows branch/HEAD/dirty per repo.
- `start` requires a clean tree across root and enabled repos; `--allow-dirty` is explicit.
- `close` records each repo's HEAD in the iteration snapshot. The orchestrator still performs
  per-repo commits/merges; the CLI does not run Git merges.

## Cross-repo dependencies

In workspace mode, record cross-repo edges in `.orchid/cross-repo-dependencies.md` as soon as they are
discovered (template: `.skill/templates/artifacts/cross-repo-dependencies.md`). This ledger is separate
from `.knowledge/index/cross-repo-dependencies.json` (its generated index) and
`.knowledge/index/dependencies.json`, which is the prompt DAG.

- Use one `DEP-###` row per consumer/provider edge; name both repo IDs and the contract version.
- Record kind, contract, version, failure mode, rollout, consumer/provider evidence, owner,
  status, and last verification.
- Cite the row ID in the assessment, prompt contract, CR, and logic review.
- CR must open every row that touches a changed repo and require current consumer/provider
  regression evidence. A missing row or stale evidence blocks.
- Update status only with evidence; close or waive with a reason. Never delete history.
- Query and validate it with `orchid-sdd dependencies list|check`; run
  `orchid-sdd index` after editing so the generated index stays current.

# Migration

`migrate` is agent-driven. The CLI does **not** invent memories.

1. `orchid-sdd migrate scan` — inspect topology, legacy knowledge, Git history.
2. `orchid-sdd migrate backup` — copy legacy assets to
   `.orchid-migration-bck/<timestamp>/` with `BACKUP.json`; never delete the source.
3. `orchid-sdd migrate init` — backup + root config + per-repo overrides + `MIGRATION.md`
   and `.orchid/migration/{PLAN.md,prompts/}`.
4. Execute the migration prompts: inventory ADRs/specs/plans/prompts/progress, seed
   `Decision`/`Requirement`/`Scenario` nodes with `--scope project`, reconstruct
   `CodeUnit` nodes from Git/file history, add anchors/docblocks.
5. Propose project code-style examples for every significant language found by `migrate scan`
   (`.orchid/migration/CODE-EXAMPLES-PROPOSAL.md`). Wait for explicit human approval before
   writing anything under `.orchid/steering/examples/`. After approval, create the blocking
   `.orchid/steering/code-examples.md` override and run `doctor` plus
   `steering context --phase build`.
6. Maintain both agent-context flows (`05-agent-contexts.md`): curate the nested development
   context under `.orchid/agents/`, update the user-owned project `AGENTS.md` files without
   overwriting user prose, add nested project contexts only where a domain needs one, then run
   `agents project sync` and `agents sync`. `migrate finalize` also refreshes the dataset.
7. `orchid-sdd index`, `lint`, `doctor`, then `migrate finalize` → `phase: ready`.

Rules: evidence over invention; one fact per node; preserve the backup; move legacy material
into `input/legacy/` only after the backup is verified; never delete the backup. Never create
project code-style examples without explicit approval.

# Hard rules

1. Never auto-invoke this skill.
2. Never edit `.knowledge/**`, the manifest, or indexes by hand.
3. Never merge to the default branch during build unless an active repository steering rule explicitly permits direct mainline integration and the evidence is recorded.
4. Never review your own implementation.
5. Never pass a gate without evidence.
6. Never store secrets or personal data in knowledge.
7. Never let chat be the only place a decision exists.
8. Never deviate from the constitution without an ADR.
9. In workspace mode, never create nested knowledge or run setup inside a repo.
10. Never delete migration backups; restore from `BACKUP.json` if needed.
11. Never pass G2 or G6 with an unresolved blocking steering rule; cite evidence or record an ADR.
12. Never silently continue after a model/agent mismatch; notify the user and let them decide.
13. Never generate project code-style examples during migration before explicit human approval.
14. Never leave a discovered cross-repo dependency only in chat; record it as a `DEP-###` row in `.orchid/cross-repo-dependencies.md`.
15. Never overwrite a project `AGENTS.md`; integrate it and preserve user prose outside the managed block.
16. Never mix the project context and the development context. The switch must be off before editing project guidance.
17. Never close an iteration with `agents.maintenance: required` without recording `agents project sync` and `agents sync` evidence.
18. Never put `AGENTS.md` or `.orchid/agents/**` in a prompt `scope.write`; keep that work in the end-of-iteration flow.
19. Run `agents off` before manual commits. Never commit a switched `AGENTS.md`, `contexts.lock`, `.contexts/`, or `AGENTS.md.bak*`.
20. Never run a `spec` session as a single general assistant: keep one fresh-context agent per persona and persist each turn with `spec message`.
21. Never let `spec finish` pass with an unresolved blocking question; answer it or record the assumption and risk.
22. Never rewrite a skipped gate as passed in a fast intervention, never run the Phase 6 logic review there, and never close without the batch CR evidence.
23. Never let a fast intervention grow past `fast_dev.max_prompts` or absorb contract/data/security work; start a normal iteration instead.
24. Never edit `.skill/phases/` to customize a project; add or override phase files under `.orchid/phases/`.
25. Never disable a `required: true` phase or reuse a gate id; `phases validate` and `doctor` must pass.
26. Never hard-code a predecessor gate in a custom phase unless the flow is intentionally non-linear; let the lifecycle infer it from the order.
