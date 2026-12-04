"use client";

import type {
  CanvasAnnotationAuthor,
  CanvasAnnotationReply,
  CanvasAnnotationTarget,
  CanvasAnnotationThread,
  InteractiveCanvasAnnotation,
} from "./annotations";
import { isCanvasCardinality } from "./connections";
import type {
  CanvasConnectionCardinality,
  CanvasConnectionEndpoint,
  CanvasConnectionStyle,
  CanvasArrowDirection,
  InteractiveCanvasConnection,
} from "./connections";
import { Data, Effect } from "effect";
import { runSyncFacade } from "../../lib/facade";
import { isCanvasColor } from "./colors";
import type { CanvasColor } from "./colors";
import { isCanvasCardinalityNotation, isCanvasDiagramFamily } from "./document";
import type { InteractiveCanvasDocument } from "./document";
import { CANVAS_ICON_GLYPHS, isCanvasEntityRowKey } from "./object-types";
import type {
  CanvasEntityRow,
  CanvasIconGlyph,
  CanvasShapeDirection,
  InteractiveCanvasObjectType,
} from "./object-types";
import type { CanvasGeometry, InteractiveCanvasObject } from "./objects";
import type { CanvasObjectStyle, CanvasSectionStrokeStyle } from "./style";

export type CanvasValidationIssue = {
  path: string;
  message: string;
};

export type CanvasValidationResult =
  | {
      ok: true;
      document: InteractiveCanvasDocument;
      /** Non-fatal normalization notes — e.g. an unknown color id was dropped. */
      warnings?: CanvasValidationIssue[] | undefined;
    }
  | { ok: false; issues: CanvasValidationIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,96}$/.test(value);
}

function normalizeAnnotationAuthor(value: unknown): CanvasAnnotationAuthor {
  return value === "agent" || value === "system" ? value : "human";
}

/**
 * The optional T3 Code thread binding. Absent stays absent, so a board saved
 * before the field existed loads unchanged. A malformed value is an issue,
 * not a silent drop, so a bad write never loses a binding without a trace.
 */
function parseAnnotationThread(
  raw: unknown,
  path: string,
  issues: CanvasValidationIssue[],
): CanvasAnnotationThread | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    issues.push({ path, message: "Annotation thread must be an object." });
    return undefined;
  }
  if (typeof raw.id !== "string" || raw.id.trim().length === 0) {
    issues.push({ path: `${path}.id`, message: "Annotation thread id must be a non-empty string." });
    return undefined;
  }
  if (raw.title !== undefined && typeof raw.title !== "string") {
    issues.push({ path: `${path}.title`, message: "Annotation thread title must be a string when present." });
    return undefined;
  }
  return { id: raw.id, ...(raw.title !== undefined ? { title: raw.title } : {}) };
}

function isCanvasObjectType(value: unknown): value is InteractiveCanvasObjectType {
  return (
    // W6 — "rectangle" replaces the legacy "container" type:
    value === "rectangle" ||
    value === "process" ||
    value === "decision" ||
    value === "sticky" ||
    value === "section" ||
    value === "arrow-shape" ||
    value === "predefined-process" ||
    // The universal shape core (operational-maps surface trim):
    value === "ellipse" ||
    value === "triangle" ||
    value === "octagon" ||
    value === "icon" ||
    // The data-model family's record card:
    value === "entity"
  );
}

/** The entity-only fields of an object, as the validator stores them. */
type EntityFields = Pick<InteractiveCanvasObject, "stereotype" | "rows" | "methods" | "collapsed" | "stateShapeRef">;

/**
 * The entity-only fields of a `type: "entity"` object, or null when a row is
 * broken. Rows are hard-validated where a wire depends on them: each needs a
 * stable id, unique in the entity, and a string name. Everything that only
 * costs a detail is soft: an unknown key badge, a non-string type, or a
 * malformed stereotype, methods list, collapsed flag or state-shape link is
 * dropped with a warning. An entity always gets a `rows` array.
 */
