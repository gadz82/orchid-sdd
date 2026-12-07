import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config.mjs";
import { loadPersonas, resolvePersona } from "./registry.mjs";
import { withStateLock } from "./lock.mjs";
import {
  appendEvent,
  loadRecallIndexFresh,
  paths,
  readState,
  writeProjection,
  writeState,
} from "./store.mjs";
import {
  OrchidError,
  ensureDir,
  exists,
  formatJson,
  nowIso,
  readText,
  rel,
  sha256File,
  slugify,
  today,
  tokenize,
  writeJson,
} from "./util.mjs";

const MESSAGE_KINDS = ["note", "proposal", "challenge", "question", "answer", "decision", "summary"];

export const SPEC_REQUIRED_SECTIONS = [
  "Problem",
  "Goals and success measures",
  "Users and personas",
  "Scope and non-goals",
  "Requirements",
  "Scenarios",
  "Constraints and steering",
  "Decisions",
  "Risks and assumptions",
  "Open questions",
];

function context(root) {
  const loaded = loadConfig(root);
  return { config: loaded.config, state: readState(root) };
}

function requireSpecEnabled(config) {
  if (!config.spec || config.spec.enabled === false) {
    throw new OrchidError("spec definition is disabled in orchid-sdd.yml (spec.enabled: false)");
  }
}

function specsRoot(root, config) {
  return path.join(paths(root, config).knowledge, "specs");
}

function specDir(root, config, id) {
  return path.join(specsRoot(root, config), id);
}

function sessionFile(root, config, id) {
  return path.join(specDir(root, config, id), "session.json");
}

function specFile(root, config, id) {
  return path.join(specDir(root, config, id), "spec.md");
}

function transcriptFile(root, config, id) {
  return path.join(specDir(root, config, id), "transcript.md");
}

function questionsFile(root, config, id) {
  return path.join(specDir(root, config, id), "questions.md");
}

function readSession(root, config, id) {
  const file = sessionFile(root, config, id);
  if (!exists(file)) throw new OrchidError(`spec "${id}" was not found`);
  const session = JSON.parse(fs.readFileSync(file, "utf8"));
  session.questions = Array.isArray(session.questions) ? session.questions : [];
  session.decisions = Array.isArray(session.decisions) ? session.decisions : [];
  session.personas = Array.isArray(session.personas) ? session.personas : [];
  return session;
}

function writeSession(root, config, session) {
  writeJson(sessionFile(root, config, session.id), session);
}

function resolveSpecId(root, config, id) {
  if (!id) return null;
  if (exists(specDir(root, config, id))) return id;
  const rootDir = specsRoot(root, config);
  if (!exists(rootDir)) return null;
  const matches = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(String(id)))
    .map((entry) => entry.name);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new OrchidError(`spec id "${id}" is ambiguous: ${matches.join(", ")}`);
  }
  return null;
}

function activeSpecId(root, config, state, explicit) {
  const id = explicit || state.activeSpec;
  if (!id) throw new OrchidError("no active specification; run `orchid-sdd spec start \"<title>\"` first");
  const resolved = resolveSpecId(root, config, id);
  if (!resolved) throw new OrchidError(`spec "${id}" was not found`);
  return resolved;
}

function nextId(root, config, base) {
  const rootDir = specsRoot(root, config);
  const existing = new Set(
    exists(rootDir)
      ? fs
          .readdirSync(rootDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      : [],
  );
  let id = base;
  let suffix = 2;
  while (existing.has(id)) id = `${base}-${suffix++}`;
  return id;
}

function validateTitle(raw, maxChars) {
  const title = String(raw || "").trim();
  if (!title) throw new OrchidError("a specification title is required");
  if (title.length < 12) {
    throw new OrchidError("specification title is too vague: name the subject, the change, and the intended outcome");
  }
  if (title.length > maxChars) {
    throw new OrchidError(`specification title is ${title.length} characters; maximum is ${maxChars}`);
  }
  return title;
}

function personaMap(root, skillRoot) {
  const { config } = loadConfig(root);
  return { config, personas: loadPersonas(skillRoot, root, config) };
}

function resolveCast(root, skillRoot, config, requested) {
  const { personas } = personaMap(root, skillRoot);
  const maxCast = Number(config.spec.max_personas) || 6;
  const core = ["PM", "DEV", "QE"].filter((id) => config.personas.enabled.includes(id));
  const fallback = (core.length ? core : config.personas.enabled).slice(0, maxCast);
  const configured = config.spec.personas && config.spec.personas.length
    ? config.spec.personas
    : fallback;
  const raw = requested && requested.length ? requested : configured || [];
  const cast = [];
  for (const value of raw) {
    const id = resolvePersona(String(value), personas) || String(value);
    if (id === "USER" || id === "FACILITATOR") {
      throw new OrchidError(`"${id}" is not a persona; it is a conversation participant`);
    }
    if (!personas.has(id)) throw new OrchidError(`unknown persona "${value}"`);
    if (!config.personas.enabled.includes(id)) {
      throw new OrchidError(`persona "${value}" is not enabled in personas.enabled`);
    }
    if (!cast.some((entry) => entry.id === id)) {
      const persona = personas.get(id);
      cast.push({
        id,
        name: persona.name,
        authority: persona.authority,
        source: "config",
        joinedAt: nowIso(),
        reason: null,
      });
    }
  }
  const min = Number(config.spec.min_personas) || 1;
  const max = Number(config.spec.max_personas) || 6;
  if (cast.length < min) {
    throw new OrchidError(`a specification needs at least ${min} persona(s); configure spec.personas or use --persona`);
  }
  if (cast.length > max) {
    throw new OrchidError(`a specification accepts at most ${max} persona(s); configure spec.max_personas`);
  }
  return cast;
}

function artifactTemplate(root, config, skillRoot, name) {
  const custom = path.join(root, config.customizations_folder, "templates", "artifacts", name);
  if (exists(custom)) return readText(custom);
  const base = path.join(skillRoot, ".skill", "templates", "artifacts", name);
  if (exists(base)) return readText(base);
  return null;
}

function specTemplate(root, config, skillRoot, session) {
  const template = artifactTemplate(root, config, skillRoot, "specification.md");
  const fallback = `# Specification — <title>\n\n- Spec ID: <id>\n- Status: Draft\n\n${SPEC_REQUIRED_SECTIONS.map(
    (heading) => `## ${heading}\n\n<!-- Fill this section. -->\n`,
  ).join("\n")}`;
  return (template || fallback)
    .replaceAll("<title>", session.title)
    .replaceAll("<id>", session.id)
    .replaceAll("<personas>", session.personas.map((persona) => persona.id).join(", "));
}

function contextTemplate(root, config, skillRoot, session, personaId) {
  const template = artifactTemplate(root, config, skillRoot, "spec-context.md");
  const fallback = `# Specification discussion context — <title>

