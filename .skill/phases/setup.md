---
id: setup
title: Setup
kind: bootstrap
order: 0
required: true
gate: G0
gate_title: Setup valid
gate_owner: setup
gate_evidence: config valid; paths exist; manifest v0 created
next_action: "Run `orchid-sdd setup`."
---
# Setup

Provision the project workspace, validate the toolchain, and write the first
manifest. Setup is the only phase that runs before an iteration exists.
