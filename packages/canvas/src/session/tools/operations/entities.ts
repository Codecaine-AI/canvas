/**
 * The entity-card gestures: `place_entity` and `edit_rows`.
 *
 * An entity card is a record: a name in the head and one row per field
 * (objects/entity/layout.ts). It is not a shape with a name, so it has its
 * own place gesture and its own edit gesture:
 *
 * - `place_entity` puts the card on the board with its rows in one call.
 * - `edit_rows` changes the card after that: it adds, changes, moves and
 *   removes rows, and it sets the collapsed pill, the stereotype label and the
 *   methods compartment.
 *
 * Three rules hold for both:
 *
 * 1. A ROW ID IS FIXED. A wire attaches to a row by its id
 *    (`CanvasConnectionEndpoint.rowId`), so a rename or a move keeps the id
 *    and every wire on the row stays on it. A row placed with no id takes its
 *    name as its id (`rowIdFromName`), so the model can name the row in the
 *    next `connect` without a read in between.
 *
 * 2. THE CARD SIZES ITSELF. The card's box is the size its rows give
 *    (`entityCardBounds`), the pill when it is collapsed, with its top-left
 *    corner held. Both gestures write that box with the rows, so the stored
 *    geometry is the drawn one. There is no size parameter, and `resize`
 *    refuses an entity card.
 *
 * 3. A REMOVED ROW TAKES ITS ROW ENDS WITH IT. A wire that was on a removed
 *    row keeps its two objects and loses the row: the end meets the card edge,
 *    and a note names each such wire. No wire is left on a row the card no
 *    longer has.
 */
import { Type, type Static } from "@mariozechner/pi-ai";

import { applyOperationToDraft } from "../../apply-ops";
import { entityCardBounds } from "../../../objects/entity/layout";
import type {
  CanvasEntityRow,
  InteractiveCanvasConnection,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../../state/schema";
import { draftPlacedObject } from "../../../state/schema/object-defaults";

import { snapPoint } from "../grid";
import {
  EntityRowAdd,
  EntityRowMove,
  EntityRowUpdate,
  Id,
  PlaceEntityParams,
  nullable,
  nullableBoolean,
  nullableString,
} from "../schemas";
import type { EntityRow } from "../schemas";
import type { OpContext, OpOutcome } from "./op-context";
import { defineOperationTool, type OperationTool } from "./operation-tool";

/** The id grammar of a row: the board's own (session/tools/schemas.ts ID_PATTERN). */
const ROW_ID_MAX = 60;

/**
 * The id of a row placed with none: its name, with each run of characters an
 * id cannot hold turned into one `_`, so `run id` is `run_id`. A name with no
 * usable character is `row`. A taken id gets `-2`, `-3` and so on.
 */
function rowIdFromName(name: string, taken: ReadonlySet<string>): string {
  const slug = name
    .trim()
    .replace(/[^A-Za-z0-9_.:-]+/g, "_")
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/_+$/, "")
    .slice(0, ROW_ID_MAX) || "row";
  let id = slug;
  for (let suffix = 2; taken.has(id); suffix += 1) id = `${slug}-${suffix}`;
  return id;
}

/** A row as the document stores it: no empty type, no false flag. */
function storedRow(id: string, input: Omit<EntityRow, "id">): CanvasEntityRow {
  return {
    id,
    name: input.name,
    ...(input.type !== undefined && input.type.trim() !== "" ? { type: input.type } : {}),
    ...(input.key !== undefined ? { key: input.key } : {}),
    ...(input.optional ? { optional: true } : {}),
  };
}

/** The ids two or more of `rows` name, each once. */
function repeatedIds(rows: ReadonlyArray<{ id?: string | undefined }>): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of rows) {
    if (id === undefined) continue;
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  return [...repeated];
}

/**
 * Rows for a new list: each input row with its id, or the id its name gives.
 * The named ids are taken first, so a generated id never lands on one a later
 * row names.
 */
function rowsFromInput(inputs: readonly EntityRow[], existing: ReadonlySet<string> = new Set()): CanvasEntityRow[] {
  const taken = new Set(existing);
  for (const input of inputs) if (input.id !== undefined) taken.add(input.id);
  return inputs.map((input) => {
    const id = input.id ?? rowIdFromName(input.name, taken);
    taken.add(id);
    return storedRow(id, input);
  });
}

/** The card as a row count reads: `3 rows`, `1 row`. */
function rowCount(count: number): string {
  return `${count} ${count === 1 ? "row" : "rows"}`;
}

/** The applied box, as the summary reports it: `x,y W×H`. */
function placement(geometry: { x: number; y: number; width: number; height: number }): string {
  return `${geometry.x},${geometry.y} ${geometry.width}×${geometry.height}`;
}

