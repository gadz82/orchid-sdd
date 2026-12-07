import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadConfig } from "./config.mjs";
import {
  activeGateIds,
  entryPhase,
  gateById,
  isKnownGate,
  isKnownPhase,
  lifecyclePhases,
  phaseById,
  phaseForCommand,
  rolePhase,
  setupPhase,
} from "./lifecycle.mjs";
import {
  appendEvent,
  archiveTransients,
  isMemoryEventType,
  listIterations,
  paths,
  readEvents,
  readState,
  writeIterationSnapshot,
  writeProjection,
  writeState,
} from "./store.mjs";
import {
  OrchidError,
  SCHEMA_VERSION,
  ensureDir,
  exists,
  formatJson,
  rel,
  slugify,
  today,
} from "./util.mjs";
import { assertClean, captureWorkspaceState, workspaceStatus } from "./workspace.mjs";
import { expandDirs } from "./registry.mjs";
import {
  activeSteering,
  loadSteering,
  steeringArtifact,
  validateSteeringRefs,
} from "./steering.mjs";
import { detectCurrentIdentity, evaluateRoute, resolveRoute } from "./models.mjs";
import { acceptHandoff, findHandoff } from "./handoff.mjs";
import { withStateLock } from "./lock.mjs";
import { assertNoPromptArtifacts } from "./waves.mjs";
import {
  activateAgentContexts,
  agentContextStatus,
  assertAgentMaintenance,
  deactivateAgentContexts,
  reconcileAgentContext,
} from "./agents.mjs";
import { adoptSpec, assertSpecAdoptable } from "./spec.mjs";

function context(root) {
  const loaded = loadConfig(root);
  const state = readState(root);
  return { config: loaded.config, state };
}

function requireActive(state) {
  if (!state.activeIteration) throw new OrchidError("no active iteration; run `orchid-sdd start` first");
}

function steeringFor(root, config, phase, skillRoot) {
  if (!skillRoot) return { map: null, rules: [] };
  const map = loadSteering(skillRoot, root, config);
  const errors = validateSteeringRefs(config, map);
  if (errors.length) {
    throw new OrchidError(`invalid steering configuration:\n - ${errors.join("\n - ")}`);
  }
  return { map, rules: activeSteering(config, map, phase) };
}

function routingFor(root, config, state, phase, prompt = null) {
  const route = resolveRoute(root, config, {
    phase,
    prompt,
    iteration: state && state.activeIteration,
  });
  return evaluateRoute(route, detectCurrentIdentity());
}

function printRouting(routing) {
  process.stdout.write(
    `  routing:  ${routing.effort} (${routing.source}) → ${routing.expectedText || "unassigned"}\n`,
  );
  process.stdout.write(`  current:  ${routing.currentText}\n`);
  if (routing.status === "unknown" || routing.status === "mismatch") {
    process.stdout.write(`  [alert]  ${routing.message}\n`);
  }
}

function validateTitle(raw, maxChars) {
  const title = String(raw || "").trim();
  if (!title) throw new OrchidError("a title is required");
  if (title.length > maxChars) {
    throw new OrchidError(`title is ${title.length} characters; maximum is ${maxChars}`);
  }
  if (title.length < 12) {
    throw new OrchidError("title is too vague: it must name the subject, the change, and the intended outcome");
  }
  const words = title.split(/\s+/);
  if (words.length <= 3 && /^(fix|update|improve|refactor|cleanup|change|add)\b/i.test(title)) {
    throw new OrchidError("title is too vague: state what changes and for whom");
  }
  return title;
}

export function nextAction(phase, state = null, config = null) {
  if (state && state.iterationMode === "fast") {
    const handoverPolicy = (config && config.fast_dev && config.fast_dev.handover) || "when_relevant";
    const handoverPhase = config ? rolePhase(config, "handover") : null;
    const fastActions = {
      build:
        "Define prompts with `orchid-sdd fast prompt add \"<outcome>\"`, fill scope/acceptance, run `orchid-sdd fast plan`, execute them, then `orchid-sdd fast review --evidence reviews/batch-cr.md`.",
      code_review:
        "Run `orchid-sdd close --approve`. A handover is optional for a fast intervention.",
      closed: !handoverPhase
        ? "Fast intervention complete; the handover phase is disabled."
        : handoverPolicy === "always"
          ? "Ask \"Do you want to start the technical handover?\" If yes, run `orchid-sdd handover`, then `orchid-sdd handover --approve`."
          : handoverPolicy === "never"
            ? "Fast intervention complete; handover is disabled by config."
            : "Fast intervention complete. Run `orchid-sdd handover` only if this change needs a human walkthrough or rollback tour.",
      handover: "Iteration complete.",
      abandoned: "Start a new iteration with `orchid-sdd start` or `orchid-sdd fast start`.",
    };
    if (fastActions[phase]) return fastActions[phase];
  }
  const special = {
    closed: "Ask \"Do you want to start the technical handover?\" If yes, run `orchid-sdd handover`, then `orchid-sdd handover --approve`.",
    handover: "Iteration complete.",
    abandoned: "Start a new iteration with `orchid-sdd start`.",
    setup: "Run `orchid-sdd setup`.",
    ready: "Run `orchid-sdd start \"<title>\"` or `orchid-sdd fast start \"<title>\"`.",
    complete: "Iteration complete.",
  };
  if (phase === "closed" && config) {
    const handover = rolePhase(config, "handover");
    if (!handover || !handover.enabled) return "Iteration complete; the handover phase is disabled.";
  }
  if (special[phase]) return special[phase];
  const definition = config ? phaseById(config, phase) : null;
  if (definition && definition.next_action) return definition.next_action;
  return "Run `orchid-sdd status`.";
}

