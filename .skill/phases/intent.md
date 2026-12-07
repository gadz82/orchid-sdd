---
id: intent
title: Intent
kind: lifecycle
order: 10
gate: G1
gate_title: Intent approved
gate_owner: human
gate_evidence: title validated; PRD and TRD complete; no unresolved blocking questions
personas: [PM]
artifacts: [intent/title.md, intent/prd.md, intent/trd.md]
next_action: "Ask whether to create a feature branch and which base (main/develop); write intent/prd.md and intent/trd.md, then `orchid-sdd gate pass G1 --evidence intent/prd.md`."
---
# Intent

Establish what changes, why, for whom, and how success will be measured before
any implementation prompt exists. The agent asks whether to create a
feature/integration branch and records the answer in `intent/trd.md`.
