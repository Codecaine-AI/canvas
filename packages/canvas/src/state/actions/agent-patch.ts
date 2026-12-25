"use client";

/**
 * canvas.applyAgentPatch — the agent apply path (KERNEL-PROPOSAL §2.3–2.4).
 *
 * `applyAgentPatchOperations` is the pure fold: a CanvasAgentPatchOperation[]
 * onto a document, by the same per-domain logic the human actions use. It
 * reads no state and writes none, so a host with no reducer (the docs server)
 * applies a patch with it and lands the document Studio lands.
 * `handleApplyAgentPatch` commits that fold as ONE withHistory entry stamped
 * `source: "agent"` — a single ⌘Z reverts the whole patch, and `lastChange`
 * carries changed-id sets for objects, connections, and annotations.
 * A description-only patch touches no changed-id set but still produces that
 * one history entry.
 *
 * Error policy: the fold cannot log or throw usefully — an operation
 * referencing an unknown objectId/connectionId/annotationId (or an
 * addObject/addConnection/addAnnotation whose id, endpoints, or target are
 * invalid) is SKIPPED and the remaining operations still apply. The result
 * names each skipped operation with its reason, so a caller that needs strict
 * validation refuses the patch when `skipped` is not empty.
 *
 * parentId is NEVER written from patch ops: an added object's parentId is
 * nulled and updateObject patches have parentId stripped. After the whole
 * batch, membership is re-derived from geometry via
 * reconcileSectionMembership. The reducer's choke point then runs section
 * auto-grow (state/section-grow.ts), the same pass the agent's draft ran, so
 * an accepted patch lands with the frames its draft had. Waypoints of connectors whose endpoint
 * owners moved are likewise handled downstream by the always-on
 * reconcileConnectionWaypoints choke point — nothing here duplicates it.
 *
 * A clear arrives as `null` (CanvasClearablePatch): the patch reaches this
 * reducer through JSON, which drops an own `undefined`. updateObject and
 * updateConnection read every `null` as that own `undefined`
 * (clearsAsUndefined) before the shared merge, so a cleared detail, glyph, or
 * label lands exactly as an in-process clear does and no `null` is stored.
 */
import { sectionDescendantIds } from "../geometry";
import { reconcileSectionMembership } from "../section-membership";
import type { InteractiveCanvasDocument } from "../schema";
import { hasValidEndpoint, removeConnection } from "./connections";
import { nextId, removedAnnotationIds } from "./helpers";
import { withHistory } from "./history";
import { mergeObjectPatch, withoutDetail } from "./objects";
import type {
  CanvasAction,
  CanvasAgentPatchOperation,
  CanvasAgentPatchResult,
  CanvasAgentPatchSkip,
  CanvasSelection,
  InteractiveCanvasState,
} from "./types";

type PatchAccumulator = {
  document: InteractiveCanvasDocument;
  changedObjectIds: Set<string>;
  changedConnectionIds: Set<string>;
  changedAnnotationIds: Set<string>;
};

/**
 * Read a patch's wire clears back: every `null` becomes an own `undefined`,
 * the spelling the shared merges treat as "remove it" (CanvasClearablePatch).
 * An own `undefined` an in-process caller passed is kept as it is.
 */
export function clearsAsUndefined<Patch extends object>(
  patch: Patch,
): { [K in keyof Patch]: Exclude<Patch[K], null> } {
  return Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === null ? undefined : value]),
  ) as { [K in keyof Patch]: Exclude<Patch[K], null> };
}

/** The board-metadata keys an updateBoardMeta op can set or clear. */
const BOARD_META_KEYS = ["family", "cardinalityNotation"] as const;

/**
 * Merge an updateBoardMeta op onto the document. A present `family` or
 * `cardinalityNotation` key sets that field; `null` or an own `undefined`
 * clears it. An omitted key leaves its field alone. Returns the same document
 * when nothing changes.
 */
