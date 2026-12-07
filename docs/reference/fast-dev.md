# Fast dev interventions

[Back to README](../../README.md) · [Reference index](README.md)

A fast dev intervention is the low-ceremony path for a bug fix, a small feature,
technical debt, a dependency update, a refactor, or similar developer work. It
keeps orchid-sdd's memory, artifacts, agent contexts, prompt tracking, review
evidence, and audit trail, but skips the discovery/assessment/logic-review
ceremony that would dominate a small change.

It is **not** a bypass for risky work. A breaking contract change, data
migration, security-sensitive redesign, or cross-cutting architecture change
belongs in the normal lifecycle.

## Refined requirements

1. **Start at build.** `fast start` creates the iteration directly in the build
   phase. G1 (intent), G2 (discovery), G3 (assessment), and G6 (logic review)
   are recorded as `skipped`; G4 is recorded as `passed` with a fast-track
   evidence file. Nothing pretends those gates were reviewed.
2. **Prompts still exist.** Build work is described as normal prompt contracts
   under `plan/prompts/`. `fast prompt add` creates the next `P-###` skeleton;
   `fast plan` validates the contracts and regenerates `plan.json` and
   `matrix.json` so waves, `prompt validate`, `prompt start`, and the existing
   matrix still work.
3. **No per-prompt adversarial CR.** Implementers complete prompts with tests.
   When every prompt is `done` or `waived`, one independent batch adversarial CR
   reviews the whole intervention. `fast review --evidence reviews/batch-cr.md`
   records G5 and moves to `code_review`.
4. **No Phase 6 logic review.** G6 stays `skipped`. Closure requires the batch
   CR (G5), not a logic review. A business-meaning check remains the human's
   responsibility at closure; if the change needs that review, use the normal
   lifecycle.
5. **Handover only when relevant.** `fast_dev.handover` controls the prompt after
   closure: `when_relevant` (default) tells the user it is optional,
   `always` asks for the technical handover, and `never` skips it. The
   `handover` command still works for a fast iteration when explicitly requested.
6. **Context and audit are preserved.** The iteration has `intent/`, `plan/`,
   `execution/`, `reviews/`, `audit/`, and `handover/`; prompt runs, matrix
   status, events, snapshots, and memory work exactly as in the normal flow.
7. **Agent contexts still switch.** `fast start` activates the development agent
   context, `fast review` is a normal orchestrator step, and closure restores the
   user's project `AGENTS.md` files. Prompt scopes still cannot write
   `AGENTS.md` or `.orchid/agents/**`.
8. **Existing artifacts are inputs.** A fast intervention can start from an
   approved specification (`--spec`), and the orchestrator can use `recall`,
   prior ADRs, the constitution, steering rules, and the codebase while defining
   prompts. There is no discovery artifact gate, but the evidence is still read.
9. **One active iteration.** The same root-level constraint applies. The fast
   flow also enforces a clean tree by default (`fast_dev.require_clean_tree`) and
   `--allow-dirty` is explicit.
10. **Size is bounded.** `fast_dev.max_prompts` stops a "fast" intervention from
    becoming a hidden full project. Exceeding it is a signal to use `start`.

## Commands

```bash
# Start from build; G1-G3 and G6 are skipped, G4 is fast-tracked
orchid-sdd fast start "Fix expired token refresh crash in the session middleware" \
  --kind bugfix

# Optionally seed from an approved specification
orchid-sdd fast start "Add passkey login to the customer portal" \
  --kind feature --spec 2026-12-07-add-passkey-login

# Define prompts
orchid-sdd fast prompt add "Guard token refresh against expired sessions"
# edit plan/prompts/P-001.md: scope.write, acceptance, tests, memory refs
orchid-sdd fast plan
orchid-sdd prompt validate

# Execute with the normal prompt/wave machinery
orchid-sdd prompt start P-001 --step implement
orchid-sdd prompt step P-001 --step tests
orchid-sdd prompt complete P-001 --note "regression test added"

# One batch adversarial CR for the whole intervention
orchid-sdd fast review --evidence reviews/batch-cr.md

# Close; no logic review
orchid-sdd close --approve
# or the explicit alias
orchid-sdd fast close --approve
```

Waves remain available:

```bash
orchid-sdd wave start 1
orchid-sdd prompt start P-001
orchid-sdd prompt complete P-001
orchid-sdd wave reconcile 1 --test
```

## Gate and review model

| Gate | Fast intervention |
|---|---|
| G0 Setup | Passed by setup |
| G1 Intent | Skipped; the intervention title and change statement are the scope record |
| G2 Discovery | Skipped; requirements are captured in the change statement and prompt refs |
| G3 Assessment | Skipped; prompt acceptance and tests are the technical evidence |
| G4 Plan | Passed with `plan/fast-track.md` evidence at start |
| G5 Build / batch CR | Passed after all prompts are done/waived and the batch CR evidence exists |
| G6 Logic review | Skipped by design |
| G7 Closure | Normal closure; requires G5 |
| G8 Handover | Optional, controlled by `fast_dev.handover` |

The CLI refuses `gate pass G1-G3` while they are skipped, and refuses `gate pass
G6` in fast mode. That keeps the audit record honest: "skipped" is not rewritten
as "passed".

## Prompt contracts

Fast prompts use the same front matter as standard prompts:

```yaml
---
id: P-001
type: build
title: Guard token refresh against expired sessions
wave: 1
depends_on: []
personas: [DEV, QE]
scope:
  write: [src/auth/refresh.ts]
  read: [src/auth]
acceptance: ["npm test"]
estimate: S
---
```

`fast plan` validates the same fields as `prompt validate`: required keys, known
references, disjoint waves, and valid `DEP-###` references. It writes an
array-shaped `plan.json` and `matrix.json` with `mode: fast`.

## Configuration

```yaml
fast_dev:
  enabled: true
  default_kind: bugfix            # bugfix | feature | tech-debt | dependency | refactor | maintenance | other
  max_prompts: 8
  handover: when_relevant         # when_relevant | always | never
  require_clean_tree: true
```

Fast interventions require an enabled `build` phase and an enabled `closure`
phase. The roles are stable, so renaming those phases or their gates does not
break the fast flow; disabling either role does.

## When not to use it

Use the normal lifecycle when the change:

- changes an external contract, schema, migration, or data retention rule;
- touches security or authorization boundaries in a way that needs threat modelling;
- spans several repositories with a deployment-order dependency;
- needs product/business acceptance that is not already captured in an approved
  specification;
- is large enough that the prompt count or review burden exceeds
  `fast_dev.max_prompts`.

If the intervention grows, close or abandon it and start a normal iteration. Do
not quietly promote a fast iteration into a normal one.

## Related reference

- [Specification definition](spec-definition.md)
- [Phases and gates](phases.md)
- [CLI reference](cli.md#fast-dev-intervention)
- [Configuration](configuration.md#fast-dev-intervention)
