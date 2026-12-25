/**
 * The layout editor's toolkit, bound to a canvas file.
 *
 * A board is edited through one surface: the 22 gesture tools
 * (`operationTools`) and the workflow tools (`workflowTools`), dispatched
 * through a `LayoutToolRuntime` bound to a `LayoutSession`.
 * `createToolRuntime(host)` asks its host for "the current session" and every
 * tool body works from there. This module is that host: a session opened
 * straight from a `canvases/<id>.canvas.json` file, whose edits are written
 * back to that file after every applied change. External agents (the canvas
 * MCP, anything else that edits boards) get the exact tool declarations,
 * validation, and code paths.
 *
 * The lifecycle around the tools:
 *
 * - **Open** reads the file, hashes its bytes, resolves the whole board as the
 *   scope (there is no operator selection), and builds the draft:
 *   page-frame injection, lint baseline, request-queue sync. No container,
 *   session directory, or registry entry is created: nothing on this path
 *   reads them.
 * - **Persist** saves every edit immediately, through the same patch path
 *   Studio's save uses: the diff since the last write replays onto the
 *   on-disk document through the canvas reducer's `canvas.applyAgentPatch`.
 *   A file that changed underneath the session is never clobbered — the
 *   caller must re-open it.
 * - **finalize** is not on the surface: there is no proposal to commit.
 *
 * Import discipline: this module and everything it reaches must load without
 * React, so the canvas package's object definitions are reached only through
 * type-only imports.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";

import { validateToolArguments, type TSchema } from "@mariozechner/pi-ai";
import { Cause, Data, Effect, Schema, Semaphore } from "effect";
import { runPromiseFacade, runSyncFacade } from "../lib/facade";
import { invariant } from "../lib/invariant";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
  type CanvasAgentPatchOperation,
} from "../state/actions";
import {
  CanvasDocumentInvalidError,
  validateInteractiveCanvasDocument,
  type CanvasCardinalityNotation,
  type CanvasDiagramFamily,
  type InteractiveCanvasDocument,
} from "../state/schema";

import { diffDocuments } from "../board/doc-diff";
import { layoutBlock, layoutNumbers } from "../board/layout-numbers";
import { textFitReport } from "../board/text-fit";
import {
  FINISHING_RULES,
  diagnosticLines,
  sessionDiagnostics,
  type Diagnostic,
} from "../lints";
import { rasterizeSvgToPng } from "../render/rasterize";
import { renderAtJudgeSize } from "../render/judge-size";
import { BOARD_VIEW_WIDTH, renderBoardView } from "../session/perception/views";
import { resolveScope } from "../board/scope";
import { canvasStyleOverrides } from "../theme/canvas-style";
import { loadCanvasStyle, type CanvasStyle } from "../session/canvas-style";
import {
  boardStateSnapshot,
  draftWithPageFrame,
  injectedPageFrame,
  syncSessionRequests,
} from "../session/snapshots/context";
import type { LayoutSession } from "../session/session";
import { createToolRuntime } from "../session/tools/create-runtime";
import { closeNames } from "../session/tools/glyph-names";
import { operationTools, type OperationTool } from "../session/tools/operations";
import type {
  LayoutToolRenderResult,
  LayoutToolRuntime,
} from "../session/tools/runtime";
import { workflowTools } from "../session/tools/workflow";
import type { WorkflowTool } from "../session/tools/workflow/workflow-tool";

export { boardStateSnapshot, operationTools, workflowTools };
export { brokenWiresLine } from "../board/wire-integrity";
export { fitNotesToText } from "../objects/sticky/note-fit";
export { canvasStyleOverrides, loadCanvasStyle };
export type { CanvasStyle, LayoutSession, LayoutToolRenderResult, LayoutToolRuntime, OperationTool, WorkflowTool };

/**
 * Workflow tools with no meaning outside an agent run. `finalize` ends a run
 * and turns the draft into a proposal for operator review; a file session has
 * neither a run nor a proposal, because every applied change is already on
 * disk.
 */
const RUN_ONLY_WORKFLOW_TOOLS = new Set(["finalize"]);

/**
 * One tool on the file-session surface: the agent's own descriptor, unchanged,
 * tagged with the roster it came from. `parameters` is the same TypeBox object
 * the agent registers, which is JSON Schema already.
 */
export interface ToolkitTool {
  readonly kind: "operation" | "workflow";
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly parameters: TSchema;
}

