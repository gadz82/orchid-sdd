import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cli, iterationDir, readJson, setup, start, tmp } from "./helpers.mjs";

const SPEC_TITLE = "Add passkey login for returning customers";
const ITERATION_TITLE = "Add passkey login to the customer portal for returning users";

function must(result) {
  assert.equal(result.code, 0, result.all);
  return result;
}

function specRoot(root) {
  const dir = path.join(root, ".knowledge", "specs");
  return path.join(dir, fs.readdirSync(dir).filter((entry) => !entry.startsWith("."))[0]);
}

function specId(root) {
  return path.basename(specRoot(root));
}

function writeValidSpec(root, { unresolved = false } = {}) {
  const file = path.join(specRoot(root), "spec.md");
  fs.writeFileSync(
    file,
    `# Specification — ${SPEC_TITLE}

- Spec ID: ${specId(root)}
- Status: Draft

## Problem

Returning customers must remember passwords and are exposed to phishing.

## Goals and success measures

At least 60% of returning customers enroll a passkey within 90 days.

## Users and personas

Returning customers are primary; support agents are secondary. PM and SECURITY shaped the decision.

## Scope and non-goals

In scope: passkey enrollment and sign-in. Out of scope: recovery flows.

## Requirements

- R-001: A returning customer can enroll a passkey after signing in.
- R-002: A returning customer can sign in with a passkey without a password.

## Scenarios

\`\`\`gherkin
@req:R-002
Scenario: Returning customer signs in with a passkey
  Given a customer has enrolled a passkey
  When they choose passkey sign-in
  Then they reach the account without a password
\`\`\`

## Constraints and steering

The auth boundary stays inside the identity module; no domain rules in HTTP handlers.

## Decisions

Passkeys are primary; passwords remain visible for 90 days.

## Risks and assumptions

Enrollment may be lower on older devices.

## Open questions

${unresolved ? "- Q-001 remains open." : "None."}
`,
    "utf8",
  );
}

test("a specification is discussed, approved, and adopted by an iteration", () => {
  const root = tmp();
  setup(root);
  const started = must(
    cli(root, "spec", "start", SPEC_TITLE, "--persona", "PM", "--persona", "DEV", "--json"),
  );
  const payload = JSON.parse(started.out);
  assert.equal(payload.status, "draft");
  assert.deepEqual(payload.personas, ["PM", "DEV"]);
  assert.equal(readJson(path.join(root, ".orchid", "state.json")).activeSpec, payload.id);

  assert.match(
    must(cli(root, "spec", "message", "PM", "--content", "The customer wants a passwordless option.", "--kind", "proposal")).out,
    /Recorded proposal from PM/,
  );
  must(cli(root, "spec", "message", "USER", "--content", "Passkeys first, passwords for 90 days.", "--kind", "decision"));
  must(cli(root, "spec", "persona", "add", "SECURITY", "--reason", "Authentication threat model"));
  must(cli(root, "spec", "question", "add", "What happens to passwords during the transition?", "--blocking"));
  must(cli(root, "spec", "question", "resolve", "Q-001", "--answer", "Passwords remain for 90 days."));

  const context = must(cli(root, "spec", "context", "PM"));
  assert.match(context.out, /Product Manager/);
  assert.match(context.out, /Passkeys first/);
  assert.match(context.out, /No open questions\./);

  writeValidSpec(root);
  assert.match(must(cli(root, "spec", "finish")).out, /is ready/);
  assert.match(must(cli(root, "spec", "approve")).out, /approved/);
  const approved = readJson(path.join(specRoot(root), "session.json"));
  assert.equal(approved.status, "approved");
  assert.ok(approved.specHash);

  const iteration = must(cli(root, "start", ITERATION_TITLE, "--spec", specId(root)));
  assert.match(iteration.out, /spec: .* adopted/);
  assert.ok(fs.existsSync(path.join(iterationDir(root), "intent", "specification.md")));
  assert.ok(fs.existsSync(path.join(iterationDir(root), "intent", "prd.md")));
  assert.ok(fs.existsSync(path.join(iterationDir(root), "intent", "spec-source.md")));
  const adopted = readJson(path.join(specRoot(root), "session.json"));
  assert.equal(adopted.status, "adopted");
  assert.equal(adopted.adoptedIteration, path.basename(iterationDir(root)));
  assert.equal(readJson(path.join(root, ".orchid", "state.json")).activeSpec, null);
});

test("a fixed cast can disable runtime persona additions", () => {
  const root = tmp();
  setup(root);
  must(
    cli(
      root,
      "spec",
      "start",
      SPEC_TITLE,
      "--persona",
      "PM",
      "--persona",
      "DEV",
      "--fixed",
      "--no-persona-additions",
      "--json",
    ),
  );
  const denied = cli(root, "spec", "persona", "add", "SECURITY");
  assert.equal(denied.code, 1, denied.all);
  assert.match(denied.all, /fixed cast/);

  const removed = cli(root, "spec", "persona", "remove", "DEV");
  assert.equal(removed.code, 1, removed.all);
  assert.match(removed.all, /fixed specification cast/);
});

test("finish refuses incomplete specifications and unresolved blocking questions", () => {
  const root = tmp();
  setup(root);
  must(cli(root, "spec", "start", SPEC_TITLE, "--json"));

  const incomplete = cli(root, "spec", "finish");
  assert.equal(incomplete.code, 1, incomplete.all);
  assert.match(incomplete.all, /section .* is empty|missing the/);

  writeValidSpec(root, { unresolved: true });
  must(cli(root, "spec", "question", "add", "What happens to passwords during the transition?", "--blocking"));
  const unresolved = cli(root, "spec", "finish");
  assert.equal(unresolved.code, 1, unresolved.all);
  assert.match(unresolved.all, /unresolved blocking question/);

  must(cli(root, "spec", "question", "defer", "Q-001", "--assumption", "Passwords remain for 90 days.", "--risk", "Users may stay on passwords."));
  assert.match(must(cli(root, "spec", "finish")).out, /is ready/);
});

test("spec status and resume rebuild the active specification cursor", () => {
  const root = tmp();
  setup(root);
  const started = must(cli(root, "spec", "start", SPEC_TITLE, "--json"));
  const id = JSON.parse(started.out).id;
  const stateFile = path.join(root, ".orchid", "state.json");
  const state = readJson(stateFile);
  state.activeSpec = null;
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);

  must(cli(root, "resume"));
  assert.equal(readJson(stateFile).activeSpec, id);
  const status = must(cli(root, "spec", "status", "--json"));
  assert.equal(JSON.parse(status.out).session.id, id);
});
