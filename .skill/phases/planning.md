---
id: planning
title: Planning
kind: lifecycle
order: 40
command: plan
gate: G4
gate_title: Plan approved
gate_owner: human
gate_evidence: valid DAG, disjoint waves, coverage, cost estimate within budget
personas: [TECH_LEAD, DEV, QE]
artifacts: [plan/plan.json, plan/matrix.json, plan/cost-estimate.md, plan/prompts]
next_action: "Generate the prompt DAG and cost estimate; then `orchid-sdd gate pass G4 --evidence plan/plan.json`."
---
# Planning

Turn accepted decisions into the smallest set of independent, reviewable units
of work. Every prompt cites requirements, scenarios, steering rules and an
executable acceptance command.
