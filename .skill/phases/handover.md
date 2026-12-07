---
id: handover
title: Handover
kind: lifecycle
order: 80
command: handover
role: handover
gate: G8
gate_title: Handover accepted
gate_owner: human
gate_evidence: HANDOVER.md + tour.md verified
checks: [handover_docs]
personas: [PM, TECH_LEAD]
artifacts: [handover/HANDOVER.md, handover/tour.md]
next_action: "Ask \"Do you want to start the technical handover?\" If yes, run `orchid-sdd handover`, then `orchid-sdd handover --approve`."
---
# Handover

Let a human or a new agent understand the change without reconstructing the
whole history. Handover is optional for fast interventions and can be disabled
in the lifecycle configuration.