function parseEntityFields(
  raw: Record<string, unknown>,
  path: string,
  issues: CanvasValidationIssue[],
  warnings: CanvasValidationIssue[],
): EntityFields | null {
  const rows: CanvasEntityRow[] = [];
  if (raw.rows !== undefined && !Array.isArray(raw.rows)) {
    issues.push({ path: `${path}.rows`, message: "Entity rows must be an array." });
    return null;
  }
  const rowIds = new Set<string>();
  let rowsValid = true;
  for (const [index, rawRow] of ((raw.rows as unknown[] | undefined) ?? []).entries()) {
    const rowPath = `${path}.rows[${index}]`;
    if (!isRecord(rawRow)) {
      issues.push({ path: rowPath, message: "Entity row must be a record." });
      rowsValid = false;
      continue;
    }
    if (!isId(rawRow.id)) {
      issues.push({ path: `${rowPath}.id`, message: "Entity row id must be stable ASCII and start with a letter or number." });
      rowsValid = false;
      continue;
    }
    if (rowIds.has(rawRow.id)) {
      issues.push({ path: `${rowPath}.id`, message: `Duplicate entity row id: ${rawRow.id}` });
      rowsValid = false;
      continue;
    }
    if (typeof rawRow.name !== "string") {
      issues.push({ path: `${rowPath}.name`, message: "Entity row name is required (a string)." });
      rowsValid = false;
      continue;
    }
    rowIds.add(rawRow.id);
    const row: CanvasEntityRow = { id: rawRow.id, name: rawRow.name };
    if (rawRow.type !== undefined && rawRow.type !== null) {
      if (typeof rawRow.type === "string") {
        if (rawRow.type !== "") row.type = rawRow.type;
      } else {
        warnings.push({ path: `${rowPath}.type`, message: "Entity row type must be a string; it was dropped." });
      }
    }
    if (rawRow.key !== undefined && rawRow.key !== null) {
      if (isCanvasEntityRowKey(rawRow.key)) {
        row.key = rawRow.key;
      } else {
        warnings.push({
          path: `${rowPath}.key`,
          message: `Unknown entity row key ${JSON.stringify(rawRow.key)}; it was dropped.`,
        });
      }
    }
    if (rawRow.optional !== undefined && rawRow.optional !== null) {
      if (typeof rawRow.optional === "boolean") {
        if (rawRow.optional) row.optional = true;
      } else {
        warnings.push({ path: `${rowPath}.optional`, message: "Entity row optional must be a boolean; it was dropped." });
      }
    }
    rows.push(row);
  }
  if (!rowsValid) return null;

  const fields: EntityFields = { rows };
  const softString = (key: "stereotype" | "stateShapeRef") => {
    const value = raw[key];
    if (value === undefined || value === null) return;
    if (typeof value !== "string") {
      warnings.push({ path: `${path}.${key}`, message: `${key} must be a string; it was dropped.` });
      return;
    }
    if (value.trim() !== "") fields[key] = value.trim();
  };
  softString("stereotype");
  softString("stateShapeRef");
  if (raw.methods !== undefined && raw.methods !== null) {
    if (Array.isArray(raw.methods) && raw.methods.every((method) => typeof method === "string")) {
      if (raw.methods.length > 0) fields.methods = [...(raw.methods as string[])];
    } else {
      warnings.push({ path: `${path}.methods`, message: "methods must be an array of strings; it was dropped." });
    }
  }
  if (raw.collapsed !== undefined && raw.collapsed !== null) {
    if (typeof raw.collapsed === "boolean") {
      if (raw.collapsed) fields.collapsed = true;
    } else {
      warnings.push({ path: `${path}.collapsed`, message: "collapsed must be a boolean; it was dropped." });
    }
  }
  return fields;
}

/**
 * A connection's cardinality marks, soft-validated like `color`: an unknown
 * value is dropped with a warning, and the end draws no mark. Returns
 * undefined when no end keeps a mark.
 */
function normalizeCardinality(
  value: unknown,
  path: string,
  warnings: CanvasValidationIssue[],
): CanvasConnectionCardinality | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    warnings.push({ path, message: "cardinality must be an object; it was dropped." });
    return undefined;
  }
  const cardinality: CanvasConnectionCardinality = {};
  for (const end of ["from", "to"] as const) {
    const raw = value[end];
    if (raw === undefined || raw === null) continue;
    if (isCanvasCardinality(raw)) {
      cardinality[end] = raw;
    } else {
      warnings.push({
        path: `${path}.${end}`,
        message: `Unknown cardinality ${JSON.stringify(raw)}; it was dropped. Use "1", "0..1", "0..*" or "1..*".`,
      });
    }
  }
  return cardinality.from !== undefined || cardinality.to !== undefined ? cardinality : undefined;
}

