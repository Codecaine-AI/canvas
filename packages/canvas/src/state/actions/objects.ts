"use client";

import {
  createObjectId,
  GEOMETRY_NORMALIZATION_GRID,
  sectionDescendantIds,
  snapGeometry,
} from "../geometry";
import type { CanvasObjectStyle, InteractiveCanvasConnection, InteractiveCanvasObject } from "../schema";
import { removeConnection } from "./connections";
import {
  colorKindForType,
  defaultGeometryFor,
  draftPlacedObject,
  objectTypeLabel,
  shapeForType,
} from "../schema/object-defaults";
import { nextId, removedAnnotationIds, selectedObjectIds } from "./helpers";
import { withHistory } from "./history";
import type { CanvasAction, InteractiveCanvasState } from "./types";

/**
 * A node shows its name only, so no write adds or changes a `detail`. The one
 * a legacy board already stores stays as it is on every edit (it never
 * renders), except that a sticky never carries one (its body is markdown) and
 * an empty or non-string value is no detail at all. Returns `object` itself
 * when there is nothing to drop.
 */
function withNormalizedDetail(object: InteractiveCanvasObject): InteractiveCanvasObject {
  if (!("detail" in object)) return object;
  const { detail, ...rest } = object;
  if (object.type !== "sticky" && typeof detail === "string" && detail.trim()) return object;
  return rest;
}

/**
 * A new object (an add, a paste, a duplicate, an agent add) carries no
 * `detail`, whatever its source held: copying a stored detail onto a new node
 * would write one. Returns `object` itself when it has none.
 */
export function withoutDetail(object: InteractiveCanvasObject): InteractiveCanvasObject {
  if (!("detail" in object)) return object;
  const { detail: _dropped, ...rest } = object;
  return rest;
}

/**
 * Merge an object patch the way canvas.updateObject does: geometry normalizes
 * to GEOMETRY_NORMALIZATION_GRID, style patches merge per-key (undefined
 * deletes), and a `detail` in the patch is ignored: no edit adds, changes or
 * clears one, so a legacy node's stored detail rides through untouched
 * (withNormalizedDetail). Shared with the agent apply path (./agent-patch.ts)
 * so agent updates behave exactly like human ones.
 *
 * D1 — this is the write path, not an interaction path, so it rounds on 4 and
 * not on CANVAS_GRID_SIZE. Both a UI drag's 16-grid result and an agent's
 * 20-grid box are multiples of 4 and therefore pass through untouched; only
 * genuinely off-grid values (hand-authored imports, legacy docs) move, and
 * only the ones the patch changes.
 */
export function mergeObjectPatch(
  object: InteractiveCanvasObject,
  patch: Partial<Omit<InteractiveCanvasObject, "id">>,
): InteractiveCanvasObject {
  // A value the patch leaves as it was keeps its exact number, so an off-grid
  // edge a section grow held in place (a locked parent's edge) survives the
  // accept-time replay instead of rounding inward past a child.
  const { detail: _ignored, ...fields } = patch;
  const was = object.geometry;
  const asked = fields.geometry;
  const snapped = asked && snapGeometry(asked, GEOMETRY_NORMALIZATION_GRID);
  // Per axis: an unchanged start keeps its value; an unchanged size keeps its
  // value; a changed size whose far edge (start + size) is unchanged keeps
  // that edge, so a grow on the near side never rounds the far edge inward.
  const axis = (start: "x" | "y", size: "width" | "height") => {
    if (!asked || !snapped) return { s: was[start], z: was[size] };
    const s = asked[start] === was[start] ? was[start] : snapped[start];
    const farKept = asked[start] + asked[size] === was[start] + was[size];
    const z = asked[size] === was[size] ? was[size] : farKept ? was[start] + was[size] - s : snapped[size];
    return { s, z };
  };
  const horizontal = axis("x", "width");
  const vertical = axis("y", "height");
  const geometry = asked && snapped
    ? { x: horizontal.s, y: vertical.s, width: horizontal.z, height: vertical.z }
    : was;
  const merged: InteractiveCanvasObject = {
    ...object,
    ...fields,
    geometry,
    // undefined in a style patch deletes the key.
    style: fields.style
      ? (Object.fromEntries(
          Object.entries({ ...object.style, ...fields.style }).filter(([, value]) => value !== undefined),
        ) as CanvasObjectStyle)
      : object.style,
  };
  return withNormalizedDetail(merged);
}

