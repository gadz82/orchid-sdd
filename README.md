# orchid-sdd

**Spec-driven development, memory-backed, for coding agents.**

orchid-sdd is a portable workflow and CLI that turns an approved intent into a
traceable memory graph, a dependency-ordered plan of independent prompts, and an
audited change set. It works with OpenCode, Claude Code, Codex, and any other
agent that can run a local command.

- **Design:** [`docs/orchid-sdd-design.md`](docs/orchid-sdd-design.md) (v1.2)
- **Agent contract:** [`SKILL.md`](SKILL.md)
- **Reference manual:** [`docs/reference/README.md`](docs/reference/README.md)
- **Persona dossiers:** [`docs/personas/README.md`](docs/personas/README.md)
- **Status:** v1.1.0 — parallel waves, mandatory state leases, task-sized model routing, workspace/migration

Invocation is **explicit-only**. The skill never auto-triggers; it runs only when
you type `/orchid-sdd`, `/orchid-sdd:run`, or call the `orchid-sdd` CLI.

**Contents:** [Why orchid-sdd](#why-orchid-sdd) · [30-second tour](#30-second-tour) ·
[Installation and agents](#installation-and-agent-setup) ·
[Agent usage](#how-to-use-it-with-an-agent) · [Model routing](#right-agent-for-the-task-model-routing) ·
[CLI](#cli-overview) · [Phases](#the-phases) · [Specification definition](#specification-definition) ·
[Fast dev interventions](#fast-dev-interventions) · [Personas](#personas) ·
[Steering and patterns](#steering-and-patterns) · [Agent contexts](#agent-contexts) ·
[Customization](#customization) · [Workspace and migration](#workspace-and-migration) ·
[Memory](#memory-and-auditability) · [Operations](#operations) ·
[Documentation map](#documentation-map)

---

## Why orchid-sdd

Coding agents are fast, but speed alone does not produce a maintainable change.
The usual failure modes are predictable:

| Problem | What orchid-sdd does |
|---|---|
| The agent forgets why a decision was made | Decisions, requirements and code anchors live in a durable memory graph |
| The specification and the code drift apart | Every phase has an artifact and a gate; prompts carry acceptance evidence |
| Several agents edit the same area and collide | Prompts declare disjoint write scopes; waves run in isolated Git worktrees |
| “Looks good to me” passes as review | Independent adversarial review and a PM logic review are part of the process |
| Parallel work corrupts shared state | Every mutation takes an exclusive lease; the event log has one writer |
| The audit trail is buried in chat | State, events, matrix, reviews and snapshots are plain files in your repository |
| The workflow only works with one harness | One Markdown contract plus a portable Node CLI, dependency-light and agent-agnostic |
| Project agent docs decay or leak into the skill | Project `AGENTS.md` is user-owned; an optimised development context is switched in per task |
| A long-running task loses its place | Handoffs and `resume` rebuild state from append-only events |

The result is not “an agent that writes more code”. It is a process that keeps
the *why*, the *plan*, the *evidence* and the *code* connected.

### What you get

- **Memory-backed intent** — requirements, scenarios, decisions, questions and
  code units in a queryable graph.
- **Two extra entry points** — a multi-persona specification workshop, and a
  fast dev intervention that starts at build for small fixes and maintenance.
- **A real plan** — a DAG of small prompt contracts with dependencies, write
  scopes, acceptance commands and review requirements.
- **Parallel execution** — `execution.max_parallel` prompts, one worktree per
  prompt, explicit reconciliation, and safe retries after conflicts.
- **Human control** — approval gates at intent, assessment, planning, logic
  review, closure and handover.
- **Project-specific judgement** — personas, a constitution, steering rules and
  selectable architecture/repository patterns.
- **A customizable lifecycle** — phases and gates are data files; add, disable,
  reorder or rename them without changing the skill package.
- **Task-sized model routing** — map effort levels to an expected coding agent
  and model, verify the active one, and carry the expectation across handoffs.
- **Dual agent contexts** — user-owned project `AGENTS.md` files stay useful without
  orchid-sdd, while a nested, project-specific development context is swapped in for
  each task and maintained at every iteration.
- **Multi-repo support** — one root-owned knowledge base and one audit trail over
  several nested Git repositories.
- **Local-first operability** — plain JSON/Markdown, one small helper dependency for
  the context switch, no hosted service, no hidden database.

---

## 30-second tour

Install once, initialise a project, then let the agent drive:

```bash
npm install -g orchid-sdd
cd /path/to/your-project

orchid-sdd setup --profile backend --yes
orchid-sdd doctor
orchid-sdd start "Add passkey login to the customer portal"
```

For a larger, ambiguous change, define the specification first with the persona
cast, then feed it into the iteration:

```bash
orchid-sdd spec start "Add passkey login for returning customers"
# discuss with PM/DEV/QE, record turns and questions
orchid-sdd spec finish --approve
orchid-sdd start "Add passkey login to the customer portal" --spec <spec-id>
```

For a small fix, skip the discovery/assessment ceremony but keep memory, prompts,
agent contexts and the audit trail:

```bash
orchid-sdd fast start "Fix expired token refresh crash in the session middleware" --kind bugfix
orchid-sdd fast prompt add "Guard token refresh against expired sessions"
orchid-sdd fast plan
orchid-sdd fast review --evidence reviews/batch-cr.md
orchid-sdd close --approve
```

From an agent that has the skill installed:

```text
/orchid-sdd status
/orchid-sdd start "Add passkey login to the customer portal"
```

The agent will work through intent, discovery, assessment, planning, build,
logic review and closure. You approve the gates; the CLI records the evidence and
keeps the state consistent.

---

## Installation and agent setup

Requirements: **Node.js 20+**, Git, and a POSIX-style shell. The CLI has **no
runtime dependencies**.

| How you work | Install | Invoke |
|---|---|---|
| **npm, global** | `npm install -g orchid-sdd` | `orchid-sdd <command>` |
| **npm, per project** | `npm install --save-dev orchid-sdd` | `npx orchid-sdd <command>` |
| **Git checkout** | `git clone https://github.com/gadz82/orchid-sdd.git` | `node /path/to/orchid-sdd/bin/orchid-sdd.mjs <command>` |
| **OpenCode skill** | `orchid-sdd skill install --agent opencode` | `/orchid-sdd <command>` |
| **Claude Code plugin** | `claude --plugin-dir /path/to/orchid-sdd` or marketplace install | `/orchid-sdd:run <command>` |
| **Claude Code skill** | `orchid-sdd skill install --agent claude-code` | `/orchid-sdd <command>` |
| **Codex / generic agent** | `orchid-sdd skill install --agent generic` | Load `SKILL.md` explicitly and call the CLI |
| **Vercel Agent Skills** | `npx skills add gadz82/orchid-sdd --skill orchid-sdd -a opencode` | Follow the host’s skill invocation |

### OpenCode

```bash
node /path/to/orchid-sdd/bin/orchid-sdd.mjs \
  --root /path/to/project \
  skill install --agent opencode
```

This writes `.opencode/skills/orchid-sdd` and the `/orchid-sdd` command. Use
`--global` for a user-wide install.

### Claude Code

As a plugin from a checkout:

```bash
claude plugin validate /path/to/orchid-sdd
claude --plugin-dir /path/to/orchid-sdd
```

Then invoke `/orchid-sdd:run status`. The plugin command is namespaced; the
standalone skill uses `/orchid-sdd`.

As a project skill:

```bash
node /path/to/orchid-sdd/bin/orchid-sdd.mjs \
  --root /path/to/project \
  skill install --agent claude-code
```

### Codex and other agents

There is no separate Codex-specific adapter. Use the generic Agent Skills install
or a checkout:

```bash
orchid-sdd skill install --agent generic
```

Point the agent at `SKILL.md` and at the `orchid-sdd` executable (or
`node <skill-dir>/bin/orchid-sdd.mjs`). The skill is explicit-only; configure the
host to require the invocation rather than auto-loading it.

### Verify

```bash
orchid-sdd --version
orchid-sdd doctor
```

Full install paths, plugin details, the setup wizard and the generated file tree
are in **[Installation and agent setup](docs/reference/installation.md)**.

---

## How to use it with an agent

The agent is the orchestrator. It reads the project contract, runs the CLI,
delegates implementation and review to fresh-context subagents, and stops at the
gates that need your approval.

A typical session looks like this:

```text
You:    /orchid-sdd start "Add passkey login to the customer portal"
Agent:  Creates the iteration and the intent artifacts.
        Asks for the missing product decisions.
        Runs discovery, assessment and planning.
        Shows the plan and asks for approval at G3/G4.

You:    Approve.

Agent:  Starts a wave, runs independent prompts in worktrees,
        reviews each change, reconciles the wave and reports the result.

You:    Approve logic review and closure.
Agent:  Archives the iteration and prepares the technical handover.
```

### What each actor does

| Actor | Responsibility |
|---|---|
| **You** | Choose scope, approve gates, settle trade-offs, accept risk |
| **Agent / orchestrator** | Product and technical analysis, Gherkin, planning, delegation, review, Git coordination |
| **Subagents** | One implementation prompt or one independent review each |
| **CLI** | Validate config, record state and events, project memory/indexes, enforce gates, run workspace checks |

### Interacting directly through the agent

You normally do not type every CLI command. You ask the agent for an outcome and
it chooses the command:

- “Show me where we are.” → `status`, `gate status`, `status --json`
- “Start this feature.” → `start`, then the phase commands
- “What did we decide about storage?” → `recall storage`
- “Run the next wave.” → `wave start`, `prompt start`, `wave reconcile`
- “Which model should run this task?” → `route --phase ... --prompt ...`
- “I need to switch agent/model.” → `handoff prepare`, then `/orchid-sdd resume`
- “Why is this blocked?” → `status`, `doctor`, `prompt validate`

The agent must explain gates and prompts in plain language, not dump raw JSON.
The full interaction contract is in **[SKILL.md](SKILL.md)** and the phase model
is in **[Phases and gates](docs/reference/phases.md)**.

### Handoffs and resume

`handoff prepare` writes a portable checkpoint. After switching harness, the new
agent runs `resume`; state is rebuilt from events and the latest handoff is
accepted. This is a checkpoint, not an automatic model switch.

### Right agent for the task: model routing

orchid-sdd can declare an **expected coding agent and LLM for each effort level**,
then use that expectation at the phase or prompt level. This is the task-size
dimension of the plan:

```yaml
models:
  default_effort: medium
  mismatch: block          # warn | block
  efforts:
    medium:
      agent: opencode
      model: openai/gpt-4.1
    high:
      agent: claude-code
      model: anthropic/claude-sonnet-4
    extra-high:
      agent: claude-code
      model: anthropic/claude-opus-4
  phases:
    discovery: medium
    assessment: high
    build: high
    code_review: high
    logic_review: extra-high
  prompts:
    P-003: extra-high      # this prompt needs a stronger model
```

The effort levels are `low`, `medium`, `high`, `extra-high` and `ultra`. A prompt
can also declare `effort` in its front matter; the resolution order is prompt
config → prompt contract → phase default → `models.default_effort`.

A practical mapping from the planning estimate to effort (you choose the actual
agent/model):

| Plan estimate | Suggested effort | Typical intent |
|---|---|---|
| `S` | `low` or `medium` | Fast/cheap model for a narrow change |
| `M` | `medium` or `high` | Default implementation model |
| `L` | `high` or `extra-high` | Strong model and independent review |

`estimate` is a planning estimate; routing uses `effort`. Set `effort` explicitly
when the phase default does not match the task.

```bash
# What is expected here?
orchid-sdd route --phase build --prompt P-003

# Compare with the harness that is actually running
orchid-sdd route --phase build --prompt P-003 \
  --current-agent claude-code \
  --current-model anthropic/claude-opus-4
```

`route` reports `match`, `mismatch`, `unknown` or `unassigned`. With
`models.mismatch: block`, `prompt start` refuses a confirmed mismatch; with
`warn`, the agent must report it and let the human decide. orchid-sdd **never
switches models or agents automatically**.

This is deliberately connected to handoffs: `handoff prepare` preserves the
active prompt, run, step and routing, and after switching harness `resume` restores
them and shows whether the new identity matches the expectation. Use it when a
small prompt can stay on a fast/cheap model but a high-risk or cross-cutting
prompt should move to a stronger one.

Details: [Model routing commands](docs/reference/cli.md#model-routing) ·
[Models and efforts configuration](docs/reference/configuration.md#models-and-efforts).

---

## CLI overview

Use `orchid-sdd --root DIR <command>` to target another project. Inspection
commands accept `--json`; run `orchid-sdd --help` for the authoritative list.

| Area | Commands | What they do |
|---|---|---|
| **Setup and health** | `setup`, `doctor`, `diff`, `status` | Initialise, validate, compare, orient |
| **Agent contexts** | `agents init/sync/on/off/status/list/show`, `agents project list/sync/add` | Maintain project `AGENTS.md` and switch the development context |
| **Iteration** | `start`, `gate`, `discover`, `assess`, `plan`, `build`, `review`, `close`, `handover`, `abandon`, `resume` | Drive the lifecycle |
| **Specification** | `spec start/status/list/show/context/message/persona/question/finish/approve/abandon` | Brainstorm and freeze a pre-iteration specification |
| **Fast intervention** | `fast start/prompt/plan/review/status/close` | Start at build and batch the adversarial CR |
| **Lifecycle** | `phases list/show/gates/validate`, `phase <id>` | Inspect or run configured phases and gates |
| **Waves** | `wave start`, `wave status`, `wave reconcile`, `wave abort` | Prepare, inspect, merge and clean parallel work |
| **Prompts** | `prompt start`, `prompt step`, `prompt complete`, `prompt fail`, `prompt waive`, `prompt validate` | Record execution and validate contracts |
| **Memory** | `record`, `recall`, `index`, `lint`, `new-uuid` | Write, retrieve, rebuild and validate knowledge |
| **Roles and policy** | `persona`, `steering`, `route` | Inspect personas, apply steering, resolve model/effort |
| **Workspace** | `dependencies list`, `dependencies check` | Validate cross-repo edges |
| **Migration** | `migrate scan`, `backup`, `init`, `status`, `finalize` | Convert an existing project/workspace |
| **Recovery** | `handoff`, `resume`, `doctor --fix`, `index --check` | Restore and repair |

Common examples:

```bash
orchid-sdd status                       # where am I?
orchid-sdd gate pass G1 --evidence intent/prd.md
orchid-sdd wave start 1                 # create worktrees, prompts stay ready
orchid-sdd prompt start P-001 --step implement
orchid-sdd wave reconcile 1 --test      # merge, test, clean up
orchid-sdd recall auth --summary
orchid-sdd index --check && orchid-sdd lint --check
```

The complete command tables, options, typical flows and recovery commands are in
**[CLI reference](docs/reference/cli.md)**.

---

## The phases

```text
setup → start → discover → assess → plan → build → review → close → handover
  G0      G1        G2        G3      G4      G5       G6       G7       G8
```

| Phase | Gate | Outcome |
|---|---|---|
| **Intent** | G1 | Product and technical intent; scope, success measures and constraints |
| **Discovery** | G2 | Requirements, scenarios/Gherkin, questions and consistency findings |
| **Assessment** | G3 | Technical impact, options, ADRs, feasibility spikes and go/no-go |
| **Planning** | G4 | Prompt DAG, write scopes, acceptance commands, cost estimate |
| **Build** | G5 | Implemented prompts, tests, adversarial CR and reconciled waves |
| **Logic Review** | G6 | PM review against PRD/TRD/Gherkin plus steering evidence |
| **Closure** | G7 | Archived transients, snapshot, repo HEADs and release decision |
| **Handover** | G8 | Human-facing handover and tutorial for the next engineer |

Gates are explicit: the CLI records `pass`/`fail` with evidence or a reason. The
agent runs the command; a human authorises the human gates. The CLI cannot prove
who invoked it, so “the command succeeded” is not proof of approval.

Build is where parallel waves happen:

```bash
orchid-sdd wave start 1
orchid-sdd prompt start P-001
orchid-sdd prompt complete P-001 --note "tests and CR passed"
orchid-sdd wave reconcile 1 --test
```

`wave start` freezes a base commit per repository and creates one worktree per
prompt. `wave reconcile` merges the committed prompt branches, optionally runs
tests, removes the worktrees and branches, and records the result. Failed merges
or tests can be fixed and retried without re-merging completed prompts.

Full phase descriptions, artifact locations, gate ownership and the build/wave
flow are in **[Phases and gates](docs/reference/phases.md)**.

The table above is the default catalog. Each phase is a Markdown file with YAML
front matter; project phases and overrides live in `.orchid/phases/`, and
`lifecycle.*` enables, disables and orders them. Add a `security_review` phase,
disable `assessment`, or move `handover` without editing the skill package. See
**[Customizable lifecycle](docs/reference/lifecycle.md)**.

---

## Specification definition

`spec` is the pre-iteration workshop. It is not an iteration and has no gates. A
configured cast of personas talks with the user, challenges assumptions, uses
memory and the codebase, and produces a frozen `spec.md` that a normal or fast
iteration can adopt.

```bash
orchid-sdd spec start "Add passkey login for returning customers"
orchid-sdd spec context PM
orchid-sdd spec message PM --kind proposal --content "..."
orchid-sdd spec message SECURITY --kind challenge --content "..."
orchid-sdd spec question add "What happens to passwords?" --blocking
orchid-sdd spec question resolve Q-001 --answer "Passwords remain for 90 days."
orchid-sdd spec finish --approve
orchid-sdd start "Add passkey login to the customer portal" --spec <spec-id>
```

- The cast comes from `spec.personas`. `mode: dynamic` allows runtime add/remove;
  `mode: fixed` locks it, with optional additions only.
- `spec context` builds a persona-specific pack from the transcript, questions,
  decisions, related memory, the constitution and the development agent context.
- `spec finish` refuses an incomplete specification or an unresolved blocking
  question. `start --spec` and `fast start --spec` copy it into the iteration and
  record the source hash.

Details: **[Specification definition](docs/reference/spec-definition.md)**.

## Fast dev interventions

`fast` starts directly at build for small fixes, technical debt, dependency
updates and refactors. It keeps the artifacts, memory, prompt tracking, agent
contexts and audit trail, but skips discovery/assessment and the Phase 6 logic
review.

```bash
orchid-sdd fast start "Fix expired token refresh crash" --kind bugfix
orchid-sdd fast prompt add "Guard token refresh against expired sessions"
orchid-sdd fast plan
orchid-sdd prompt start P-001
orchid-sdd prompt complete P-001 --note "regression test added"
orchid-sdd fast review --evidence reviews/batch-cr.md
orchid-sdd close --approve
```

- G1–G3 and G6 are recorded as `skipped`; G4 is fast-tracked. Nothing is rewritten
  as “passed”.
- There is no per-prompt adversarial CR. One independent batch CR reviews the
  whole intervention after every prompt is done or waived, then records G5.
- Handover is optional (`fast_dev.handover: when_relevant|always|never`).
- `fast_dev.max_prompts` stops a “fast” change from becoming an unplanned project.

Details: **[Fast dev interventions](docs/reference/fast-dev.md)**.

---

## Personas

Personas are explicit roles with a mission, phase assignments and decision rights.
They keep the agent from collapsing product, engineering, test and security
judgement into one voice.

The default cast is:

| Persona | Role | Default authority |
|---|---|---|
| **PM / PO** | Product meaning, scope and acceptance | Blocking on business meaning |
| **DEV** | Implementation and technical trade-offs | Advisory |
| **QE** | Test strategy, failure modes and evidence | Blocking on test gaps |

Optional roles include `TECH_LEAD`, `ARCHITECT`, `DBA`, `DEVOPS`, `SECURITY` and
`UX`. Each has a concise active contract in `.skill/personas/` and a detailed
dossier in [`docs/personas/`](docs/personas/).

```bash
orchid-sdd persona list
orchid-sdd persona show SECURITY
```

Custom roles live in `.orchid/personas/<ID>.md`; enable them in
`personas.enabled`, then assign them to phases or reviews. Details:
**[Personas](docs/reference/personas.md)**.

---

## Steering and patterns

The **constitution** says how code is written everywhere. **Steering** is the
selectable, phase-aware layer for explicit project decisions: architecture
boundaries, examples, style, repository flow and process rules.

Each rule is a Markdown file with YAML front matter:

```md
---
id: project-api-boundaries
title: API boundaries
kind: architecture
authority: blocking
phases: [discovery, assessment, logic_review]
---
# Rule
HTTP handlers do not contain domain rules.
```

Core rules ship enabled by default: `architecture-boundaries`,
`solid-principles`, `dependency-inversion-container`, `code-style`,
`code-examples`, `repository-flow`, `saga-pattern`, `discovery-steering` and
`logic-review-steering`.

Optional presets cover:

| Category | Examples |
|---|---|
| **Architecture** | hexagonal, onion, clean, DDD, CQRS, event-driven |
| **Repository flow** | trunk-based, Git-flow, XP mainline |
| **Code style** | TypeScript, Go, Python, PHP, Rust, Java, Ruby, SonarQube |
| **Process** | discovery evidence, logic-review coverage |

Enable presets at setup:

```bash
orchid-sdd setup --yes \
  --steering-preset architecture-hexagonal \
  --steering-preset repository-trunk-based
```

Inspect the effective pack:

```bash
orchid-sdd steering list
orchid-sdd steering context --phase discovery
orchid-sdd steering show architecture-boundaries --examples
```

Details, override rules and the full core-rule table:
**[Steering](docs/reference/steering.md)**. What each architecture/repository
preset means and when to choose it: **[Patterns](docs/reference/patterns.md)**.

---

## Agent contexts

orchid-sdd keeps two agent-context flows deliberately separate:

| Flow | Owner | Where | Kept for |
|---|---|---|---|
| **Project context** | You | `AGENTS.md`, nested `AGENTS.md` | Working with or without orchid-sdd |
| **Development context** | orchid-sdd | `.orchid/agents/` | Optimising each orchid-sdd task |

### Project `AGENTS.md` maintenance

Setup **appends** a managed block and never rewrites your prose. Nested
`AGENTS.md` files are respected as domain context. The maintenance step is part of
the workflow:

```bash
orchid-sdd agents project list
orchid-sdd agents project add src/orders   # optional nested skeleton
orchid-sdd agents project sync             # refresh the managed block + record hashes
```

At the end of every iteration you update the root and relevant nested project
files, then run `agents project sync`. The CLI records the hashes so closure can
prove the step happened; it does not decide what your project docs should say.

### Development context and the switch

`setup` and `migrate init` generate a nested development dataset under
`.orchid/agents/` from the existing agent context and the detected code domains:

```text
.orchid/agents/
├── contexts.yml            # folder → context mapping
├── agents/root/AGENTS.md   # orchestrator contract
├── agents/src-api/AGENTS.md
├── sources/                # preserved project context for integration
├── MANIFEST.json
└── runtime/                # generated activation state (Git-ignored)
```

When an iteration starts, orchid-sdd switches the visible `AGENTS.md` files to
the development context and preserves your originals. It uses
[`agent-contexts`](https://www.npmjs.com/package/agent-contexts) when available
and a deterministic native fallback otherwise. The switch is restored by
`orchid-sdd agents off`, by `abandon`, and before closure, so your project files
come back exactly as they were.

```bash
orchid-sdd agents status
orchid-sdd agents on        # manual switch
orchid-sdd agents off       # restore project AGENTS.md
orchid-sdd agents sync      # refresh the dataset + record its iteration evidence
```

New projects set `agents.maintenance: required`: `close --approve` refuses until
`agents project sync` and `agents sync` have been run for the iteration. Use
`--skip-agents` only for an explicit exception. Existing configs without an
`agents` key get the non-blocking `warn` mode.

Keep the two boundaries clean:

- run `agents off` before manual Git commits; never commit a switched
  `AGENTS.md` or `contexts.lock` (the generated CI workflow and `doctor` guard
  both fail on them);
- prompts cannot write `AGENTS.md` or `.orchid/agents/**`; `prompt validate` and
  `prompt start` reject that scope.

Full contract: **[Agent contexts](docs/reference/agent-contexts.md)**.

## Customization

orchid-sdd is designed to be customized without forking it. The skill package
owns defaults and the CLI; your project owns policy.

| Surface | Where | What you can change |
|---|---|---|
| Project settings | `orchid-sdd.yml` | Paths, profiles, execution, reviews, governance, sources |
| Personas | `.orchid/personas/*.md` + `personas.enabled` | Add a role, override phases/authority |
| Lifecycle | `.orchid/phases/*.md` + `lifecycle.*` | Add/disable/reorder phases and gates |
| Steering | `.orchid/steering/*.md` + `steering.phases` | Add or override architecture/style/repository rules |
| Constitution | `constitution_folder` | Project-wide engineering rules and includes |
| Templates | `customizations_folder` | PRD, TRD, prompt, CR, handover and tour templates |
| Agent contexts | `.orchid/agents/` + `agents.*` | Nested development contexts, switch mode, maintenance policy |
| Workspace repos | `workspace.repos[]` + `<repo>/orchid-sdd.yml` | Add repos, per-repo tests/personas/constitution |
| Execution/review policy | `execution.*`, `reviews.*`, `governance.*` | Parallelism, isolation, test commands, review routing, approvals |

### Adding a phase

The lifecycle is now data-driven. A phase is a Markdown file with YAML front
matter, and the effective order is configuration:

1. add `.orchid/phases/security-review.md` (or copy
   `.skill/templates/phases/phase.md`);
2. give it an `id`, `title`, `kind`, `gate`, `gate_title` and optional
   `requires`/`checks`/`personas`;
3. add or reorder it in `lifecycle.order`, or disable an existing phase with
   `lifecycle.disabled`;
4. inspect with `orchid-sdd phases list`, `phases gates` and `phases show <id>`;
5. run it with `orchid-sdd phase security_review` and pass its gate.

Example:

```yaml
lifecycle:
  order: [intent, discovery, assessment, security_review, planning, build, logic_review, closure, handover]
  disabled: []
  phases:
    security_review:
      gate_owner: human
  gates:
    G3:
      title: Technical assessment accepted
```

If `requires` is omitted, the phase is linked to the previous enabled phase's
gate. Disabling a phase therefore bridges its predecessor gate to the next phase
instead of deadlocking the lifecycle. `required: true` phases (setup and closure)
cannot be disabled. Custom gate ids must be unique; use a prefix such as `G-SEC`.

Details and a worked example:
**[Customizable lifecycle](docs/reference/lifecycle.md)** and
**[Customization](docs/reference/customization.md#adding-a-phase)**.

The complete option-by-option reference is in
**[Configuration](docs/reference/configuration.md)**.

---

## Workspace and migration

### Workspace mode

If the project root contains several Git repositories, orchid-sdd stays at the
root and treats each nested repo as a unit of work:

```bash
orchid-sdd setup --workspace --profile monorepo
```

One root owns `.knowledge`, `.orchid`, state and audit. Each repo gets a small
`extends` fragment for tests, personas and constitution. Cross-repo edges are
tracked explicitly in `.orchid/cross-repo-dependencies.md` and validated with
`dependencies check`.

See **[Workspace mode](docs/reference/workspace.md)**.

### Migration

`migrate` converts an existing project or workspace without throwing away its
history:

```bash
orchid-sdd migrate scan
orchid-sdd migrate init --profile monorepo
# the agent reconstructs memory from Git, specs and ADRs
orchid-sdd migrate finalize
```

The CLI scans, backs up and scaffolds; an LLM agent reconstructs the semantic
memory and proposes project code examples for approval. Details:
**[Migration](docs/reference/migration.md)**.

---

## Memory and auditability

The memory graph is what keeps the workflow from becoming a pile of chat logs:

- every requirement, decision, question and code unit is a node with a UUIDv7,
  description, topics and provenance;
- significant code carries one `ORCHID-MEM: <uuid> — <short behaviour>` anchor;
- the explanation and history live in a UUID-named docblock;
- `record` writes, `recall` retrieves, `index` projects, `lint` checks;
- events are append-only; the manifest and indexes are generated projections.

```bash
orchid-sdd record --type Decision --alias ADR-001 \
  --description "SQLite is the local storage backend." \
  --topics storage,sqlite,decisions \
  --artifact assessment/adr/ADR-001.md

orchid-sdd recall storage --summary
orchid-sdd lint --check
```

Read **[Memory model](docs/reference/memory.md)** for node types, recall modes,
docblock rules and the versioned/generated file split.

---

## Operations

Useful checks for local work and CI:

```bash
orchid-sdd doctor --ci
orchid-sdd index --check
orchid-sdd lint --check
npm test
```

The test suite covers setup, doctor, config validation, memory, gates, lifecycle,
waves, worktrees, leases, workspace mode, migration, personas, steering, model
routing, handoffs, the specification workshop and adoption, fast interventions,
configurable phase catalogs and gates, and the project/development agent-context
lifecycle in both library and native modes.

Repository layout, test/benchmark instructions, CI checks and current limits are
in **[Operations](docs/reference/operations.md)**.

---

## Documentation map

| I want to… | Read |
|---|---|
| Install with my agent | [Installation and agent setup](docs/reference/installation.md) |
| Look up a command | [CLI reference](docs/reference/cli.md) |
| Understand the lifecycle | [Phases and gates](docs/reference/phases.md) |
| Add, disable or reorder phases and gates | [Customizable lifecycle](docs/reference/lifecycle.md) |
| Define a specification with personas | [Specification definition](docs/reference/spec-definition.md) |
| Run a fast fix/maintenance iteration | [Fast dev interventions](docs/reference/fast-dev.md) |
| Understand the actors | [Architecture](docs/reference/architecture.md) |
| Configure the project | [Configuration](docs/reference/configuration.md) |
| Route a task to an expected agent/model | [Models and efforts](docs/reference/configuration.md#models-and-efforts) |
| Add a persona/rule/template/phase | [Customization](docs/reference/customization.md) |
| Understand memory and recall | [Memory model](docs/reference/memory.md) |
| Use several repositories | [Workspace mode](docs/reference/workspace.md) |
| Convert a legacy project | [Migration](docs/reference/migration.md) |
| Choose architecture/style presets | [Patterns](docs/reference/patterns.md) |
| Maintain project and development agent contexts | [Agent contexts](docs/reference/agent-contexts.md) |
| Run checks and tests | [Operations](docs/reference/operations.md) |
| Read the full specification | [Design document](docs/orchid-sdd-design.md) |

## License

MIT.