/**
 * `direction: "left" | "right"` acceptance (W2, reused W5) for the one shape
 * that points horizontally: arrow-shape.
 */
function isArrowShapeDirection(value: unknown): value is "left" | "right" {
  return value === "left" || value === "right";
}

/** `direction: "up" | "down"` acceptance for `triangle` (W5). */
function isTriangleDirection(value: unknown): value is "up" | "down" {
  return value === "up" || value === "down";
}

// The glyph roster is read from CANVAS_ICON_GLYPHS (object-types.ts) so ids
// added to the vocabulary validate without a second list to keep in sync.
const CANVAS_ICON_GLYPH_SET: ReadonlySet<string> = new Set(CANVAS_ICON_GLYPHS);

function isCanvasIconGlyph(value: unknown): value is CanvasIconGlyph {
  return typeof value === "string" && CANVAS_ICON_GLYPH_SET.has(value);
}

function normalizeConnectionStyle(value: unknown): CanvasConnectionStyle {
  if (value === "dashed" || value === "dotted") return "dashed";
  return "solid";
}

/**
 * S1.1 — the connection label-chip pin, soft-validated (the `color` /
 * `style.strokeWidth` precedent): anything malformed is DROPPED with a
 * warning rather than failing the document, because the fallback — the
 * route's arc-length midpoint — is the behavior every board had before this
 * field existed.
 *
 * `along` must be a finite number in [0, 1]. Out of range is dropped, not
 * clamped: a clamped 1.7 would silently read as "pinned at the end", which
 * is a claim the author never made. `offset` is any finite number (px,
 * positive = left of travel); a malformed offset drops only the offset and
 * keeps a valid `along`.
 */
function normalizeLabelPosition(
  value: unknown,
  path: string,
  warnings: CanvasValidationIssue[],
): { along: number; offset?: number } | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    warnings.push({ path, message: "labelPosition must be an object; it was dropped." });
    return undefined;
  }
  const { along } = value;
  if (!isFiniteNumber(along) || along < 0 || along > 1) {
    warnings.push({
      path: `${path}.along`,
      message: "labelPosition.along must be a number in [0, 1]; the pin was dropped.",
    });
    return undefined;
  }
  if (value.offset === undefined) return { along };
  if (!isFiniteNumber(value.offset)) {
    warnings.push({
      path: `${path}.offset`,
      message: "labelPosition.offset must be a finite number; it was dropped.",
    });
    return { along };
  }
  return { along, offset: value.offset };
}

function isSectionStrokeStyle(value: unknown): value is CanvasSectionStrokeStyle {
  return value === "solid" || value === "dashed" || value === "none";
}

function parseSectionLockMode(value: unknown): InteractiveCanvasObject["locked"] {
  if (value === "all" || value === "background") return value;
  if (value === true) return "background";
  return undefined;
}

function isArrow(value: unknown): value is CanvasArrowDirection {
  return value === "none" || value === "forward" || value === "back" || value === "both";
}

function validateGeometry(
  value: unknown,
  path: string,
  issues: CanvasValidationIssue[],
): CanvasGeometry | null {
  if (!isRecord(value)) {
    issues.push({ path, message: "Geometry must be an object." });
    return null;
  }
  const x = value.x;
  const y = value.y;
  const width = value.width;
  const height = value.height;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height)
  ) {
    issues.push({ path, message: "Geometry requires finite x, y, width, and height." });
    return null;
  }
  if (width <= 0 || height <= 0) {
    issues.push({ path, message: "Geometry width and height must be positive." });
    return null;
  }
  return { x, y, width, height };
}

function validateUniqueId(
  id: unknown,
  path: string,
  ids: Set<string>,
  issues: CanvasValidationIssue[],
): string | null {
  if (!isId(id)) {
    issues.push({ path, message: "ID must be stable ASCII and start with a letter or number." });
    return null;
  }
  if (ids.has(id)) {
    issues.push({ path, message: `Duplicate ID: ${id}` });
    return null;
  }
  ids.add(id);
  return id;
}