export function handleAddObject(
  state: InteractiveCanvasState,
  action: Extract<CanvasAction, { type: "canvas.addObject" }>,
): InteractiveCanvasState {
  // Display name for the id slug + history summary: the seeded text when
  // non-empty, the type label otherwise (fresh stickies/code blocks start
  // with empty text — see defaultTextFor).
  const displayName = action.text?.trim() ? action.text : objectTypeLabel(action.objectType);
  const id = createObjectId(state.document, displayName);
  const rememberedColor = state.lastPickedColor[colorKindForType(action.objectType)];
  // draftPlacedObject is the same builder the armed-tool ghost preview renders,
  // so the placed object matches the preview exactly (id/parent/snap aside).
  const object: InteractiveCanvasObject = draftPlacedObject(
    action.objectType,
    action.snap === false && action.geometry
      ? action.geometry
      : snapGeometry(action.geometry ?? defaultGeometryFor(action.objectType)),
    {
      id,
      text: action.text,
      parentId: action.parentId ?? null,
      // D17 — new objects take the last-picked color for their kind unless
      // the action pins one explicitly.
      color: action.color ?? rememberedColor,
      direction: action.direction,
      icon: action.icon,
    },
  );
  return withHistory(
    {
      ...state,
      selection: { kind: "objects", objectIds: [id] },
    },
    { ...state.document, objects: [...state.document.objects, object] },
    {
      source: "human",
      summary: `Added ${displayName}`,
      changedObjectIds: [id],
      changedConnectionIds: [],
      changedAnnotationIds: [],
    },
  );
}

export function handleDuplicateSelection(
  state: InteractiveCanvasState,
): InteractiveCanvasState {
  const ids = selectedObjectIds(state.selection);
  if (ids.length === 0) return state;

  let document = state.document;
  const selectedIds = new Set(ids);
  const oldIdToNewId = new Map<string, string>();
  const originals = state.document.objects.filter((object) => selectedIds.has(object.id));
  if (originals.length === 0) return state;

  for (const object of originals) {
    const id = createObjectId(document, object.text.trim() || objectTypeLabel(object.type));
    oldIdToNewId.set(object.id, id);
    document = {
      ...document,
      objects: [
        ...document.objects,
        {
          ...object,
          id,
          geometry: {
            ...object.geometry,
            x: object.geometry.x + 24,
            y: object.geometry.y + 24,
          },
        },
      ],
    };
  }

  const newObjects = originals.map((object) => {
    const id = oldIdToNewId.get(object.id)!;
    return {
      ...withoutDetail(object),
      id,
      parentId: oldIdToNewId.get(object.parentId ?? "") ?? object.parentId ?? null,
      geometry: {
        ...object.geometry,
        x: object.geometry.x + 24,
        y: object.geometry.y + 24,
      },
    };
  });

  // Objects and connectors share one id space; `document` holds the new objects too.
  const connectionIds = new Set([...document.objects, ...document.connections].map((entry) => entry.id));
  const newConnections: InteractiveCanvasConnection[] = [];
  for (const connection of state.document.connections) {
    if (!selectedIds.has(connection.from.objectId) || !selectedIds.has(connection.to.objectId)) {
      continue;
    }
    const id = nextId("connection", connectionIds);
    connectionIds.add(id);
    newConnections.push({
      ...connection,
      id,
      from: {
        ...connection.from,
        objectId: oldIdToNewId.get(connection.from.objectId) ?? connection.from.objectId,
      },
      to: {
        ...connection.to,
        objectId: oldIdToNewId.get(connection.to.objectId) ?? connection.to.objectId,
      },
      // W4 — explicit waypoints are absolute world coords: ride the same
      // +24/+24 offset the duplicated objects get so cloned fans stay intact.
      waypoints: connection.waypoints?.map(([x, y]) => [x + 24, y + 24] as [number, number]),
    });
  }

  const newObjectIds = newObjects.map((object) => object.id);
  const newConnectionIds = newConnections.map((connection) => connection.id);
  document = {
    ...state.document,
    objects: [...state.document.objects, ...newObjects],
    connections: [...state.document.connections, ...newConnections],
  };
  return withHistory(
    {
      ...state,
      selection: { kind: "objects", objectIds: newObjectIds },
    },
    document,
    {
      source: "human",
      summary: "Duplicated selection",
      changedObjectIds: newObjectIds,
      changedConnectionIds: newConnectionIds,
      changedAnnotationIds: [],
    },
  );
}