export const placeEntity: OperationTool<typeof PlaceEntityParams.properties> = defineOperationTool({
  name: "place_entity",
  description:
    "Place an entity card: a record drawn as its name and one row for each field, for a data model or a type. "
    + "The card takes the size its rows need, and it draws in its own dark code-panel colors on every board, so the "
    + "call carries no size and no color. Give each row a name, and its type, key badge (PK, FK) and optional mark "
    + "when it has one. A row with no id takes its name as its id; connect attaches a wire to a row by that id. "
    + "collapsed draws the card as one pill with its name and row count. Change the rows afterward with edit_rows, "
    + "and the name with update_text.",
  fields: PlaceEntityParams.properties,
  validate: (ctx, p) => {
    const repeated = repeatedIds(p.rows);
    return [
      ...ctx.requireFreeId(p.id),
      ...(repeated.length > 0
        ? [`rows repeat the id ${repeated.map((id) => `"${id}"`).join(", ")} — each row id appears once in a card.`]
        : []),
    ];
  },
  apply: (ctx, p) => {
    const [x, y] = snapPoint(p.at);
    const rows = rowsFromInput(p.rows);
    const stereotype = p.stereotype?.trim();
    const stateShapeRef = p.stateShapeRef?.trim();
    const card: InteractiveCanvasObject = {
      ...draftPlacedObject("entity", { x, y, width: 0, height: 0 }, { id: p.id, text: p.text }),
      rows,
      ...(stereotype ? { stereotype } : {}),
      ...(p.methods !== undefined && p.methods.length > 0 ? { methods: [...p.methods] } : {}),
      ...(p.collapsed ? { collapsed: true } : {}),
      ...(stateShapeRef ? { stateShapeRef } : {}),
    };
    // The card lands at the size its rows give (rule 2).
    const geometry = entityCardBounds(card);
    return ctx.applyLowered(
      { type: "addObject", object: { ...card, geometry } },
      `place_entity ${p.id} ${placement(geometry)} ${JSON.stringify(p.text)} · ${rowCount(rows.length)}`
      + (p.collapsed ? " · collapsed" : ""),
    );
  },
});

// ---------------------------------------------------------------------------
// edit_rows
// ---------------------------------------------------------------------------

const EditRowsFields = {
  id: Id,
  remove: nullable(
    Type.Array(Type.String({ description: "The id of a row the card has." }), { minItems: 1 }),
    "Row ids to remove. A wire on a removed row keeps its objects and meets the card edge.",
  ),
  update: nullable(
    Type.Array(EntityRowUpdate, { minItems: 1 }),
    "Rows to rename or change in place. Each keeps its id, so its wires stay on it.",
  ),
  add: nullable(
    Type.Array(EntityRowAdd, { minItems: 1 }),
    "Rows to add. Each goes in front of the row before names, or at the end.",
  ),
  move: nullable(
    Type.Array(EntityRowMove, { minItems: 1 }),
    "Rows to move. Each goes in front of the row before names, or to the end.",
  ),
  collapsed: nullableBoolean(
    "true draws the card as one pill with its name and row count; false draws every row. Omit it, or send null, to keep the state.",
  ),
  stereotype: nullableString(
    "The small label over the name, such as table. An empty string removes it. Omit it, or send null, to keep it.",
  ),
  methods: nullable(
    Type.Array(Type.String()),
    "The methods compartment, one line each, replaced whole. An empty list removes it.",
  ),
};

type EditRowsParams = Static<ReturnType<typeof Type.Object<typeof EditRowsFields>>>;

/** The row edits of one call, folded over the card's rows in the tool's order. */
interface RowEdit {
  readonly rows: CanvasEntityRow[];
  readonly errors: string[];
  /** The ids of the rows the call removed. */
  readonly removed: ReadonlySet<string>;
  readonly counts: { added: number; changed: number; moved: number; removed: number };
}

function rowList(rows: readonly CanvasEntityRow[]): string {
  return rows.length === 0 ? "the card has no rows" : `its rows are ${rows.map((row) => row.id).join(", ")}`;
}

/**
 * Fold the row modes over `current`, in the tool's fixed order: remove,
 * update, add, move. Each mode sees the rows the modes before it left, so a
 * call can remove a row and add one with its id, or add a row and move it.
 * An edit that names a row the card does not have at that point is an error,
 * and so is an added id the card already has.
 */