/** Validates a value is a 2-tuple of finite numbers within [0, 1] (inclusive). */
function isUnitTuple(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    isFiniteNumber(value[0]) &&
    isFiniteNumber(value[1]) &&
    value[0] >= 0 &&
    value[0] <= 1 &&
    value[1] >= 0 &&
    value[1] <= 1
  );
}

/** Validates a value is a 2-tuple of finite numbers (unrestricted range). */
function isFiniteTuple(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) && value.length === 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1])
  );
}

function normalizeEndpoint(
  value: unknown,
  path: string,
  objectIds: Set<string>,
  issues: CanvasValidationIssue[],
  warnings: CanvasValidationIssue[],
): CanvasConnectionEndpoint | null {
  if (!isRecord(value) || !isId(value.objectId)) {
    issues.push({ path, message: "Connection endpoint must contain an objectId." });
    return null;
  }
  if (!objectIds.has(value.objectId)) {
    issues.push({ path, message: `Unknown endpoint objectId: ${value.objectId}` });
    return null;
  }
  const anchor = value.anchor;
  if (
    anchor !== undefined &&
    anchor !== "top" &&
    anchor !== "right" &&
    anchor !== "bottom" &&
    anchor !== "left" &&
    anchor !== "center"
  ) {
    issues.push({ path, message: "Endpoint anchor is invalid." });
    return null;
  }
  let position: [number, number] | undefined;
  if (value.position !== undefined) {
    if (!isUnitTuple(value.position)) {
      issues.push({
        path: `${path}.position`,
        message: "Endpoint position must be a [x, y] tuple of finite numbers within [0, 1].",
      });
      return null;
    }
    position = [value.position[0], value.position[1]];
  }
  // The row attachment is soft-validated: a malformed id is dropped with a
  // warning and the end falls back to the card edge, as a missing row does.
  // A row end leaves from the left or right end of its row, so any other
  // explicit side is dropped and the router picks.
  let rowId: string | undefined;
  let rowAnchor = anchor as CanvasConnectionEndpoint["anchor"];
  if (value.rowId !== undefined && value.rowId !== null) {
    if (isId(value.rowId)) {
      rowId = value.rowId;
      if (rowAnchor !== undefined && rowAnchor !== "left" && rowAnchor !== "right") {
        warnings.push({
          path: `${path}.anchor`,
          message: `A row end attaches on "left" or "right"; anchor "${rowAnchor}" was dropped.`,
        });
        rowAnchor = undefined;
      }
    } else {
      warnings.push({ path: `${path}.rowId`, message: "Endpoint rowId must be a stable id; it was dropped." });
    }
  }
  return {
    objectId: value.objectId,
    // Spread (not `rowId: undefined`) so an endpoint without a row keeps
    // exactly the key set it had before the field existed.
    ...(rowId !== undefined ? { rowId } : null),
    anchor: rowAnchor,
    position,
  };
}

