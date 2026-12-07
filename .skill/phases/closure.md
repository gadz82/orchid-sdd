---
id: closure
title: Closure
kind: lifecycle
order: 70
required: true
command: close
role: closure
gate: G7
gate_title: Closure complete
gate_owner: human
gate_evidence: prompts done/waived; audit archived; integration merged; prompt branches deleted; release notes written
next_action: "Run `orchid-sdd close --approve` after the required gate is passed."
---
# Closure

Freeze the iteration, preserve the audit trail, and leave the repository in a
releasable state. Closure is required for every iteration.