- Spec ID: <id>
- Persona: <persona>
- Status: <status>
- Cast: <personas>

## Your role

You are participating in a multi-persona specification definition. Challenge
assumptions, ask for evidence, and do not let a vague answer pass. The goal is a
bulletproof specification, not agreement.

## Discussion rules

- Ground every claim in the repository, an orchid-sdd artifact, or an explicit user decision.
- Name trade-offs and failure modes; propose the smallest testable requirement.
- Record durable decisions with \`orchid-sdd spec message <PERSONA> --kind decision\`.
- Record unresolved questions with \`orchid-sdd spec question add "..." --blocking\`.
- The user is the final decision-maker. Do not invent business facts.

## Current discussion

<transcript>

## Open questions

<questions>

## Decisions

<decisions>

## Related memory and artifacts

<memory>

## Project context

- Constitution: \`<constitution>\`
- Development agent context: \`<agents>\`
- Read the codebase before proposing behaviour or constraints.
`;
  return (template || fallback)
    .replaceAll("<title>", session.title)
    .replaceAll("<id>", session.id)
    .replaceAll("<persona>", personaId || "FACILITATOR")
    .replaceAll("<status>", session.status)
    .replaceAll("<personas>", session.personas.map((persona) => persona.id).join(", "))
    .replaceAll("<constitution>", config.constitution_folder)
    .replaceAll("<agents>", path.join(config.agents.folder, "agents", "root", "AGENTS.md"));
}

function sectionMap(text) {
  const sections = {};
  let current = null;
  const lines = [];
  const commit = () => {
    if (current) sections[current] = lines.join("\n").trim();
    lines.length = 0;
  };
  for (const line of String(text).split("\n")) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match) {
      commit();
      current = match[1];
    } else if (current) {
      lines.push(line);
    }
  }
  commit();
  return sections;
}

function cleanSection(text) {
  return String(text || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^(?:[-*]\s*)?(?:TBD|TODO|_TBD_|_TODO_)\s*$/gim, "")
    .trim();
}

