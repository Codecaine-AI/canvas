import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { CanvasAction } from "../../../../../state/actions";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../../../../state/schema";
import { CanvasObjectSchema, CanvasPointSchema } from "../../../../../state/schema/schemas";
import { CanvasContextMenu, CanvasContextMenuEvents } from "../CanvasContextMenu";
import {
  canvasContextMenuOutcome,
  canvasContextMenuView,
  openCanvasContextMenu,
  openObjectContextMenu,
  type CanvasContextMenuState,
  type ContextMenuEffect,
} from "../context-menu-model";
import { mountComponent, mountOptions, settle, unmountAll } from "../../selection-toolbar/__tests__/mount-component";

const processObject: InteractiveCanvasObject = {
  id: "process-a",
  type: "process",
  text: "Process A",
  geometry: { x: 0, y: 0, width: 120, height: 80 },
};

const stickyObject: InteractiveCanvasObject = {
  id: "sticky-a",
  type: "sticky",
  text: "Sticky A",
  geometry: { x: 0, y: 0, width: 160, height: 160 },
};

const sectionObject: InteractiveCanvasObject = {
  id: "section-a",
  type: "section",
  text: "Section A",
  geometry: { x: 0, y: 0, width: 320, height: 220 },
};

const lockedSectionObject: InteractiveCanvasObject = {
  ...sectionObject,
  locked: "all",
};

function makeDocument(object: InteractiveCanvasObject): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "context-menu-actions",
    mode: "diagram",
    objects: [object],
    connections: [],
  };
}

const MenuStateSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("canvas"), x: Schema.Number, y: Schema.Number, canvasPoint: CanvasPointSchema }),
  Schema.Struct({
    kind: Schema.Literal("object"),
    x: Schema.Number,
    y: Schema.Number,
    objectId: Schema.String,
    canvasPoint: CanvasPointSchema,
  }),
]);

const HarnessMessage = UiSchema.TaggedEnum({
  RightClickedObject: { x: Schema.Number, y: Schema.Number },
  RightClickedCanvas: { x: Schema.Number, y: Schema.Number },
  ReceivedMenuEvent: { event: CanvasContextMenuEvents },
});

/** What the editor would do: the actions it dispatches and the effects it runs. */
const HarnessEvents = UiSchema.TaggedEnum({
  Dispatched: { action: Schema.Unknown },
  Ran: { effect: Schema.Unknown },
});
type HarnessEvents = typeof HarnessEvents.Type;

/**
 * The editor's part of the menu, reduced: a stage at the page origin (client
 * point = world point), the open menu in the Model, the model functions for
 * opening and for each menu event, and the CanvasContextMenu itself.
 */
const ContextMenuHarness = Html.component({
  name: "ContextMenuHarness",
  props: Schema.Struct({ object: CanvasObjectSchema }),
  model: Schema.Struct({ menu: Schema.NullOr(MenuStateSchema) }),
  message: HarnessMessage,
  events: HarnessEvents,
}).make({
  init: () => ({ menu: null }),
  update: {
    RightClickedObject: ($, { x, y }) => {
      const opening = openObjectContextMenu(makeDocument($.props.object), $.props.object, {
        clientX: x,
        clientY: y,
        canvasPoint: { x, y },
      });
      return opening.actions.reduce(
        (step, action) => step.emit(HarnessEvents.Dispatched({ action })),
        $.evolve({ menu: opening.menu }),
      );
    },
    RightClickedCanvas: ($, { x, y }) => {
      const opening = openCanvasContextMenu({ clientX: x, clientY: y, canvasPoint: { x, y } });
      return opening.actions.reduce(
        (step, action) => step.emit(HarnessEvents.Dispatched({ action })),
        $.evolve({ menu: opening.menu }),
      );
    },
    ReceivedMenuEvent: ($, { event }) => {
      const outcome = canvasContextMenuOutcome(makeDocument($.props.object), $.model.menu, event, { clipboard: null });
      const closed = $.evolve({ menu: outcome.close ? null : $.model.menu });
      const dispatched = outcome.actions.reduce((step, action) => step.emit(HarnessEvents.Dispatched({ action })), closed);
      return outcome.effect ? dispatched.emit(HarnessEvents.Ran({ effect: outcome.effect })) : dispatched;
    },
  },
  view: (h, model) => {
    const menu = model.menu;
    const view = menu ? canvasContextMenuView(makeDocument(h.props.object), menu, false) : null;
    return h.div.attr("data-canvas-stage", "true").children(
      h.button
        .attr("type", "button")
        .on("contextmenu", ({ x, y }) => HarnessMessage.RightClickedObject({ x, y }), { preventDefault: true })
        .children("Open object menu"),
      h.button
        .attr("type", "button")
        .on("contextmenu", ({ x, y }) => HarnessMessage.RightClickedCanvas({ x, y }), { preventDefault: true })
        .children("Open canvas menu"),
      view &&
        CanvasContextMenu(h, {
          key: view.key,
          props: view.props,
          onEmit: (event) => HarnessMessage.ReceivedMenuEvent({ event }),
        }),
    );
  },
});

const mountHarness = (object: InteractiveCanvasObject) =>
  mountComponent<{ object: InteractiveCanvasObject }, HarnessEvents>((node, events) =>
    BrowserHost.mountEffect(ContextMenuHarness, { object }, node, mountOptions(events)),
  );

const dispatchedActions = (events: readonly HarnessEvents[]): CanvasAction[] =>
  events.flatMap((event) => (event._tag === "Dispatched" ? [event.action as CanvasAction] : []));

const ranEffects = (events: readonly HarnessEvents[]): ContextMenuEffect[] =>
  events.flatMap((event) => (event._tag === "Ran" ? [event.effect as ContextMenuEffect] : []));

