import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { mountStage, mountView, settle, StageHarness, unmountViews, type StageTestArgs } from "./canvas-stage-test-utils";
import { ConnectorDragPreview } from "../../connectors/ConnectorDragPreview";
import { routeConnection } from "../../connectors/routing";
import { mountFigjamStage } from "../../theme/__tests__/figjam";
import { resolveCanvasStyle } from "../../theme/canvas-style-context";
import type { InteractiveCanvasDocument } from "../../state/schema";

afterEach(unmountViews);

async function render(args: StageTestArgs): Promise<HTMLElement> {
  return (await mountStage(args)).container;
}

function makeDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "connector-render-doc",
    mode: "diagram",
    objects: [
      {
        id: "process-a",
        type: "process",
        text: "Process A",
        geometry: { x: 0, y: 0, width: 160, height: 96 },
      },
      {
        id: "process-b",
        type: "process",
        text: "Process B",
        geometry: { x: 400, y: 0, width: 160, height: 96 },
      },
    ],
    connections: [
      {
        id: "connection-a",
        from: { objectId: "process-a", anchor: "right" },
        to: { objectId: "process-b", anchor: "left" },
        label: "handles",
        style: "solid",
        arrow: "forward",
      },
    ],
  };
}

function bendPreviewDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "connector-drag-preview-doc",
    mode: "diagram",
    objects: [
      { id: "process-a", type: "process", text: "A", geometry: { x: 0, y: 230, width: 100, height: 60 } },
      { id: "process-b", type: "process", text: "B", geometry: { x: 240, y: 234, width: 100, height: 60 } },
    ],
    connections: [
      {
        id: "connection-a",
        from: { objectId: "process-a" },
        to: { objectId: "process-b" },
        style: "solid",
        arrow: "forward",
      },
    ],
  };
}

const viewport = { x: 0, y: 0, zoom: 1 };

function rectCenter(rect: Element): { x: number; y: number } {
  return {
    x: Number(rect.getAttribute("x")) + Number(rect.getAttribute("width")) / 2,
    y: Number(rect.getAttribute("y")) + Number(rect.getAttribute("height")) / 2,
  };
}

const pointer = { pointer: true } as const;

/** ConnectorDragPreview (a view function) inside a tiny root component. */
function mountDragPreview(args: Omit<Parameters<typeof ConnectorDragPreview>[1], "style" | "markerScope">) {
  const DragPreviewProbe = Html.component({ name: "DragPreviewProbe", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div.children(...(ConnectorDragPreview(h, { ...args, style: resolveCanvasStyle(), markerScope: "probe" }) ?? [])),
  });
  return mountView(DragPreviewProbe, {});
}

