---
id: build
title: Build
kind: lifecycle
order: 50
command: build
role: build
gate: G5
gate_title: Build and prompts done
gate_owner: reviewer
gate_evidence: acceptance met, tests green, CR passed, anchors/docblocks valid, merged to integration
personas: [DEV, QE]
artifacts: [execution/runs, reviews]
next_action: "Prepare a wave with `orchid-sdd wave start <N>`; start up to max_parallel prompts, then `orchid-sdd wave reconcile <N> --test`; finally `orchid-sdd gate pass G5 --note \"all prompts reviewed\"`."
---
# Build

Execute prompts with independent agents, verify the result, review it
adversarially, and merge safely. Build is where parallel waves happen.