export function validateInteractiveCanvasDocument(value: unknown): CanvasValidationResult {
  const issues: CanvasValidationIssue[] = [];
  if (!isRecord(value)) {
    return { ok: false, issues: [{ path: "$", message: "Canvas document must be an object." }] };
  }
  if (value.schemaVersion !== 1) {
    issues.push({ path: "$.schemaVersion", message: "Canvas schemaVersion must be 1." });
  }
  if (!isId(value.id)) {
    issues.push({ path: "$.id", message: "Canvas document requires a stable id." });
  }
  if (value.mode !== "diagram") {
    issues.push({ path: "$.mode", message: "Canvas mode must be diagram." });
  }
  if (!Array.isArray(value.objects)) {
    issues.push({ path: "$.objects", message: "Canvas objects must be an array." });
  }
  if (!Array.isArray(value.connections)) {
    issues.push({ path: "$.connections", message: "Canvas connections must be an array." });
  }
  if (issues.length > 0) return { ok: false, issues };

  const warnings: CanvasValidationIssue[] = [];
  const ids = new Set<string>();
  const objectIds = new Set<string>();
  const objects: InteractiveCanvasObject[] = [];
  for (const [index, rawObject] of (value.objects as unknown[]).entries()) {
    const path = `$.objects[${index}]`;
    if (!isRecord(rawObject)) {
      issues.push({ path, message: "Object must be a record." });
      continue;
    }
    const id = validateUniqueId(rawObject.id, `${path}.id`, ids, issues);
    const geometry = validateGeometry(rawObject.geometry, `${path}.geometry`, issues);
    if (!id || !geometry) continue;
    if (!isCanvasObjectType(rawObject.type)) {
      issues.push({ path: `${path}.type`, message: "Unknown canvas object type." });
      continue;
    }
    // D3/D11 — the single unified text field. Required (hard migration: the
    // legacy label/body/title fields are gone from the schema, and documents
    // carrying them without `text` fail validation), but MAY be empty — a
    // fresh sticky has no text yet.
    if (typeof rawObject.text !== "string") {
      issues.push({ path: `${path}.text`, message: "Object text is required (a string; may be empty)." });
      continue;
    }
    const text = rawObject.text;
    objectIds.add(id);

    // P1 — the ONE color pick: optional, soft-validated against the closed
    // 10-id roster. Unknown ids are dropped with a warning.
    let color: CanvasColor | undefined;
    if (rawObject.color !== undefined) {
      if (isCanvasColor(rawObject.color)) {
        color = rawObject.color;
      } else {
        warnings.push({
          path: `${path}.color`,
          message: `Unknown color "${String(rawObject.color)}" was dropped.`,
        });
      }
    }

    // strokeWidth/strokeStyle: optional, soft-validated (invalid values are
    // dropped with a warning).
    let strokeWidth: number | undefined;
    let strokeStyle: CanvasSectionStrokeStyle | undefined;
    if (isRecord(rawObject.style)) {
      if (rawObject.style.strokeWidth !== undefined) {
        if (isFiniteNumber(rawObject.style.strokeWidth) && rawObject.style.strokeWidth > 0) {
          strokeWidth = rawObject.style.strokeWidth;
        } else {
          warnings.push({
            path: `${path}.style.strokeWidth`,
            message: "style.strokeWidth must be a positive number; it was dropped.",
          });
        }
      }
      if (rawObject.style.strokeStyle !== undefined) {
        if (isSectionStrokeStyle(rawObject.style.strokeStyle)) {
          strokeStyle = rawObject.style.strokeStyle;
        } else {
          warnings.push({
            path: `${path}.style.strokeStyle`,
            message: "style.strokeStyle must be solid, dashed, or none; it was dropped.",
          });
        }
      }
    }

    // (The old section `tint` requirement died in the P1 color cutover —
    // sections color through the optional `color` pick like every other
    // kind, falling back to the neutral "gray" family.)

    // W2 — arrow-shape direction defaults to "right" when omitted/invalid
    // (non-fatal: an arrow pointing right is a reasonable default, not worth
    // rejecting the whole document over). Triangle takes the same soft-default
    // pattern with up|down (default "up") — each type only accepts its own
    // 2-value subset of CanvasShapeDirection.
    let direction: CanvasShapeDirection | undefined;
    if (rawObject.type === "arrow-shape") {
      direction = isArrowShapeDirection(rawObject.direction) ? rawObject.direction : "right";
    } else if (rawObject.type === "triangle") {
      direction = isTriangleDirection(rawObject.direction) ? rawObject.direction : "up";
    }

    // W5 — icon requires a known glyph id; hard validation error (not a
    // warning) since an icon object with no resolvable glyph can't be
    // rendered at all (mirrors the section title/tint precedent above).
    // Sections take the same field as an OPTIONAL header icon: an unknown id
    // there only costs the icon, so it is dropped with a warning instead.
    let icon: CanvasIconGlyph | undefined;
    if (rawObject.type === "icon") {
      if (!isCanvasIconGlyph(rawObject.icon)) {
        issues.push({ path: `${path}.icon`, message: "Icon requires a known glyph id." });
        continue;
      }
      icon = rawObject.icon;
    } else if (
      rawObject.type === "section" &&
      rawObject.icon !== undefined &&
      rawObject.icon !== null
    ) {
      if (isCanvasIconGlyph(rawObject.icon)) {
        icon = rawObject.icon;
      } else {
        warnings.push({
          path: `${path}.icon`,
          message: `Unknown icon glyph "${String(rawObject.icon)}" was dropped.`,
        });
      }
    }

    // The one-line `detail` older boards stored under a name. It stays
    // readable so those boards open and round-trip, but it never renders: a
    // node shows its name only. Trimmed; empty is omitted. Stickies
    // never carry one (their body is markdown), and a non-string value is
    // dropped with a warning like an unknown color.
    let detail: string | undefined;
    if (rawObject.detail !== undefined && rawObject.detail !== null) {
      if (typeof rawObject.detail !== "string") {
        warnings.push({
          path: `${path}.detail`,
          message: "detail must be a string; it was dropped.",
        });
      } else if (rawObject.type === "sticky") {
        if (rawObject.detail.trim()) {
          warnings.push({
            path: `${path}.detail`,
            message: "Stickies have no detail line; detail was dropped.",
          });
        }
      } else {
        detail = rawObject.detail.trim() || undefined;
      }
    }

    // The entity-only fields. Every other type drops them.
    const entity = rawObject.type === "entity" ? parseEntityFields(rawObject, path, issues, warnings) : undefined;
    if (entity === null) continue;

    objects.push({
      id,
      type: rawObject.type,
      text,
      // Spread (not `detail: undefined`) so objects without a detail keep
      // exactly the key set they had before the field existed.
      ...(detail !== undefined ? { detail } : null),
      color,
      parentId: typeof rawObject.parentId === "string" ? rawObject.parentId : null,
      geometry,
      style: isRecord(rawObject.style)
        ? {
            shape:
              typeof rawObject.style.shape === "string"
                ? (rawObject.style.shape as CanvasObjectStyle["shape"])
                : undefined,
            strokeWidth,
            strokeStyle,
          }
        : undefined,
      layout: isRecord(rawObject.layout)
        ? {
            mode:
              rawObject.layout.mode === "row" ||
              rawObject.layout.mode === "column" ||
              rawObject.layout.mode === "stack"
                ? rawObject.layout.mode
                : "free",
            padding: isFiniteNumber(rawObject.layout.padding)
              ? rawObject.layout.padding
              : undefined,
            gap: isFiniteNumber(rawObject.layout.gap) ? rawObject.layout.gap : undefined,
          }
        : undefined,
      locked: parseSectionLockMode(rawObject.locked),
      direction,
      author: typeof rawObject.author === "string" ? rawObject.author : undefined,
      icon,
      // Spread, so every other type keeps exactly the key set it had before
      // the entity fields existed.
      ...entity,
    });
  }

  const objectById = new Map(objects.map((object) => [object.id, object]));
  for (const object of objects) {
    if (!object.parentId) continue;
    if (!objectIds.has(object.parentId)) {
      issues.push({
        path: `$.objects.${object.id}.parentId`,
        message: `Unknown parent object: ${object.parentId}`,
      });
    } else if (objectById.get(object.parentId)?.type !== "section") {
      // W6 — sections are the only grouping object; parentId is auto-managed
      // section membership, so any other parent type is a hard error.
      issues.push({
        path: `$.objects.${object.id}.parentId`,
        message: `Parent must be a section: ${object.parentId}`,
      });
    }
  }
  for (const object of objects) {
    const visited = new Set<string>([object.id]);
    let parentId = object.parentId ?? null;
    while (parentId) {
      if (visited.has(parentId)) {
        issues.push({
          path: `$.objects.${object.id}.parentId`,
          message: "Parent cycle detected.",
        });
        break;
      }
      visited.add(parentId);
      parentId = objectById.get(parentId)?.parentId ?? null;
    }
  }

  const connections: InteractiveCanvasConnection[] = [];
  for (const [index, rawConnection] of (value.connections as unknown[]).entries()) {
    const path = `$.connections[${index}]`;
    if (!isRecord(rawConnection)) {
      issues.push({ path, message: "Connection must be a record." });
      continue;
    }
    const id = validateUniqueId(rawConnection.id, `${path}.id`, ids, issues);
    const from = normalizeEndpoint(rawConnection.from, `${path}.from`, objectIds, issues, warnings);
    const to = normalizeEndpoint(rawConnection.to, `${path}.to`, objectIds, issues, warnings);
    if (!id || !from || !to) continue;

    let waypoints: Array<[number, number]> | undefined;
    if (rawConnection.waypoints !== undefined) {
      if (!Array.isArray(rawConnection.waypoints)) {
        issues.push({ path: `${path}.waypoints`, message: "Connection waypoints must be an array." });
        continue;
      }
      const normalizedWaypoints: Array<[number, number]> = [];
      let waypointsValid = true;
      for (const [waypointIndex, rawWaypoint] of rawConnection.waypoints.entries()) {
        if (!isFiniteTuple(rawWaypoint)) {
          issues.push({
            path: `${path}.waypoints[${waypointIndex}]`,
            message: "Waypoint must be a [x, y] tuple of finite numbers.",
          });
          waypointsValid = false;
          break;
        }
        normalizedWaypoints.push([rawWaypoint[0], rawWaypoint[1]]);
      }
      if (!waypointsValid) continue;
      waypoints = normalizedWaypoints;
    }

    // P1 — connector color is a swatch id from the closed roster, mirroring
    // the object `color` soft-validation above (D10: raw hexes are gone).
    let connectionColor: CanvasColor | undefined;
    if (rawConnection.color !== undefined) {
      if (isCanvasColor(rawConnection.color)) {
        connectionColor = rawConnection.color;
      } else {
        warnings.push({
          path: `${path}.color`,
          message: `Unknown color "${String(rawConnection.color)}" was dropped.`,
        });
      }
    }

    // S1.1 — the label chip pin. Soft-validated like `color` above: a
    // malformed or out-of-range pin is dropped with a warning and the chip
    // falls back to the route's arc-length midpoint, which is never wrong,
    // only unplaced. Dropping (rather than clamping `along`) keeps the
    // failure legible — a clamped 1.7 would silently become "at the end".
    const labelPosition = normalizeLabelPosition(
      rawConnection.labelPosition,
      `${path}.labelPosition`,
      warnings,
    );

    const cardinality = normalizeCardinality(rawConnection.cardinality, `${path}.cardinality`, warnings);

    connections.push({
      id,
      from,
      to,
      label: typeof rawConnection.label === "string" ? rawConnection.label : undefined,
      style: normalizeConnectionStyle(rawConnection.style),
      // A connection that carries a cardinality mark and names no arrow draws
      // no arrowhead (connections.ts connectionArrow): the marks say how the
      // ends relate.
      arrow: isArrow(rawConnection.arrow) ? rawConnection.arrow : cardinality ? "none" : "forward",
      // Spread, so a connection without a mark keeps its earlier key set.
      ...(cardinality !== undefined ? { cardinality } : null),
      color: connectionColor,
      waypoints,
      // NOTE: this object literal is a whitelist — a field missing here is
      // silently dropped on every load, no matter what the type says.
      labelPosition,
    });
  }

  const annotations: InteractiveCanvasAnnotation[] = [];
  if (Array.isArray(value.annotations)) {
    for (const [index, rawAnnotation] of value.annotations.entries()) {
      const path = `$.annotations[${index}]`;
      if (
        !isRecord(rawAnnotation) ||
        !isId(rawAnnotation.id) ||
        typeof rawAnnotation.body !== "string"
      ) {
        issues.push({ path, message: "Annotation requires id and body." });
        continue;
      }
      const target = rawAnnotation.target;
      if (!isRecord(target) || typeof target.kind !== "string") {
        issues.push({ path: `${path}.target`, message: "Annotation target is invalid." });
        continue;
      }
      let normalizedTarget: CanvasAnnotationTarget | null = null;
      if (target.kind === "object" && typeof target.objectId === "string") {
        if (!objectIds.has(target.objectId)) {
          issues.push({ path, message: `Unknown annotation object: ${target.objectId}` });
          continue;
        }
        normalizedTarget = { kind: "object", objectId: target.objectId };
      } else if (target.kind === "connection" && typeof target.connectionId === "string") {
        normalizedTarget = { kind: "connection", connectionId: target.connectionId };
      } else if (target.kind === "region") {
        const region = validateGeometry(target.region, `${path}.target.region`, issues);
        if (!region) continue;
        normalizedTarget = { kind: "region", region };
      }
      if (!normalizedTarget) {
        issues.push({ path: `${path}.target`, message: "Unsupported annotation target." });
        continue;
      }
      const replies: CanvasAnnotationReply[] = [];
      const replyIds = new Set<string>();
      if (Array.isArray(rawAnnotation.replies)) {
        for (const rawReply of rawAnnotation.replies) {
          if (
            !isRecord(rawReply) ||
            typeof rawReply.id !== "string" ||
            rawReply.id.length === 0 ||
            typeof rawReply.body !== "string" ||
            replyIds.has(rawReply.id)
          ) {
            continue;
          }
          replyIds.add(rawReply.id);
          replies.push({
            id: rawReply.id,
            author: normalizeAnnotationAuthor(rawReply.author),
            body: rawReply.body,
            createdAt: typeof rawReply.createdAt === "string" ? rawReply.createdAt : undefined,
          });
        }
      }
      annotations.push({
        id: rawAnnotation.id,
        target: normalizedTarget,
        intent: rawAnnotation.intent === "agent-request" ? "agent-request" : "note",
        body: rawAnnotation.body,
        status:
          rawAnnotation.status === "applied" || rawAnnotation.status === "resolved"
            ? rawAnnotation.status
            : "open",
        createdBy: normalizeAnnotationAuthor(rawAnnotation.createdBy),
        createdAt:
          typeof rawAnnotation.createdAt === "string" ? rawAnnotation.createdAt : undefined,
        replies,
        thread: parseAnnotationThread(rawAnnotation.thread, `${path}.thread`, issues),
      });
    }
  }

  if (issues.length > 0) return { ok: false, issues };

  // The diagram family is soft-validated: an unknown value (a family a newer
  // pin added, or a typo) is dropped with a warning so the board still loads.
  const family = isCanvasDiagramFamily(value.family) ? value.family : undefined;
  if (value.family !== undefined && family === undefined) {
    warnings.push({
      path: "$.family",
      message: `Unknown diagram family ${JSON.stringify(value.family)}; it was dropped.`,
    });
  }

  // The cardinality notation is soft-validated the same way: an unknown value
  // is dropped with a warning and the board draws the default, text ends.
  const cardinalityNotation = isCanvasCardinalityNotation(value.cardinalityNotation)
    ? value.cardinalityNotation
    : undefined;
  if (value.cardinalityNotation !== undefined && cardinalityNotation === undefined) {
    warnings.push({
      path: "$.cardinalityNotation",
      message: `Unknown cardinalityNotation ${JSON.stringify(value.cardinalityNotation)}; it was dropped. Use "text" or "crows-foot".`,
    });
  }

  const document: InteractiveCanvasDocument = {
    schemaVersion: 1,
    id: value.id as string,
    title: typeof value.title === "string" ? value.title : undefined,
    description: typeof value.description === "string" ? value.description : undefined,
    ...(family !== undefined ? { family } : {}),
    ...(cardinalityNotation !== undefined ? { cardinalityNotation } : {}),
    mode: "diagram",
    viewport: isRecord(value.viewport)
      ? {
          x: isFiniteNumber(value.viewport.x) ? value.viewport.x : 0,
          y: isFiniteNumber(value.viewport.y) ? value.viewport.y : 0,
          zoom: isFiniteNumber(value.viewport.zoom) ? value.viewport.zoom : 1,
        }
      : undefined,
    size: isRecord(value.size)
      ? {
          width: isFiniteNumber(value.size.width) ? value.size.width : 1200,
          height: isFiniteNumber(value.size.height) ? value.size.height : 720,
        }
      : undefined,
    objects,
    connections,
    annotations,
  };

  return {
    ok: true,
    document,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

/** A value the canvas validator refuses. The message lists the issues. */
export class CanvasDocumentInvalidError extends Data.TaggedError("CanvasDocumentInvalidError")<{
  readonly message: string;
}> {}

/** The validated, normalized document, or `CanvasDocumentInvalidError` listing every issue. */
export function interactiveCanvasDocumentEffect(
  value: unknown,
): Effect.Effect<InteractiveCanvasDocument, CanvasDocumentInvalidError> {
  return Effect.suspend(() => {
    const validation = validateInteractiveCanvasDocument(value);
    if (validation.ok) return Effect.succeed(validation.document);
    const detail = validation.issues
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("; ");
    return Effect.fail(new CanvasDocumentInvalidError({ message: `Invalid interactive canvas document: ${detail}` }));
  });
}

/** Sync facade of `interactiveCanvasDocumentEffect`: throws the `CanvasDocumentInvalidError`. */
export function assertInteractiveCanvasDocument(value: unknown): InteractiveCanvasDocument {
  return runSyncFacade(interactiveCanvasDocumentEffect(value));
}