describe("CanvasStage: connector rendering (3.1.2 / 3.3.1)", () => {
  it("scopes arrowhead markers per stage so two stages of one document each resolve their own", async () => {
    // An inline embed (hidden) plus its fullscreen viewer mount two stages for
    // the same document. url(#id) resolves to the first id in the page, so a
    // shared id would point the visible stage at the hidden stage's marker.
    const args: StageTestArgs = { document: makeDocument(), viewport };
    const TwoStages = Html.component({ name: "TwoStages", model: Schema.Null, message: Schema.Never }).make({
      init: () => null,
      update: {},
      view: (h) =>
        h.div.children(
          StageHarness(h, { key: "inline", props: { args } }),
          StageHarness(h, { key: "fullscreen", props: { args } }),
        ),
    });
    const { container } = await mountView(TwoStages, {});
    const stages = [...container.querySelectorAll("svg.interactive-canvas-layer:has(marker)")];
    expect(stages.length).toBe(2);
    const markerIds = [...container.querySelectorAll("marker")].map((marker) => marker.id);
    expect(new Set(markerIds).size).toBe(markerIds.length);
    for (const stage of stages) {
      const line = stage.querySelector("[data-canvas-connection-group] path[marker-end]")!;
      const id = /^url\(#(.+)\)$/.exec(line.getAttribute("marker-end")!)![1]!;
      expect(stage.querySelector(`marker[id="${id}"]`)).toBeTruthy();
    }
  });

  it("renders endpoint handles only when the connection is selected", async () => {
    const notSelected = await mountStage({ document: makeDocument(), viewport, selectedConnectionId: null });
    expect(notSelected.container.querySelector('[data-canvas-endpoint="from"]')).toBeNull();
    await notSelected.unmount();

    const container = await render({ document: makeDocument(), viewport, selectedConnectionId: "connection-a" });
    expect(container.querySelector('[data-canvas-endpoint="from"]')).toBeTruthy();
    expect(container.querySelector('[data-canvas-endpoint="to"]')).toBeTruthy();
  });

  it("renders one bend handle for a selected straight connector", async () => {
    const container = await render({ document: makeDocument(), viewport, selectedConnectionId: "connection-a" });
    const bendHandles = container.querySelectorAll(
      '[data-canvas-bend-segment][data-canvas-connection-id="connection-a"]',
    );

    expect(bendHandles.length).toBe(1);
    expect(bendHandles[0]?.getAttribute("data-canvas-bend-segment")).toBe("0");
  });

  it("offsets the bend handle from the label point for a labeled straight connector", async () => {
    const document = makeDocument();
    const container = await render({ document, viewport, selectedConnectionId: "connection-a" });
    const bendHandle = container.querySelector(
      '[data-canvas-bend-segment][data-canvas-connection-id="connection-a"]',
    );
    const routed = routeConnection(
      document.objects[0]!,
      document.objects[1]!,
      document.connections[0]!,
      document.objects,
    );
    const start = routed.points![0]!;
    const end = routed.points![1]!;
    const expected = {
      x: start.x + (end.x - start.x) * 0.25,
      y: start.y + (end.y - start.y) * 0.25,
    };

    expect(bendHandle).toBeTruthy();
    expect(rectCenter(bendHandle!)).toEqual(expected);
    expect(rectCenter(bendHandle!)).not.toEqual(routed.labelPoint);
  });

  it("keeps the bend handle at the midpoint for an unlabeled straight connector", async () => {
    const document = makeDocument();
    document.connections = [{ ...document.connections[0]!, label: "" }];

    const container = await render({ document, viewport, selectedConnectionId: "connection-a" });
    const bendHandle = container.querySelector(
      '[data-canvas-bend-segment][data-canvas-connection-id="connection-a"]',
    );
    const routed = routeConnection(
      document.objects[0]!,
      document.objects[1]!,
      document.connections[0]!,
      document.objects,
    );

    expect(bendHandle).toBeTruthy();
    expect(rectCenter(bendHandle!)).toEqual(routed.labelPoint);
  });

  it("renders bend previews from the dragged polyline instead of re-routing from interior waypoints", async () => {
    const { container } = await mountDragPreview({
      document: bendPreviewDocument(),
      viewport,
      drag: {
        connectionId: "connection-a",
        bendSegmentIndex: 0,
        point: { x: 130, y: 302 },
        points: [
          { x: 100, y: 262 },
          { x: 130, y: 262 },
          { x: 130, y: 302 },
          { x: 240, y: 302 },
          { x: 240, y: 262 },
        ],
      },
    });

    const previewPath = container.querySelector(
      "[data-canvas-connector-bend-preview-path]",
    ) as SVGPathElement;
    expect(previewPath).toBeTruthy();
    expect(previewPath.getAttribute("d")).toContain("Q 130 262");
    expect(previewPath.getAttribute("d")).toContain("Q 130 302");
    expect(previewPath.getAttribute("d")).not.toBe("M 110 262 L 230 262");
  });

  it("previews a reconnected wire from the side pin it gets on drop, not from its old pin", async () => {
    // Two wires leave hub's right side. Reconnecting the upper one to a box
    // far below makes it the lower pin, as the committed board draws it.
    const box = (id: string, x: number, y: number) => ({ id, type: "rectangle" as const, text: id, geometry: { x, y, width: 160, height: 80 } });
    const document: InteractiveCanvasDocument = {
      schemaVersion: 1, id: "reconnect-pins", mode: "diagram",
      objects: [box("hub", 0, 100), box("above", 520, -100), box("below", 520, 300), box("far", 680, 500)],
      connections: [
        { id: "moved", from: { objectId: "hub", anchor: "right" }, to: { objectId: "above", anchor: "left" } },
        { id: "neighbour", from: { objectId: "hub", anchor: "right" }, to: { objectId: "below", anchor: "left" } },
      ],
    };
    const committed = { ...document.connections[0]!, to: { objectId: "far", anchor: "left" as const } };
    const dropped = routeConnection(document.objects[0]!, document.objects[3]!, committed, document.objects, undefined, [committed, document.connections[1]!]);
    const { container } = await mountDragPreview({
      document,
      viewport,
      drag: { connectionId: "moved", end: "to", point: { x: 680, y: 540 }, candidate: { objectId: "far", anchor: "left" } },
    });
    const previewPath = container.querySelector("[data-canvas-connector-preview-path]");
    // The path starts a few px out along the stub; its y is the pin's.
    expect(dropped.start.y).toBe(140);
    expect(previewPath?.getAttribute("d")?.split(" ")[2]).toBe(String(dropped.start.y));
  });

  it("renders a label chip at the connector's label point", async () => {
    const document = makeDocument();
    const { container } = await mountFigjamStage({ document, viewport });
    const chip = container.querySelector('[data-canvas-connection-label="connection-a"]');
    const routed = routeConnection(
      document.objects[0]!,
      document.objects[1]!,
      document.connections[0]!,
      document.objects,
    );

    expect(chip).toBeTruthy();
    expect(chip?.textContent).toBe("handles");
    expect(chip?.getAttribute("transform")).toBe(
      `translate(${routed.labelPoint.x} ${routed.labelPoint.y})`,
    );

    const labelText = chip?.querySelector("text");
    expect(labelText?.getAttribute("font-size")).toBe("16");
    expect(labelText?.getAttribute("font-weight")).toBe("700");
  });

  it("omits the label chip for an empty connector label", async () => {
    const document = makeDocument();
    document.connections = [{ ...document.connections[0]!, label: "" }];

    const container = await render({ document, viewport });

    expect(container.querySelector('[data-canvas-connection-label="connection-a"]')).toBeNull();
  });

  // React's `onConnectionDoubleClick(connectionId)` is now a `DoubleClicked`
  // stage input result whose hit is the connection (the editor turns it into
  // the editConnectionLabel intent).
  it("forwards double-click on the hit path as the editConnectionLabel intent", async () => {
    const stage = await mountStage({ document: makeDocument(), viewport, input: pointer });
    const hitPath = stage.container.querySelector('[data-canvas-connection-id="connection-a"]');
    expect(hitPath).toBeTruthy();
    fireEvent.doubleClick(hitPath!);
    await settle();
    const doubles = stage.results.filter((result) => result._tag === "DoubleClicked");
    expect(doubles.map((result) => result.hit)).toEqual([{ kind: "connection", connectionId: "connection-a" }]);
  });

  it("forwards double-click on the label chip as the editConnectionLabel intent", async () => {
    const stage = await mountStage({ document: makeDocument(), viewport, input: pointer });
    const chip = stage.container.querySelector('[data-canvas-connection-label="connection-a"]');
    expect(chip).toBeTruthy();
    fireEvent.doubleClick(chip!);
    await settle();
    const doubles = stage.results.filter((result) => result._tag === "DoubleClicked");
    expect(doubles.map((result) => result.hit)).toEqual([{ kind: "connection", connectionId: "connection-a" }]);
  });

  it("paints bend handles after the label chip so bend pills stay above labels", async () => {
    const container = await render({ document: makeDocument(), viewport, selectedConnectionId: "connection-a" });
    const chip = container.querySelector('[data-canvas-connection-label="connection-a"]');
    const bendHandle = container.querySelector(
      '[data-canvas-bend-segment][data-canvas-connection-id="connection-a"]',
    );

    expect(chip).toBeTruthy();
    expect(bendHandle).toBeTruthy();
    expect(Boolean(chip!.compareDocumentPosition(bendHandle!) & Node.DOCUMENT_POSITION_FOLLOWING))
      .toBe(true);
  });

  it("renders anchor dots for SELECTED objects only in editable mode (P3/D5)", async () => {
    const container = await render({
      document: makeDocument(),
      viewport,
      selectedObjectIds: ["process-a"],
      input: pointer,
    });
    const dots = container.querySelectorAll('[data-canvas-object-id="process-a"][data-canvas-port]');
    expect(dots.length).toBe(4);
    // Unselected objects carry no dots (the old invisible per-object ports are gone).
    expect(
      container.querySelectorAll('[data-canvas-object-id="process-b"][data-canvas-port]').length,
    ).toBe(0);
    // Dots are grabbable and live in the screen-space overlay, NOT inside the
    // (overflow-clipping) object button.
    const dot = dots[0] as HTMLElement;
    expect(dot.style.pointerEvents).toBe("auto");
    expect(dot.closest("[data-canvas-object-type]")).toBeNull();
  });

  it("makes object affordance layers inert in hand mode and restores them in select mode", async () => {
    const hand = await mountStage({
      document: makeDocument(),
      viewport,
      selectedObjectIds: ["process-a"],
      selectedConnectionId: "connection-a",
      activeTool: "hand",
      input: pointer,
    });
    const objectLayer = hand.container.querySelector('[data-canvas-object-layer="true"]') as HTMLElement | null;
    const selectedHandle = hand.container.querySelector('[data-canvas-handle="se"]') as HTMLElement | null;
    expect(hand.stage.style.cursor).toBe("grab");
    expect(objectLayer?.style.pointerEvents).toBe("none");
    expect(hand.container.querySelectorAll('[data-canvas-object-id="process-a"][data-canvas-port]').length).toBe(0);
    expect(hand.container.querySelector('[data-canvas-selection-box="true"]')).toBeTruthy();
    expect(selectedHandle?.style.pointerEvents).toBe("none");
    await hand.unmount();

    const select = await mountStage({
      document: makeDocument(),
      viewport,
      selectedObjectIds: ["process-a"],
      activeTool: "select",
      input: pointer,
    });
    const restoredObjectLayer = select.container.querySelector('[data-canvas-object-layer="true"]') as HTMLElement | null;
    const restoredHandle = select.container.querySelector('[data-canvas-handle="se"]') as HTMLElement | null;
    expect(select.stage.style.cursor).toContain('url("data:image/svg+xml');
    expect(select.stage.style.cursor).toContain(", default");
    expect(restoredObjectLayer?.style.pointerEvents).toBe("");
    expect(select.container.querySelectorAll('[data-canvas-object-id="process-a"][data-canvas-port]').length).toBe(4);
    expect(restoredHandle?.style.pointerEvents).toBe("auto");
  });

  it("omits anchor dots in read-only (non-editable) mode, selection or not", async () => {
    const container = await render({ document: makeDocument(), viewport, selectedObjectIds: ["process-a"] });
    const dots = container.querySelectorAll('[data-canvas-object-id="process-a"][data-canvas-port]');
    expect(dots.length).toBe(0);
  });
});
