---
id: code_review
title: Code review
kind: subphase
order: 55
role: code_review
gate: null
personas: [QE, TECH_LEAD]
artifacts: [reviews]
next_action: "Review each prompt with a fresh-context reviewer before merging it."
---
# Code review

The per-prompt adversarial review inside Build. This is a subphase, not a
separate lifecycle gate; it is listed here so model routing and steering can
target `code_review` explicitly.
