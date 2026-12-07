import fs from "node:fs";
import path from "node:path";
import {
  FAST_KINDS,
  loadConfig,
} from "./config.mjs";
import {
  appendEvent,
  paths,
  readState,
  writeProjection,
  writeState,
} from "./store.mjs";
import { validatePrompts } from "./prompts.mjs";
import { close, nextAction } from "./phases.mjs";
import { adoptSpec, assertSpecAdoptable } from "./spec.mjs";
import {
  activateAgentContexts,
  deactivateAgentContexts,
} from "./agents.mjs";
import { assertClean } from "./workspace.mjs";
import { withStateLock } from "./lock.mjs";
import { parseFrontMatter } from "./yaml.mjs";
import {
  OrchidError,
  ensureDir,
  exists,
  formatJson,
  nowIso,
  readText,
  rel,
  slugify,
  today,
  writeJson,
} from "./util.mjs";

const PROMPT_RE = /^P-[0-9]{3}$/;

function context(root) {
  const loaded = loadConfig(root);
  return { config: loaded.config, state: readState(root) };
}

function requireFastEnabled(config) {
  if (!config.fast_dev || config.fast_dev.enabled === false) {
    throw new OrchidError("fast dev intervention is disabled in orchid-sdd.yml (fast_dev.enabled: false)");
  }
}

function validateTitle(raw, maxChars) {
  const title = String(raw || "").trim();
  if (!title) throw new OrchidError("a title is required");
  if (title.length < 12) {
    throw new OrchidError("title is too vague: name the subject, the change, and the intended outcome");
  }
  if (title.length > maxChars) {
    throw new OrchidError(`title is ${title.length} characters; maximum is ${maxChars}`);
  }
  return title;
}

function validateFastKind(value, config) {
  const kind = String(value || config.fast_dev.default_kind || "bugfix").toLowerCase();
  if (!FAST_KINDS.includes(kind)) {
    throw new OrchidError(`--kind must be one of: ${FAST_KINDS.join(", ")}`);
  }
  return kind;
}

function requireFastIteration(state) {
  if (!state.activeIteration) {
    throw new OrchidError("no active iteration; run `orchid-sdd fast start \"<title>\"` first");
  }
  if (state.iterationMode !== "fast") {
    throw new OrchidError(
      `iteration "${state.activeIteration}" is a standard iteration; use the standard phase commands`,
    );
  }
}

function iterationDir(root, config, state) {
  return path.join(paths(root, config).iterations, state.activeIteration);
}

function promptsDir(root, config, state) {
  return path.join(iterationDir(root, config, state), "plan", "prompts");
}

function planFile(root, config, state) {
  return path.join(iterationDir(root, config, state), "plan", "plan.json");
}

function matrixFile(root, config, state) {
  return path.join(iterationDir(root, config, state), "plan", "matrix.json");
}

function matrixPrompts(matrix) {
  if (!matrix) return [];
  if (Array.isArray(matrix)) return matrix;
  return Array.isArray(matrix.prompts) ? matrix.prompts : [];
}