export function applyBoardMeta(
  document: InteractiveCanvasDocument,
  meta: Extract<CanvasAgentPatchOperation, { type: "updateBoardMeta" }>["meta"],
): InteractiveCanvasDocument {
  let next = document;
  for (const key of BOARD_META_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(meta, key)) continue;
    const value = meta[key] ?? undefined;
    if (next[key] === value) continue;
    if (value === undefined) {
      const { [key]: _cleared, ...rest } = next;
      next = rest;
    } else {
      next = { ...next, [key]: value };
    }
  }
  return next;
}

/**
 * Fold one operation onto the accumulator. Returns the reason when the
 * operation is skipped, and undefined when it applied. An operation that asks
 * for what the document already holds (an unchanged title, a status already
 * set) applied: the document is where the operation wanted it.
 */
function applyOperation(
  accumulator: PatchAccumulator,
  operation: CanvasAgentPatchOperation,
): string | undefined {
  const { document } = accumulator;

  switch (operation.type) {
    case "updateTitle": {
      // Same rule the TopBar rename reduces by (reduceCanvasAction,
      // canvas.updateDocumentTitle): trim, and treat an empty or unchanged
      // title as nothing to do — a board is never left nameless.
      const title = operation.title.trim();
      if (!title) return "the title is empty: a board is never left nameless";
      if (document.title === title) return;
      accumulator.document = { ...document, title };
      return;
    }
    case "updateDescription": {
      const description = operation.description.trim() ? operation.description : undefined;
      if (document.description === description) return;
      accumulator.document = { ...document, description };
      return;
    }
    case "updateBoardMeta": {
      accumulator.document = applyBoardMeta(document, operation.meta);
      return;
    }
    case "addObject": {
      // Colliding id → skip (agent ids are minted upstream against the
      // baseline document; a collision means the op is stale).
      if (document.objects.some((object) => object.id === operation.object.id)) {
        return `object id "${operation.object.id}" is already on the board`;
      }
      accumulator.document = {
        ...document,
        // parentId is derived, never written — see module doc. A new object
        // carries no `detail`: a node shows its name only (withoutDetail).
        objects: [
          ...document.objects,
          withoutDetail({ ...operation.object, parentId: null }),
        ],
      };
      accumulator.changedObjectIds.add(operation.object.id);
      return;
    }
    case "updateObject": {
      const existing = document.objects.find((object) => object.id === operation.objectId);
      if (!existing) return `no object "${operation.objectId}" on the board`;
      // Strip parentId — membership is derived from geometry downstream.
      const { parentId: _ignored, ...patch } = clearsAsUndefined(operation.patch);
      accumulator.document = {
        ...document,
        objects: document.objects.map((object) =>
          object.id === operation.objectId ? mergeObjectPatch(object, patch) : object,
        ),
      };
      accumulator.changedObjectIds.add(operation.objectId);
      return;
    }
    case "addConnection": {
      const { connection } = operation;
      // Endpoints must resolve against the document as patched so far (an
      // object added by an earlier op in the same patch counts).
      if (!hasValidEndpoint(document, connection.from)) {
        return `connection "${connection.id}" starts on "${connection.from.objectId}", which is not on the board`;
      }
      if (!hasValidEndpoint(document, connection.to)) {
        return `connection "${connection.id}" ends on "${connection.to.objectId}", which is not on the board`;
      }
      const id = document.connections.some((candidate) => candidate.id === connection.id)
        ? nextId(
            "connection",
            document.connections.map((candidate) => candidate.id),
          )
        : connection.id;
      accumulator.document = {
        ...document,
        connections: [...document.connections, { ...connection, id }],
      };
      accumulator.changedConnectionIds.add(id);
      return;
    }
    case "updateConnection": {
      const existing = document.connections.find(
        (connection) => connection.id === operation.connectionId,
      );
      if (!existing) return `no connection "${operation.connectionId}" on the board`;
      const { from, to } = operation.patch;
      if (from && !hasValidEndpoint(document, from)) {
        return `connection "${existing.id}" would start on "${from.objectId}", which is not on the board`;
      }
      if (to && !hasValidEndpoint(document, to)) {
        return `connection "${existing.id}" would end on "${to.objectId}", which is not on the board`;
      }
      // Waypoints apply verbatim — they are part of the agent's routing
      // steering surface; post-reduce reconcile still clears them when an
      // endpoint object later moves asymmetrically.
      accumulator.document = {
        ...document,
        connections: document.connections.map((connection) =>
          connection.id === operation.connectionId
            ? { ...connection, ...clearsAsUndefined(operation.patch) }
            : connection,
        ),
      };
      accumulator.changedConnectionIds.add(operation.connectionId);
      return;
    }
    case "addAnnotation": {
      const annotations = document.annotations ?? [];
      if (annotations.some((annotation) => annotation.id === operation.annotation.id)) {
        return `annotation id "${operation.annotation.id}" is already on the board`;
      }
      const { target } = operation.annotation;
      if (
        target.kind === "object" &&
        !document.objects.some((object) => object.id === target.objectId)
      ) {
        return `annotation "${operation.annotation.id}" targets object "${target.objectId}", which is not on the board`;
      }
      if (
        target.kind === "connection" &&
        !document.connections.some((connection) => connection.id === target.connectionId)
      ) {
        return `annotation "${operation.annotation.id}" targets connection "${target.connectionId}", which is not on the board`;
      }
      accumulator.document = {
        ...document,
        annotations: [
          ...annotations,
          { ...operation.annotation, replies: operation.annotation.replies ?? [] },
        ],
      };
      accumulator.changedAnnotationIds.add(operation.annotation.id);
      return;
    }
    case "appendAnnotationReply": {
      const annotations = document.annotations ?? [];
      const existing = annotations.find(
        (annotation) => annotation.id === operation.annotationId,
      );
      if (!existing) return `no annotation "${operation.annotationId}" on the board`;
      if (existing.replies.some((reply) => reply.id === operation.reply.id)) {
        return `reply id "${operation.reply.id}" is already in annotation "${operation.annotationId}"`;
      }
      accumulator.document = {
        ...document,
        annotations: annotations.map((annotation) =>
          annotation.id === operation.annotationId
            ? { ...annotation, replies: [...annotation.replies, operation.reply] }
            : annotation,
        ),
      };
      accumulator.changedAnnotationIds.add(operation.annotationId);
      return;
    }
    case "setAnnotationStatus": {
      const annotations = document.annotations ?? [];
      const existing = annotations.find(
        (annotation) => annotation.id === operation.annotationId,
      );
      if (!existing) return `no annotation "${operation.annotationId}" on the board`;
      if (existing.status === operation.status) return;
      accumulator.document = {
        ...document,
        annotations: annotations.map((annotation) =>
          annotation.id === operation.annotationId
            ? { ...annotation, status: operation.status }
            : annotation,
        ),
      };
      accumulator.changedAnnotationIds.add(operation.annotationId);
      return;
    }
    case "removeObject": {
      const existing = document.objects.find((object) => object.id === operation.objectId);
      if (!existing) return `no object "${operation.objectId}" on the board`;
      // Mirror handleDeleteSelection: deleting a section deletes its recorded
      // descendants, and connections touching any removed object cascade away.
      const idSet = new Set([operation.objectId]);
      if (existing.type === "section") {
        for (const descendantId of sectionDescendantIds(document, operation.objectId)) {
          idSet.add(descendantId);
        }
      }
      const removedConnectionIds = new Set(
        document.connections
          .filter(
            (connection) =>
              idSet.has(connection.from.objectId) || idSet.has(connection.to.objectId),
          )
          .map((connection) => connection.id),
      );
      accumulator.document = {
        ...document,
        objects: document.objects.filter((object) => !idSet.has(object.id)),
        connections: document.connections.filter(
          (connection) => !removedConnectionIds.has(connection.id),
        ),
        // Human delete drops object-target annotations; annotations on the
        // cascaded connections are dropped too so no annotation is left
        // pointing at a connection this same patch removed.
        annotations: document.annotations?.filter((annotation) => {
          if (annotation.target.kind === "object") return !idSet.has(annotation.target.objectId);
          if (annotation.target.kind === "connection") {
            return !removedConnectionIds.has(annotation.target.connectionId);
          }
          return true;
        }),
      };
      for (const id of idSet) accumulator.changedObjectIds.add(id);
      for (const id of removedConnectionIds) accumulator.changedConnectionIds.add(id);
      for (const id of removedAnnotationIds(document, accumulator.document)) accumulator.changedAnnotationIds.add(id);
      return;
    }
    case "removeConnection": {
      if (!document.connections.some((connection) => connection.id === operation.connectionId)) {
        return `no connection "${operation.connectionId}" on the board`;
      }
      accumulator.document = removeConnection(document, operation.connectionId);
      accumulator.changedConnectionIds.add(operation.connectionId);
      for (const id of removedAnnotationIds(document, accumulator.document)) accumulator.changedAnnotationIds.add(id);
      return;
    }
  }
}

