import fs from "node:fs";
import path from "node:path";
import { OrchidError, exists } from "./util.mjs";
import { parseFrontMatter } from "./yaml.mjs";

const PHASE_ID_RE = /^[a-z][a-z0-9_]{0,63}$/;
const GATE_ID_RE = /^[A-Z][A-Z0-9_-]{0,31}$/;
const PHASE_KINDS = new Set(["bootstrap", "lifecycle", "subphase"]);
const GATE_OWNERS = new Set(["setup", "human", "agent", "reviewer"]);
const PHASE_CHECKS = new Set(["gherkin", "prompts", "handover_docs"]);
const PHASE_ROLES = new Set(["build", "logic_review", "closure", "handover", "code_review"]);

const PHASE_DEFAULTS = {
  kind: "lifecycle",
  order: 100,
  enabled: true,
  required: false,
  command: null,
  role: null,
  gate: null,
  gate_title: null,
  gate_owner: "agent",
  gate_evidence: null,
  checks: [],
  personas: [],
  artifacts: [],
  next_action: null,
  body: "",
  source: "skill",
};

function listPhaseFiles(dir) {
  if (!exists(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== "README.md")
    .map((entry) => path.join(dir, entry.name))
    .sort();
}

function parsePhaseFile(file, source) {
  let parsed;
  try {
    parsed = parseFrontMatter(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new OrchidError(`invalid phase file ${file}: ${error.message}`);
  }
  const data = parsed.data || {};
  const id = String(data.id || "");
  if (!PHASE_ID_RE.test(id)) {
    throw new OrchidError(`phase file ${file} has an invalid id: "${id}" (expected lowercase snake_case)`);
  }
  const phase = { ...PHASE_DEFAULTS, ...data, id, body: parsed.body.trim(), file, source };
  if (data.requires !== undefined) {
    phase.requires = data.requires === null ? [] : data.requires;
  } else {
    phase.requires = undefined;
  }
  return phase;
}

function validatePhase(phase) {
  if (!PHASE_KINDS.has(phase.kind)) {
    throw new OrchidError(`phase "${phase.id}" has an invalid kind "${phase.kind}" (expected ${[...PHASE_KINDS].join(", ")})`);
  }
  if (!Number.isInteger(phase.order)) {
    throw new OrchidError(`phase "${phase.id}" order must be an integer`);
  }
  if (typeof phase.enabled !== "boolean") {
    throw new OrchidError(`phase "${phase.id}" enabled must be a boolean`);
  }
  if (typeof phase.required !== "boolean") {
    throw new OrchidError(`phase "${phase.id}" required must be a boolean`);
  }
  if (phase.command !== null && phase.command !== undefined) {
    if (typeof phase.command !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(phase.command)) {
      throw new OrchidError(`phase "${phase.id}" has an invalid command: "${phase.command}"`);
    }
  } else {
    phase.command = null;
  }
  if (phase.role !== null && phase.role !== undefined) {
    if (!PHASE_ROLES.has(phase.role)) {
      throw new OrchidError(`phase "${phase.id}" has an invalid role "${phase.role}"`);
    }
  } else {
    phase.role = null;
  }
  if (phase.kind !== "subphase" && !phase.gate) {
    throw new OrchidError(`phase "${phase.id}" must declare a gate`);
  }
  if (phase.gate !== null && phase.gate !== undefined) {
    if (typeof phase.gate !== "string" || !GATE_ID_RE.test(phase.gate)) {
      throw new OrchidError(`phase "${phase.id}" has an invalid gate id: "${phase.gate}"`);
    }
  } else {
    phase.gate = null;
  }
  if (!GATE_OWNERS.has(phase.gate_owner)) {
    throw new OrchidError(`phase "${phase.id}" gate_owner must be setup, human, agent, or reviewer`);
  }
  if (phase.gate_title !== null && phase.gate_title !== undefined && typeof phase.gate_title !== "string") {
    throw new OrchidError(`phase "${phase.id}" gate_title must be a string`);
  }
  if (phase.gate_evidence !== null && phase.gate_evidence !== undefined && typeof phase.gate_evidence !== "string") {
    throw new OrchidError(`phase "${phase.id}" gate_evidence must be a string`);
  }
  if (!Array.isArray(phase.checks) || !phase.checks.every((check) => PHASE_CHECKS.has(check))) {
    throw new OrchidError(
      `phase "${phase.id}" checks must be a subset of: ${[...PHASE_CHECKS].join(", ")}`,
    );
  }
  if (!Array.isArray(phase.personas) || !phase.personas.every((persona) => typeof persona === "string")) {
    throw new OrchidError(`phase "${phase.id}" personas must be a list of strings`);
  }
  if (!Array.isArray(phase.artifacts) || !phase.artifacts.every((artifact) => typeof artifact === "string")) {
    throw new OrchidError(`phase "${phase.id}" artifacts must be a list of strings`);
  }
  if (phase.next_action !== null && phase.next_action !== undefined && typeof phase.next_action !== "string") {
    throw new OrchidError(`phase "${phase.id}" next_action must be a string`);
  }
  if (phase.requires !== undefined) {
    if (!Array.isArray(phase.requires) || !phase.requires.every((gate) => typeof gate === "string")) {
      throw new OrchidError(`phase "${phase.id}" requires must be a list of gate ids`);
    }
    for (const gate of phase.requires) {
      if (!GATE_ID_RE.test(gate)) {
        throw new OrchidError(`phase "${phase.id}" requires an invalid gate id: "${gate}"`);
      }
    }
  }
}

function applyConfigOverrides(phase, override) {
  if (!override || typeof override !== "object" || Array.isArray(override)) return phase;
  const merged = { ...phase, ...override, id: phase.id, body: phase.body, source: `${phase.source}+config` };
  merged.requires = override.requires !== undefined ? override.requires : phase.requires;
  return merged;
}

export function loadPhaseCatalog(skillRoot, projectRoot, config) {
  const skillDir = path.join(skillRoot, ".skill", "phases");
  if (!exists(skillDir)) {
    throw new OrchidError("skill package is missing .skill/phases");
  }
  const phases = new Map();
  for (const file of listPhaseFiles(skillDir)) {
    const phase = parsePhaseFile(file, "skill");
    if (phases.has(phase.id)) {
      throw new OrchidError(`duplicate phase "${phase.id}" in the skill package`);
    }
    phases.set(phase.id, phase);
  }

  const lifecycleConfig = (config && config.lifecycle) || {};
  const projectFolder = path.resolve(projectRoot, lifecycleConfig.folder || ".orchid/phases");
  for (const file of listPhaseFiles(projectFolder)) {
    const override = parsePhaseFile(file, "project");
    const base = phases.get(override.id);
    if (base) {
      phases.set(override.id, {
        ...base,
        ...override,
        id: override.id,
        body: override.body || base.body,
        requires: override.requires !== undefined ? override.requires : base.requires,
        source: "project",
      });
    } else {
      phases.set(override.id, override);
    }
  }

  const configPhases = lifecycleConfig.phases || {};
  for (const [id, override] of Object.entries(configPhases)) {
    const phase = phases.get(id);
    if (!phase) {
      throw new OrchidError(`lifecycle.phases.${id}: unknown phase; add .orchid/phases/${id}.md first`);
    }
    phases.set(id, applyConfigOverrides(phase, override));
  }

  const knownIds = [...phases.keys()].sort();
  for (const phase of phases.values()) validatePhase(phase);

  for (const id of lifecycleConfig.enabled || []) {
    if (!phases.has(id)) throw new OrchidError(`lifecycle.enabled: unknown phase "${id}"`);
    phases.get(id).enabled = true;
  }
  for (const id of lifecycleConfig.disabled || []) {
    if (!phases.has(id)) throw new OrchidError(`lifecycle.disabled: unknown phase "${id}"`);
    phases.get(id).enabled = false;
  }
  for (const phase of phases.values()) {
    if (phase.required && !phase.enabled) {
      throw new OrchidError(`phase "${phase.id}" is required and cannot be disabled`);
    }
  }

  const roles = {};
  const commands = {};
  for (const phase of phases.values()) {
    if (!phase.enabled) continue;
    if (phase.role) {
      if (roles[phase.role]) {
        throw new OrchidError(
          `role "${phase.role}" is declared by both "${roles[phase.role].id}" and "${phase.id}"`,
        );
      }
      roles[phase.role] = phase;
    }
    if (phase.command) {
      if (commands[phase.command]) {
        throw new OrchidError(
          `command "${phase.command}" is declared by both "${commands[phase.command]}" and "${phase.id}"`,
        );
      }
      commands[phase.command] = phase.id;
    }
  }

  const activeLifecycle = [...phases.values()]
    .filter((phase) => phase.enabled && phase.kind === "lifecycle")
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (!activeLifecycle.length) {
    throw new OrchidError("the lifecycle has no enabled phase");
  }

  const configuredOrder = lifecycleConfig.order || [];
  if (!Array.isArray(configuredOrder)) {
    throw new OrchidError("lifecycle.order must be a list of phase ids");
  }
  const ordered = [];
  const seen = new Set();
  for (const id of configuredOrder) {
    const phase = phases.get(id);
    if (!phase) throw new OrchidError(`lifecycle.order: unknown phase "${id}"`);
    if (!phase.enabled) throw new OrchidError(`lifecycle.order: phase "${id}" is disabled`);
    if (phase.kind !== "lifecycle") {
      throw new OrchidError(`lifecycle.order: "${id}" is not a lifecycle phase`);
    }
    if (!seen.has(id)) {
      ordered.push(phase);
      seen.add(id);
    }
  }
  for (const phase of activeLifecycle) {
    if (!seen.has(phase.id)) ordered.push(phase);
  }

  const setups = [...phases.values()].filter((phase) => phase.kind === "bootstrap" && phase.enabled);
  if (setups.length > 1) {
    throw new OrchidError(`only one bootstrap phase is allowed; found: ${setups.map((phase) => phase.id).join(", ")}`);
  }
  const setup = setups[0] || null;
  let previousGate = setup ? setup.gate : "G0";
  for (const phase of ordered) {
    if (phase.requires === undefined) {
      phase.requires = previousGate ? [previousGate] : [];
    }
    previousGate = phase.gate || previousGate;
  }

  const gates = {};
  const gateOwners = new Map();
  const addGate = (phase) => {
    if (!phase.gate) return;
    if (gates[phase.gate]) {
      throw new OrchidError(
        `gate "${phase.gate}" is declared by both "${gates[phase.gate].phase}" and "${phase.id}"`,
      );
    }
    gates[phase.gate] = {
      id: phase.gate,
      title: phase.gate_title || `${phase.title || phase.id} gate`,
      owner: phase.gate_owner,
      evidence: phase.gate_evidence || null,
      phase: phase.id,
      required: phase.required,
    };
    gateOwners.set(phase.gate, phase.id);
  };
  if (setup) addGate(setup);
  for (const phase of ordered) addGate(phase);

  for (const [id, override] of Object.entries(lifecycleConfig.gates || {})) {
    if (!gates[id]) {
      throw new OrchidError(`lifecycle.gates.${id}: unknown or inactive gate`);
    }
    if (override && typeof override === "object" && !Array.isArray(override)) {
      if (override.title !== undefined) gates[id].title = String(override.title);
      if (override.owner !== undefined) {
        if (!GATE_OWNERS.has(override.owner)) {
          throw new OrchidError(`lifecycle.gates.${id}.owner must be setup, human, agent, or reviewer`);
        }
        gates[id].owner = override.owner;
      }
      if (override.evidence !== undefined) gates[id].evidence = String(override.evidence);
    }
  }

  for (const phase of ordered) {
    for (const gate of phase.requires || []) {
      if (!gates[gate]) {
        throw new OrchidError(
          `phase "${phase.id}" requires gate "${gate}", which is not active`,
        );
      }
    }
  }

  validatePhaseReferences(config, phases, knownIds);

  return {
    phases: Object.fromEntries([...phases.entries()].sort(([a], [b]) => a.localeCompare(b))),
    phaseIds: knownIds,
    activePhaseIds: [...phases.values()]
      .filter((phase) => phase.enabled)
      .map((phase) => phase.id)
      .sort(),
    lifecycle: ordered,
    lifecycleIds: ordered.map((phase) => phase.id),
    entry: ordered[0] || null,
    setup: setup || null,
    gates,
    gateIds: Object.keys(gates).sort(),
    commands,
    roles,
    settings: lifecycleConfig,
  };
}

function validatePhaseReferences(config, phases, knownIds) {
  const known = new Set(knownIds);
  const checkPhase = (value, at) => {
    if (!known.has(value)) {
      throw new OrchidError(`${at}: unknown phase "${value}"`);
    }
  };
  for (const phase of Object.keys((config.models && config.models.phases) || {})) {
    checkPhase(phase, `models.phases.${phase}`);
  }
  for (const [id, value] of Object.entries((config.models && config.models.prompts) || {})) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const phase of Object.keys(value)) {
        checkPhase(phase, `models.prompts.${id}.${phase}`);
      }
    }
  }
  for (const phase of Object.keys((config.steering && config.steering.phases) || {})) {
    checkPhase(phase, `steering.phases.${phase}`);
  }
  for (const phase of Object.keys((config.phases) || {})) {
    checkPhase(phase, `phases.${phase}`);
  }
  for (const phase of phases.values()) {
    if (!phase.enabled) continue;
    for (const persona of phase.personas) {
      // Persona existence is validated by the registry; this only catches an
      // obviously malformed value early.
      if (typeof persona !== "string" || !persona.trim()) {
        throw new OrchidError(`phase "${phase.id}" personas must not be empty`);
      }
    }
  }
}