/**
 * The file-session surface, in the agent's registration order: the 22 gestures
 * first, then every workflow tool except the run-only ones. `resolve_request`
 * stays — its disposition is a reply and a status change on the annotation
 * thread, which is document content and persists like any edit.
 */
export const toolkitTools: readonly ToolkitTool[] = [
  ...operationTools.map((tool) => ({
    kind: "operation" as const,
    name: tool.name,
    label: tool.label,
    description: tool.description,
    parameters: tool.parameters,
  })),
  ...workflowTools
    .filter((tool) => !RUN_ONLY_WORKFLOW_TOOLS.has(tool.name))
    .map((tool) => ({
      kind: "workflow" as const,
      name: tool.name,
      label: tool.label,
      description: tool.description,
      parameters: tool.parameters,
    })),
];

const toolkitToolsByName = new Map(toolkitTools.map((tool) => [tool.name, tool]));
const workflowToolsByName = new Map(workflowTools.map((tool) => [tool.name, tool]));

/**
 * Raised when the canvas file changed on disk since this session last read or
 * wrote it. The message is written for the calling agent: it names the fix.
 * A tagged error, and still an `Error` named "CanvasFileConflictError", so
 * Promise and sync callers can keep matching it with `instanceof`.
 */
export class CanvasFileConflictError extends Data.TaggedError("CanvasFileConflictError")<{
  readonly canvasPath: string;
  readonly message: string;
}> {
  constructor(canvasPath: string) {
    super({
      canvasPath,
      message: `The canvas file ${basename(canvasPath)} changed on disk since it was opened `
        + "(another editor saved it). This edit was NOT saved. Call canvas_open again "
        + "to reload the current board, then redo the edit against it.",
    });
  }
}

/** A board that is not a valid canvas document: unparseable JSON, or a document the validator refuses. */
export { CanvasDocumentInvalidError };

/** A read or write of the canvas file failed. The message is the file system's own. */
export class CanvasFileIoError extends Data.TaggedError("CanvasFileIoError")<{
  readonly path: string;
  readonly message: string;
  readonly cause: unknown;
}> {}

/** A workflow tool's Promise rejected. The message is the rejection's own. */
export class ToolkitToolError extends Data.TaggedError("ToolkitToolError")<{
  readonly tool: string;
  readonly message: string;
  readonly cause: unknown;
}> {}

/** Every typed failure of the toolkit's file lifecycle. */
export type CanvasFileError = CanvasFileConflictError | CanvasDocumentInvalidError | CanvasFileIoError;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fileIo<A>(path: string, run: () => A): Effect.Effect<A, CanvasFileIoError> {
  return Effect.try({
    try: run,
    catch: (cause) => new CanvasFileIoError({ path, message: errorMessage(cause), cause }),
  });
}

const decodeJsonText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** Decode the file's text as JSON at the read boundary. The document itself is checked by the validator. */
function decodeCanvasJson(canvasPath: string, raw: Buffer): Effect.Effect<unknown, CanvasDocumentInvalidError> {
  return decodeJsonText(raw.toString("utf8")).pipe(
    Effect.mapError((error) => new CanvasDocumentInvalidError({
      message: `${basename(canvasPath)} is not valid JSON: ${error.message}`,
    })),
  );
}

/** The validator's verdict as an Effect: the normalized document, or the first five issues under `lead`. */
function validated(
  value: unknown,
  lead: string,
): Effect.Effect<InteractiveCanvasDocument, CanvasDocumentInvalidError> {
  const validation = validateInteractiveCanvasDocument(value);
  if (validation.ok) return Effect.succeed(validation.document);
  const issues = validation.issues.slice(0, 5).map((issue) => `${issue.path}: ${issue.message}`);
  return Effect.fail(new CanvasDocumentInvalidError({ message: `${lead}: ${issues.join("; ")}` }));
}


/**
 * A layout session whose authority is a file on disk.
 *
 * `session` is a complete `LayoutSession`, so every tool, perception block,
 * and snapshot helper takes it as-is. The fields beside it track the file:
 * the bytes' hash and parsed document as last read or written (the conflict
 * guard and the next diff's base), and the id of the page frame injected into
 * the draft, which is draft-only scaffolding and never written back.
 */
