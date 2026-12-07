---
id: logic_review
title: Logic review
kind: lifecycle
order: 60
command: review
role: logic_review
gate: G6
gate_title: Logic review passed
gate_owner: human
gate_evidence: scenarios verified; steering review complete; no open business or blocking findings; scope matches intent
checks: [prompts]
personas: [PM]
artifacts: [reviews/logic-review.md, reviews/steering-review.md]
next_action: "Verify scenarios and steering, write reviews/logic-review.md and reviews/steering-review.md; ask the human \"Approve the changes and move forward.\" Then `orchid-sdd gate pass G6 --evidence reviews/logic-review.md`."
---
# Logic review

Verify that the implemented behaviour means what the business asked for,
independently of code quality. Technical findings go back to code review.