function readMatrix(root, config, state) {
  const file = matrixFile(root, config, state);
  if (!exists(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new OrchidError(`cannot read plan/matrix.json: ${error.message}`);
  }
}

function nextPromptId(dir) {
  const used = new Set(
    exists(dir)
      ? fs
          .readdirSync(dir)
          .filter((name) => /^P-[0-9]{3}\.md$/.test(name))
          .map((name) => name.replace(/\.md$/, ""))
      : [],
  );
  let number = 1;
  while (used.has(`P-${String(number).padStart(3, "0")}`)) number += 1;
  return `P-${String(number).padStart(3, "0")}`;
}

function templateFor(root, config, skillRoot, name) {
  const custom = path.join(root, config.customizations_folder, "templates", "artifacts", name);
  if (exists(custom)) return readText(custom);
  const base = path.join(skillRoot, ".skill", "templates", "artifacts", name);
  return exists(base) ? readText(base) : null;
}

function changeTemplate(root, config, skillRoot, { title, id, kind, spec }) {
  const template = templateFor(root, config, skillRoot, "fast-change.md");
  const fallback = `# Fast intervention — <title>

- Iteration: <id>
- Kind: <kind>
- Mode: fast
<spec-line>

## Change statement
What is broken or missing, and for whom.

## Why now
The trigger, the risk of waiting, and the intended outcome.

## Acceptance
- [ ] Observable behaviour or regression is covered by a test.
- [ ] Existing contracts and conventions are preserved.

## Constraints
- This is a fast intervention: no discovery, assessment, or logic-review phase.
- Adversarial CR is batched once for the whole intervention, before closure.
- Handover is optional; prepare one only when a human needs the tour.

## Non-goals
What is explicitly out of scope for this intervention.

## Evidence
Commands, tests, and review evidence live in the execution and review artifacts.
`;
  return (template || fallback)
    .replaceAll("<title>", title)
    .replaceAll("<id>", id)
    .replaceAll("<kind>", kind)
    .replaceAll(
      "<spec-line>",
      spec
        ? `- Specification: ${spec.id} (\`intent/specification.md\`)`
        : "- Specification: none",
    );
}

function fastTrackText(state, config) {
  const skipped = ["G1", "G2", "G3", "G6"];
  return `# Fast intervention — gate and review policy

- Iteration: ${state.activeIteration}
- Mode: fast
- Kind: ${state.iterationKind}
- Started: ${nowIso()}

## Skipped gates

${skipped.map((gate) => `- ${gate}: skipped by the fast intervention policy`).join("\n")}

The iteration starts from the point where a normal iteration enters build. The
scope is the user's explicit intervention request. Discovery, assessment, and
logic review are not executed; the batch adversarial CR and the final diff are
the safety net.

## Reviews

- No per-prompt adversarial CR.
- One adversarial batch CR after every prompt is done or waived:
  \`orchid-sdd fast review --evidence reviews/batch-cr.md\`.
- No Phase 6 logic review, so G6 stays skipped.

## Handover

Handover policy: \`${config.fast_dev.handover}\`.
A handover is optional for a fast intervention. Prepare one only when the change
needs a human walkthrough, a rollback runbook, or a durable onboarding tour.
`;
}

function iterationBase(title) {
  return `${today()}-${slugify(title)}`;
}

function resetIterationState(state) {
  state.prompts = {};
  state.runs = {};
  state.activePrompts = {};
  state.currentPrompt = null;
  state.currentRun = null;
  state.currentWave = null;
  state.currentWaves = {};
  state.lastWave = null;
  state.lastHandoff = null;
  state.gates = Object.fromEntries(
    Object.keys(state.gates).map((gate) => [gate, gate === "G0" ? state.gates.G0 || "passed" : "pending"]),
  );
}

export function fastCommand(root, skillRoot, args = {}) {
  const action = String(args.action || "status").toLowerCase();
  if (action === "close") {
    return close(root, {
      approve: Boolean(args.approve),
      force: Boolean(args.force),
      skipAgents: Boolean(args.skipAgents),
      json: Boolean(args.json),
    });
  }
  const mutating = ["start", "prompt", "add-prompt", "plan", "review", "cr"].includes(action);
  if (mutating && !args.__locked) {
    return withStateLock(
      root,
      () => fastCommand(root, skillRoot, { ...args, __locked: true }),
      { purpose: `fast ${action}`, ttlMs: 120000 },
    );
  }
  const { config, state } = context(root);
  requireFastEnabled(config);

  if (action === "start") {
    if (state.activeIteration) {
      throw new OrchidError(`iteration "${state.activeIteration}" is already active; close or abandon it first`);
    }
    // A previous crash may have left the switch on after the iteration ended.
    deactivateAgentContexts(root, config, state, {
      locked: true,
      reason: "leftover switch before a fast intervention",
    });
    if (config.fast_dev.require_clean_tree !== false) {
      assertClean(root, config, { allowDirty: Boolean(args.allowDirty) });
    }
    const title = validateTitle(args.title, Number(config.governance.title_max_chars) || 500);
    const kind = validateFastKind(args.kind, config);
    if (args.spec) {
      assertSpecAdoptable(root, config, args.spec, { force: Boolean(args.force) });
    }
    const base = iterationBase(title);
    const existing = new Set(
      exists(paths(root, config).iterations)
        ? fs
            .readdirSync(paths(root, config).iterations, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
        : [],
    );
    let iteration = base;
    let suffix = 2;
    while (existing.has(iteration)) iteration = `${base}-${suffix++}`;
    const dir = path.join(paths(root, config).iterations, iteration);
    for (const sub of [
      "intent",
      "plan/prompts/_bus/outbox",
      "plan/prompts/_bus/consumed",
      "execution/runs",
      "reviews",
      "audit",
      "handover",
    ]) {
      ensureDir(path.join(dir, sub));
    }
    state.activeIteration = iteration;
    state.iterationTitle = title;
    state.iterationRigor = "S";
    state.iterationMode = "fast";
    state.iterationKind = kind;
    state.phase = "build";
    resetIterationState(state);
    state.gates.G0 = state.gates.G0 || "passed";
    state.gates.G1 = "skipped";
    state.gates.G2 = "skipped";
    state.gates.G3 = "skipped";
    state.gates.G4 = "passed";
    state.gates.G6 = "skipped";

    const timestamp = nowIso();
    fs.writeFileSync(
      path.join(dir, "intent", "title.md"),
      `# ${title}\n\n- Iteration: ${iteration}\n- Mode: fast\n- Kind: ${kind}\n- Rigor: S\n- Started: ${timestamp}\n- Specification: ${args.spec || "none"}\n`,
      "utf8",
    );
    if (!args.spec) {
      fs.writeFileSync(
        path.join(dir, "intent", "change.md"),
        changeTemplate(root, config, skillRoot, {
          title,
          id: iteration,
          kind,
          spec: null,
        }),
        "utf8",
      );
    }
    const plan = {
      version: 1,
      mode: "fast",
      iteration,
      kind,
      createdAt: timestamp,
      prompts: [],
    };
    writeJson(path.join(dir, "plan", "plan.json"), plan);
    writeJson(path.join(dir, "plan", "matrix.json"), {
      version: 1,
      mode: "fast",
      iteration,
      prompts: [],
    });
    fs.writeFileSync(path.join(dir, "plan", "fast-track.md"), fastTrackText(state, config), "utf8");

    writeState(root, state);
    appendEvent(root, config, state, {
      type: "iteration.started",
      subject: `urn:orchid:iteration:${iteration}`,
      payload: {
        id: iteration,
        title,
        rigor: "S",
        technicalOnly: false,
        mode: "fast",
        kind,
        startedAt: timestamp,
      },
    }, { locked: true });
    for (const gate of ["G1", "G2", "G3", "G6"]) {
      appendEvent(root, config, state, {
        type: "gate.skipped",
        subject: `gate:${gate}`,
        payload: { gate, note: "fast intervention policy", evidence: rel(root, path.join(dir, "plan", "fast-track.md")) },
      }, { locked: true });
    }
    appendEvent(root, config, state, {
      type: "gate.passed",
      subject: "gate:G4",
      payload: {
        gate: "G4",
        note: "fast track: scope approved at intervention start",
        evidence: rel(root, path.join(dir, "plan", "fast-track.md")),
      },
    }, { locked: true });
    appendEvent(root, config, state, {
      type: "fast.started",
      subject: `urn:orchid:iteration:${iteration}`,
      payload: { id: iteration, title, kind, spec: args.spec || null },
    }, { locked: true });
    appendEvent(root, config, state, {
      type: "phase.changed",
      subject: "phase:build",
      payload: { phase: "build", mode: "fast" },
    }, { locked: true });
    let adopted = null;
    if (args.spec) {
      adopted = adoptSpec(root, config, state, args.spec, dir, {
        fast: true,
        force: Boolean(args.force),
      });
    }
    writeProjection(root, config, state, { recall: true });

    let agents = null;
    if (config.agents.enabled && (config.agents.switch || "on_start") === "on_start") {
      try {
        agents = activateAgentContexts(root, config, state, {
          locked: true,
          reason: "fast intervention start",
        });
      } catch (error) {
        throw new OrchidError(
          `fast iteration "${iteration}" is active but the development agent context could not be activated: ${error.message}. ` +
            'Run `orchid-sdd agents on` to retry, or `orchid-sdd abandon "<reason>"`.',
        );
      }
      writeProjection(root, config, state);
    }

    if (args.json) {
      process.stdout.write(
        `${formatJson({
          id: iteration,
          title,
          mode: "fast",
          kind,
          phase: "build",
          gates: state.gates,
          spec: adopted ? adopted.id : null,
          agents,
        })}\n`,
      );
      return 0;
    }
    process.stdout.write(`Started fast intervention ${iteration}\n`);
    process.stdout.write(`  ${title}\n`);
    process.stdout.write(`  kind: ${kind}\n`);
    process.stdout.write(`  gates: G1-G3 skipped, G4 passed, G6 skipped (batch CR at the end)\n`);
    if (adopted) process.stdout.write(`  spec: ${adopted.id} adopted\n`);
    if (agents && agents.active) {
      process.stdout.write(`  agents: on (${agents.mode}) · ${(agents.targets || []).length} context(s)\n`);
    }
    process.stdout.write(`  ${nextAction("build", state, config)}\n`);
    return 0;
  }

  if (action === "prompt" || action === "add-prompt") {
    requireFastIteration(state);
    const sub = action === "add-prompt" ? "add" : String(args.sub || "add").toLowerCase();
    if (sub !== "add") throw new OrchidError("fast prompt action must be add");
    const dir = promptsDir(root, config, state);
    ensureDir(dir);
    const id = nextPromptId(dir);
    const title = String(args.title || "").trim();
    if (!title) throw new OrchidError("fast prompt add requires a title");
    const type = String(args.type || "build").toLowerCase();
    if (!["build", "test", "spike"].includes(type)) {
      throw new OrchidError("--type must be build, test, or spike");
    }
    const template = templateFor(root, config, skillRoot, "prompt.md") || "";
    const content = template.replace("<reviewable outcome>", title);
    const file = path.join(dir, `${id}.md`);
    if (exists(file)) throw new OrchidError(`prompt file already exists: ${rel(root, file)}`);
    fs.writeFileSync(file, content, "utf8");
    // The stock template hard-codes P-001 and type build; normalise the id/type.
    const text = readText(file)
      .replace(/^id:\s*P-001$/m, `id: ${id}`)
      .replace(/^type:\s*build$/m, `type: ${type}`)
      .replace(/^title:\s*.*$/m, `title: ${title}`);
    fs.writeFileSync(file, text, "utf8");
    appendEvent(root, config, state, {
      type: "fast.prompt_added",
      subject: `prompt:${id}`,
      payload: { id, title, type, file: rel(root, file) },
    }, { locked: Boolean(args.__locked) });
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(`${formatJson({ prompt: id, title, type, file: rel(root, file) })}\n`);
      return 0;
    }
    process.stdout.write(`Added fast prompt ${id}: ${title}\n`);
    process.stdout.write(`  file: ${rel(root, file)}\n`);
    process.stdout.write(`  Fill scope.write and acceptance, then run \`orchid-sdd fast plan\`.\n`);
    return 0;
  }

  if (action === "plan") {
    requireFastIteration(state);
    const result = validatePrompts(root, config, state);
    if (result.errors.length) {
      throw new OrchidError(`prompt contracts are invalid:\n - ${result.errors.join("\n - ")}`);
    }
    const ids = result.prompts.map((prompt) => prompt.id).filter(Boolean);
    if (!ids.length) {
      throw new OrchidError("no prompt contracts found; run `orchid-sdd fast prompt add \"<outcome>\"` and fill the contract first");
    }
    const max = Number(config.fast_dev.max_prompts) || 8;
    if (ids.length > max) {
      throw new OrchidError(`fast intervention has ${ids.length} prompts; fast_dev.max_prompts is ${max}`);
    }
    const dir = promptsDir(root, config, state);
    const contracts = [];
    for (const name of fs.readdirSync(dir).filter((entry) => PROMPT_RE.test(entry.replace(/\.md$/, "")) && entry.endsWith(".md")).sort()) {
      const { data } = parseFrontMatter(readText(path.join(dir, name)));
      contracts.push({
        id: String(data.id),
        type: data.type,
        title: data.title,
        repo: data.repo || null,
        wave: data.wave,
        depends_on: data.depends_on || [],
        personas: data.personas || [],
        scope: data.scope || { write: [], read: [] },
        deliverables: data.deliverables || {},
        acceptance: data.acceptance || [],
        memory_refs: data.memory_refs || [],
        constitution_refs: data.constitution_refs || [],
        dependency_refs: data.dependency_refs || [],
        estimate: data.estimate || null,
        effort: data.effort || null,
      });
    }
    const previous = readMatrix(root, config, state);
    const previousStatus = new Map(
      matrixPrompts(previous).map((entry) => [entry.id, entry.status || "ready"]),
    );
    const plan = {
      version: 1,
      mode: "fast",
      iteration: state.activeIteration,
      kind: state.iterationKind,
      generatedAt: nowIso(),
      prompts: contracts,
    };
    const matrix = {
      version: 1,
      mode: "fast",
      iteration: state.activeIteration,
      generatedAt: nowIso(),
      prompts: contracts.map((prompt) => ({
        id: prompt.id,
        title: prompt.title,
        type: prompt.type,
        repo: prompt.repo,
        wave: prompt.wave,
        status: previousStatus.get(prompt.id) || "ready",
        scope: prompt.scope,
        acceptance: prompt.acceptance,
        depends_on: prompt.depends_on,
        personas: prompt.personas,
        estimate: prompt.estimate,
        effort: prompt.effort,
      })),
    };
    writeJson(planFile(root, config, state), plan);
    writeJson(matrixFile(root, config, state), matrix);
    appendEvent(root, config, state, {
      type: "fast.plan_created",
      subject: `urn:orchid:iteration:${state.activeIteration}`,
      payload: { id: state.activeIteration, prompts: ids, plan: rel(root, planFile(root, config, state)) },
    }, { locked: Boolean(args.__locked) });
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(`${formatJson({ plan: rel(root, planFile(root, config, state)), prompts: ids })}\n`);
      return 0;
    }
    process.stdout.write(`Fast plan ready: ${ids.length} prompt(s)\n`);
    process.stdout.write(`  ${ids.join(", ")}\n`);
    process.stdout.write(`  ${nextAction("build", state, config)}\n`);
    return 0;
  }

  if (action === "review" || action === "cr") {
    requireFastIteration(state);
    const waves = Object.values(state.currentWaves || {});
    if (waves.length) {
      throw new OrchidError(
        `wave ${waves[0].id} is still active; run wave reconcile or wave abort first`,
      );
    }
    const matrix = readMatrix(root, config, state);
    const prompts = matrixPrompts(matrix);
    if (!prompts.length) {
      throw new OrchidError("no fast prompts are defined; run `orchid-sdd fast plan` first");
    }
    if (Object.keys(state.activePrompts || {}).length) {
      throw new OrchidError(
        `prompts are still active: ${Object.keys(state.activePrompts).join(", ")}; finish or fail them before the batch CR`,
      );
    }
    const open = prompts.filter((prompt) => !["done", "waived"].includes(prompt.status));
    if (open.length) {
      throw new OrchidError(
        `prompts are not done: ${open.map((prompt) => `${prompt.id}:${prompt.status}`).join(", ")}; finish or waive them before the batch CR`,
      );
    }
    const evidenceArg = args.evidence || "reviews/batch-cr.md";
    const evidence = path.isAbsolute(evidenceArg)
      ? evidenceArg
      : path.join(iterationDir(root, config, state), evidenceArg);
    if (!exists(evidence)) {
      throw new OrchidError(
        `batch CR evidence is missing: ${rel(root, evidence)}. Write the independent review first, then rerun.`,
      );
    }
    state.gates.G5 = "passed";
    state.gates.G6 = "skipped";
    state.phase = "code_review";
    writeState(root, state);
    appendEvent(root, config, state, {
      type: "phase.changed",
      subject: "phase:code_review",
      payload: { phase: "code_review", mode: "fast" },
    }, { locked: Boolean(args.__locked) });
    appendEvent(root, config, state, {
      type: "fast.review_passed",
      subject: `urn:orchid:iteration:${state.activeIteration}`,
      payload: {
        id: state.activeIteration,
        evidence: exists(evidence) ? rel(root, evidence) : null,
        note: args.note || null,
        prompts: prompts.map((prompt) => prompt.id),
      },
    }, { locked: Boolean(args.__locked) });
    appendEvent(root, config, state, {
      type: "gate.passed",
      subject: "gate:G5",
      payload: {
        gate: "G5",
        note: args.note || "batch adversarial CR passed",
        evidence: exists(evidence) ? rel(root, evidence) : null,
      },
    }, { locked: Boolean(args.__locked) });
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(
        `${formatJson({ id: state.activeIteration, gate: "G5", evidence: exists(evidence) ? rel(root, evidence) : null })}\n`,
      );
      return 0;
    }
    process.stdout.write(`Batch CR recorded for ${state.activeIteration}\n`);
    process.stdout.write(`  ${nextAction("code_review", state, config)}\n`);
    return 0;
  }

  if (action === "status") {
    if (!state.activeIteration || state.iterationMode !== "fast") {
      if (args.json) {
        process.stdout.write(`${formatJson({ active: false })}\n`);
      } else {
        process.stdout.write("No active fast intervention.\n");
        process.stdout.write('Next: orchid-sdd fast start "<title>"\n');
      }
      return 0;
    }
    const matrix = readMatrix(root, config, state);
    const prompts = matrixPrompts(matrix);
    const payload = {
      id: state.activeIteration,
      title: state.iterationTitle,
      kind: state.iterationKind,
      phase: state.phase,
      gates: state.gates,
      prompts: prompts.map((prompt) => `${prompt.id}:${prompt.status}`),
    };
    if (args.json) {
      process.stdout.write(`${formatJson(payload)}\n`);
      return 0;
    }
    process.stdout.write(`${state.activeIteration} — ${state.iterationTitle}\n`);
    process.stdout.write(`  kind:   ${state.iterationKind}\n`);
    process.stdout.write(`  phase:  ${state.phase}\n`);
    process.stdout.write(
      `  gates:  ${Object.entries(state.gates).map(([gate, value]) => `${gate}:${value}`).join(" ")}\n`,
    );
    if (prompts.length) {
      process.stdout.write(`  prompts: ${payload.prompts.join(" ")}\n`);
    }
    process.stdout.write(`  ${nextAction(state.phase, state, config)}\n`);
    return 0;
  }

  throw new OrchidError(
    `unknown fast action "${action}" (use start, prompt add, plan, review, status, or close)`,
  );
}
