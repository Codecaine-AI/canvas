"use client";

import type { Anchor } from "../schema/connections";
import type {
  CanvasAnnotationAuthor,
  CanvasAnnotationReply,
  CanvasAnnotationStatus,
  CanvasAnnotationTarget,
  CanvasArrowDirection,
  CanvasCardinalityNotation,
  CanvasColor,
  CanvasIconGlyph,
  CanvasShapeDirection,
  CanvasConnectionStyle,
  CanvasDiagramFamily,
  CanvasGeometry,
  InteractiveCanvasAnnotation,
  InteractiveCanvasConnection,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
  InteractiveCanvasObjectType,
} from "../schema";
import type { CanvasColorKind } from "../schema/object-defaults";

export type CanvasTool =
  | "select"
  | "hand"
  | "rectangle"
  | "process"
  | "decision"
  | "sticky"
  | "annotation"
  // W2 — FigJam sections + V2 Flow shape vocabulary:
  | "section"
  | "arrow-shape"
  | "predefined-process"
  // Connector Mode — wiring-mode tool, not a placeable object type, so the
  // 1:1 tool<->type pattern documented below does not apply to it.
  | "connector"
  // The universal shape core (operational-maps surface trim): one tool per
  // placeable object type, mirroring the 1:1 tool<->type pattern every prior
  // wave established above.
  | "ellipse"
  | "triangle"
  | "octagon"
  | "icon"
  | "entity";

export type CanvasSelection =
  | { kind: "none" }
  | { kind: "objects"; objectIds: string[] }
  | { kind: "connection"; connectionId: string }
  | { kind: "annotation"; annotationId: string }
  | { kind: "region"; region: CanvasGeometry };

/**
 * A patch over `T` that can also CLEAR: `null` on a field `T` declares
 * optional removes it. `null` is the wire spelling of a clear — an agent
 * patch reaches the reducer through JSON (the harness's accept response, the
 * `proposal-ready` event), and JSON drops an own `undefined`, so a clear
 * spelled that way would vanish in transit. The agent apply path reads `null`
 * exactly like an in-process own `undefined`, which callers may still pass.
 * Required fields take no `null`: they are replaced, never cleared.
 */
export type CanvasClearablePatch<T> = {
  [K in keyof T]?: undefined extends T[K] ? T[K] | null : T[K];
};

export type CanvasAgentPatchOperation =
  /**
   * The board rename, the agent-path twin of `canvas.updateDocumentTitle`.
   * Same semantics as the human action: the title is trimmed, and an empty or
   * unchanged title is a no-op rather than a cleared name.
   */
  | { type: "updateTitle"; title: string }
  | { type: "updateDescription"; description: string }
  /**
   * Board metadata other than the title and description. `family` sets the
   * board's diagram family and `cardinalityNotation` sets how the board draws
   * its cardinality marks. `null` clears a field (the wire spelling of a
   * clear, as in CanvasClearablePatch). An omitted key leaves its field alone.
   */
  | {
      type: "updateBoardMeta";
      meta: {
        family?: CanvasDiagramFamily | null | undefined;
        cardinalityNotation?: CanvasCardinalityNotation | null | undefined;
      };
    }
  | {
      type: "addObject";
      object: InteractiveCanvasObject;
    }
  | {
      type: "updateObject";
      objectId: string;
      patch: CanvasClearablePatch<Omit<InteractiveCanvasObject, "id">>;
    }
  | {
      /**
       * Removes the object; its connections cascade away with it (and, for a
       * section, its recorded descendants too) — same semantics as the human
       * delete (handleDeleteSelection).
       */
      type: "removeObject";
      objectId: string;
    }
  | {
      type: "addConnection";
      connection: InteractiveCanvasConnection;
    }
  | {
      type: "updateConnection";
      connectionId: string;
      patch: CanvasClearablePatch<Omit<InteractiveCanvasConnection, "id">>;
    }
  | {
      type: "removeConnection";
      connectionId: string;
    }
  | { type: "addAnnotation"; annotation: InteractiveCanvasAnnotation }
  | {
      type: "appendAnnotationReply";
      annotationId: string;
      reply: CanvasAnnotationReply;
    }
  | {
      type: "setAnnotationStatus";
      annotationId: string;
      status: CanvasAnnotationStatus;
    };

/** One operation `applyAgentPatchOperations` could not apply. */
export type CanvasAgentPatchSkip = {
  /** The operation's position in the patch. */
  index: number;
  operation: CanvasAgentPatchOperation;
  /** Why it did not apply, in words a caller can show. */
  reason: string;
};

/** What `applyAgentPatchOperations` returns (./agent-patch.ts). */
export type CanvasAgentPatchResult = {
  /** The patched document, or the input document itself when nothing changed. */
  document: InteractiveCanvasDocument;
  /** The operations the document now reflects, in patch order. */
  applied: CanvasAgentPatchOperation[];
  /** The operations that could not apply, in patch order. */
  skipped: CanvasAgentPatchSkip[];
  changedObjectIds: string[];
  changedConnectionIds: string[];
  changedAnnotationIds: string[];
};

