import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cli, iterationDir, setup, start, tmp } from "./helpers.mjs";

const TITLE = "Add passkey login to the customer portal for returning users";

function must(result) {
  assert.equal(result.code, 0, result.all);
  return result;
}

function editConfig(root, replace, withText) {
  const file = path.join(root, "orchid-sdd.yml");
  const text = fs.readFileSync(file, "utf8");
  assert.ok(text.includes(replace), `config seed not found: ${replace}`);
  fs.writeFileSync(file, text.replace(replace, withText));
}

function addSecurityPhase(root) {
  fs.writeFileSync(
    path.join(root, ".orchid", "phases", "security_review.md"),
    `---
id: security_review
title: Security review
kind: lifecycle
order: 35
gate: G-SEC
gate_title: Security review passed
gate_owner: human
gate_evidence: threat model reviewed
personas: [SECURITY]
artifacts: [reviews/security-review.md]
next_action: "Run security review and pass G-SEC."
---
# Security review

Review the threat model.
`,
  );
}

function reachDiscoveryGate(root) {
  start(root, TITLE);
  must(cli(root, "gate", "pass", "G1", "--evidence", "intent/title.md"));
  must(cli(root, "discover"));
  const gherkin = path.join(iterationDir(root), "discovery", "gherkin");
  fs.mkdirSync(gherkin, { recursive: true });
  fs.writeFileSync(path.join(gherkin, "passkey.feature"), "Feature: passkey login\n");
  must(cli(root, "gate", "pass", "G2", "--evidence", "discovery/gherkin"));
}

test("the default lifecycle exposes phases and gates", () => {
  const root = tmp();
  setup(root);
  const phases = JSON.parse(must(cli(root, "phases", "list", "--json")).out);
  const ids = phases.map((phase) => phase.id);
  assert.ok(ids.indexOf("intent") < ids.indexOf("discovery"));
  assert.ok(ids.indexOf("discovery") < ids.indexOf("assessment"));
  assert.ok(ids.includes("closure"));
  assert.ok(ids.includes("handover"));
  const gates = JSON.parse(must(cli(root, "phases", "gates", "--json")).out);
  assert.deepEqual(
    gates.map((gate) => gate.id),
    ["G0", "G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8"],
  );
  assert.equal(gates.find((gate) => gate.id === "G1").owner, "human");
});

test("a project phase file adds a lifecycle phase and gate", () => {
  const root = tmp();
  setup(root);
  addSecurityPhase(root);
  editConfig(
    root,
    "  order: []",
    "  order: [intent, discovery, assessment, security_review, planning, build, logic_review, closure, handover]",
  );

  const phases = JSON.parse(must(cli(root, "phases", "list", "--json")).out);
  const security = phases.find((phase) => phase.id === "security_review");
  assert.ok(security);
  assert.equal(security.enabled, true);
  assert.equal(security.gate, "G-SEC");
  assert.deepEqual(security.requires, ["G3"]);
  const gates = JSON.parse(must(cli(root, "phases", "gates", "--json")).out);
  assert.equal(gates.find((gate) => gate.id === "G-SEC").title, "Security review passed");

  reachDiscoveryGate(root);
  must(cli(root, "assess"));
  must(cli(root, "gate", "pass", "G3", "--evidence", "intent/title.md"));
  const phase = must(cli(root, "phase", "security_review"));
  assert.match(phase.out, /Phase: security_review/);
  must(cli(root, "gate", "pass", "G-SEC", "--note", "threat model reviewed"));
  const planning = must(cli(root, "plan"));
  assert.match(planning.out, /Phase: planning/);
});

test("disabling a phase bridges its predecessor gate to the next phase", () => {
  const root = tmp();
  setup(root);
  editConfig(root, "  disabled: []", "  disabled: [assessment]");

  const phases = JSON.parse(must(cli(root, "phases", "list", "--json")).out);
  assert.equal(phases.find((phase) => phase.id === "assessment").enabled, false);
  assert.deepEqual(phases.find((phase) => phase.id === "planning").requires, ["G2"]);
  const gates = JSON.parse(must(cli(root, "phases", "gates", "--json")).out);
  assert.ok(!gates.some((gate) => gate.id === "G3"));

  reachDiscoveryGate(root);
  must(cli(root, "plan"));
  const state = JSON.parse(
    fs.readFileSync(path.join(root, ".orchid", "state.json"), "utf8"),
  );
  assert.equal(state.phase, "planning");
  assert.equal(state.gates.G3, undefined);
  const g3 = cli(root, "gate", "pass", "G3", "--note", "disabled");
  assert.equal(g3.code, 1, g3.all);
  assert.match(g3.all, /unknown gate/);
});

test("required phases cannot be disabled and unknown references fail", () => {
  const root = tmp();
  setup(root);
  editConfig(root, "  disabled: []", "  disabled: [closure]");
  const required = cli(root, "phases", "list");
  assert.equal(required.code, 1, required.all);
  assert.match(required.all, /required and cannot be disabled/);

  editConfig(root, "  disabled: [closure]", "  disabled: []");
  editConfig(root, "  order: []", "  order: [intent, not_a_phase]");
  const unknown = cli(root, "phases", "list");
  assert.equal(unknown.code, 1, unknown.all);
  assert.match(unknown.all, /unknown phase "not_a_phase"/);
});

test("gate metadata can be overridden from configuration", () => {
  const root = tmp();
  setup(root);
  editConfig(
    root,
    "  gates: {}",
    `  gates:
    G3:
      title: Technical assessment accepted
      owner: agent
      evidence: impact and options reviewed`,
  );
  const gates = JSON.parse(must(cli(root, "phases", "gates", "--json")).out);
  const g3 = gates.find((gate) => gate.id === "G3");
  assert.equal(g3.title, "Technical assessment accepted");
  assert.equal(g3.owner, "agent");
  assert.equal(g3.evidence, "impact and options reviewed");
});

test("disabling logic_review moves closure to the build gate", () => {
  const root = tmp();
  setup(root);
  editConfig(root, "  disabled: []", "  disabled: [logic_review]");
  const phases = JSON.parse(must(cli(root, "phases", "list", "--json")).out);
  assert.deepEqual(phases.find((phase) => phase.id === "closure").requires, ["G5"]);
  const review = cli(root, "review");
  assert.equal(review.code, 1, review.all);
  assert.match(review.all, /unknown or disabled phase command/);
});

test("disabling intent enters the first enabled lifecycle phase", () => {
  const root = tmp();
  setup(root);
  editConfig(root, "  disabled: []", "  disabled: [intent]");
  const started = must(cli(root, "start", TITLE));
  assert.match(started.out, /Apply steering, capture discovery/);
  const state = JSON.parse(
    fs.readFileSync(path.join(root, ".orchid", "state.json"), "utf8"),
  );
  assert.equal(state.phase, "discovery");
  assert.equal(state.gates.G1, undefined);
  must(cli(root, "discover"));
  const gates = JSON.parse(must(cli(root, "phases", "gates", "--json")).out);
  assert.ok(!gates.some((gate) => gate.id === "G1"));
});

test("disabling handover removes the gate and the command", () => {
  const root = tmp();
  setup(root);
  editConfig(root, "  disabled: []", "  disabled: [handover]");
  const gates = JSON.parse(must(cli(root, "phases", "gates", "--json")).out);
  assert.ok(!gates.some((gate) => gate.id === "G8"));
  const handover = cli(root, "handover");
  assert.equal(handover.code, 1, handover.all);
  assert.match(handover.all, /disabled/);
});