function normalizeHeading(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function validateSpecification(text, session) {
  const errors = [];
  const sections = sectionMap(text);
  const byNormalized = new Map(Object.entries(sections).map(([key, value]) => [normalizeHeading(key), value]));
  for (const heading of SPEC_REQUIRED_SECTIONS) {
    const value = byNormalized.get(normalizeHeading(heading));
    if (value === undefined) {
      errors.push(`specification.md is missing the "${heading}" section`);
      continue;
    }
    const cleaned = cleanSection(value);
    if (!cleaned) errors.push(`specification.md section "${heading}" is empty`);
  }
  const requirements = cleanSection(byNormalized.get(normalizeHeading("Requirements")) || "");
  if (requirements && !/R-[0-9]{3}\s*[:—-]\s*\S+/.test(requirements)) {
    errors.push("specification.md Requirements must contain at least one written requirement (R-### with text)");
  }
  const scenarios = cleanSection(byNormalized.get(normalizeHeading("Scenarios")) || "");
  if (scenarios && !/Given\s+\S+/i.test(scenarios)) {
    errors.push("specification.md Scenarios must contain at least one written Given/When/Then scenario");
  }
  const unresolved = session.questions.filter(
    (question) => question.status === "open" && question.blocking,
  );
  if (unresolved.length) {
    errors.push(
      `unresolved blocking question(s): ${unresolved.map((question) => question.id).join(", ")}; answer or defer them first`,
    );
  }
  return errors;
}

function setSpecStatus(text, status) {
  let out = text;
  if (/^- Status:.*$/m.test(out)) {
    out = out.replace(/^- Status:.*$/m, `- Status: ${status}`);
  }
  return out;
}

function appendTranscript(root, config, session, entry) {
  const file = transcriptFile(root, config, session.id);
  ensureDir(path.dirname(file));
  const block = `\n## ${entry.at} — ${entry.author} (${entry.kind})\n\n${entry.content}\n`;
  fs.appendFileSync(file, block, "utf8");
}

function renderQuestions(session) {
  const lines = [`# Questions — ${session.title}`, ""];
  if (!session.questions.length) {
    lines.push("_No questions recorded._", "");
    return lines.join("\n");
  }
  for (const question of session.questions) {
    lines.push(`## ${question.id} — ${question.status}${question.blocking ? " · blocking" : ""}`);
    lines.push("");
    lines.push(question.text);
    lines.push("");
    if (question.askedBy) lines.push(`- Asked by: ${question.askedBy}`);
    if (question.answer) lines.push(`- Answer: ${question.answer}`);
    if (question.assumption) lines.push(`- Assumption: ${question.assumption}`);
    if (question.risk) lines.push(`- Risk if wrong: ${question.risk}`);
    lines.push("");
  }
  return lines.join("\n");
}

function writeQuestions(root, config, session) {
  fs.writeFileSync(questionsFile(root, config, session.id), renderQuestions(session), "utf8");
}

function nextQuestionId(session) {
  const used = new Set(session.questions.map((question) => question.id));
  let number = 1;
  while (used.has(`Q-${String(number).padStart(3, "0")}`)) number += 1;
  return `Q-${String(number).padStart(3, "0")}`;
}

function addQuestion(session, text, { blocking = false, askedBy = null, assumption = null, risk = null } = {}) {
  const question = {
    id: nextQuestionId(session),
    text: String(text || "").trim(),
    blocking: Boolean(blocking),
    status: "open",
    askedBy,
    answer: null,
    assumption,
    risk,
    createdAt: nowIso(),
    resolvedAt: null,
  };
  if (!question.text) throw new OrchidError("a question needs text");
  session.questions.push(question);
  return question;
}

function memoryContext(root, config, state, session, limit) {
  if (!limit) return [];
  const query = [
    session.title,
    ...session.questions.map((question) => question.text),
    ...session.decisions.map((decision) => decision.text),
  ].join(" ");
  const tokens = new Set(tokenize(query));
  if (!tokens.size) return [];
  let index;
  try {
    index = loadRecallIndexFresh(root, config, state);
  } catch {
    return [];
  }
  const scored = [];
  for (const node of index.nodes || []) {
    if (node.supersededBy) continue;
    let score = 0;
    const topics = (node.topics || []).map((topic) => String(topic).toLowerCase());
    for (const token of tokens) {
      if (topics.includes(token)) score += 3;
      if (String(node.description || "").toLowerCase().includes(token)) score += 1;
    }
    if (!score) continue;
    scored.push({ node, score });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      String(b.node.createdAt || "").localeCompare(String(a.node.createdAt || "")) ||
      a.node.id.localeCompare(b.node.id),
  );
  return scored.slice(0, limit).map(({ node }) => node);
}

function renderContext(root, config, state, skillRoot, session, personaId) {
  const { personas } = personaMap(root, skillRoot);
  const persona = personaId ? personas.get(personaId) : null;
  const recent = readText(transcriptFile(root, config, session.id))
    .split("\n")
    .slice(-80)
    .join("\n")
    .trim();
  const open = session.questions.filter((question) => question.status === "open");
  const decisions = session.decisions;
  const memory = memoryContext(
    root,
    config,
    state,
    session,
    Number(config.spec.context_memory_limit) || 0,
  );
  const base = contextTemplate(root, config, skillRoot, session, personaId);
  const role = persona
    ? `### ${persona.id} — ${persona.name}\n\n${persona.mission ? `${persona.mission}\n\n` : ""}${persona.body}\n`
    : "";
  const transcript = recent || "_The discussion has not started yet._";
  const questionText = open.length
    ? open
        .map(
          (question) =>
            `- ${question.id}${question.blocking ? " [blocking]" : ""} ${question.text}`,
        )
        .join("\n")
    : "_No open questions._";
  const decisionText = decisions.length
    ? decisions.map((decision) => `- ${decision.at} ${decision.author}: ${decision.text}`).join("\n")
    : "_No decisions recorded yet._";
  const memoryText = memory.length
    ? memory
        .map(
          (node) =>
            `- ${String(node.type || "memory").replace(/^orchid:/, "")}${
              node.aliases && node.aliases.length ? ` [${node.aliases.join(", ")}]` : ""
            } ${node.id} — ${node.description}${
              node.artifact ? ` (artifact: \`${node.artifact}\`)` : ""
            }`,
        )
        .join("\n")
    : "_No related memory matched the current title and questions._";
  return base
    .replace("<transcript>", transcript)
    .replace("<questions>", questionText)
    .replace("<decisions>", decisionText)
    .replace("<memory>", memoryText)
    .replace("## Your role\n", `## Your role\n\n${role}`);
}

function describeCast(session) {
  return session.personas
    .map(
      (persona) =>
        `${persona.id}${persona.reason ? ` (${persona.reason})` : ""}`,
    )
    .join(", ");
}

function specSummary(session, file, root) {
  return {
    id: session.id,
    title: session.title,
    status: session.status,
    mode: session.mode,
    allowPersonaAdditions: session.allowPersonaAdditions,
    personas: session.personas.map((persona) => persona.id),
    messages: session.messages,
    rounds: session.rounds,
    questions: session.questions.length,
    openQuestions: session.questions.filter((question) => question.status === "open").length,
    blockingQuestions: session.questions.filter(
      (question) => question.status === "open" && question.blocking,
    ).length,
    spec: file && root ? rel(root, file) : null,
    specPath: file && root ? rel(root, file) : null,
    specHash: session.specHash || null,
    updatedAt: session.updatedAt,
    adoptedIteration: session.adoptedIteration || null,
  };
}

function nextSpecAction(session) {
  if (session.status === "draft") {
    return `Run \`orchid-sdd spec context --persona ${session.personas[0]?.id || "PM"}\`, record each contribution with \`orchid-sdd spec message <PERSONA> --content "..."\`, edit spec.md, then \`orchid-sdd spec finish\`.`;
  }
  if (session.status === "ready") {
    return `Review the specification, then run \`orchid-sdd spec approve ${session.id}\`.`;
  }
  if (session.status === "approved") {
    return `Start an iteration from it: \`orchid-sdd start "<title>" --spec ${session.id}\` (normal) or \`orchid-sdd fast start "<title>" --spec ${session.id}\` (fast).`;
  }
  if (session.status === "adopted") {
    return `Specification adopted by ${session.adoptedIteration || "an iteration"}.`;
  }
  return "Start a new specification with `orchid-sdd spec start \"<title>\"`.";
}

export function specCommand(root, skillRoot, args = {}) {
  const action = String(args.action || "status").toLowerCase();
  const mutating = ["start", "message", "say", "persona", "question", "finish", "approve", "abandon"].includes(action);
  if (mutating && !args.__locked) {
    return withStateLock(
      root,
      () => specCommand(root, skillRoot, { ...args, __locked: true }),
      { purpose: `spec ${action}`, ttlMs: 60000 },
    );
  }
  const { config, state } = context(root);
  requireSpecEnabled(config);

  if (action === "list") {
    const dir = specsRoot(root, config);
    const rows = [];
    if (exists(dir)) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        try {
          const session = readSession(root, config, entry.name);
          rows.push(specSummary(session, specFile(root, config, entry.name), root));
        } catch {
          /* doctor reports malformed sessions; list stays usable */
        }
      }
    }
    rows.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    if (args.json) {
      process.stdout.write(`${formatJson(rows)}\n`);
      return 0;
    }
    if (!rows.length) {
      process.stdout.write("No specifications yet.\n");
      return 0;
    }
    for (const row of rows) {
      process.stdout.write(
        `${row.id}  ${row.status.padEnd(10)}  ${row.openQuestions}/${row.questions} open  ${row.title}\n`,
      );
    }
    return 0;
  }

  if (action === "show") {
    const id = args.id || activeSpecId(root, config, state, args.id);
    const session = readSession(root, config, id);
    const file = specFile(root, config, id);
    if (args.json) {
      process.stdout.write(
        `${formatJson({
          ...session,
          specPath: rel(root, file),
          spec: exists(file) ? readText(file) : null,
        })}\n`,
      );
      return 0;
    }
    process.stdout.write(`${session.title}\n`);
    process.stdout.write(`  id:        ${session.id}\n`);
    process.stdout.write(`  status:    ${session.status}\n`);
    process.stdout.write(`  mode:      ${session.mode}${session.allowPersonaAdditions ? " · additions allowed" : ""}\n`);
    process.stdout.write(`  cast:      ${describeCast(session)}\n`);
    process.stdout.write(`  messages:  ${session.messages} (${session.rounds} user round(s))\n`);
    process.stdout.write(`  questions: ${session.questions.filter((q) => q.status === "open").length} open / ${session.questions.length} total\n`);
    process.stdout.write(`  spec:      ${rel(root, file)}\n`);
    process.stdout.write(`  ${nextSpecAction(session)}\n`);
    return 0;
  }

  if (action === "status") {
    const id = args.id ? activeSpecId(root, config, state, args.id) : state.activeSpec || state.lastSpec;
    if (!id) {
      if (args.json) {
        process.stdout.write(`${formatJson({ activeSpec: null, lastSpec: null })}\n`);
      } else {
        process.stdout.write("No specification session yet.\n");
        process.stdout.write('Next: orchid-sdd spec start "<title>"\n');
      }
      return 0;
    }
    const resolved = resolveSpecId(root, config, id);
    if (!resolved) throw new OrchidError(`spec "${id}" was not found`);
    const session = readSession(root, config, resolved);
    const file = specFile(root, config, resolved);
    const summary = specSummary(session, file, root);
    if (args.json) {
      process.stdout.write(
        `${formatJson({ activeSpec: state.activeSpec, lastSpec: state.lastSpec, session: summary })}\n`,
      );
      return 0;
    }
    process.stdout.write(`${session.id} — ${session.title}\n`);
    process.stdout.write(`  status:    ${session.status}\n`);
    process.stdout.write(`  cast:      ${describeCast(session)}\n`);
    process.stdout.write(`  questions: ${summary.openQuestions} open (${summary.blockingQuestions} blocking)\n`);
    process.stdout.write(`  ${nextSpecAction(session)}\n`);
    return 0;
  }

  if (action === "start") {
    if (state.activeSpec) {
      throw new OrchidError(
        `specification "${state.activeSpec}" is already active; finish/approve it or run \`spec abandon\``,
      );
    }
    const title = validateTitle(args.title, Number(config.governance.title_max_chars) || 500);
    const base = `${today()}-${slugify(title)}`;
    const id = nextId(root, config, base);
    const requested = Array.isArray(args.persona) ? args.persona : args.persona ? [args.persona] : [];
    const cast = resolveCast(root, skillRoot, config, requested);
    const mode = args.mode || config.spec.mode || "dynamic";
    if (!["dynamic", "fixed"].includes(mode)) {
      throw new OrchidError("spec mode must be dynamic or fixed");
    }
    const allowPersonaAdditions =
      args.allowAdditions === undefined
        ? config.spec.allow_persona_additions !== false
        : Boolean(args.allowAdditions);
    const session = {
      schemaVersion: 1,
      id,
      title,
      status: "draft",
      mode,
      allowPersonaAdditions,
      minPersonas: Number(config.spec.min_personas) || 1,
      maxPersonas: Number(config.spec.max_personas) || 6,
      maxRounds: Number(config.spec.max_rounds) || 12,
      personas: cast,
      messages: 0,
      rounds: 0,
      questions: [],
      decisions: [],
      specVersion: 1,
      specHash: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      finishedAt: null,
      approvedAt: null,
      adoptedIteration: null,
      adoptedAt: null,
      source: null,
    };
    const dir = specDir(root, config, id);
    for (const sub of ["context", "questions", "attachments"]) ensureDir(path.join(dir, sub));
    writeSession(root, config, session);
    const file = specFile(root, config, id);
    fs.writeFileSync(file, specTemplate(root, config, skillRoot, session), "utf8");
    fs.writeFileSync(
      transcriptFile(root, config, id),
      `# Discussion — ${title}\n\n- Spec ID: ${id}\n- Started: ${session.createdAt}\n\n`,
      "utf8",
    );
    writeQuestions(root, config, session);
    state.activeSpec = id;
    writeState(root, state);
    appendEvent(root, config, state, {
      type: "spec.started",
      subject: `spec:${id}`,
      payload: {
        id,
        title,
        mode,
        allowPersonaAdditions,
        personas: session.personas.map((persona) => persona.id),
      },
    }, { locked: Boolean(args.__locked) });
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(`${formatJson({ id, title, status: session.status, personas: session.personas.map((p) => p.id), path: rel(root, dir) })}\n`);
      return 0;
    }
    process.stdout.write(`Started specification ${id}\n`);
    process.stdout.write(`  ${title}\n`);
    process.stdout.write(`  cast: ${describeCast(session)}\n`);
    process.stdout.write(`  ${nextSpecAction(session)}\n`);
    return 0;
  }

  const id = activeSpecId(root, config, state, args.id);
  const session = readSession(root, config, id);
  if (["adopted", "abandoned"].includes(session.status)) {
    throw new OrchidError(`spec "${id}" is ${session.status}; start a new specification`);
  }

  if (action === "message" || action === "say") {
    const rawAuthor = args.author || args.target || "USER";
    let author = String(rawAuthor);
    if (!["USER", "FACILITATOR"].includes(author.toUpperCase())) {
      const { personas } = personaMap(root, skillRoot);
      const resolved = resolvePersona(author, personas) || author.toUpperCase();
      if (!session.personas.some((persona) => persona.id === resolved)) {
        throw new OrchidError(
          `persona "${rawAuthor}" is not part of this specification; add it with \`spec persona add ${resolved}\``,
        );
      }
      author = resolved;
    } else {
      author = author.toUpperCase();
    }
    let content = args.content || args.message || "";
    if (args.contentFile) {
      const file = path.isAbsolute(args.contentFile)
        ? args.contentFile
        : path.join(root, args.contentFile);
      if (!exists(file)) throw new OrchidError(`content file not found: ${args.contentFile}`);
      content = readText(file);
    }
    content = String(content).trim();
    if (!content) throw new OrchidError("spec message requires --content \"...\" or --content-file <path>");
    const kind = String(args.kind || "note").toLowerCase();
    if (!MESSAGE_KINDS.includes(kind)) {
      throw new OrchidError(`--kind must be one of: ${MESSAGE_KINDS.join(", ")}`);
    }
    const at = nowIso();
    appendTranscript(root, config, session, { at, author, kind, content });
    session.messages += 1;
    session.updatedAt = at;
    if (author === "USER") session.rounds += 1;
    if (kind === "question") {
      addQuestion(session, content, { blocking: Boolean(args.blocking), askedBy: author });
      writeQuestions(root, config, session);
    }
    if (kind === "decision") {
      session.decisions.push({ text: content, author, at });
    }
    if (kind === "answer" && args.question) {
      const question = session.questions.find((entry) => entry.id === String(args.question).toUpperCase());
      if (!question) throw new OrchidError(`unknown question "${args.question}"`);
      question.answer = content;
      question.status = "resolved";
      question.resolvedAt = at;
      writeQuestions(root, config, session);
    }
    writeSession(root, config, session);
    appendEvent(root, config, state, {
      type: "spec.message",
      subject: `spec:${id}`,
      payload: { id, author, kind, at },
    }, { locked: Boolean(args.__locked) });
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(`${formatJson({ id, messages: session.messages, author, kind })}\n`);
      return 0;
    }
    process.stdout.write(`Recorded ${kind} from ${author} in ${id} (${session.messages} message(s))\n`);
    return 0;
  }

  if (action === "persona") {
    const sub = String(args.sub || "list").toLowerCase();
    const { personas } = personaMap(root, skillRoot);
    if (sub === "list") {
      if (args.json) {
        process.stdout.write(`${formatJson(session.personas)}\n`);
        return 0;
      }
      for (const persona of session.personas) {
        process.stdout.write(
          `${persona.id}  ${persona.source}${persona.reason ? ` — ${persona.reason}` : ""}\n`,
        );
      }
      return 0;
    }
    if (sub === "add") {
      const raw = args.target || args.id;
      if (!raw) throw new OrchidError("spec persona add requires a persona ID");
      const resolved = resolvePersona(raw, personas) || String(raw);
      if (!personas.has(resolved)) throw new OrchidError(`unknown persona "${raw}"`);
      if (!config.personas.enabled.includes(resolved)) {
        throw new OrchidError(`persona "${raw}" is not enabled in personas.enabled`);
      }
      if (session.personas.some((persona) => persona.id === resolved)) {
        throw new OrchidError(`persona "${resolved}" is already in this specification`);
      }
      if (session.mode === "fixed" && !session.allowPersonaAdditions) {
        throw new OrchidError(
          `specification "${id}" has a fixed cast and additions are disabled (spec.allow_persona_additions: false)`,
        );
      }
      if (session.personas.length >= session.maxPersonas) {
        throw new OrchidError(`specification "${id}" already has ${session.personas.length} persona(s); max is ${session.maxPersonas}`);
      }
      const persona = personas.get(resolved);
      session.personas.push({
        id: resolved,
        name: persona.name,
        authority: persona.authority,
        source: "runtime",
        joinedAt: nowIso(),
        reason: args.reason || null,
      });
      session.updatedAt = nowIso();
      writeSession(root, config, session);
      appendEvent(root, config, state, {
        type: "spec.persona_added",
        subject: `spec:${id}`,
        payload: { id, persona: resolved, reason: args.reason || null },
      }, { locked: Boolean(args.__locked) });
      writeProjection(root, config, state);
      if (args.json) {
        process.stdout.write(`${formatJson({ id, personas: session.personas.map((p) => p.id) })}\n`);
        return 0;
      }
      process.stdout.write(`Added ${resolved} to specification ${id}\n`);
      return 0;
    }
    if (sub === "remove") {
      const raw = args.target || args.id;
      if (!raw) throw new OrchidError("spec persona remove requires a persona ID");
      const resolved = resolvePersona(raw, personas) || String(raw);
      if (session.mode === "fixed") {
        throw new OrchidError("a fixed specification cast cannot be changed at runtime");
      }
      if (session.personas.length <= session.minPersonas) {
        throw new OrchidError(`specification "${id}" needs at least ${session.minPersonas} persona(s)`);
      }
      const index = session.personas.findIndex((persona) => persona.id === resolved);
      if (index < 0) throw new OrchidError(`persona "${resolved}" is not part of this specification`);
      session.personas.splice(index, 1);
      session.updatedAt = nowIso();
      writeSession(root, config, session);
      appendEvent(root, config, state, {
        type: "spec.persona_removed",
        subject: `spec:${id}`,
        payload: { id, persona: resolved, reason: args.reason || null },
      }, { locked: Boolean(args.__locked) });
      writeProjection(root, config, state);
      if (args.json) {
        process.stdout.write(`${formatJson({ id, personas: session.personas.map((p) => p.id) })}\n`);
        return 0;
      }
      process.stdout.write(`Removed ${resolved} from specification ${id}\n`);
      return 0;
    }
    throw new OrchidError("spec persona action must be add, remove, or list");
  }

  if (action === "question") {
    const sub = String(args.sub || "list").toLowerCase();
    if (sub === "list") {
      if (args.json) {
        process.stdout.write(`${formatJson(session.questions)}\n`);
        return 0;
      }
      process.stdout.write(renderQuestions(session));
      return 0;
    }
    if (sub === "add") {
      const text = args.question || args.text || "";
      const question = addQuestion(session, text, {
        blocking: Boolean(args.blocking),
        askedBy: args.author || "USER",
        assumption: args.assumption || null,
        risk: args.risk || null,
      });
      session.updatedAt = nowIso();
      writeSession(root, config, session);
      writeQuestions(root, config, session);
      appendEvent(root, config, state, {
        type: "spec.question_added",
        subject: `spec:${id}`,
        payload: { id, question },
      }, { locked: Boolean(args.__locked) });
      writeProjection(root, config, state);
      if (args.json) {
        process.stdout.write(`${formatJson(question)}\n`);
        return 0;
      }
      process.stdout.write(`Added question ${question.id} to ${id}\n`);
      return 0;
    }
    if (sub === "resolve" || sub === "defer") {
      const questionId = String(args.target || args.questionId || "").toUpperCase();
      const question = session.questions.find((entry) => entry.id === questionId);
      if (!question) throw new OrchidError(`unknown question "${questionId || "(missing)"}"`);
      if (sub === "resolve") {
        const answer = String(args.answer || args.content || "").trim();
        if (!answer) throw new OrchidError("spec question resolve requires --answer \"...\"");
        question.answer = answer;
        question.status = "resolved";
        question.resolvedAt = nowIso();
      } else {
        const assumption = String(args.assumption || question.assumption || "").trim();
        const risk = String(args.risk || question.risk || "").trim();
        if (!assumption || !risk) {
          throw new OrchidError(
            "spec question defer requires --assumption \"...\" and --risk \"...\" so the deferred decision is explicit",
          );
        }
        question.status = "deferred";
        question.assumption = assumption;
        question.risk = risk;
        question.resolvedAt = nowIso();
      }
      session.updatedAt = nowIso();
      writeSession(root, config, session);
      writeQuestions(root, config, session);
      appendEvent(root, config, state, {
        type: sub === "resolve" ? "spec.question_resolved" : "spec.question_deferred",
        subject: `spec:${id}`,
        payload: { id, question },
      }, { locked: Boolean(args.__locked) });
      writeProjection(root, config, state);
      if (args.json) {
        process.stdout.write(`${formatJson(question)}\n`);
        return 0;
      }
      process.stdout.write(`Marked ${question.id} ${question.status} in ${id}\n`);
      return 0;
    }
    throw new OrchidError("spec question action must be add, resolve, defer, or list");
  }

  if (action === "context") {
    const personaId = args.target || args.personaId || null;
    if (personaId) {
      const { personas } = personaMap(root, skillRoot);
      const resolved = resolvePersona(personaId, personas) || String(personaId);
      if (!session.personas.some((persona) => persona.id === resolved)) {
        throw new OrchidError(`persona "${personaId}" is not part of specification ${id}`);
      }
    }
    const content = renderContext(root, config, state, skillRoot, session, personaId);
    if (args.write) {
      const target = path.join(specDir(root, config, id), "context", `${personaId || "facilitator"}.md`);
      ensureDir(path.dirname(target));
      fs.writeFileSync(target, content, "utf8");
    }
    if (args.json) {
      process.stdout.write(`${formatJson({ id, persona: personaId || null, context: content })}\n`);
    } else {
      process.stdout.write(`${content}\n`);
    }
    return 0;
  }

  if (action === "finish") {
    if (["ready", "approved"].includes(session.status) && !args.force) {
      throw new OrchidError(`spec "${id}" is already ${session.status}; use --force to refreeze it`);
    }
    const file = specFile(root, config, id);
    if (!exists(file)) throw new OrchidError(`spec.md is missing for ${id}`);
    const text = readText(file);
    const errors = validateSpecification(text, session);
    if (errors.length) {
      throw new OrchidError(`specification is not ready:\n - ${errors.join("\n - ")}`);
    }
    const approve = Boolean(args.approve) || config.spec.require_approval === false;
    const status = approve ? "approved" : "ready";
    fs.writeFileSync(file, setSpecStatus(text, status === "approved" ? "Approved" : "Ready"), "utf8");
    const hash = sha256File(file);
    session.status = status;
    session.specHash = hash;
    session.updatedAt = nowIso();
    session.finishedAt = session.finishedAt || session.updatedAt;
    if (approve) session.approvedAt = nowIso();
    writeSession(root, config, session);
    appendEvent(root, config, state, {
      type: "spec.finished",
      subject: `spec:${id}`,
      payload: { id, status, hash },
    }, { locked: Boolean(args.__locked) });
    if (approve) {
      appendEvent(root, config, state, {
        type: "spec.approved",
        subject: `spec:${id}`,
        payload: { id, approvedAt: session.approvedAt, hash },
      }, { locked: Boolean(args.__locked) });
    }
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(`${formatJson({ id, status, hash, spec: rel(root, file) })}\n`);
      return 0;
    }
    process.stdout.write(`Specification ${id} is ${status}\n`);
    process.stdout.write(`  ${nextSpecAction(session)}\n`);
    return 0;
  }

  if (action === "approve") {
    if (session.status === "approved") {
      process.stdout.write(`Specification ${id} is already approved\n`);
      return 0;
    }
    if (session.status !== "ready") {
      throw new OrchidError(`spec "${id}" is ${session.status}; run \`spec finish\` first`);
    }
    const file = specFile(root, config, id);
    const text = readText(file);
    fs.writeFileSync(file, setSpecStatus(text, "Approved"), "utf8");
    const hash = sha256File(file);
    session.status = "approved";
    session.specHash = hash;
    session.approvedAt = nowIso();
    session.updatedAt = session.approvedAt;
    writeSession(root, config, session);
    appendEvent(root, config, state, {
      type: "spec.approved",
      subject: `spec:${id}`,
      payload: { id, approvedAt: session.approvedAt, hash },
    }, { locked: Boolean(args.__locked) });
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(`${formatJson({ id, status: "approved", hash })}\n`);
      return 0;
    }
    process.stdout.write(`Specification ${id} approved\n`);
    process.stdout.write(`  ${nextSpecAction(session)}\n`);
    return 0;
  }

  if (action === "abandon") {
    const reason = String(args.reason || "").trim();
    if (!reason) throw new OrchidError("spec abandon requires a reason");
    session.status = "abandoned";
    session.abandonReason = reason;
    session.updatedAt = nowIso();
    writeSession(root, config, session);
    if (state.activeSpec === id) state.activeSpec = null;
    state.lastSpec = id;
    writeState(root, state);
    appendEvent(root, config, state, {
      type: "spec.abandoned",
      subject: `spec:${id}`,
      payload: { id, reason },
    }, { locked: Boolean(args.__locked) });
    writeProjection(root, config, state);
    if (args.json) {
      process.stdout.write(`${formatJson({ id, status: "abandoned", reason })}\n`);
      return 0;
    }
    process.stdout.write(`Abandoned specification ${id}\n  reason: ${reason}\n`);
    return 0;
  }

  throw new OrchidError(`unknown spec action "${action}" (use start, status, list, show, context, message, question, persona, finish, approve, or abandon)`);
}