function editedRows(current: readonly CanvasEntityRow[], p: EditRowsParams): RowEdit {
  const errors: string[] = [];
  const removed = new Set<string>();
  const counts = { added: 0, changed: 0, moved: 0, removed: 0 };
  let rows = current.map((row) => ({ ...row }));
  const has = (id: string) => rows.some((row) => row.id === id);
  const missing = (field: string, id: string) =>
    errors.push(`${field} "${id}" is not a row of this card — ${rowList(rows)}.`);

  for (const id of p.remove ?? []) {
    if (!has(id)) {
      missing("remove", id);
      continue;
    }
    rows = rows.filter((row) => row.id !== id);
    removed.add(id);
    counts.removed += 1;
  }

  for (const change of p.update ?? []) {
    const index = rows.findIndex((row) => row.id === change.row);
    if (index < 0) {
      missing("update.row", change.row);
      continue;
    }
    const before = rows[index]!;
    const type = change.type === undefined ? before.type : change.type.trim() === "" ? undefined : change.type;
    const key = change.key === undefined ? before.key : change.key === "none" ? undefined : change.key;
    const optional = change.optional === undefined ? before.optional : change.optional || undefined;
    const after: CanvasEntityRow = {
      id: before.id,
      name: change.name ?? before.name,
      ...(type !== undefined ? { type } : {}),
      ...(key !== undefined ? { key } : {}),
      ...(optional ? { optional: true } : {}),
    };
    if (JSON.stringify(after) !== JSON.stringify(before)) counts.changed += 1;
    rows[index] = after;
  }

  const adds = p.add ?? [];
  const errorsBeforeAdd = errors.length;
  const repeated = repeatedIds(adds);
  if (repeated.length > 0) {
    errors.push(`add repeats the id ${repeated.map((id) => `"${id}"`).join(", ")} — each row id appears once in a card.`);
  }
  const taken = new Set(rows.map((row) => row.id));
  for (const add of adds) {
    if (add.id !== undefined && taken.has(add.id)) {
      errors.push(
        `add.id "${add.id}" is already a row of this card — change that row with update, or pick another id.`,
      );
    }
  }
  if (errors.length === errorsBeforeAdd) {
    const stored = rowsFromInput(adds, taken);
    adds.forEach((add, index) => {
      const row = stored[index]!;
      if (add.before === undefined) {
        rows.push(row);
      } else {
        const at = rows.findIndex((candidate) => candidate.id === add.before);
        if (at < 0) {
          missing("add.before", add.before);
          return;
        }
        rows.splice(at, 0, row);
      }
      counts.added += 1;
    });
  }

  for (const move of p.move ?? []) {
    const from = rows.findIndex((row) => row.id === move.row);
    if (from < 0) {
      missing("move.row", move.row);
      continue;
    }
    if (move.before === move.row) {
      errors.push(`move.before "${move.before}" is the row itself — name the row it goes in front of.`);
      continue;
    }
    if (move.before !== undefined && !has(move.before)) {
      missing("move.before", move.before);
      continue;
    }
    const [row] = rows.splice(from, 1);
    const to = move.before === undefined ? rows.length : rows.findIndex((candidate) => candidate.id === move.before);
    rows.splice(to, 0, row!);
    if (to !== from) counts.moved += 1;
  }

  return { rows, errors, removed, counts };
}

/** The entity card `id` names, or the refusal that redirects another kind. */
function entityTarget(ctx: OpContext, id: string): InteractiveCanvasObject | string {
  const target = ctx.draft.objects.find((object) => object.id === id);
  if (!target) {
    return ctx.draft.connections.some((connection) => connection.id === id)
      ? `id "${id}" is an edge — a row end is repointed with change_connection, and a cardinality mark is set with style_edge.`
      : `id "${id}" is not on the board.`;
  }
  if (target.type !== "entity") {
    return `id "${id}" is a ${target.type}, not an entity card — edit_rows changes the rows of a card that place_entity made; `
      + "update_text writes the words on every other kind.";
  }
  return target;
}

/** `endpoint` with its row attachment dropped: the end then meets the card edge. */
function withoutRow(endpoint: InteractiveCanvasConnection["from"]): InteractiveCanvasConnection["from"] {
  const { rowId: _row, ...plain } = endpoint;
  return plain;
}

/** The wires with an end on a removed row of `cardId`, each with the ends it takes after the removal. */
function wiresOffRemovedRows(
  document: InteractiveCanvasDocument,
  cardId: string,
  removed: ReadonlySet<string>,
): Array<{ id: string; patch: Partial<Pick<InteractiveCanvasConnection, "from" | "to">> }> {
  const onRemovedRow = (endpoint: InteractiveCanvasConnection["from"]) =>
    endpoint.objectId === cardId && endpoint.rowId !== undefined && removed.has(endpoint.rowId);
  return document.connections.flatMap((connection) => {
    const patch = {
      ...(onRemovedRow(connection.from) ? { from: withoutRow(connection.from) } : {}),
      ...(onRemovedRow(connection.to) ? { to: withoutRow(connection.to) } : {}),
    };
    return Object.keys(patch).length > 0 ? [{ id: connection.id, patch }] : [];
  });
}