export type CanvasAction =
  | { type: "canvas.select"; selection: CanvasSelection }
  | { type: "canvas.setTool"; tool: CanvasTool }
  | { type: "canvas.updateDocumentTitle"; title: string }
  | { type: "canvas.setDocumentDescription"; description: string }
  | {
      type: "canvas.addObject";
      objectType: InteractiveCanvasObjectType;
      /** Seed for the object's unified `text` field; omit for the per-type default (type label for shapes/sections, empty for sticky). */
      text?: string;
      parentId?: string | null;
      geometry?: CanvasGeometry;
      /** Explicit color pick for the new object; omit to take the last-picked memory for its kind (D17). */
      color?: CanvasColor;
      /** Shapes-panel catalog-entry variant: orientation for direction-aware shapes (triangle up/down, arrow left/right). */
      direction?: CanvasShapeDirection;
      /**
       * Glyph for `objectType: "icon"` (Shapes-panel catalog-entry variant — without it an icon object renders
       * blank) or the optional header icon for `objectType: "section"`.
       */
      icon?: CanvasIconGlyph;
      /** false: store `geometry` as given (a card note already fitted to its text), not snapped to the grid. */
      snap?: boolean;
    }
  | { type: "canvas.duplicateSelection" }
  | {
      type: "canvas.addObjects";
      objects: InteractiveCanvasObject[];
      connections?: InteractiveCanvasConnection[];
      select?: boolean;
    }
  | {
      type: "canvas.updateObject";
      objectId: string;
      patch: Partial<Omit<InteractiveCanvasObject, "id">>;
    }
  | {
      type: "canvas.setObjectType";
      objectId: string;
      objectType: InteractiveCanvasObjectType;
    }
  | { type: "canvas.deleteSelection" }
  | {
      type: "canvas.moveSelection";
      dx: number;
      dy: number;
      snap?: boolean;
    }
  | {
      type: "canvas.resizeObject";
      objectId: string;
      width: number;
      height: number;
      snap?: boolean;
    }
  | {
      type: "canvas.updateObjectGeometries";
      geometries: Record<string, CanvasGeometry>;
      recordHistory?: boolean;
      snap?: boolean;
      summary?: string;
    }
  | {
      type: "canvas.reconcileSectionMembership";
      recordHistory?: boolean;
    }
  | {
      type: "canvas.setParent";
      objectIds: string[];
      parentId: string | null;
    }
  | {
      type: "canvas.addConnection";
      fromObjectId: string;
      toObjectId: string;
      label?: string;
      style?: CanvasConnectionStyle;
      arrow?: CanvasArrowDirection;
      fromAnchor?: Anchor;
      toAnchor?: Anchor;
      /**
       * Exact relative attach point on the `to` object's bounds, [0..1, 0..1]
       * (W3b): stored as the endpoint's `position` when a connector-create
       * drop snapped to the shape's outline off-anchor (or to a true-outline
       * anchor that isn't the bbox side midpoint). Routing honors it over the
       * coarse `toAnchor` side.
       */
      toPosition?: [number, number];
    }
  | {
      type: "canvas.updateConnection";
      connectionId: string;
      patch: Partial<Omit<InteractiveCanvasConnection, "id">>;
      recordHistory?: boolean;
    }
  | {
      type: "canvas.deleteConnection";
      connectionId: string;
    }
  | {
      type: "canvas.quickConnect";
      fromObjectId: string;
      fromAnchor?: Anchor;
      drop:
        | { objectId: string; anchor: Anchor }
        | { point: { x: number; y: number } };
    }
  | {
      type: "canvas.addAnnotation";
      target: CanvasAnnotationTarget;
      body: string;
      intent?: "note" | "agent-request";
      createdBy?: CanvasAnnotationAuthor;
    }
  | { type: "canvas.removeAnnotation"; annotationId: string }
  | {
      type: "canvas.appendAnnotationReply";
      annotationId: string;
      author: CanvasAnnotationAuthor;
      body: string;
    }
  | {
      type: "canvas.setAnnotationStatus";
      annotationId: string;
      status: CanvasAnnotationStatus;
    }
  | {
      type: "canvas.alignSelection";
      axis: "left" | "center-x" | "right" | "top" | "center-y" | "bottom";
    }
  | { type: "canvas.distributeSelection"; axis: "horizontal" | "vertical" }
  | { type: "canvas.fitSectionToChildren"; sectionId: string; padding?: number }
  // Agent apply path — every operation lands on the document in ONE history
  // entry stamped `source: "agent"` (a single ⌘Z reverts the whole patch).
  // Handler: ./agent-patch.ts.
  | {
      type: "canvas.applyAgentPatch";
      operations: CanvasAgentPatchOperation[];
      summary?: string;
    }
  // W6 — records geometric capture as persisted membership: sets
  // parentId = sectionId for objects sectionCaptureMembers() finds whose
  // current parentId is null.
  | { type: "canvas.captureSectionContents"; sectionId: string }
  | { type: "canvas.undo" }
  | { type: "canvas.redo" }
  | { type: "canvas.reset"; document: InteractiveCanvasDocument };

export type CanvasChangeSummary = {
  source: "human" | "agent";
  summary: string;
  changedObjectIds: string[];
  changedConnectionIds: string[];
  changedAnnotationIds: string[];
};

export type InteractiveCanvasState = {
  document: InteractiveCanvasDocument;
  selection: CanvasSelection;
  tool: CanvasTool;
  history: {
    past: InteractiveCanvasDocument[];
    future: InteractiveCanvasDocument[];
  };
  lastChange?: CanvasChangeSummary | undefined;
  /**
   * Last-picked color memory (P1, D17), per kind: every color pick made
   * through canvas.updateObject / canvas.updateConnection updates its kind's
   * bucket, and new objects created via place / quick-connect take the
   * remembered pick. Seeded with the per-kind first-use fallbacks
   * (FIRST_USE_COLORS); editor-session state, not history-tracked.
   */
  lastPickedColor: Record<CanvasColorKind, CanvasColor>;
};
