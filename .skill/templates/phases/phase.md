---
id: security_review
title: Security review
kind: lifecycle
order: 45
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
next_action: "Run `orchid-sdd phase security_review`, write reviews/security-review.md, then pass G-SEC."
---
# Security review

Describe the purpose of the phase, its inputs, its checks, and the evidence that
must exist before its gate can pass.

- `requires` is optional; when omitted, orchid-sdd links the phase to the previous
  enabled lifecycle phase's gate.
- `kind: lifecycle` phases appear in the lifecycle order. Use `kind: subphase`
  for an internal step such as `code_review`.
- `gate` must be unique across active phases. Use a project prefix such as
  `G-SEC` for custom gates.
- `required: true` phases cannot be disabled.