export const editRows: OperationTool<typeof EditRowsFields> = defineOperationTool({
  name: "edit_rows",
  description:
    "Change an entity card: remove, update, add and move its field rows, and set its collapsed pill, its stereotype "
    + "label and its methods. One call can carry several of these; they apply in the order remove, update, add, "
    + "move, and a null field counts as absent. A row is named by its id, which stays fixed when the row is renamed "
    + "or moved, so the wires on it stay on it. A wire on a removed row keeps its two objects and meets the card "
    + "edge. The card takes the size its rows need, with its top-left corner held. A collapsed card keeps its rows "
    + "and its row wires; the wires meet the card edge until it is expanded. The card's name is update_text.",
  fields: EditRowsFields,
  validate: (ctx, p) => {
    const target = entityTarget(ctx, p.id);
    if (typeof target === "string") return [target];
    const locked = ctx.requireUnlocked(p.id);
    if (locked.length > 0) return locked;
    const asked = p.remove != null || p.update != null || p.add != null || p.move != null
      || p.collapsed != null || p.stereotype != null || p.methods != null;
    if (!asked) {
      return ["edit_rows needs a change — send remove, update, add, move, collapsed, stereotype or methods."];
    }
    return editedRows(target.rows ?? [], p).errors;
  },
  apply: (ctx, p) => {
    const card = ctx.draft.objects.find((object) => object.id === p.id)!;
    const edit = editedRows(card.rows ?? [], p);

    const patch: Partial<Pick<InteractiveCanvasObject, "rows" | "collapsed" | "stereotype" | "methods">> = {};
    if (JSON.stringify(edit.rows) !== JSON.stringify(card.rows ?? [])) patch.rows = edit.rows;
    // An own `undefined` is how the applier clears a field.
    if (p.collapsed != null && p.collapsed !== Boolean(card.collapsed)) patch.collapsed = p.collapsed || undefined;
    if (p.stereotype != null) {
      const stereotype = p.stereotype.trim() || undefined;
      if (stereotype !== card.stereotype) patch.stereotype = stereotype;
    }
    if (p.methods != null) {
      const methods = p.methods.length > 0 ? [...p.methods] : undefined;
      if (JSON.stringify(methods ?? []) !== JSON.stringify(card.methods ?? [])) patch.methods = methods;
    }
    if (Object.keys(patch).length === 0) {
      return { status: "noop", note: "the card already matches this, so nothing changed." };
    }

    // The card's box follows its rows (rule 2). The top-left corner is held.
    const next: InteractiveCanvasObject = { ...card, ...patch };
    const bounds = entityCardBounds(next);
    const resized = bounds.width !== card.geometry.width || bounds.height !== card.geometry.height;

    const { counts } = edit;
    const parts = [
      ...(counts.removed > 0 ? [`−${counts.removed}`] : []),
      ...(counts.changed > 0 ? [`~${counts.changed}`] : []),
      ...(counts.added > 0 ? [`+${counts.added}`] : []),
      ...(counts.moved > 0 ? [`moved ${counts.moved}`] : []),
      ...("collapsed" in patch ? [patch.collapsed ? "collapsed" : "expanded"] : []),
      ...("stereotype" in patch ? ["stereotype"] : []),
      ...("methods" in patch ? ["methods"] : []),
    ];
    const summary = `edit_rows ${p.id} · ${parts.join(" · ")} · ${rowCount(edit.rows.length)}`;

    // A wire on a removed row moves to the card edge in the same edit (rule 3).
    const offRow = wiresOffRemovedRows(ctx.draft, p.id, edit.removed);
    const notes = [
      ...offRow.map(({ id }) =>
        `${id} was on a removed row: it now meets the card edge of ${p.id} — repoint it to a row with change_connection`),
      ...(next.collapsed && (counts.added > 0 || counts.changed > 0 || counts.moved > 0)
        ? [`${p.id} is collapsed: the rows are stored and show when it is expanded`]
        : []),
    ];

    const outcome: OpOutcome = ctx.applyLowered(
      { type: "updateObject", objectId: p.id, patch: { ...patch, ...(resized ? { geometry: bounds } : {}) } },
      summary,
      notes,
    );
    if (outcome.status !== "applied") return outcome;
    const draft = offRow.reduce(
      (document, { id, patch: ends }) =>
        applyOperationToDraft(document, { type: "updateConnection", connectionId: id, patch: ends }).document,
      outcome.draft,
    );
    return { ...outcome, draft };
  },
});
