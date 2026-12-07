# Customizable lifecycle: phases and gates

[Back to README](../../README.md) · [Reference index](README.md)

The orchid-sdd lifecycle is data-driven. Each phase is a Markdown file with YAML
front matter. The shipped catalog lives in `.skill/phases/`; project phases and
overrides live in `.orchid/phases/`; `orchid-sdd.yml` controls which phases are
enabled, their order, and gate metadata.

This replaces the old “a new phase is a skill-package change” rule. Adding,
disabling, reordering or renaming a phase is a project configuration task.

## Default lifecycle

```text
setup → intent → discovery → assessment → planning → build → logic_review → closure → handover
 G0       G1        G2          G3          G4        G5        G6            G7        G8
```

`code_review` is a subphase inside build; it is listed for model routing and
steering but is not a separate lifecycle gate.

## Strategy

1. **One phase, one file.** `.skill/phases/<id>.md` contains the machine
   definition in front matter and the operator guidance in the body.
2. **Project overrides by id.** `.orchid/phases/<id>.md` overrides a shipped
   phase. A file with a new id adds a phase.
3. **Configuration selects the lifecycle.** `lifecycle.enabled`,
   `lifecycle.disabled`, `lifecycle.order`, `lifecycle.phases` and
   `lifecycle.gates` decide the effective set.
4. **Gates are phase exits.** A lifecycle phase declares one `gate`. The gate
   belongs to the phase; disabling the phase removes its gate from the effective
   lifecycle.
5. **Requirements are inferred unless explicit.** If `requires` is omitted, the
   phase requires the previous enabled phase's gate. This is what makes
   disabling or reordering safe: the chain is rebuilt automatically.
6. **Validation is centralized.** The catalog rejects duplicate phase ids,
   duplicate gate ids, duplicate commands, duplicate roles, disabled required
   phases, unknown order entries, inactive gate references and unknown phase
   references in models/steering config.

## Phase file format

```md
---
id: security_review
title: Security review
kind: lifecycle
order: 35
required: false
command: null
role: null
gate: G-SEC
gate_title: Security review passed
gate_owner: human
gate_evidence: threat model reviewed; no unresolved blocking finding
requires: []
checks: []
personas: [SECURITY]
artifacts: [reviews/security-review.md]
next_action: "Run `orchid-sdd phase security_review` and pass G-SEC."
---
# Security review

What the phase checks, what evidence it needs, and how it hands off.
```

### Front matter fields

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Lowercase snake_case identity; also the file name by convention |
| `title` | yes | Human-readable name |
| `kind` | no | `lifecycle` (default), `bootstrap` (setup), or `subphase` (code_review) |
| `order` | no | Sort key when `lifecycle.order` does not list the phase |
| `required` | no | `true` phases cannot be disabled (setup and closure) |
| `command` | no | Built-in command alias, such as `discover`, `assess`, `plan`, `build`, `review`, `close`, `handover` |
| `role` | no | Stable role: `build`, `logic_review`, `closure`, `handover`, `code_review` |
| `gate` | lifecycle yes | Exit gate id, for example `G3` or `G-SEC` |
| `gate_title` | no | Human-readable gate title |
| `gate_owner` | no | `setup`, `human`, `agent`, or `reviewer` |
| `gate_evidence` | no | Required evidence description |
| `requires` | no | Explicit entry gate list; omit to inherit the previous enabled phase's gate |
| `checks` | no | Built-in checks: `gherkin`, `prompts`, `handover_docs` |
| `personas` | no | Persona ids active in this phase |
| `artifacts` | no | Expected artifact paths |
| `next_action` | no | The next-step text shown by `status` and phase commands |

## Configuration

```yaml
lifecycle:
  folder: .orchid/phases
  enabled: []                 # re-enable a shipped phase
  disabled: [assessment]      # disable a phase; its gate is removed
  order: [intent, discovery, assessment, security_review, planning, build, logic_review, closure, handover]
  phases:
    security_review:
      gate_owner: human
      gate_evidence: threat model reviewed
      requires: [G3]          # optional explicit override
    planning:
      title: Delivery planning
  gates:
    G3:
      title: Technical assessment accepted
      owner: agent
      evidence: impact and options reviewed
```

- `lifecycle.order` is optional. Listed phases come first in that order; enabled
  lifecycle phases not listed follow by their `order` field. Non-lifecycle
  phases (`code_review`, `setup`) are not placed in the lifecycle order.
- `disabled` removes a phase and its gate from the effective lifecycle. The next
  phase inherits the previous enabled gate, so disabling `assessment` makes
  `planning` require `G2` instead of `G3`.
- `enabled` re-enables a shipped phase that was disabled by a project phase file
  or a previous setting.
- `lifecycle.phases.<id>` overrides any front-matter field. The phase must exist
  as a file; add `.orchid/phases/<id>.md` first.
- `lifecycle.gates.<id>` overrides a gate title, owner or evidence description.
  The gate must still be active.
- `required: true` phases cannot be disabled. Setup and closure are required;
  `handover` is optional and can be disabled.

## Commands

```bash
orchid-sdd phases list
orchid-sdd phases show security_review
orchid-sdd phases gates
orchid-sdd phases validate

# Run a configured phase by id
orchid-sdd phase security_review

# Pass its gate
orchid-sdd gate pass G-SEC --note "threat model reviewed"
```

The built-in commands remain aliases for the default phases:
`discover`, `assess`, `plan`, `build`, `review`, `close`, `handover`. If a
phase is disabled, its command is disabled too.

## Worked example: add a security review between assessment and planning

1. Create `.orchid/phases/security_review.md` from
   `.skill/templates/phases/phase.md` and set `gate: G-SEC`.
2. Add the phase between `assessment` and `planning` in `lifecycle.order`.
3. Inspect:

   ```bash
   orchid-sdd phases list
   orchid-sdd phases gates
   ```

4. In an iteration: pass `G3`, run `orchid-sdd phase security_review`, record
   `reviews/security-review.md`, then pass `G-SEC`. `plan` now requires `G-SEC`.

## Reordering and disabling

- Reordering only changes the inferred `requires` chain. An explicit `requires`
  list is preserved as written.
- Disabling `logic_review` makes closure require the build gate (`G5`) instead of
  `G6`; the `review` command is disabled.
- Disabling `handover` removes `G8` from new iterations. `handover` reports that
  the phase is disabled; closure no longer prompts for it.
- Disabling `intent` makes `start` enter the first enabled lifecycle phase. The
  iteration title artifact is still written for traceability.
- Disabling `build` prevents `fast start`; fast interventions need a build phase
  and a closure phase.

## Safety rules

- Do not edit `.skill/phases/` in a project; override under `.orchid/phases/`.
- Keep gate ids unique and stable. A renamed gate creates a different gate in
  future iterations; historical events keep the old id.
- `required` phases cannot be disabled. If you need a different terminal flow,
  change the phase definition, not the required flag.
- Custom phases still use the same evidence discipline: a gate passes only with
  `--evidence` or `--note`, and the agent must not auto-pass it.
- `phases validate` is a quick structural check; `doctor` validates the full
  configuration, personas, steering and projection.

## Related reference

- [Phases and gates](phases.md)
- [Configuration](configuration.md#lifecycle)
- [Customization](customization.md#adding-a-phase)
- [CLI reference](cli.md#lifecycle)
- [Full design specification](../orchid-sdd-design.md)
