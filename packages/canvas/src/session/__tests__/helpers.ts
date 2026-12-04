import { join } from "node:path";

import type { InteractiveCanvasDocument } from "../../state/schema";
import { FIGJAM_CANVAS_STYLE } from "../../theme/canvas-style";

import { invariant } from "../../lib/invariant";
import { resolveScope } from "../../board/scope";
import { createOpContext } from "../tools/operations/op-context";
import { sessionCanvasStyle } from "../canvas-style";
import { findOperationTool } from "../tools/operations";
import {
  emitSessionEvent,
  toolLook,
  type LayoutSession,
} from "..";
import type { LookRequest } from "../tools";

export const FIXTURES_DIR = join(import.meta.dir, "fixtures");

/**
 * The figjam preset, for tests that pin figjam geometry (30px sans label
 * chips, 2px borders, floating section header chips). The default theme is
 * schematic-light, so such tests must pass figjam explicitly.
 */
export { FIGJAM_CANVAS_STYLE };

/** A lint/op context that measures in the figjam theme. */
export const FIGJAM_CONTEXT = { canvasStyle: FIGJAM_CANVAS_STYLE } as const;

/** The gesture roster, in the groups `operations/index.ts` orders it by. */
export type OperationToolName =
  // Place
  | "place_section"
  | "place_sticky"
  | "place_shape"
  | "place_entity"
  | "clone"
  | "connect"
  // Arrange
  | "move"
  | "resize"
  | "arrange"
  | "arrange_section"
  | "tighten_wires"
  // Content & appearance
  | "update_text"
  | "change_color"
  | "change_shape"
  | "edit_rows"
  // Sections
  | "fit_section"
  | "lock"
  // Edges
  | "style_edge"
  | "change_connection"
  | "route"
  | "move_label"
  // Delete
  | "delete";

/**
 * The single seam between this suite and the operation surface. Retargeting
 * the suite at the landed entry point is one edit here, for mutations and look.
 */
export function runOp(
  session: LayoutSession,
  tool: OperationToolName,
  params: Record<string, unknown>,
) {
  const operation = findOperationTool(tool);
  invariant(operation, `Unknown operation tool: ${tool}`);
  return operation.execute(params, {
    currentSession: () => session,
    // As the runtime does (tools/create-runtime.ts): measure in the session's style.
    context: (draft: InteractiveCanvasDocument) => createOpContext(draft, sessionCanvasStyle(session)),
    emit: emitSessionEvent,
  });
}

/** `look(session, "home")` for one close-up, or `look(session, { view: [ids] })` for a union frame. */
export function look(session: LayoutSession, request?: string | LookRequest) {
  return toolLook(
    session,
    typeof request === "string" ? { view: request } : (request ?? {}),
  );
}

/** A bare in-memory layout session over a synthetic baseline (no kernel). */
export function makeTestSession(
  baseline: InteractiveCanvasDocument,
  requestedScopeIds: string[],
  overrides: Partial<LayoutSession> = {},
): LayoutSession {
  const scopeResolution = resolveScope(baseline, requestedScopeIds);
  return {
    id: "test-session",
    canvasId: "synthetic",
    canvasPath: "/tmp/test-session.canvas.json",
    baseline,
    baselineHash: "test-hash",
    scopeResolution,
    scopeIds: new Set(scopeResolution.scopeObjectIds),
    draft: baseline,
    proposalCount: 0,
    proposal: null,
    status: "running",
    error: null,
    instruction: "Edit the selected board objects",
    annotations: [],
    viewport: undefined,
    containerId: "test-container",
    sessionDir: "/tmp/test-session-dir",
    events: [],
    subscribers: new Set(),
    runPromise: null,
    requests: [],
    views: [],
    viewCount: 0,
    changeRenders: [],
    ...overrides,
  };
}