/**
 * Validate that a specification can be adopted without mutating iteration state.
 */
export function assertSpecAdoptable(root, config, specId, { force = false } = {}) {
  const id = resolveSpecId(root, config, specId);
  if (!id) throw new OrchidError(`spec "${specId}" was not found`);
  const session = readSession(root, config, id);
  if (session.status !== "approved" && !force) {
    throw new OrchidError(`spec "${id}" is ${session.status}; run \`spec finish --approve\` first or pass --force`);
  }
  const source = specFile(root, config, id);
  if (!exists(source)) throw new OrchidError(`spec.md is missing for ${id}`);
  return { id, session, source };
}

/**
 * Copy an approved specification into a new iteration. The workflow artifacts
 * stay readable by both standard intent/discovery and fast interventions.
 */
export function adoptSpec(root, config, state, specId, iterationDir, { fast = false, force = false } = {}) {
  const { id, session, source } = assertSpecAdoptable(root, config, specId, { force });
  const text = readText(source);
  const hash = sha256File(source);
  const specification = path.join(iterationDir, "intent", "specification.md");
  ensureDir(path.dirname(specification));
  fs.writeFileSync(specification, setSpecStatus(text, "Adopted"), "utf8");
  const target = path.join(iterationDir, "intent", fast ? "change.md" : "prd.md");
  fs.writeFileSync(target, setSpecStatus(text, "Adopted"), "utf8");
  const transcriptTarget = path.join(
    iterationDir,
    fast ? "intent" : "discovery",
    "spec-definition",
    "transcript.md",
  );
  ensureDir(path.dirname(transcriptTarget));
  if (exists(transcriptFile(root, config, id))) {
    fs.copyFileSync(transcriptFile(root, config, id), transcriptTarget);
  }
  const sourceFile = path.join(iterationDir, "intent", "spec-source.md");
  fs.writeFileSync(
    sourceFile,
    `# Specification source\n\n- Spec ID: ${id}\n- Status: ${session.status}\n- Hash: ${hash}\n- Source: ${rel(root, source)}\n- Adopted: ${nowIso()}\n- Mode: ${fast ? "fast" : "standard"}\n`,
    "utf8",
  );
  session.status = "adopted";
  session.adoptedIteration = state.activeIteration;
  session.adoptedAt = nowIso();
  session.updatedAt = session.adoptedAt;
  session.specHash = hash;
  writeSession(root, config, session);
  if (state.activeSpec === id) state.activeSpec = null;
  state.lastSpec = id;
  writeState(root, state);
  appendEvent(root, config, state, {
    type: "spec.adopted",
    subject: `spec:${id}`,
    payload: { id, iteration: state.activeIteration, mode: fast ? "fast" : "standard", hash },
  }, { locked: true });
  return { id, hash, source: rel(root, source) };
}