export function start(root, args) {
  if (!args.__locked) {
    return withStateLock(
      root,
      () => start(root, { ...args, __locked: true }),
      { purpose: "start iteration", ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  if (state.activeIteration) {
    throw new OrchidError(`iteration "${state.activeIteration}" is already active; close or abandon it first`);
  }
  // A previous crash may have left the switch on after the iteration ended.
  deactivateAgentContexts(root, config, state, {
    locked: true,
    reason: "leftover switch before a new iteration",
  });
  assertClean(root, config, { allowDirty: Boolean(args.allowDirty) });
  const title = validateTitle(args.title, Number(config.governance.title_max_chars) || 500);
  if (args.spec) {
    assertSpecAdoptable(root, config, args.spec, { force: Boolean(args.force) });
  }
  const base = `${today()}-${slugify(title)}`;
  const existing = new Set(listIterations(root, config));
  let iteration = base;
  let suffix = 2;
  while (existing.has(iteration)) iteration = `${base}-${suffix++}`;
  const dir = path.join(paths(root, config).iterations, iteration);
  for (const sub of [
    "intent",
    "discovery/questions",
    "discovery/answers",
    "discovery/gherkin",
    "assessment/adr",
    "assessment/spikes",
    "plan/prompts/_bus/outbox",
    "plan/prompts/_bus/consumed",
    "execution/runs",
    "reviews",
    "audit",
    "handover",
  ]) {
    ensureDir(path.join(dir, sub));
  }

  const technicalOnly = Boolean(args.technicalOnly);
  if (args.rigor && !["S", "M", "L"].includes(args.rigor)) {
    throw new OrchidError("--rigor must be S, M, or L");
  }
  const configuredRigor = { light: "S", standard: "M", full: "L" }[config.governance.rigor] || "M";
  const rigor = args.rigor || configuredRigor;
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  fs.writeFileSync(
    path.join(dir, "intent", "title.md"),
    `# ${title}\n\n- Raw title: ${title}\n- Normalized: ${title}\n- Characters: ${title.length}/${config.governance.title_max_chars}\n- Technical only: ${technicalOnly ? "yes" : "no"}\n- Rigor: ${rigor} (proposed)\n- Mode: standard\n- Specification: ${args.spec || "none"}\n- Started: ${timestamp}\n\n${technicalOnly ? "This is a purely technical change; the PRD is a change statement with a rationale.\n" : ""}`,
    "utf8",
  );

  state.activeIteration = iteration;
  state.iterationTitle = title;
  state.iterationRigor = rigor;
  const entry = entryPhase(config);
  if (!entry) throw new OrchidError("the configured lifecycle has no entry phase");
  state.iterationMode = "standard";
  state.iterationKind = null;
  state.phase = entry.id;
  // Prompt IDs are iteration-local. Keeping the previous iteration's prompt
  // map makes attempt counters and prompt list lie about the new iteration.
  state.prompts = {};
  state.runs = {};
  state.activePrompts = {};
  state.currentPrompt = null;
  state.currentRun = null;
  state.currentWave = null;
  state.currentWaves = {};
  state.lastWave = null;
  state.lastHandoff = null;
  const setup = setupPhase(config);
  state.gates = Object.fromEntries(
    activeGateIds(config).map((gate) => [
      gate,
      setup && gate === setup.gate ? (state.gates[gate] || "passed") : "pending",
    ]),
  );
  if (setup && !state.gates[setup.gate]) state.gates[setup.gate] = "passed";
  writeState(root, state);
  appendEvent(root, config, state, {
    type: "iteration.started",
    subject: `urn:orchid:iteration:${iteration}`,
    payload: { id: iteration, title, rigor, technicalOnly, mode: "standard", startedAt: timestamp },
  }, { locked: true });
  let adopted = null;
  if (args.spec) {
    adopted = adoptSpec(root, config, state, args.spec, dir, {
      fast: false,
      force: Boolean(args.force),
    });
  }
  writeProjection(root, config, state);

  let agents = null;
  if (config.agents.enabled && (config.agents.switch || "on_start") === "on_start") {
    try {
      agents = activateAgentContexts(root, config, state, {
        locked: true,
        reason: "iteration start",
      });
    } catch (error) {
      throw new OrchidError(
        `iteration "${iteration}" is active but the development agent context could not be activated: ${error.message}. ` +
          'Run `orchid-sdd agents on` to retry, or `orchid-sdd abandon "<reason>"`.',
      );
    }
    writeProjection(root, config, state);
  }

  if (args.json) {
    process.stdout.write(
      `${formatJson({ id: iteration, title, rigor, mode: "standard", phase: entry.id, spec: adopted ? adopted.id : null, agents })}\n`,
    );
    return 0;
  }
  process.stdout.write(`Started ${iteration}\n`);
  process.stdout.write(`  ${title}\n`);
  if (adopted) process.stdout.write(`  spec: ${adopted.id} adopted into intent/specification.md\n`);
  if (agents && agents.active) {
    process.stdout.write(
      `  agents     on (${agents.mode}) · ${(agents.targets || []).length} context(s)\n`,
    );
  }
  process.stdout.write(`  ${nextAction(entry.id, state, config)}\n`);
  return 0;
}

export function gate(root, args) {
  if (args.action !== "status" && !args.__locked) {
    return withStateLock(
      root,
      () => gate(root, { ...args, __locked: true }),
      { purpose: `gate ${args.action || ""} ${args.gate || ""}`, ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  requireActive(state);
  const action = String(args.action || "status").toLowerCase();
  const steering = steeringFor(root, config, state.phase, args.skillRoot);
  if (action === "status") {
    const rows = Object.entries(state.gates).map(([name, status]) => {
      const def = gateById(config, name);
      return `  ${name}  ${String(status).padEnd(9)} ${def ? `${def.title} [${def.owner}]` : ""}`.trimEnd();
    });
    process.stdout.write(`Gates for ${state.activeIteration}\n${rows.join("\n")}\n`);
    return 0;
  }
  const name = String(args.gate || "").toUpperCase();
  if (!isKnownGate(config, name)) {
    throw new OrchidError(
      `unknown gate "${name}"; run \`orchid-sdd phases gates\` to list the active gates`,
    );
  }
  if (!["pass", "fail"].includes(action)) throw new OrchidError("gate action must be pass, fail, or status");
  const logicReview = rolePhase(config, "logic_review");
  if (state.iterationMode === "fast" && logicReview && name === logicReview.gate) {
    throw new OrchidError(
      `fast interventions do not run the ${logicReview.id} phase; gate ${name} stays skipped. Use \`orchid-sdd fast review\` for the batch adversarial CR.`,
    );
  }
  if (state.gates[name] === "skipped" && action === "pass") {
    throw new OrchidError(
      `gate ${name} was skipped by the fast intervention policy; start a standard iteration to execute it`,
    );
  }
  const build = rolePhase(config, "build");
  if (build && name === build.gate && action === "pass") {
    const waves = Object.values(state.currentWaves || {});
    if (waves.length) {
      throw new OrchidError(
        `wave ${waves[0].id} is still active; run wave reconcile or wave abort before ${name}`,
      );
    }
    assertNoPromptArtifacts(root, config, state);
    const iteration = path.join(paths(root, config).iterations, state.activeIteration);
    const open = openPrompts(iteration);
    if (open.length) {
      throw new OrchidError(
        `prompts are not done: ${open.map((prompt) => `${prompt.id}:${prompt.status}`).join(", ")}; finish or waive them before ${name}`,
      );
    }
  }
  const evidence = args.evidence ? String(args.evidence) : null;
  if (!evidence && !args.note) {
    throw new OrchidError("gate pass/fail requires --evidence <path> or --note \"...\"");
  }
  let evidenceRel = null;
  if (evidence) {
    const absolute = path.isAbsolute(evidence)
      ? evidence
      : path.join(paths(root, config).iterations, state.activeIteration, evidence);
    if (!fs.existsSync(absolute)) throw new OrchidError(`evidence not found: ${absolute}`);
    evidenceRel = path.relative(root, absolute).split(path.sep).join("/");
  }
  state.gates[name] = action === "pass" ? "passed" : "failed";
  writeState(root, state);
  appendEvent(root, config, state, {
    type: action === "pass" ? "gate.passed" : "gate.failed",
    subject: `gate:${name}`,
    payload: {
      gate: name,
      evidence: evidenceRel,
      note: args.note || null,
      steering: steering.rules.map((rule) => rule.id),
      steeringArtifact: steering.rules.length ? steeringArtifact(state.phase) : null,
    },
  }, { locked: Boolean(args.__locked) });
  writeProjection(root, config, state);
  process.stdout.write(`Gate ${name} ${state.gates[name]}\n`);
  return 0;
}

export function phaseCommand(root, args, name) {
  const { config } = context(root);
  const phase = phaseForCommand(config, name);
  if (!phase) {
    throw new OrchidError(
      `unknown or disabled phase command "${name}"; run \`orchid-sdd phases list\` to inspect the lifecycle`,
    );
  }
  return runPhase(root, args, phase.id);
}

export function runPhase(root, args, phaseId) {
  if (!args.__locked) {
    return withStateLock(
      root,
      () => runPhase(root, { ...args, __locked: true }, phaseId),
      { purpose: `phase ${phaseId}`, ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  requireActive(state);
  const phase = phaseById(config, phaseId);
  if (!phase || !isKnownPhase(config, phaseId)) {
    throw new OrchidError(
      `unknown phase "${phaseId}"; run \`orchid-sdd phases list\` to inspect the lifecycle`,
    );
  }
  if (!phase.enabled) {
    throw new OrchidError(`phase "${phaseId}" is disabled in the lifecycle configuration`);
  }
  if (phase.kind !== "lifecycle") {
    throw new OrchidError(`phase "${phaseId}" is not an executable lifecycle phase`);
  }
  if (state.iterationMode === "fast") {
    throw new OrchidError(
      `iteration "${state.activeIteration}" is a fast intervention; use fast prompt/plan/review commands instead of \`${phaseId}\``,
    );
  }
  for (const gate of phase.requires || []) {
    if (state.gates[gate] !== "passed") {
      const definition = gateById(config, gate);
      throw new OrchidError(
        `gate ${gate} must be passed${definition ? ` (${definition.title})` : ""} before ${phaseId}; run \`orchid-sdd gate pass ${gate} --evidence <path>\``,
      );
    }
  }
  const iteration = path.join(paths(root, config).iterations, state.activeIteration);

  for (const check of phase.checks || []) {
    if (args.force) break;
    if (check === "gherkin") {
      const gherkin = path.join(iteration, "discovery", "gherkin");
      const files = exists(gherkin) ? fs.readdirSync(gherkin).filter((file) => file.endsWith(".feature")) : [];
      if (!files.length) throw new OrchidError("no Gherkin scenarios found; run discovery first or pass --force");
    } else if (check === "prompts") {
      const waves = Object.values(state.currentWaves || {});
      if (waves.length) {
        throw new OrchidError(
          `wave ${waves[0].id} is still active; run wave reconcile or wave abort before ${phaseId}`,
        );
      }
      const matrixFile = path.join(iteration, "plan", "matrix.json");
      if (exists(matrixFile)) {
        try {
          const matrix = JSON.parse(fs.readFileSync(matrixFile, "utf8"));
          const prompts = Array.isArray(matrix) ? matrix : matrix.prompts || [];
          const open = prompts.filter((prompt) => !["done", "waived"].includes(prompt.status));
          if (open.length) {
            throw new OrchidError(`prompts are not done: ${open.map((prompt) => `${prompt.id}:${prompt.status}`).join(", ")}; pass --force to continue anyway`);
          }
        } catch (error) {
          if (error instanceof OrchidError) throw error;
          throw new OrchidError(`cannot read plan/matrix.json: ${error.message}`);
        }
      }
      assertNoPromptArtifacts(root, config, state);
    } else if (check === "handover_docs") {
      for (const file of ["HANDOVER.md", "tour.md"]) {
        if (!exists(path.join(iteration, "handover", file))) {
          throw new OrchidError(`handover/${file} is missing; generate it first or pass --force`);
        }
      }
    }
  }

  state.phase = phase.id;
  const steering = steeringFor(root, config, phase.id, args.skillRoot);
  const routing = routingFor(root, config, state, phase.id);
  writeState(root, state);
  appendEvent(root, config, state, {
    type: "phase.changed",
    subject: `phase:${phase.id}`,
    payload: {
      phase: phase.id,
      steering: steering.rules.map((rule) => rule.id),
      routing: {
        effort: routing.effort,
        expected: routing.expected,
        current: routing.current,
        status: routing.status,
      },
    },
  }, { locked: Boolean(args.__locked) });
  writeProjection(root, config, state);

  if (args.json) {
    process.stdout.write(
      `${formatJson({
        phase: phase.id,
        iteration: state.activeIteration,
        steering: steering.rules.map((rule) => rule.id),
        steeringArtifact: steeringArtifact(phase.id),
        routing: {
          effort: routing.effort,
          expected: routing.expected,
          current: routing.current,
          status: routing.status,
          message: routing.message,
        },
      })}\n`,
    );
    return 0;
  }
  process.stdout.write(`Phase: ${phase.id}\n`);
  if (steering.rules.length) {
    process.stdout.write(
      `Steering ${phase.id} (${steering.rules.length}): ${steering.rules
        .map((rule) => `${rule.id}[${rule.authority}]`)
        .join(", ")}\n`,
    );
    process.stdout.write(`  artifact: ${steeringArtifact(phase.id)}\n`);
    process.stdout.write(
      `  Run \`orchid-sdd steering context --phase ${phase.id}\` and cite each rule ID in the phase artifact.\n`,
    );
  }
  printRouting(routing);
  process.stdout.write(`  ${nextAction(phase.id, state, config)}\n`);
  return 0;
}

export function phasesCommand(root, args = {}) {
  const { config } = context(root);
  const catalog = config.phaseCatalog;
  const action = String(args.action || "list").toLowerCase();
  if (action === "validate") {
    if (args.json) {
      process.stdout.write(`${formatJson({ valid: true, phases: catalog.phaseIds.length, gates: catalog.gateIds.length })}\n`);
    } else {
      process.stdout.write(
        `Lifecycle valid: ${catalog.lifecycleIds.length} active phase(s), ${catalog.gateIds.length} active gate(s)\n`,
      );
    }
    return 0;
  }
  if (action === "list") {
    const lifecycleIds = catalog.lifecycleIds;
    const orderedIds = [
      ...lifecycleIds,
      ...catalog.phaseIds.filter((id) => !lifecycleIds.includes(id)),
    ];
    const rows = orderedIds.map((id) => {
      const phase = catalog.phases[id];
      return {
        id,
        title: phase.title,
        kind: phase.kind,
        enabled: phase.enabled,
        order: phase.order,
        command: phase.command,
        role: phase.role,
        gate: phase.gate,
        requires: phase.requires || [],
        source: phase.source,
        file: phase.file ? path.relative(root, phase.file).split(path.sep).join("/") : null,
        next_action: phase.next_action,
      };
    });
    if (args.json) {
      process.stdout.write(`${formatJson(rows)}\n`);
      return 0;
    }
    process.stdout.write(`Lifecycle phases (${catalog.lifecycleIds.length} active)\n`);
    for (const row of rows) {
      const state = row.enabled ? "on " : "off";
      const gate = row.gate ? `${row.gate}` : "—";
      process.stdout.write(
        `${row.id.padEnd(20)} ${state}  ${row.kind.padEnd(9)} gate=${gate.padEnd(8)} order=${String(row.order).padEnd(3)} ${row.command ? `cmd=${row.command}` : ""}\n`,
      );
    }
    return 0;
  }
  if (action === "show") {
    const id = args.id || args.target;
    if (!id) throw new OrchidError("phases show requires a phase id");
    const phase = phaseById(config, id);
    if (!phase) throw new OrchidError(`unknown phase "${id}"`);
    if (args.json) {
      process.stdout.write(
        `${formatJson({ ...phase, file: phase.file ? path.relative(root, phase.file).split(path.sep).join("/") : null })}\n`,
      );
      return 0;
    }
    process.stdout.write(`${phase.id} — ${phase.title}\n`);
    process.stdout.write(`  kind:      ${phase.kind}\n`);
    process.stdout.write(`  enabled:   ${phase.enabled ? "yes" : "no"}\n`);
    process.stdout.write(`  order:     ${phase.order}\n`);
    process.stdout.write(`  command:   ${phase.command || "—"}\n`);
    process.stdout.write(`  role:      ${phase.role || "—"}\n`);
    process.stdout.write(`  gate:      ${phase.gate || "—"}\n`);
    process.stdout.write(`  requires:  ${(phase.requires || []).join(", ") || "—"}\n`);
    process.stdout.write(`  source:    ${phase.source}\n`);
    if (phase.next_action) process.stdout.write(`  next:      ${phase.next_action}\n`);
    if (phase.body) process.stdout.write(`\n${phase.body}\n`);
    return 0;
  }
  if (action === "gates") {
    const rows = catalog.gateIds.map((id) => ({ ...catalog.gates[id] }));
    if (args.json) {
      process.stdout.write(`${formatJson(rows)}\n`);
      return 0;
    }
    process.stdout.write(`Active gates (${rows.length})\n`);
    for (const gate of rows) {
      process.stdout.write(
        `${gate.id.padEnd(10)} ${String(gate.owner).padEnd(9)} ${gate.phase.padEnd(20)} ${gate.title}\n`,
      );
    }
    return 0;
  }
  throw new OrchidError("phases action must be list, show, gates, or validate");
}

function openPrompts(iteration) {
  const matrixFile = path.join(iteration, "plan", "matrix.json");
  if (!exists(matrixFile)) return [];
  let matrix;
  try {
    matrix = JSON.parse(fs.readFileSync(matrixFile, "utf8"));
  } catch (error) {
    throw new OrchidError(`cannot read plan/matrix.json: ${error.message}`);
  }
  const prompts = Array.isArray(matrix) ? matrix : matrix.prompts || [];
  return prompts.filter((prompt) => !["done", "waived"].includes(prompt.status));
}

function assertPromptsDone(iteration, force) {
  const open = openPrompts(iteration);
  if (open.length && !force) {
    throw new OrchidError(
      `prompts are not done: ${open.map((prompt) => `${prompt.id}:${prompt.status}`).join(", ")}; pass --force to close anyway`,
    );
  }
}

export function close(root, args) {
  if (!args.__locked) {
    return withStateLock(
      root,
      () => close(root, { ...args, __locked: true }),
      { purpose: "close iteration", ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  requireActive(state);
  if (Object.keys(state.currentWaves || {}).length || state.currentWave) {
    const id = state.currentWave?.id || Object.keys(state.currentWaves || {})[0];
    throw new OrchidError(`wave ${id} is still active; run wave reconcile or wave abort first`);
  }
  assertNoPromptArtifacts(root, config, state, { force: Boolean(args.force) });
  const fast = state.iterationMode === "fast";
  const closure = rolePhase(config, "closure");
  const build = rolePhase(config, "build");
  if (!closure) {
    throw new OrchidError("the lifecycle has no closure phase; add one before closing iterations");
  }
  if (fast) {
    if (!build) {
      throw new OrchidError("the lifecycle has no build phase; fast interventions cannot be used");
    }
    if (state.gates[build.gate] !== "passed") {
      throw new OrchidError(
        "the batch adversarial CR must be recorded before closure; run `orchid-sdd fast review --evidence reviews/batch-cr.md`",
      );
    }
    for (const gate of closure.requires || []) {
      if (state.gates[gate] === "skipped") continue;
      if (state.gates[gate] !== "passed") {
        const definition = gateById(config, gate);
        throw new OrchidError(
          `gate ${gate}${definition ? ` (${definition.title})` : ""} must be passed before closure`,
        );
      }
    }
  } else {
    for (const gate of closure.requires || []) {
      if (state.gates[gate] !== "passed") {
        const definition = gateById(config, gate);
        throw new OrchidError(
          `gate ${gate}${definition ? ` (${definition.title})` : ""} must be passed before closure`,
        );
      }
    }
  }
  if (!args.approve) {
    throw new OrchidError("closure requires human approval: rerun with --approve");
  }
  const iteration = path.join(paths(root, config).iterations, state.activeIteration);
  assertPromptsDone(iteration, Boolean(args.force));
  const maintenance = assertAgentMaintenance(root, config, state, {
    skip: Boolean(args.skipAgents),
  });
  for (const warning of maintenance.warnings) process.stdout.write(`  [warn] ${warning}\n`);
  if (maintenance.problems.length) {
    throw new OrchidError(
      `agent context maintenance is required before closure:\n - ${maintenance.problems.join("\n - ")}`,
    );
  }
  deactivateAgentContexts(root, config, state, { locked: true, reason: "closure" });
  const id = state.activeIteration;
  state.gates[closure.gate] = "passed";
  state.phase = "closed";
  writeState(root, state);
  const moved = archiveTransients(root, config, state);
  const workspace = captureWorkspaceState(root, config);
  writeIterationSnapshot(root, config, state, "closed", null, workspace);
  appendEvent(root, config, state, {
    type: "iteration.closed",
    subject: `urn:orchid:iteration:${id}`,
    payload: { id, status: "closed", closedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z") },
  }, { locked: Boolean(args.__locked) });
  state.activeIteration = null;
  state.lastIteration = id;
  writeState(root, state);
  writeProjection(root, config, state);
  if (args.json) {
    process.stdout.write(`${formatJson({ closed: id, mode: state.iterationMode, archived: moved })}\n`);
    return 0;
  }
  process.stdout.write(`Closed ${id}\n`);
  process.stdout.write(`  archived: ${moved.length ? moved.join(", ") : "nothing"}\n`);
  process.stdout.write(`  ${nextAction("closed", state, config)}\n`);
  return 0;
}

export function abandon(root, args) {
  if (!args.__locked) {
    return withStateLock(
      root,
      () => abandon(root, { ...args, __locked: true }),
      { purpose: "abandon iteration", ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  requireActive(state);
  if (Object.keys(state.currentWaves || {}).length || state.currentWave) {
    const id = state.currentWave?.id || Object.keys(state.currentWaves || {})[0];
    throw new OrchidError(`wave ${id} is still active; run wave abort first`);
  }
  const reason = String(args.reason || "").trim();
  if (!reason) throw new OrchidError("abandon requires a reason: orchid-sdd abandon \"<reason>\"");
  deactivateAgentContexts(root, config, state, { locked: true, reason: "iteration abandoned" });
  const id = state.activeIteration;
  const moved = archiveTransients(root, config, state);
  const workspace = captureWorkspaceState(root, config);
  writeIterationSnapshot(root, config, state, "abandoned", reason, workspace);
  appendEvent(root, config, state, {
    type: "iteration.abandoned",
    subject: `urn:orchid:iteration:${id}`,
    payload: { id, status: "abandoned", reason, closedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z") },
  }, { locked: Boolean(args.__locked) });
  state.activeIteration = null;
  state.lastIteration = id;
  state.phase = "abandoned";
  writeState(root, state);
  writeProjection(root, config, state);
  if (args.json) {
    process.stdout.write(`${formatJson({ abandoned: id, reason, archived: moved })}\n`);
    return 0;
  }
  process.stdout.write(`Abandoned ${id}\n  reason: ${reason}\n`);
  process.stdout.write(`  archived: ${moved.length ? moved.join(", ") : "nothing"}\n`);
  return 0;
}

export function handover(root, args) {
  if (!args.__locked) {
    return withStateLock(
      root,
      () => handover(root, { ...args, __locked: true }),
      { purpose: "handover", ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  if (state.activeIteration) {
    throw new OrchidError("close the iteration before handover");
  }
  if (Object.keys(state.currentWaves || {}).length || state.currentWave) {
    const id = state.currentWave?.id || Object.keys(state.currentWaves || {})[0];
    throw new OrchidError(`wave ${id} is still active; run wave reconcile or wave abort first`);
  }
  const handoverPhase = rolePhase(config, "handover");
  if (!handoverPhase || !handoverPhase.enabled) {
    throw new OrchidError("the handover phase is disabled in the lifecycle configuration");
  }
  if (!["closed", "complete", handoverPhase.id].includes(state.phase)) {
    throw new OrchidError("handover requires a closed iteration");
  }
  for (const gate of handoverPhase.requires || []) {
    if (state.gates[gate] !== "passed") {
      const definition = gateById(config, gate);
      throw new OrchidError(
        `gate ${gate}${definition ? ` (${definition.title})` : ""} must be passed before handover`,
      );
    }
  }
  const id = state.lastIteration;
  if (!id) throw new OrchidError("no iteration to hand over");
  const iteration = path.join(paths(root, config).iterations, id);
  for (const file of ["HANDOVER.md", "tour.md"]) {
    if (!exists(path.join(iteration, "handover", file)) && !args.force) {
      throw new OrchidError(`handover/${file} is missing; generate it first or pass --force`);
    }
  }
  if (!args.approve) {
    state.activeIteration = id;
    state.phase = handoverPhase.id;
    writeState(root, state);
    appendEvent(root, config, state, {
      type: "phase.changed",
      subject: `phase:${handoverPhase.id}`,
      payload: { phase: handoverPhase.id, iteration: id },
    }, { locked: Boolean(args.__locked) });
    state.activeIteration = null;
    state.lastIteration = id;
    writeState(root, state);
    process.stdout.write(`Handover for ${id} is ready for review.\n`);
    process.stdout.write("  Review handover/HANDOVER.md and handover/tour.md, then rerun with --approve.\n");
    return 0;
  }
  state.activeIteration = id;
  state.gates[handoverPhase.gate] = "passed";
  state.phase = "complete";
  writeState(root, state);
  appendEvent(root, config, state, {
    type: "handover.accepted",
    subject: `urn:orchid:iteration:${id}`,
    payload: { id, approvedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z") },
  }, { locked: Boolean(args.__locked) });
  state.activeIteration = null;
  state.lastIteration = id;
  state.phase = "complete";
  writeState(root, state);
  writeProjection(root, config, state);
  if (args.json) {
    process.stdout.write(`${formatJson({ handover: id, status: "complete" })}\n`);
    return 0;
  }
  process.stdout.write(`Handover accepted for ${id}; iteration complete.\n`);
  return 0;
}

export function resume(root, args) {
  if (!args.__locked) {
    return withStateLock(
      root,
      () => resume(root, { ...args, __locked: true }),
      { purpose: "resume from events", ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  const events = readEvents(root, config);
  if (!events.length) {
    process.stdout.write("No events to replay; state left unchanged.\n");
    return 0;
  }
  let active = null;
  let phase = "setup";
  let title = null;
  let lastClosed = null;
  let last = null;
  let lastMemory = null;
  let iterationMode = "standard";
  let iterationKind = null;
  let activeSpec = state.activeSpec || null;
  let lastSpec = state.lastSpec || null;
  let prompts = {};
  let runs = {};
  let activePrompts = {};
  let currentPrompt = null;
  let currentRun = null;
  let currentWave = null;
  let currentWaves = {};
  let lastWave = state.lastWave || null;
  let lastHandoff = null;
  let agentContext = {
    active: false,
    mode: null,
    linkNames: [],
    targets: [],
    activatedAt: null,
    iteration: null,
    datasetHash: null,
    lastSync: null,
    lastMaintenance: null,
    runtime: null,
  };
  const acceptedHandoffs = new Set();
  const gates = Object.fromEntries(activeGateIds(config).map((gate) => [gate, "pending"]));

  for (const event of events) {
    last = event;
    if (isMemoryEventType(event.type)) lastMemory = event.eventId;
    const payload = event.payload || {};
    if (event.type === "iteration.started") {
      active = payload.id;
      const entry = entryPhase(config);
      phase = entry ? entry.id : "setup";
      title = payload.title || null;
      iterationMode = payload.mode || "standard";
      iterationKind = payload.kind || null;
      prompts = {};
      runs = {};
      activePrompts = {};
      currentPrompt = null;
      currentRun = null;
      currentWave = null;
      currentWaves = {};
      lastWave = null;
      lastHandoff = null;
      agentContext = {
        ...agentContext,
        active: false,
        mode: null,
        linkNames: [],
        targets: [],
        activatedAt: null,
        iteration: null,
        runtime: null,
      };
      for (const gate of Object.keys(gates)) gates[gate] = "pending";
      const setup = setupPhase(config);
      if (setup) gates[setup.gate] = "passed";
    } else if (event.type === "iteration.closed" || event.type === "iteration.abandoned") {
      if (active === payload.id) active = null;
      lastClosed = payload.id || lastClosed;
      phase = payload.status || "closed";
    } else if (event.type === "phase.changed" && payload.phase) {
      phase = payload.phase;
    } else if (event.type === "handover.accepted") {
      phase = "complete";
      const handoverPhase = rolePhase(config, "handover");
      if (handoverPhase) gates[handoverPhase.gate] = "passed";
    } else if (event.type === "gate.passed" && payload.gate) {
      if (gates[payload.gate] !== undefined) gates[payload.gate] = "passed";
    } else if (event.type === "gate.skipped" && payload.gate) {
      if (gates[payload.gate] !== undefined) gates[payload.gate] = "skipped";
    } else if (event.type === "gate.failed" && payload.gate) {
      if (gates[payload.gate] !== undefined) gates[payload.gate] = "failed";
    } else if (event.type === "spec.started" && payload.id) {
      activeSpec = payload.id;
    } else if (event.type === "spec.adopted" && payload.id) {
      if (activeSpec === payload.id) activeSpec = null;
      lastSpec = payload.id;
    } else if (event.type === "spec.abandoned" && payload.id) {
      if (activeSpec === payload.id) activeSpec = null;
      lastSpec = payload.id;
    } else if (event.type === "prompt.started" && payload.prompt && payload.run) {
      prompts[payload.prompt.id] = { ...payload.prompt };
      runs[payload.run.id] = { ...payload.run };
      activePrompts[payload.prompt.id] = payload.run.id;
      currentPrompt = payload.prompt.id;
      currentRun = payload.run.id;
    } else if (event.type === "prompt.step" && payload.prompt) {
      if (prompts[payload.prompt]) prompts[payload.prompt].step = payload.step;
      if (payload.run && runs[payload.run]) runs[payload.run].step = payload.step;
    } else if (
      ["prompt.completed", "prompt.failed", "prompt.waived"].includes(event.type) &&
      payload.prompt
    ) {
      if (prompts[payload.prompt]) prompts[payload.prompt].status = payload.status;
      if (payload.run && runs[payload.run]) {
        runs[payload.run].status = payload.status;
      }
      delete activePrompts[payload.prompt];
      if (currentPrompt === payload.prompt) {
        const remaining = Object.keys(activePrompts);
        currentPrompt = remaining.length ? remaining[remaining.length - 1] : null;
        currentRun = currentPrompt ? activePrompts[currentPrompt] : null;
      }
    } else if (event.type === "wave.started" && payload.wave) {
      currentWaves[payload.wave.id] = { ...payload.wave };
      currentWave = currentWaves[payload.wave.id];
    } else if (event.type === "wave.retried" && payload.wave) {
      currentWaves[payload.wave.id] = {
        ...(currentWaves[payload.wave.id] || {}),
        ...payload.wave,
        status: "running",
      };
      currentWave = currentWaves[payload.wave.id];
    } else if (event.type === "wave.merging" && payload.waveId) {
      const entry = (currentWaves[payload.waveId]?.prompts || []).find(
        (prompt) => prompt.id === payload.promptId,
      );
      if (entry) {
        entry.branchTip = payload.tip || entry.branchTip || null;
        entry.merging = true;
      }
    } else if (event.type === "wave.spike_copied" && payload.waveId) {
      const entry = (currentWaves[payload.waveId]?.prompts || []).find(
        (prompt) => prompt.id === payload.promptId,
      );
      if (entry) entry.spikeCopied = true;
    } else if (event.type === "wave.merged" && payload.waveId) {
      const entry = (currentWaves[payload.waveId]?.prompts || []).find(
        (prompt) => prompt.id === payload.promptId,
      );
      if (entry) {
        entry.merged = true;
        entry.merging = false;
        entry.mergedAt = event.ts;
        if (payload.tip) entry.branchTip = payload.tip;
        if (payload.waived) entry.waived = true;
        if (payload.spike) entry.spike = true;
      }
    } else if (event.type === "wave.reconciled" && payload.wave) {
      delete currentWaves[payload.wave.id];
      lastWave = { ...payload.wave, status: "done" };
      const reconciledIds = new Set((payload.wave.prompts || []).map((prompt) => prompt.id));
      for (const promptId of reconciledIds) delete activePrompts[promptId];
      if (currentPrompt && reconciledIds.has(currentPrompt)) {
        const remainingPrompts = Object.keys(activePrompts);
        currentPrompt = remainingPrompts.length ? remainingPrompts[remainingPrompts.length - 1] : null;
        currentRun = currentPrompt ? activePrompts[currentPrompt] : null;
      }
      const remaining = Object.values(currentWaves);
      currentWave = remaining.length ? remaining[remaining.length - 1] : null;
    } else if (event.type === "wave.failed" && payload.wave) {
      currentWaves[payload.wave.id] = {
        ...(currentWaves[payload.wave.id] || {}),
        ...payload.wave,
        status: "failed",
      };
      currentWave = currentWaves[payload.wave.id];
      lastWave = currentWaves[payload.wave.id];
    } else if (event.type === "wave.aborted" && payload.wave) {
      delete currentWaves[payload.wave.id];
      lastWave = { ...payload.wave, status: "aborted" };
      for (const [promptId, status] of Object.entries(payload.promptStatuses || {})) {
        if (prompts[promptId]) prompts[promptId].status = status;
        delete activePrompts[promptId];
      }
      for (const [runId, status] of Object.entries(payload.runStatuses || {})) {
        if (runs[runId]) {
          runs[runId].status = status;
          runs[runId].completedAt = event.ts;
        }
      }
      const remainingPrompts = Object.keys(activePrompts);
      currentPrompt = remainingPrompts.length ? remainingPrompts[remainingPrompts.length - 1] : null;
      currentRun = currentPrompt ? activePrompts[currentPrompt] : null;
      const remaining = Object.values(currentWaves);
      currentWave = remaining.length ? remaining[remaining.length - 1] : null;
    } else if (event.type === "handoff.created" && payload.id) {
      lastHandoff = payload.id;
    } else if (event.type === "handoff.accepted" && payload.id) {
      lastHandoff = payload.id;
      acceptedHandoffs.add(payload.id);
    } else if (event.type === "agents.activated") {
      agentContext = {
        ...agentContext,
        active: true,
        mode: payload.mode || null,
        targets: payload.targets || [],
        linkNames: payload.linkNames || [],
        activatedAt: event.ts,
        iteration: payload.iteration || null,
      };
    } else if (event.type === "agents.deactivated") {
      agentContext = {
        ...agentContext,
        active: false,
        mode: null,
        targets: [],
        linkNames: [],
        activatedAt: null,
        runtime: null,
      };
    } else if (event.type === "agents.synced") {
      agentContext = {
        ...agentContext,
        datasetHash: payload.datasetHash || agentContext.datasetHash,
        lastSync: {
          at: event.ts,
          iteration: payload.iteration || null,
          datasetHash: payload.datasetHash || null,
          note: payload.note || null,
        },
        lastMaintenance: payload.maintained
          ? {
              at: event.ts,
              iteration: payload.iteration || null,
              datasetHash: payload.datasetHash || null,
              projectHash: payload.projectHash || null,
            }
          : agentContext.lastMaintenance,
      };
    } else if (event.type === "agents.project_synced") {
      agentContext = {
        ...agentContext,
        lastMaintenance: {
          at: event.ts,
          iteration: payload.iteration || null,
          datasetHash: payload.datasetHash || agentContext.datasetHash,
          projectHash: payload.projectHash || payload.hash || null,
        },
      };
    }
  }

  state.activeIteration = active;
  state.prompts = prompts;
  state.runs = runs;
  state.activePrompts = activePrompts;
  state.currentPrompt = currentPrompt;
  state.currentRun = currentRun;
  state.currentWave = currentWave;
  state.currentWaves = currentWaves;
  state.lastWave = lastWave;
  state.lastHandoff = lastHandoff;
  state.lastIteration = lastClosed || state.lastIteration;
  state.phase = phase;
  state.iterationTitle = title || state.iterationTitle;
  state.iterationMode = iterationMode;
  state.iterationKind = iterationKind;
  state.activeSpec = activeSpec;
  state.lastSpec = lastSpec;
  state.gates = gates;
  state.lastEvent = last ? last.eventId : state.lastEvent;
  state.memoryEvent = lastMemory ?? state.memoryEvent;
  state.agentContext = agentContext;

  let acceptedHandoff = null;
  if (active && !args.noHandoff) {
    const requested = args.handoff || "latest";
    const found = findHandoff(root, config, state, requested);
    if (found) {
      if (!acceptedHandoffs.has(found.data.id)) {
        acceptHandoff(root, config, state, found, {
          currentAgent: args.currentAgent,
          currentModel: args.currentModel,
          locked: Boolean(args.__locked),
        });
      }
      acceptedHandoff = found;
    } else if (requested !== "latest") {
      throw new OrchidError(`handoff not found: ${requested}`);
    }
  }

  const routing = isKnownPhase(config, state.phase)
    ? routingFor(root, config, state, state.phase, state.currentPrompt)
    : null;
  writeState(root, state);
  writeProjection(root, config, state);
  const agentReconcile = reconcileAgentContext(root, config, state, {
    locked: Boolean(args.__locked),
  });
  if (agentReconcile) writeProjection(root, config, state);
  if (args.json) {
    process.stdout.write(
      `${formatJson({
        activeIteration: active,
        phase,
        mode: iterationMode,
        kind: iterationKind,
        gates,
        activeSpec,
        lastSpec,
        lastEvent: state.lastEvent,
        handoff: acceptedHandoff ? acceptedHandoff.data.id : null,
        currentPrompt: state.currentPrompt,
        currentRun: state.currentRun,
        routing,
        agents: agentContextStatus(root, config, state),
      })}\n`,
    );
    return 0;
  }
  process.stdout.write(`Resumed at ${phase}${active ? ` (${active})` : ""}\n`);
  if (iterationMode === "fast") process.stdout.write(`  mode: fast${iterationKind ? ` (${iterationKind})` : ""}\n`);
  if (activeSpec) process.stdout.write(`  active spec: ${activeSpec}\n`);
  if (acceptedHandoff) process.stdout.write(`  handoff ${acceptedHandoff.data.id}\n`);
  if (state.currentPrompt) {
    const prompt = state.prompts[state.currentPrompt];
    process.stdout.write(
      `  prompt ${state.currentPrompt} (${prompt.status}) step=${prompt.step || "—"} attempt=${prompt.attempt || 1}\n`,
    );
  }
  process.stdout.write(`  last event ${state.lastEvent || "none"}\n`);
  const agents = agentContextStatus(root, config, state);
  if (agents.enabled) {
    process.stdout.write(
      `  agents ${agents.active ? `on (${agents.mode})` : "off"} · ${agents.targets.length} target(s)\n`,
    );
  }
  if (routing) {
    process.stdout.write(
      `  routing ${routing.effort} (${routing.source}) → ${routing.expectedText || "unassigned"}\n`,
    );
    process.stdout.write(`  current ${routing.currentText} (${routing.status})\n`);
    if (routing.message && ["unknown", "mismatch"].includes(routing.status)) {
      process.stdout.write(`  [alert] ${routing.message}\n`);
    }
  }
  return 0;
}

function matrixSummary(iteration) {
  const file = path.join(iteration, "plan", "matrix.json");
  if (!exists(file)) return null;
  try {
    const matrix = JSON.parse(fs.readFileSync(file, "utf8"));
    const prompts = Array.isArray(matrix) ? matrix : matrix.prompts || [];
    const counts = {};
    for (const prompt of prompts) counts[prompt.status || "unknown"] = (counts[prompt.status || "unknown"] || 0) + 1;
    return { total: prompts.length, counts };
  } catch {
    return null;
  }
}

export function status(root, args) {
  const { config, state } = context(root);
  const manifestFile = paths(root, config).manifest;
  const manifest = exists(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : null;
  const id = state.activeIteration || state.lastIteration;
  const iteration = id ? path.join(paths(root, config).iterations, id) : null;
  const matrix = iteration ? matrixSummary(iteration) : null;
  const workspace = workspaceStatus(root, config);
  const steering = steeringFor(root, config, state.phase, args.skillRoot);
  const routing = isKnownPhase(config, state.phase)
    ? routingFor(root, config, state, state.phase)
    : null;
  const currentPrompt = state.currentPrompt && state.prompts[state.currentPrompt]
    ? state.prompts[state.currentPrompt]
    : null;
  const currentRun = currentPrompt && state.currentRun
    ? state.runs[state.currentRun] || null
    : null;
  const agents = agentContextStatus(root, config, state);
  const payload = {
    project: config.project.name,
    profile: config.project.profile,
    phase: state.phase,
    mode: state.iterationMode,
    kind: state.iterationKind,
    activeSpec: state.activeSpec,
    lastSpec: state.lastSpec,
    activeIteration: state.activeIteration,
    lastIteration: state.lastIteration,
    iterationTitle: state.iterationTitle,
    gates: state.gates,
    nodes: manifest ? manifest.nodes.length : 0,
    history: manifest ? manifest.history.length : 0,
    matrix,
    workspace,
    currentPrompt,
    currentRun,
    activePrompts: Object.keys(state.activePrompts || {}),
    currentWave: state.currentWave || null,
    currentWaves: Object.values(state.currentWaves || {}),
    steering: steering.rules.map((rule) => rule.id),
    steeringArtifact: steering.rules.length ? steeringArtifact(state.phase) : null,
    routing,
    agents,
    next: nextAction(state.phase, state, config),
  };
  if (args.json) {
    process.stdout.write(`${formatJson(payload)}\n`);
    return 0;
  }
  process.stdout.write(`Project  ${config.project.name} (${config.project.profile})\n`);
  process.stdout.write(`Phase    ${state.phase}${state.iterationMode === "fast" ? ` (fast${state.iterationKind ? `: ${state.iterationKind}` : ""})` : ""}\n`);
  process.stdout.write(`Active   ${state.activeIteration || "—"}\n`);
  if (state.activeSpec) process.stdout.write(`Spec     ${state.activeSpec} (active)\n`);
  else if (state.lastSpec) process.stdout.write(`Spec     ${state.lastSpec} (last)\n`);
  if (state.iterationTitle) process.stdout.write(`Title    ${state.iterationTitle}\n`);
  const gates = Object.entries(state.gates).map(([name, value]) => `${name}:${value}`).join(" ");
  process.stdout.write(`Gates    ${gates}\n`);
  if (manifest) process.stdout.write(`Memory   ${manifest.nodes.length} node(s), ${manifest.history.length} archived iteration(s)\n`);
  if (matrix) {
    const counts = Object.entries(matrix.counts).map(([key, value]) => `${key}=${value}`).join(" ");
    process.stdout.write(`Prompts  ${matrix.total} (${counts})\n`);
  }
  const waves = Object.values(state.currentWaves || {});
  if (waves.length) {
    process.stdout.write(
      `Waves    ${waves.map((wave) => `${wave.id}:${wave.status}`).join(" ")}\n`,
    );
  }
  const activePrompts = Object.keys(state.activePrompts || {});
  if (activePrompts.length) {
    process.stdout.write(`Active   prompts=${activePrompts.join(", ")}\n`);
  } else if (currentPrompt) {
    process.stdout.write(
      `Prompt   ${currentPrompt.id} (${currentPrompt.status}) step=${currentPrompt.step || "—"} attempt=${currentPrompt.attempt || 1}\n`,
    );
  }
  if (steering.rules.length) {
    process.stdout.write(
      `Steering ${steering.rules.map((rule) => `${rule.id}[${rule.authority}]`).join(", ")}\n`,
    );
  }
  if (agents.enabled) {
    process.stdout.write(
      `Agents   ${agents.active ? `on (${agents.mode})` : "off"} · ${agents.targets.length} target(s)${agents.lastMaintenance ? ` · maintained ${agents.lastMaintenance.at}` : ""}\n`,
    );
  }
  if (routing) printRouting(routing);
  if (workspace.length) {
    process.stdout.write(`Workspace ${workspace.length} repo(s)\n`);
    for (const repo of workspace) {
      const info = repo.git || {};
      process.stdout.write(
        `  ${repo.id.padEnd(24)} ${(info.branch || "—").padEnd(24)} ${info.head || "—"} ${info.dirty ? `${info.dirty} dirty` : "clean"}\n`,
      );
    }
  }
  process.stdout.write(`Next     ${payload.next}\n`);
  return 0;
}

function collectFiles(dir, skip = new Set()) {
  const out = [];
  if (!exists(dir)) return out;
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(rel(dir, full));
    }
  }
  walk(dir);
  return out.sort();
}

export function diff(root, args) {
  const skillRoot = args.skillRoot;
  const { config } = loadConfig(root);
  const personaDirs = [];
  for (const pattern of config.personas.search_paths || []) {
    for (const dir of expandDirs(root, pattern)) {
      if (!personaDirs.includes(dir)) personaDirs.push(dir);
    }
  }
  if (!personaDirs.length) personaDirs.push(path.join(root, ".orchid", "personas"));
  const steeringDirs = [];
  for (const pattern of (config.steering && config.steering.search_paths) || [".orchid/steering"]) {
    for (const dir of expandDirs(root, pattern)) {
      if (!steeringDirs.includes(dir)) steeringDirs.push(dir);
    }
  }
  if (!steeringDirs.length) steeringDirs.push(path.join(root, ".orchid", "steering"));
  const sources = [
    {
      label: "custom",
      dir: path.join(root, config.customizations_folder),
      base: path.join(skillRoot, ".skill"),
    },
    ...personaDirs.map((dir) => ({
      label: "personas",
      dir,
      base: path.join(skillRoot, ".skill", "personas"),
    })),
    ...steeringDirs.map((dir) => ({
      label: "steering",
      dir,
      base: path.join(skillRoot, ".skill", "steering"),
    })),
    {
      label: "constitution",
      dir: path.join(root, config.constitution_folder),
      base: path.join(skillRoot, ".skill", "constitution"),
    },
  ];
  const rows = [];
  for (const source of sources) {
    for (const relative of collectFiles(source.dir, new Set(["_profile", "README.md"]))) {
      if (args.path && !relative.includes(args.path)) continue;
      const file = path.join(source.dir, relative);
      const base = path.join(source.base, relative);
      let status = "override-only";
      if (exists(base)) {
        status = fs.readFileSync(file, "utf8") === fs.readFileSync(base, "utf8") ? "=" : "M";
      }
      rows.push({ kind: source.label, path: relative, status, file, base });
    }
  }
  if (args.json) {
    process.stdout.write(`${formatJson(rows.map(({ base, file, ...rest }) => rest))}\n`);
    return 0;
  }
  if (!rows.length) {
    process.stdout.write("No overrides found.\n");
    return 0;
  }
  for (const row of rows) {
    process.stdout.write(`${row.status.padEnd(12)} ${row.kind}/${row.path}\n`);
    if (args.content && exists(row.base)) {
      const result = spawnSync("diff", ["-u", row.base, row.file], { encoding: "utf8" });
      if (result.stdout) process.stdout.write(result.stdout);
    }
  }
  return 0;
}

export function migrate(root, args) {
  const { config, state } = context(root);
  const manifestFile = paths(root, config).manifest;
  const manifest = exists(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : null;
  if (state.schemaVersion !== 1) {
    throw new OrchidError(`state schemaVersion ${state.schemaVersion} is not supported by this CLI`);
  }
  if (manifest && manifest.schemaVersion !== SCHEMA_VERSION) {
    throw new OrchidError(`manifest schemaVersion ${manifest.schemaVersion} is not supported by this CLI`);
  }
  if (args.json) {
    process.stdout.write(`${formatJson({ state: state.schemaVersion, manifest: manifest ? manifest.schemaVersion : null })}\n`);
    return 0;
  }
  process.stdout.write("Nothing to migrate: state and manifest are current.\n");
  return 0;
}