export function handleAddObjects(
  state: InteractiveCanvasState,
  action: Extract<CanvasAction, { type: "canvas.addObjects" }>,
): InteractiveCanvasState {
  if (action.objects.length === 0) return state;

  let objectDocument = state.document;
  const oldIdToNewId = new Map<string, string>();
  const newObjects: InteractiveCanvasObject[] = [];

  for (const object of action.objects) {
    const collides = [...objectDocument.objects, ...objectDocument.connections]
      .some((candidate) => candidate.id === object.id);
    const id = collides
      ? createObjectId(objectDocument, object.text.trim() || objectTypeLabel(object.type))
      : object.id;
    oldIdToNewId.set(object.id, id);
    const newObject = withoutDetail({ ...object, id });
    newObjects.push(newObject);
    objectDocument = { ...objectDocument, objects: [...objectDocument.objects, newObject] };
  }

  const remappedObjects = newObjects.map((object) => ({
    ...object,
    parentId: oldIdToNewId.get(object.parentId ?? "") ?? object.parentId ?? null,
  }));

  const connectionIds = new Set(
    [...objectDocument.objects, ...objectDocument.connections].map((entry) => entry.id),
  );
  const newConnections: InteractiveCanvasConnection[] = [];
  for (const connection of action.connections ?? []) {
    const id = connectionIds.has(connection.id)
      ? nextId("connection", connectionIds)
      : connection.id;
    connectionIds.add(id);
    newConnections.push({
      ...connection,
      id,
      from: {
        ...connection.from,
        objectId: oldIdToNewId.get(connection.from.objectId) ?? connection.from.objectId,
      },
      to: {
        ...connection.to,
        objectId: oldIdToNewId.get(connection.to.objectId) ?? connection.to.objectId,
      },
    });
  }

  const newObjectIds = remappedObjects.map((object) => object.id);
  const newConnectionIds = newConnections.map((connection) => connection.id);
  const document = {
    ...state.document,
    objects: [...state.document.objects, ...remappedObjects],
    connections: [...state.document.connections, ...newConnections],
  };

  return withHistory(
    action.select !== false
      ? {
          ...state,
          selection: { kind: "objects", objectIds: newObjectIds },
        }
      : state,
    document,
    {
      source: "human",
      summary: "Pasted",
      changedObjectIds: newObjectIds,
      changedConnectionIds: newConnectionIds,
      changedAnnotationIds: [],
    },
  );
}

export function handleUpdateObject(
  state: InteractiveCanvasState,
  action: Extract<CanvasAction, { type: "canvas.updateObject" }>,
): InteractiveCanvasState {
  const document = {
    ...state.document,
    objects: state.document.objects.map((object) =>
      object.id === action.objectId ? mergeObjectPatch(object, action.patch) : object,
    ),
  };
  // D17 — a color patch IS a pick: remember it in the patched object's
  // per-kind memory bucket so the next created object of that kind takes it.
  const patchedObject = state.document.objects.find((object) => object.id === action.objectId);
  const nextState =
    typeof action.patch.color === "string" && patchedObject
      ? {
          ...state,
          lastPickedColor: {
            ...state.lastPickedColor,
            [colorKindForType(patchedObject.type)]: action.patch.color,
          },
        }
      : state;
  return withHistory(nextState, document, {
    source: "human",
    summary: "Updated object",
    changedObjectIds: [action.objectId],
    changedConnectionIds: [],
    changedAnnotationIds: [],
  });
}