async function openObjectMenu(object: InteractiveCanvasObject) {
  const harness = await mountHarness(object);
  fireEvent.contextMenu(screen.getByRole("button", { name: "Open object menu" }), { clientX: 24, clientY: 24 });
  await settle();
  return harness;
}

async function click(name: string) {
  fireEvent.click(screen.getByRole("menuitem", { name }));
  await settle();
}

afterEach(unmountAll);

describe("CanvasContextMenu annotation authoring", () => {
  it("swaps to an autofocused input and creates an agent-request annotation on Enter", async () => {
    const { events } = await openObjectMenu(processObject);

    await click("Note to AI…");
    const input = screen.getByRole("textbox", { name: "Note to AI" });
    expect(document.activeElement).toBe(input);
    fireEvent.input(input, { target: { value: "  Clarify this step  " } });
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();

    expect(dispatchedActions(events).at(-1)).toEqual({
      type: "canvas.addAnnotation",
      target: { kind: "object", objectId: "process-a" },
      body: "Clarify this step",
      intent: "agent-request",
    });
    expect(screen.queryByRole("menu", { name: "Canvas context menu" })).toBeNull();
  });

  it("cancels the inline note with Escape and leaves the object menu open", async () => {
    const { events } = await openObjectMenu(processObject);

    await click("Note to AI…");
    const input = screen.getByRole("textbox", { name: "Note to AI" });
    fireEvent.input(input, { target: { value: "Do not save" } });
    await settle();
    const escape = fireEvent.keyDown(input, { key: "Escape" });
    await settle();

    // The key's default is cancelled, so the editor's Escape hotkey skips it.
    expect(escape).toBe(false);
    expect(screen.getByRole("menuitem", { name: "Note to AI…" })).toBeTruthy();
    expect(dispatchedActions(events).some((action) => action.type === "canvas.addAnnotation")).toBe(false);
  });
});

describe("CanvasContextMenu lock gating", () => {
  it("offers both lock modes on an unlocked section", async () => {
    const { events } = await openObjectMenu(sectionObject);

    expect(screen.getByRole("menuitem", { name: "Lock all" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Lock background only" })).toBeTruthy();

    await click("Lock background only");
    expect(dispatchedActions(events).at(-1)).toEqual({
      type: "canvas.updateObject",
      objectId: "section-a",
      patch: { locked: "background" },
    });
  });

  it("offers Unlock on a locked section", async () => {
    const { events } = await openObjectMenu(lockedSectionObject);

    expect(screen.queryByRole("menuitem", { name: "Lock all" })).toBeNull();
    await click("Unlock");
    expect(dispatchedActions(events).at(-1)).toEqual({
      type: "canvas.updateObject",
      objectId: "section-a",
      patch: { locked: undefined },
    });
  });

  // Lock protects a region of the board, so it is section-only (schema
  // objects.ts declares `locked` that way; the selection toolbar agrees).
  for (const object of [stickyObject, processObject]) {
    it(`omits every lock entry on a ${object.type}`, async () => {
      await openObjectMenu(object);

      // The menu is open on the non-section target…
      expect(screen.getByRole("menuitem", { name: "Copy" })).toBeTruthy();
      // …but carries no lock affordance.
      expect(screen.queryByRole("menuitem", { name: "Lock all" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Lock background only" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Unlock" })).toBeNull();
    });
  }

  it("no-ops a lock request when the target is not a section", () => {
    const document = makeDocument(processObject);
    const menu: CanvasContextMenuState = {
      kind: "object",
      x: 24,
      y: 24,
      objectId: "process-a",
      canvasPoint: { x: 24, y: 24 },
    };
    for (const mode of ["all", "background", undefined] as const) {
      // The defensive gate returns before closing the menu, so it stays open.
      expect(
        canvasContextMenuOutcome(document, menu, CanvasContextMenuEvents.RequestedLock({ mode }), { clipboard: null }),
      ).toEqual({ actions: [], close: false });
    }
  });
});

describe("CanvasContextMenu section export", () => {
  it("offers the board's SVG and PNG formats and exports the section crop", async () => {
    const { events } = await openObjectMenu(sectionObject);

    await click("Export section…");
    expect(screen.getByRole("menuitem", { name: "Export as SVG" })).toBeTruthy();
    await click("Export as PNG");

    expect(ranEffects(events)).toEqual([{ _tag: "ExportSection", sectionId: "section-a", format: "png" }]);
    expect(screen.queryByRole("menu", { name: "Canvas context menu" })).toBeNull();
  });
});

describe("CanvasContextMenu board export", () => {
  it("offers the former top-bar SVG and PNG formats from the empty canvas menu", async () => {
    const { events } = await mountHarness(processObject);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Open canvas menu" }), { clientX: 24, clientY: 24 });
    await settle();

    await click("Export board…");
    expect(screen.getByRole("menuitem", { name: "Export as SVG" })).toBeTruthy();
    await click("Export as PNG");

    expect(ranEffects(events)).toEqual([{ _tag: "ExportBoard", format: "png" }]);
    expect(screen.queryByRole("menu", { name: "Canvas context menu" })).toBeNull();
  });
});

describe("CanvasContextMenu Add sticky", () => {
  it("adds a card note as tall as its empty text (default schematic theme), unsnapped", async () => {
    const { events } = await mountHarness(processObject);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Open canvas menu" }), { clientX: 200, clientY: 200 });
    await settle();

    await click("Add sticky");

    const action = dispatchedActions(events).at(-1);
    expect(action).toMatchObject({ type: "canvas.addObject", objectType: "sticky", snap: false });
    // 14px padding + one 24px row + 14px padding = 52, on the 20 grid: 60.
    expect(action?.type === "canvas.addObject" ? action.geometry?.height : undefined).toBe(60);
  });
});