/** Drop dead ids from the selection after removals (removed object/connection/annotation). */
function pruneSelection(
  selection: CanvasSelection,
  document: InteractiveCanvasDocument,
): CanvasSelection {
  if (selection.kind === "objects") {
    const alive = selection.objectIds.filter((id) =>
      document.objects.some((object) => object.id === id),
    );
    if (alive.length === selection.objectIds.length) return selection;
    return alive.length > 0 ? { kind: "objects", objectIds: alive } : { kind: "none" };
  }
  if (selection.kind === "connection") {
    return document.connections.some((connection) => connection.id === selection.connectionId)
      ? selection
      : { kind: "none" };
  }
  if (selection.kind === "annotation") {
    return (document.annotations ?? []).some(
      (annotation) => annotation.id === selection.annotationId,
    )
      ? selection
      : { kind: "none" };
  }
  return selection;
}

/**
 * Apply `operations` to `document`, in order, and return the document they
 * leave. Pure: no state, no history, no selection.
 *
 * - `document` is the patched document with section membership reconciled
 *   from geometry (module doc), or the input document itself when no
 *   operation changed anything.
 * - `applied` holds each operation the document now reflects, in order.
 * - `skipped` holds each operation that could not apply (an unknown id, a
 *   colliding id, an endpoint or annotation target that is not on the board,
 *   an empty title), with its position in `operations` and the reason. The
 *   operations after a skipped one still apply.
 * - The changed-id lists name what the applied operations touched, cascades
 *   included.
 *
 * The reducer's post-reduce passes (section auto-grow and the waypoint
 * reconcile, ./reducer.ts) compare the documents before and after an action,
 * so they stay with the reducer.
 */