export function handleSetObjectType(
  state: InteractiveCanvasState,
  action: Extract<CanvasAction, { type: "canvas.setObjectType" }>,
): InteractiveCanvasState {
  const existing = state.document.objects.find((object) => object.id === action.objectId);
  if (!existing || existing.type === action.objectType) return state;
  // Shape-swap (selection-toolbar "shape-swap" action, W3): preserves
  // geometry/text/color/parentId — only `type` + the derived `style.shape`
  // change (a color pick is a direction, D12: the new kind's role table
  // decides how the carried-over pick renders). The unified `text` field
  // carries over unchanged, and so does `detail` (dropped only when the new
  // kind is a sticky — withNormalizedDetail).
  const document = {
    ...state.document,
    objects: state.document.objects.map((object) =>
      object.id === action.objectId
        ? withNormalizedDetail({
            ...object,
            type: action.objectType,
            style: { ...object.style, shape: shapeForType(action.objectType) },
          })
        : object,
    ),
  };
  return withHistory(state, document, {
    source: "human",
    summary: `Changed shape to ${objectTypeLabel(action.objectType)}`,
    changedObjectIds: [action.objectId],
    changedConnectionIds: [],
    changedAnnotationIds: [],
  });
}

export function handleDeleteSelection(
  state: InteractiveCanvasState,
): InteractiveCanvasState {
  if (state.selection.kind === "connection") {
    const connectionId = state.selection.connectionId;
    if (!state.document.connections.some((connection) => connection.id === connectionId)) {
      return state;
    }
    const document = removeConnection(state.document, connectionId);
    return withHistory(
      { ...state, selection: { kind: "none" } },
      document,
      {
        source: "human",
        summary: "Deleted connector",
        changedObjectIds: [],
        changedConnectionIds: [connectionId],
        changedAnnotationIds: removedAnnotationIds(state.document, document),
      },
    );
  }
  const ids = selectedObjectIds(state.selection);
  if (ids.length === 0) return state;
  const idSet = new Set(ids);
  // W6 — deleting a section deletes its recorded members too: fold in the
  // transitive parentId-descendants of every selected section, so the
  // existing connection/annotation cascades below cover them as well.
  for (const id of ids) {
    const object = state.document.objects.find((candidate) => candidate.id === id);
    if (object?.type !== "section") continue;
    for (const descendantId of sectionDescendantIds(state.document, id)) {
      idSet.add(descendantId);
    }
  }
  const deletedIds = [...idSet];
  const removedConnectionIds = new Set(
    state.document.connections
      .filter(
        (connection) => idSet.has(connection.from.objectId) || idSet.has(connection.to.objectId),
      )
      .map((connection) => connection.id),
  );
  const changedAnnotationIds: string[] = [];
  const document = {
    ...state.document,
    objects: state.document.objects.filter((object) => !idSet.has(object.id)),
    connections: state.document.connections.filter(
      (connection) => !removedConnectionIds.has(connection.id),
    ),
    annotations: state.document.annotations?.filter((annotation) => {
      const target = annotation.target;
      const removed =
        (target.kind === "object" && idSet.has(target.objectId)) ||
        (target.kind === "connection" && removedConnectionIds.has(target.connectionId));
      if (removed) changedAnnotationIds.push(annotation.id);
      return !removed;
    }),
  };
  return withHistory({ ...state, selection: { kind: "none" } }, document, {
    source: "human",
    summary: "Deleted selection",
    changedObjectIds: deletedIds,
    changedConnectionIds: [...removedConnectionIds],
    changedAnnotationIds,
  });
}
