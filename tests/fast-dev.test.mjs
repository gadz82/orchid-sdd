import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cli, iterationDir, readJson, setup, tmp } from "./helpers.mjs";

const TITLE = "Fix expired token refresh crash in the session middleware";

function must(result) {
  assert.equal(result.code, 0, result.all);
  return result;
}

function promptFile(root) {
  return path.join(iterationDir(root), "plan", "prompts", "P-001.md");
}

function writePrompt(root, { dependsOn = [] } = {}) {
  fs.writeFileSync(
    promptFile(root),
    `---
id: P-001
type: build
title: Guard token refresh against expired sessions
wave: 1
depends_on: [${dependsOn.join(", ")}]
personas: [DEV, QE]
scope:
  write: [src/auth/refresh.ts]
  read: [src/auth]
deliverables:
  code: [src/auth/refresh.ts]
  tests:
    unit: [tests/auth/refresh.test.ts]
    integration: []
    e2e: []
acceptance: ["npm test"]
memory_refs: []
constitution_refs: []
dependency_refs: []
estimate: S
---

# Task
Reject an expired refresh token without throwing.

# Constraints
Keep the existing error contract; add a regression test.

# Out of scope
Rotation policy changes.

# Report back
Write blockers to \`plan/prompts/_bus/outbox/P-001/\`.
`,
    "utf8",
  );
}

function startFast(root, ...extra) {
  return must(cli(root, "fast", "start", TITLE, "--kind", "bugfix", ...extra));
}

test("a fast intervention starts at build, batches CR, and closes without logic review", () => {
  const root = tmp();
  setup(root);
  const started = startFast(root);
  assert.match(started.out, /G1, G2, G3, G6 skipped; G4 fast-tracked/);

  const state = readJson(path.join(root, ".orchid", "state.json"));
  assert.equal(state.phase, "build");
  assert.equal(state.iterationMode, "fast");
  assert.equal(state.iterationKind, "bugfix");
  assert.equal(state.gates.G1, "skipped");
  assert.equal(state.gates.G2, "skipped");
  assert.equal(state.gates.G3, "skipped");
  assert.equal(state.gates.G4, "passed");
  assert.equal(state.gates.G6, "skipped");

  must(cli(root, "fast", "prompt", "add", "Guard token refresh against expired sessions"));
  writePrompt(root);
  assert.match(must(cli(root, "fast", "plan")).out, /Fast plan ready: 1 prompt/);
  assert.equal(readJson(path.join(iterationDir(root), "plan", "plan.json")).mode, "fast");
  assert.equal(readJson(path.join(iterationDir(root), "plan", "matrix.json")).prompts[0].status, "ready");
  must(cli(root, "prompt", "validate"));
  must(cli(root, "prompt", "start", "P-001", "--step", "implement"));
  must(cli(root, "prompt", "complete", "P-001", "--note", "regression test added"));

  const earlyClose = cli(root, "fast", "close", "--approve", "--skip-agents");
  assert.equal(earlyClose.code, 1, earlyClose.all);
  assert.match(earlyClose.all, /batch adversarial CR/);

  const noEvidence = cli(root, "fast", "review");
  assert.equal(noEvidence.code, 1, noEvidence.all);
  assert.match(noEvidence.all, /batch CR evidence is missing/);

  const reviews = path.join(iterationDir(root), "reviews");
  fs.mkdirSync(reviews, { recursive: true });
  fs.writeFileSync(
    path.join(reviews, "batch-cr.md"),
    "# Batch CR\n\n## Verdict\n\nPass. The regression test covers the expired token path.\n",
    "utf8",
  );
  must(cli(root, "fast", "review", "--evidence", "reviews/batch-cr.md"));
  const reviewed = readJson(path.join(root, ".orchid", "state.json"));
  assert.equal(reviewed.phase, "code_review");
  assert.equal(reviewed.gates.G5, "passed");
  assert.equal(reviewed.gates.G6, "skipped");

  const standardReview = cli(root, "review");
  assert.equal(standardReview.code, 1, standardReview.all);
  assert.match(standardReview.all, /fast intervention/);

  const noApproval = cli(root, "fast", "close");
  assert.equal(noApproval.code, 1, noApproval.all);
  assert.match(noApproval.all, /human approval/);
  const closed = must(cli(root, "fast", "close", "--approve", "--skip-agents"));
  assert.match(closed.out, /Fast intervention complete/);
  const finalState = readJson(path.join(root, ".orchid", "state.json"));
  assert.equal(finalState.phase, "closed");
  assert.equal(finalState.activeIteration, null);
  assert.equal(finalState.gates.G7, "passed");
  assert.equal(finalState.gates.G8, "pending");
});