export interface CanvasFileSession {
  readonly canvasId: string;
  readonly canvasPath: string;
  readonly session: LayoutSession;
  readonly runtime: LayoutToolRuntime;
  /** sha256 of the file bytes as last read or written by this session. */
  diskHash: string;
  /** The on-disk document as last read or written: the base of the next persist diff. */
  persisted: InteractiveCanvasDocument;
  /** Id of the page frame `draftWithPageFrame` injected at open, or null when the board had one. */
  readonly injectedFrameId: string | null;
  /**
   * Set when a persist found the file changed underneath the session. The
   * draft then holds an edit the file never received, so every further call
   * is refused until the caller re-opens.
   */
  conflicted: boolean;
}

function sha256(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

/** `<id>.canvas.json` → `<id>`; any other file name keeps its base name. */
function canvasIdOf(canvasPath: string): string {
  return basename(canvasPath).replace(/\.canvas\.json$/, "");
}

/**
 * Open a canvas file as a layout session bound to a fresh tool runtime.
 *
 * The session is built from the file: the file is the
 * baseline, the draft carries an injected page frame when the board has no
 * root section, the lint baseline is seeded so the first edit reports a delta,
 * and the request queue is synced from the document's annotation threads.
 * Scope is the whole board — every object in the draft, the injected frame
 * included — since an external caller edits the board rather than a selection.
 * `containerId` and `sessionDir` are inert labels: nothing reads them.
 *
 * The workspace canvas style is read here too, from `canvas-style.json` beside
 * the canvas file (defaults when it is missing or malformed), so every render
 * and lint the session makes matches what Studio draws. Opening again re-reads
 * it — that is how a style change made in Studio reaches an open session.
 * `options.canvasStyle` overrides the file.
 */
export const openCanvasFileEffect = Effect.fn("canvas.toolkit.openCanvasFile")(function* (
  canvasPath: string,
  options: { canvasStyle?: CanvasStyle | undefined } = {},
) {
  const raw = yield* fileIo(canvasPath, () => readFileSync(canvasPath));
  const parsed = yield* decodeCanvasJson(canvasPath, raw);
  yield* validated(parsed, `${basename(canvasPath)} is not a valid canvas document`);
  // The session keeps the file's own document, not the validator's normalized
  // copy: the validator just accepted it, so it has the document's shape.
  const baseline = parsed as InteractiveCanvasDocument;
  const baselineHash = sha256(raw);
  const frame = injectedPageFrame(baseline);
  const draft = draftWithPageFrame(baseline);
  const scopeResolution = resolveScope(draft, draft.objects.map((object) => object.id));
  const canvasId = canvasIdOf(canvasPath);
  const id = randomUUID();

  const session: LayoutSession = {
    id,
    canvasId,
    canvasPath,
    baseline,
    scopeResolution,
    scopeIds: new Set(scopeResolution.scopeObjectIds),
    draft,
    proposalCount: 0,
    proposal: null,
    status: "running",
    error: null,
    annotations: [],
    containerId: `canvas-file:${canvasId}`,
    sessionDir: "",
    events: [],
    subscribers: new Set(),
    runPromise: null,
    requests: [],
    views: [],
    viewCount: 0,
    changeRenders: [],
    canvasStyle: options.canvasStyle ?? loadCanvasStyle(dirname(canvasPath)),
  };
  session.lastDiagnostics = sessionDiagnostics(session);
  syncSessionRequests(session);

  // Run-UX events (proposal/delta/annotations) feed Studio's live agent panel;
  // a file session has no subscriber, so they are dropped rather than buffered
  // for the life of the process. Renders arrive in `look`'s own result.
  const runtime = createToolRuntime({
    currentSession: () => session,
    emit: () => {},
  });

  const file: CanvasFileSession = {
    canvasId,
    canvasPath,
    session,
    runtime,
    diskHash: baselineHash,
    persisted: baseline,
    injectedFrameId: frame?.id ?? null,
    conflicted: false,
  };
  return file;
});

/** Promise-free facade of `openCanvasFileEffect`: throws the typed error, as the pre-Effect function threw. */
export function openCanvasFile(
  canvasPath: string,
  options: { canvasStyle?: CanvasStyle | undefined } = {},
): CanvasFileSession {
  return runSyncFacade(openCanvasFileEffect(canvasPath, options));
}

/**
 * Write a new board to `canvasPath` and open it. The board holds only its page
 * frame, titled like the board, as a board Studio creates does. The write
 * refuses a file that already exists, so a create never replaces a board.
 * `family` and `cardinalityNotation` are the board metadata it starts with.
 */
export const createCanvasFileEffect = Effect.fn("canvas.toolkit.createCanvasFile")(function* (
  canvasPath: string,
  title: string,
  family?: CanvasDiagramFamily,
  cardinalityNotation?: CanvasCardinalityNotation,
) {
  const document = yield* validated(draftWithPageFrame({
    schemaVersion: 1,
    id: canvasIdOf(canvasPath),
    title,
    ...(family !== undefined ? { family } : {}),
    ...(cardinalityNotation !== undefined ? { cardinalityNotation } : {}),
    mode: "diagram",
    viewport: { x: 0, y: 0, zoom: 1 },
    objects: [],
    connections: [],
    annotations: [],
  }), "The new board failed canvas validation");
  yield* fileIo(canvasPath, () => writeFileSync(canvasPath, `${JSON.stringify(document, null, 2)}\n`, { flag: "wx" }));
  return yield* openCanvasFileEffect(canvasPath);
});

/** Sync facade of `createCanvasFileEffect`. */
export function createCanvasFile(
  canvasPath: string,
  title: string,
  family?: CanvasDiagramFamily,
  cardinalityNotation?: CanvasCardinalityNotation,
): CanvasFileSession {
  return runSyncFacade(createCanvasFileEffect(canvasPath, title, family, cardinalityNotation));
}

const SEVERITY_GROUPS: ReadonlyArray<[Diagnostic["severity"], string]> = [
  ["error", "ERRORS"],
  ["warning", "WARNINGS"],
  ["note", "NOTES"],
];

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The whole-board check: every lint, the finishing rules included, grouped
 * by severity, the node and edge counts, the board's diagram family when it
 * declares one (a FAMILY line under the header), one render of the board's full
 * painted bounds at the judged size (render/judge-size.ts: 1:1 world scale,
 * the long edge capped at 2576px), and the LAYOUT numbers (wire length,
 * crossings, section traversals, longest wires, label chips with no clear
 * spot — board/layout-numbers.ts), then a TEXT note for each sticky or
 * section whose text clips (nodes grow to fit; these do not).
 * `look` frames one region; this is the one view of all of it.
 * Counts and the render read the board as saved, so a page frame injected at
 * open is not counted. The lints read the draft, as every edit's LINTS line does.
 * A conflicted session is refused as every gesture is: its draft holds an
 * edit the file never received. A file saved elsewhere since the session
 * last read or wrote it conflicts the session here too, so the check never
 * approves a board the file no longer holds.
 */
export const checkCanvasFileEffect = Effect.fn("canvas.toolkit.checkCanvasFile")(function* (
  file: CanvasFileSession,
  label: string,
) {
  if (!file.conflicted) {
    const raw = yield* fileIo(file.canvasPath, () => readFileSync(file.canvasPath));
    if (sha256(raw) !== file.diskHash) file.conflicted = true;
  }
  if (file.conflicted) {
    const refused: LayoutToolRenderResult = { isError: true, text: new CanvasFileConflictError(file.canvasPath).message };
    return refused;
  }
  return checkedBoard(file, label);
});

/** Sync facade of `checkCanvasFileEffect`. */
export function checkCanvasFile(file: CanvasFileSession, label: string): LayoutToolRenderResult {
  return runSyncFacade(checkCanvasFileEffect(file, label));
}

/** The check's report for a session whose file still matches it. */
function checkedBoard(file: CanvasFileSession, label: string): LayoutToolRenderResult {
  const diagnostics = sessionDiagnostics(file.session, FINISHING_RULES);
  const board = draftForDisk(file);
  const sections = board.objects.filter((object) => object.type === "section").length;
  const stickies = board.objects.filter((object) => object.type === "sticky").length;
  const nodes = board.objects.length - sections - stickies;
  const groups = SEVERITY_GROUPS.map(([severity, name]) =>
    ({ severity, name, found: diagnostics.filter((diagnostic) => diagnostic.severity === severity) }));

  const lines = [
    `CHECKED · ${label} · ${plural(nodes, "node")} · ${plural(board.connections.length, "edge")}`
    + ` · ${plural(sections, "section")} · ${plural(stickies, "sticky", "stickies")}`,
    ...(board.family !== undefined ? [`FAMILY · ${board.family}`] : []),
  ];
  const pngs: Buffer[] = [];
  try {
    const { rendered: view } = renderAtJudgeSize(
      (width) => renderBoardView(board, { width, canvasStyle: file.session.canvasStyle }),
      BOARD_VIEW_WIDTH,
    );
    const png = rasterizeSvgToPng(view.svg);
    pngs.push(png.png);
    const { x, y, width, height } = view.camera;
    lines.push(
      `RENDER · whole board · ${png.width}×${png.height} px`
      + ` · bounds x ${Math.floor(x)}..${Math.ceil(x + width)} · y ${Math.floor(y)}..${Math.ceil(y + height)}`,
    );
  } catch (error) {
    lines.push(`RENDER · failed · ${error instanceof Error ? error.message : String(error)}`);
  }
  lines.push(
    `LINTS · ${diagnostics.length === 0 ? "clean · " : ""}`
    + groups.map(({ severity, found }) => plural(found.length, severity)).join(" · "),
  );
  for (const { name, found } of groups) {
    if (found.length === 0) continue;
    lines.push(`  ${name} (${found.length})`);
    for (const diagnostic of found) lines.push(...diagnosticLines(diagnostic).map((line) => `    ${line}`));
  }
  lines.push(layoutBlock(layoutNumbers(board, file.session.canvasStyle)));
  lines.push(...clippedFrameNotes(board, file.session.canvasStyle));
  return { text: lines.join("\n"), pngs };
}

/**
 * Nodes grow to fit their text; stickies and section titles do not. One
 * note line for each that definitely clips (textFitReport), never blocking.
 */
function clippedFrameNotes(board: InteractiveCanvasDocument, canvasStyle?: CanvasStyle): string[] {
  const notes: string[] = [];
  for (const object of board.objects) {
    if (object.type !== "sticky" && object.type !== "section") continue;
    const report = textFitReport(object, object.geometry, object.text ?? "", canvasStyle);
    if (report.verdict !== "overflows" || !report.definite) continue;
    const grow = report.neededSize ? `grow it to ≥${report.neededSize.width}×${report.neededSize.height} or ` : "";
    notes.push(`  ${object.type} ${object.id} clips its text: ${report.detail} (${grow}shorten the text)`);
  }
  return notes.length > 0 ? [`TEXT · ${plural(notes.length, "note")} (never blocks)`, ...notes] : [];
}

/**
 * The draft as the file should hold it: the injected page frame removed, with
 * any connection or annotation anchored to it, since neither can outlive its
 * endpoint on disk. Membership (`parentId`) needs no rewrite — the diff omits
 * it and the reducer re-derives it from geometry.
 */
function draftForDisk(file: CanvasFileSession): InteractiveCanvasDocument {
  const draft = file.session.draft;
  const frameId = file.injectedFrameId;
  if (frameId === null || !draft.objects.some((object) => object.id === frameId)) return draft;
  return {
    ...draft,
    objects: draft.objects.filter((object) => object.id !== frameId),
    connections: draft.connections.filter((connection) =>
      connection.from.objectId !== frameId && connection.to.objectId !== frameId),
    annotations: draft.annotations?.filter((annotation) =>
      annotation.target.kind !== "object" || annotation.target.objectId !== frameId),
  };
}

/** Write through a sibling temp file and rename — atomic on one filesystem, as Studio saves. */
function writeFileAtomic(filePath: string, contents: string): Effect.Effect<void, CanvasFileIoError> {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  return fileIo(filePath, () => writeFileSync(tempPath, contents)).pipe(
    Effect.andThen(fileIo(filePath, () => renameSync(tempPath, filePath)).pipe(
      Effect.tapError(() => Effect.sync(() => {
        try { unlinkSync(tempPath); } catch { /* the rename error is the one worth reporting */ }
      })),
    )),
  );
}

export interface PersistResult {
  /** False when the draft already matched the file, so nothing was written. */
  written: boolean;
  /** The patch replayed onto the file (empty when nothing was written). */
  operations: CanvasAgentPatchOperation[];
  /**
   * Patch operations still separating the saved file from the draft after the
   * replay — normally zero. Non-zero means the reducer derived something the
   * draft did not predict (e.g. membership or waypoints the gesture pipeline
   * reconciled differently), and the file is the truth.
   */
  residual: number;
}

/**
 * Save the session's edits since the last persist to its canvas file.
 *
 * 1. Re-read the file. If its bytes hash differently from what this session
 *    last read or wrote, someone else saved it: throw `CanvasFileConflictError`
 *    and mark the session conflicted rather than overwrite their work.
 * 2. Diff the last-persisted document against the disk form of the draft
 *    (`diffDocuments`, the differ `finalize` builds proposals with).
 * 3. Replay that patch onto the on-disk document through the canvas reducer's
 *    `canvas.applyAgentPatch` — the path Studio's Accept dispatches — so the
 *    file ends exactly where an accepted proposal would leave it.
 * 4. Validate, write atomically in Studio's format, and advance the stored
 *    hash and persisted base. `session.baseline` stays the document as opened,
 *    so the cumulative diff `look` reports reads "since canvas_open".
 */
export const persistCanvasFileEffect = Effect.fn("canvas.toolkit.persistCanvasFile")(function* (
  file: CanvasFileSession,
  summary: string = "Agent edit",
) {
  const raw = yield* fileIo(file.canvasPath, () => readFileSync(file.canvasPath));
  if (sha256(raw) !== file.diskHash) {
    file.conflicted = true;
    return yield* new CanvasFileConflictError(file.canvasPath);
  }
  const target = draftForDisk(file);
  const operations = diffDocuments(file.persisted, target);
  if (operations.length === 0) {
    const unchanged: PersistResult = { written: false, operations, residual: 0 };
    return unchanged;
  }

  // The bytes hash to what this session last read or wrote, and every such
  // document passed the validator, so it has the document's shape.
  const onDisk = (yield* decodeCanvasJson(file.canvasPath, raw)) as InteractiveCanvasDocument;
  const next = reduceInteractiveCanvasState(createInteractiveCanvasState(onDisk), {
    type: "canvas.applyAgentPatch",
    operations,
    summary,
  }).document;
  const document = yield* validated(next, "The edited board failed canvas validation and was not saved");
  const contents = `${JSON.stringify(document, null, 2)}\n`;
  yield* writeFileAtomic(file.canvasPath, contents);
  file.diskHash = sha256(contents);
  // A round trip of the document just serialized: the same plain JSON tree.
  file.persisted = JSON.parse(contents) as InteractiveCanvasDocument;
  const written: PersistResult = {
    written: true,
    operations,
    residual: diffDocuments(file.persisted, target).length,
  };
  return written;
});

/**
 * Sync facade of `persistCanvasFileEffect`: throws `CanvasFileConflictError`,
 * `CanvasDocumentInvalidError` or `CanvasFileIoError` as the pre-Effect function threw.
 */
export function persistCanvasFile(
  file: CanvasFileSession,
  summary = "Agent edit",
): PersistResult {
  return runSyncFacade(persistCanvasFileEffect(file, summary));
}

/**
 * "Did you mean" lines for every string argument that missed its enum.
 *
 * The schema refusal names the field and says the value is not allowed; it
 * does not say what was close. Walking the arguments beside the schema finds
 * each string an enum rejected (top-level, or inside a patch object) and offers
 * the nearest members, so `place_shape {type: "postgres"}` comes back pointing
 * at "brand-postgres" instead of at a hundred-name list.
 */
function enumMissHints(schema: unknown, args: unknown, path = ""): string[] {
  if (schema === null || typeof schema !== "object") return [];
  const node = schema as { enum?: unknown; properties?: Record<string, unknown>; anyOf?: unknown[] };
  const members = Array.isArray(node.enum)
    ? node.enum
    : (node.anyOf ?? []).flatMap((option) => {
        const values = (option as { enum?: unknown } | null)?.enum;
        return Array.isArray(values) ? values : [];
      });
  const roster = members.filter((member): member is string => typeof member === "string");
  if (typeof args === "string" && roster.length > 0 && !roster.includes(args)) {
    const close = closeNames(args, roster);
    return close.length > 0
      ? [`${path} "${args}": did you mean ${close.map((name) => `"${name}"`).join(", ")}?`]
      : [];
  }
  if (node.properties === undefined || args === null || typeof args !== "object" || Array.isArray(args)) {
    return [];
  }
  const record = args as Record<string, unknown>;
  return Object.entries(node.properties).flatMap(([key, child]) =>
    key in record ? enumMissHints(child, record[key], path === "" ? key : `${path}.${key}`) : []);
}

type SchemaNode = {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  anyOf?: SchemaNode[];
  properties?: Record<string, SchemaNode>;
};

/** Whether a schema node lets `null` through — the mark of a merged tool's mode. */
function admitsNull(node: SchemaNode): boolean {
  return node.type === "null"
    || (Array.isArray(node.type) && node.type.includes("null"))
    || node.const === null
    || (Array.isArray(node.enum) && node.enum.includes(null))
    || (node.anyOf ?? []).some(admitsNull);
}

function jsonTypeMatches(type: string, value: unknown): boolean {
  if (type === "integer") return Number.isInteger(value);
  if (type === "array") return Array.isArray(value);
  if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  return typeof value === type;
}

/** What a non-null mode value must be, read off the schema, for the refusal. */
function expectedOf(node: SchemaNode): string {
  const options = (node.anyOf ?? [node]).filter((option) => !(option.type === "null" || option.const === null));
  return options.map((option) => {
    if ("const" in option) return JSON.stringify(option.const);
    if (Array.isArray(option.enum)) {
      return `one of ${option.enum.filter((value) => value !== null).map((value) => JSON.stringify(value)).join(", ")}`;
    }
    const types = (Array.isArray(option.type) ? option.type : [option.type]).filter((type) => type !== "null");
    return types.map((type) => (type === "array" || type === "object" || type === "integer" ? `an ${type}` : `a ${type}`)).join(" or ");
  }).join(" or ");
}

/** Whether a raw, non-null value is one the mode's own schema names. */
function modeValueMatches(node: SchemaNode, value: unknown): boolean {
  return (node.anyOf ?? [node]).some((option) => {
    if (option.type === "null" || option.const === null) return false;
    if ("const" in option) return value === option.const;
    if (Array.isArray(option.enum)) return option.enum.includes(value);
    const types = (Array.isArray(option.type) ? option.type : [option.type]).filter(
      (type): type is string => typeof type === "string" && type !== "null",
    );
    return types.some((type) => jsonTypeMatches(type, value));
  });
}

/**
 * Refuse a merged tool's mode that was sent with the wrong type, before
 * `validateToolArguments` converts it.
 *
 * A mode is any field whose schema admits null (the nullable helpers in
 * session/tools/schemas.ts). Only an omitted mode and a null one count as
 * absent. pi-ai's `Value.Convert` would otherwise turn `""`, `0` or `false`
 * into null for a sub-object, array or literal mode, and `""` into null for a
 * number, so a malformed mode would silently read as absent and the call would
 * run the other mode. The walk checks the raw value against the mode's own
 * schema and descends into plain sub-objects (`change_shape`'s `patch`), but
 * never into a mode's own fields: a coordinate inside `to` converts as before.
 */
function malformedModes(schema: unknown, args: unknown, path = ""): string[] {
  const node = schema as SchemaNode | null;
  if (node === null || typeof node !== "object" || node.properties === undefined) return [];
  if (args === null || typeof args !== "object" || Array.isArray(args)) return [];
  const record = args as Record<string, unknown>;
  return Object.entries(node.properties).flatMap(([key, child]) => {
    if (!(key in record)) return [];
    const at = path === "" ? key : `${path}.${key}`;
    const value = record[key];
    if (!admitsNull(child)) return malformedModes(child, value, at);
    if (value === null || modeValueMatches(child, value)) return [];
    return [
      `${at} must be ${expectedOf(child)}, or null to leave it out — not ${JSON.stringify(value)}.`
      + " Only an omitted field or null counts as absent.",
    ];
  });
}

/** The result of one toolkit call, with what the persist step did. */
export interface ToolkitCallResult extends LayoutToolRenderResult {
  persisted?: PersistResult;
}

/**
 * Run one toolkit tool against a file session, then save.
 *
 * Arguments are validated against the tool's own schema with pi-ai's
 * `validateToolArguments`, the same check the agent runtime applies before
 * `execute`. A call that changed the draft (an APPLIED operation, a
 * description, a thread reply) is persisted immediately; errors, no-ops, and
 * `look` leave the draft untouched and write nothing. A failed save comes back
 * as an error result — the edit is not on disk, whatever the tool text said —
 * and the session goes back to where it stood before the call, so the same
 * call can be sent again.
 */
/**
 * The arguments checked against the tool's schema: the converted params, or
 * the refusal text. pi-ai's `validateToolArguments` reports a miss by throwing.
 */
function checkedArguments(
  tool: ToolkitTool,
  args: Record<string, unknown>,
): { readonly params: Record<string, unknown> } | { readonly refusal: string } {
  const malformed = malformedModes(tool.parameters, args);
  if (malformed.length > 0) {
    return {
      refusal: malformed.length === 1
        ? `ERROR · ${tool.name} — ${malformed[0]}`
        : [`ERROR · ${tool.name}`, ...malformed.map((line) => `  - ${line}`)].join("\n"),
    };
  }
  try {
    const params = validateToolArguments(
      { name: tool.name, description: tool.description, parameters: tool.parameters },
      { type: "toolCall", id: randomUUID(), name: tool.name, arguments: args },
    ) as Record<string, unknown>;
    return { params };
  } catch (error) {
    const hints = enumMissHints(tool.parameters, args);
    return {
      refusal: [
        `ERROR · ${tool.name} — ${errorMessage(error)}`,
        ...hints.map((hint) => `  hint · ${hint}`),
      ].join("\n"),
    };
  }
}

/** Run the named tool against the session's runtime. Only a workflow tool's Promise can fail. */
function runToolkitTool(
  file: CanvasFileSession,
  tool: ToolkitTool,
  params: Record<string, unknown>,
): Effect.Effect<LayoutToolRenderResult, ToolkitToolError> {
  if (tool.kind === "operation") return Effect.sync(() => file.runtime.operation(tool.name, params));
  const workflow = workflowToolsByName.get(tool.name);
  invariant(workflow !== undefined, `toolkit tool ${tool.name} is not a workflow tool`);
  return Effect.tryPromise({
    try: () => workflow.invoke(file.runtime, params),
    catch: (cause) => new ToolkitToolError({ tool: tool.name, message: errorMessage(cause), cause }),
  });
}

const callQueues = new WeakMap<CanvasFileSession, Semaphore.Semaphore>();

/**
 * One call at a time on a file session, from its edit to its save or rollback.
 * A failed save puts the session back to where the call found it, so an edit
 * that another call made in between would be lost and still report APPLIED.
 */
function callQueue(file: CanvasFileSession): Semaphore.Semaphore {
  let queue = callQueues.get(file);
  if (queue === undefined) {
    queue = Semaphore.makeUnsafe(1);
    callQueues.set(file, queue);
  }
  return queue;
}

export const callToolkitToolEffect = Effect.fn("canvas.toolkit.callToolkitTool")(function* (
  file: CanvasFileSession,
  name: string,
  args: Record<string, unknown>,
) {
  const tool = toolkitToolsByName.get(name);
  if (!tool) {
    const unknown: ToolkitCallResult = { isError: true, text: `ERROR · ${name} — not a canvas toolkit tool.` };
    return unknown;
  }
  if (file.conflicted) {
    const refused: ToolkitCallResult = { isError: true, text: new CanvasFileConflictError(file.canvasPath).message };
    return refused;
  }
  const checked = checkedArguments(tool, args);
  if ("refusal" in checked) {
    const refused: ToolkitCallResult = { isError: true, text: checked.refusal };
    return refused;
  }

  // Queue entries and the change log are edited in place, so they are copied.
  const before: LayoutSession = {
    ...file.session,
    requests: file.session.requests.map((entry) => ({ ...entry })),
    changeRenders: [...file.session.changeRenders],
  };
  const result = yield* runToolkitTool(file, tool, checked.params);
  if (result.isError || file.session.draft === before.draft) {
    const unsaved: ToolkitCallResult = result;
    return unsaved;
  }

  // A failed save, typed or not, comes back as an error result: the edit is
  // not on disk, whatever the tool text said. Unless the file changed underneath
  // it (a conflicted session refuses every call), the session drops the edit.
  return yield* persistCanvasFileEffect(file, `${name} (canvas toolkit)`).pipe(
    Effect.map((persisted): ToolkitCallResult => ({ ...result, persisted })),
    Effect.tapCause(() => Effect.sync(() => {
      if (!file.conflicted) Object.assign(file.session, before);
    })),
    Effect.catchCause((cause) => Effect.succeed<ToolkitCallResult>({
      ...result,
      isError: true,
      text: `${result.text}\n\nSAVE FAILED · ${errorMessage(Cause.squash(cause))}`,
    })),
  );
}, (call, file) => callQueue(file).withPermit(call));

/** Promise facade of `callToolkitToolEffect`, for canvas-mcp. A workflow tool's rejection rejects it. */
export function callToolkitTool(
  file: CanvasFileSession,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitCallResult> {
  return runPromiseFacade(callToolkitToolEffect(file, name, args));
}
