---
id: assessment
title: Assessment
kind: lifecycle
order: 30
command: assess
gate: G3
gate_title: Assessment decided
gate_owner: human
gate_evidence: impact map, contracts, regressions, options/ADRs, go/no-go
checks: [gherkin]
personas: [TECH_LEAD, DEV, QE]
artifacts: [assessment/impact-map.md, assessment/contracts.md, assessment/regression-plan.md, assessment/negotiation.md, assessment/adr, assessment/spikes]
next_action: "Run the impact lenses and negotiation; then `orchid-sdd gate pass G3 --evidence assessment/negotiation.md`."
---
# Assessment

Determine the magnitude of impact, expose trade-offs, and obtain a decision
before planning work. A spike is time-boxed, findings-only, and never merges.