export function applyAgentPatchOperations(
  document: InteractiveCanvasDocument,
  operations: readonly CanvasAgentPatchOperation[],
): CanvasAgentPatchResult {
  const accumulator: PatchAccumulator = {
    document,
    changedObjectIds: new Set(),
    changedConnectionIds: new Set(),
    changedAnnotationIds: new Set(),
  };
  const applied: CanvasAgentPatchOperation[] = [];
  const skipped: CanvasAgentPatchSkip[] = [];
  operations.forEach((operation, index) => {
    const reason = applyOperation(accumulator, operation);
    if (reason === undefined) applied.push(operation);
    else skipped.push({ index, operation, reason });
  });
  return {
    // Membership reconciles from geometry after every batch; nothing else is
    // derived, so every section keeps the size the patch gave it.
    document: accumulator.document === document ? document : reconcileSectionMembership(accumulator.document),
    applied,
    skipped,
    changedObjectIds: [...accumulator.changedObjectIds],
    changedConnectionIds: [...accumulator.changedConnectionIds],
    changedAnnotationIds: [...accumulator.changedAnnotationIds],
  };
}

export function handleApplyAgentPatch(
  state: InteractiveCanvasState,
  action: Extract<CanvasAction, { type: "canvas.applyAgentPatch" }>,
): InteractiveCanvasState {
  const result = applyAgentPatchOperations(state.document, action.operations);
  // Every operation skipped / no-op'd → no history entry, no halo.
  if (result.document === state.document) return state;

  return withHistory(
    { ...state, selection: pruneSelection(state.selection, result.document) },
    result.document,
    {
      source: "agent",
      summary: action.summary ?? "Agent edit",
      changedObjectIds: result.changedObjectIds,
      changedConnectionIds: result.changedConnectionIds,
      changedAnnotationIds: result.changedAnnotationIds,
    },
  );
}
