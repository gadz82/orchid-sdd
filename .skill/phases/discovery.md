---
id: discovery
title: Discovery
kind: lifecycle
order: 20
command: discover
gate: G2
gate_title: Discovery signed off
gate_owner: agent
gate_evidence: impact, boundaries, Gherkin, consistency report, steering constraints; no blocking questions or recorded assumptions
personas: [PM]
artifacts: [discovery/raw-input.md, discovery/impact.md, discovery/gherkin, discovery/questions, discovery/consistency-report.md, discovery/steering.md]
next_action: "Apply steering, capture discovery/Gherkin/questionnaires, write discovery/steering.md; then `orchid-sdd gate pass G2 --evidence discovery/gherkin`."
---
# Discovery

Turn intent into testable requirements and observable scenarios. Capture raw
user input before paraphrasing, convert steering into requirements or questions,
and run the consistency scan against the manifest.