export function phaseCatalog(config) {
  return (config && config.phaseCatalog) || null;
}

export function phaseIds(config) {
  return phaseCatalog(config)?.phaseIds || [];
}

export function activePhaseIds(config) {
  return phaseCatalog(config)?.activePhaseIds || [];
}

export function isKnownPhase(config, phase) {
  return phaseIds(config).includes(phase);
}

export function isActivePhase(config, phase) {
  return activePhaseIds(config).includes(phase);
}

export function phaseById(config, id) {
  return phaseCatalog(config)?.phases?.[id] || null;
}

export function phaseForCommand(config, command) {
  const id = phaseCatalog(config)?.commands?.[command];
  return id ? phaseById(config, id) : null;
}

export function rolePhase(config, role) {
  return phaseCatalog(config)?.roles?.[role] || null;
}

export function gateById(config, id) {
  return phaseCatalog(config)?.gates?.[id] || null;
}

export function isKnownGate(config, id) {
  return Boolean(gateById(config, id));
}

export function activeGateIds(config) {
  return phaseCatalog(config)?.gateIds || [];
}

export function lifecyclePhases(config) {
  return phaseCatalog(config)?.lifecycle || [];
}

export function entryPhase(config) {
  return phaseCatalog(config)?.entry || null;
}

export function setupPhase(config) {
  return phaseCatalog(config)?.setup || null;
}
