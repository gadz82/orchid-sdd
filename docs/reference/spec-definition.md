# Specification definition

[Back to README](../../README.md) · [Reference index](README.md)

Specification definition is the **pre-iteration** flow. A cast of personas
brainstorms with the user, challenges assumptions, consults the existing memory
and codebase, and produces a frozen specification. A normal (`start`) or fast
(`fast start`) iteration can then adopt that specification as its starting
point. The specification is not itself an iteration: it has no gates, no prompt
DAG, and no release.

The CLI is the durable recorder. The orchestrator runs one fresh-context agent
per participating persona; the CLI stores turns, questions, decisions, context
packs, and the specification text.

## Refined requirements

1. **Artifact, not iteration.** A specification lives under
   `.knowledge/specs/<id>/` and survives iterations. It is linked to the
   iteration that adopts it (`spec-source.md`, session `adoptedIteration`).
2. **A real discussion.** The user talks to multiple persona agents, not one
   general assistant. Each persona challenges from its own authority and records
   contributions separately.
3. **Configured or dynamic cast.** `spec.personas` defines the initial cast.
   `spec.mode: dynamic` allows persona addition/removal at runtime.
   `spec.mode: fixed` locks the initial cast; `spec.allow_persona_additions`
   optionally permits adding specialists without allowing removals.
4. **Runtime additions are deliberate.** Every add/remove records who, when, and
   why; the cast is shown in each context pack.
5. **Existing orchid-sdd context is used.** Context packs include the persona
   contract, relevant memory nodes, open questions, decisions, transcript,
   constitution path, development-context path, and an instruction to read the
   codebase. Discovery starts from evidence, not invention.
6. **Challenging, not agreeable.** A persona must name failure modes, trade-offs,
   and unstated assumptions. Vague answers become questions, not silent
   decisions.
7. **Blocking questions are explicit.** A specification with an unresolved
   blocking question cannot finish. Deferring records the assumption and the risk.
8. **A quality bar before adoption.** The specification must contain the required
   sections, at least one written requirement (`R-###`), at least one written
   Gherkin/Given-When-Then scenario, and no open blocking question.
9. **Human approval is explicit.** `spec finish` freezes and hashes the file;
   `spec approve` (or `--approve`) records the human decision when
   `spec.require_approval` is true.
10. **Adoption is traceable.** `start --spec <id>` and `fast start --spec <id>`
    copy the specification into `intent/specification.md` and the relevant intent
    artifact, preserve the transcript, write `intent/spec-source.md`, and mark the
    session `adopted`.

## Commands

```bash
# Start a session with the configured cast
orchid-sdd spec start "Add passkey login for returning customers"

# Start with an explicit cast and allow runtime additions
orchid-sdd spec start "Add passkey login for returning customers" \
  --persona PM --persona DEV --persona SECURITY --dynamic

# Fixed cast; specialists may still be added only if enabled
orchid-sdd spec start "..." --fixed --no-persona-additions

# Inspect
orchid-sdd spec status
orchid-sdd spec show
orchid-sdd spec list

# Give a persona its context and record its contribution
orchid-sdd spec context PM
orchid-sdd spec message PM --kind proposal --content "..."
orchid-sdd spec message SECURITY --kind challenge --content "..."

# Dynamic cast
orchid-sdd spec persona add DBA --reason "Data retention question"
orchid-sdd spec persona remove UX --reason "No interface change"

# Questions
orchid-sdd spec question add "What happens to passwords during the transition?" --blocking
orchid-sdd spec question resolve Q-001 --answer "Passwords remain for 90 days."
orchid-sdd spec question defer Q-002 --assumption "..." --risk "..."

# Freeze, approve, adopt
orchid-sdd spec finish
orchid-sdd spec approve
orchid-sdd start "Add passkey login to the customer portal" --spec 2026-12-07-add-passkey-login
# or
orchid-sdd fast start "Add passkey login to the customer portal" --spec 2026-12-07-add-passkey-login
```

## Artifacts

```text
.knowledge/specs/<YYYY-MM-DD-slug>/
├── session.json        # cast, policy, status, questions, decisions, hashes
├── spec.md             # the specification; frozen by spec finish
├── transcript.md       # every recorded turn, in order
├── questions.md        # human-readable open/resolved/deferred questions
├── context/            # generated persona context packs (spec context --write)
└── attachments/        # optional source material
```

`spec.md` uses these sections:

- Problem
- Goals and success measures
- Users and personas
- Scope and non-goals
- Requirements
- Scenarios
- Constraints and steering
- Decisions
- Risks and assumptions
- Open questions

## Persona context protocol

The orchestrator should:

1. run `spec context <PERSONA> --write` for each participant;
2. start a fresh subagent with that context, one per persona;
3. ask the subagent for a position, a challenge, and the evidence behind it;
4. persist the contribution with `spec message <PERSONA> --kind ...`;
5. record each unanswered blocking point with `spec question add --blocking`;
6. bring the user into the loop with `spec message USER --kind answer|decision`;
7. iterate until every blocking question is answered or deferred;
8. write the synthesis to `spec.md`, then `spec finish` and `spec approve`.

A persona agent never writes `spec.md` directly during the discussion. The
orchestrator owns the synthesis so that one voice cannot overwrite another.

## Configuration

```yaml
spec:
  enabled: true
  personas: [PM, DEV, QE]        # initial cast (empty = PM/DEV/QE when enabled, otherwise the enabled personas)
  mode: dynamic                  # dynamic | fixed
  allow_persona_additions: true  # fixed mode may still add specialists
  min_personas: 2
  max_personas: 6
  max_rounds: 12
  context_memory_limit: 12
  require_approval: true
```

`spec.personas` must reference enabled personas. `mode: fixed` rejects removals;
with `allow_persona_additions: false` it also rejects additions. `dynamic` mode
allows both but still enforces `min_personas` and `max_personas`.

## Relationship to iterations

| Entry point | What happens to the specification |
|---|---|
| `orchid-sdd start "..." --spec ID` | Normal intent/discovery; `intent/prd.md` and `intent/specification.md` are seeded, and the transcript is kept under `discovery/spec-definition/` |
| `orchid-sdd fast start "..." --spec ID` | Fast intervention from build; `intent/change.md` and `intent/specification.md` are seeded, and the transcript is kept under `intent/spec-definition/` |
| No `--spec` | The iteration follows its normal intent/discovery process |

Adoption never edits the frozen source specification. It copies it and records
the source hash, so a closed iteration can prove which specification it started
from.

## Related reference

- [Fast dev interventions](fast-dev.md)
- [Phases and gates](phases.md)
- [Personas](personas.md)
- [CLI reference](cli.md#specification-definition)
- [Configuration](configuration.md#specification-definition)