test("fast start enforces one active iteration and supports spec adoption", () => {
  const root = tmp();
  setup(root);
  must(cli(root, "spec", "start", "Add passkey login for returning customers", "--json"));
  const specDir = path.join(
    root,
    ".knowledge",
    "specs",
    fs.readdirSync(path.join(root, ".knowledge", "specs")).filter((entry) => !entry.startsWith("."))[0],
  );
  fs.writeFileSync(
    path.join(specDir, "spec.md"),
    `# Specification — Add passkey login for returning customers

## Problem
Returning customers need a passwordless path.

## Goals and success measures
At least 60% enroll a passkey in 90 days.

## Users and personas
Returning customers.

## Scope and non-goals
Passkey sign-in only.

## Requirements
- R-001: A returning customer can sign in with a passkey.

## Scenarios
\`\`\`gherkin
@req:R-001
Scenario: Passkey sign-in
  Given an enrolled passkey
  When the customer signs in
  Then no password is required
\`\`\`

## Constraints and steering
Keep the auth boundary inside the identity module.

## Decisions
Passkeys are primary for 90 days.

## Risks and assumptions
Older devices may not support WebAuthn.

## Open questions
None.
`,
    "utf8",
  );
  must(cli(root, "spec", "finish", "--approve"));
  const specId = path.basename(specDir);
  startFast(root, "--spec", specId);
  assert.ok(fs.existsSync(path.join(iterationDir(root), "intent", "specification.md")));
  assert.ok(fs.existsSync(path.join(iterationDir(root), "intent", "change.md")));
  const adopted = readJson(path.join(specDir, "session.json"));
  assert.equal(adopted.status, "adopted");

  const second = cli(root, "fast", "start", TITLE);
  assert.equal(second.code, 1, second.all);
  assert.match(second.all, /already active/);
});

test("fast review refuses open prompts and reports prompt status", () => {
  const root = tmp();
  setup(root);
  startFast(root);
  must(cli(root, "fast", "prompt", "add", "Guard token refresh against expired sessions"));
  writePrompt(root);
  must(cli(root, "fast", "plan"));
  const review = cli(root, "fast", "review");
  assert.equal(review.code, 1, review.all);
  assert.match(review.all, /prompts are not done: P-001:ready/);
  const status = must(cli(root, "fast", "status", "--json"));
  const payload = JSON.parse(status.out);
  assert.equal(payload.phase, "build");
  assert.deepEqual(payload.prompts, ["P-001:ready"]);
});

test("gate G6 and G4 bypasses stay consistent in fast mode", () => {
  const root = tmp();
  setup(root);
  startFast(root);
  const g6 = cli(root, "gate", "pass", "G6", "--note", "should not happen");
  assert.equal(g6.code, 1, g6.all);
  assert.match(g6.all, /G6 stays skipped/);
  const g1 = cli(root, "gate", "pass", "G1", "--note", "should not happen");
  assert.equal(g1.code, 1, g1.all);
  assert.match(g1.all, /skipped by the fast intervention policy/);
  const g4 = cli(root, "gate", "pass", "G4", "--evidence", "plan/fast-track.md");
  assert.equal(g4.code, 0, g4.all);
});

test("resume rebuilds a fast iteration's phase and skipped gates", () => {
  const root = tmp();
  setup(root);
  startFast(root);
  const stateFile = path.join(root, ".orchid", "state.json");
  const state = readJson(stateFile);
  state.phase = "setup";
  state.activeIteration = null;
  state.iterationMode = null;
  for (const gate of Object.keys(state.gates)) state.gates[gate] = "pending";
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  must(cli(root, "resume"));
  const resumed = readJson(stateFile);
  assert.equal(resumed.phase, "build");
  assert.equal(resumed.iterationMode, "fast");
  assert.equal(resumed.gates.G1, "skipped");
  assert.equal(resumed.gates.G4, "passed");
  assert.equal(resumed.gates.G6, "skipped");
});

