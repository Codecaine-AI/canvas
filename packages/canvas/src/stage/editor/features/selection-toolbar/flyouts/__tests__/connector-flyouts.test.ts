import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import { BrowserHost } from "@effect/ui/html";
import {
  SelectionToolbarLayer,
  SelectionToolbarLayerEvents,
  type SelectionToolbarLayerProps,
} from "../../SelectionToolbarLayer";
import { selectionToolbarOutcome } from "../../selection-toolbar-model";
import { mountComponent, mountOptions, settle, unmountAll } from "../../__tests__/mount-component";
import { connectorDef } from "../../../../../../objects/object-def";
import type { InteractiveCanvasConnection, InteractiveCanvasDocument } from "../../../../../../state/schema";
import { resolveCanvasStyle } from "../../../../../../theme/canvas-style-context";

afterEach(unmountAll);

function connection(overrides: Partial<InteractiveCanvasConnection> = {}): InteractiveCanvasConnection {
  return {
    id: "connection-a",
    from: { objectId: "a", anchor: "right" },
    to: { objectId: "b", anchor: "left" },
    style: "solid",
    arrow: "forward",
    ...overrides,
  };
}

function documentWith(selected: InteractiveCanvasConnection): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "connector-flyouts",
    mode: "diagram",
    objects: [
      { id: "a", type: "process", text: "A", geometry: { x: 0, y: 0, width: 120, height: 80 } },
      { id: "b", type: "process", text: "B", geometry: { x: 240, y: 0, width: 120, height: 80 } },
    ],
    connections: [selected],
  };
}

/** The selection toolbar of a selected connector, with the given flyout opened from its control. */
async function openFlyout(selected: InteractiveCanvasConnection, action: "dash" | "arrowhead") {
  const props: SelectionToolbarLayerProps = {
    signature: `connector:${selected.id}:`,
    controls: connectorDef.toolbar.controls,
    variantLabel: "connector",
    flyoutKind: "connector",
    anchor: { x: 0, y: 200, width: 360, height: 80 },
    stageWidth: 1200,
    stageHeight: 900,
    selectedConnection: selected,
    primarySectionFitted: false,
    canvasStyle: resolveCanvasStyle(),
  };
  const layer = await mountComponent<SelectionToolbarLayerProps, SelectionToolbarLayerEvents>((node, events) =>
    BrowserHost.mountEffect(SelectionToolbarLayer, props, node, mountOptions(events)),
  );
  fireEvent.click(layer.node.querySelector(`[data-toolbar-action="${action}"]`) as HTMLElement);
  await settle();
  return layer;
}

/** The editor's dispatch for the layer's last event. */
function dispatched(selected: InteractiveCanvasConnection, event: SelectionToolbarLayerEvents | undefined) {
  if (!event) return undefined;
  return selectionToolbarOutcome(documentWith(selected), { kind: "connection", connectionId: selected.id }, event);
}

describe("connector selection-toolbar flyouts", () => {
  it("renders icon-only solid and dashed line-style options", async () => {
    await openFlyout(connection({ style: "dashed" }), "dash");

    const solid = screen.getByRole("menuitem", { name: "Solid" });
    const dashed = screen.getByRole("menuitem", { name: "Dashed" });
    expect(solid.textContent).toBe("");
    expect(dashed.textContent).toBe("");
    expect(solid.getAttribute("data-connector-line-style")).toBe("solid");
    expect(dashed.getAttribute("data-connector-line-style")).toBe("dashed");
    expect(solid.getAttribute("aria-pressed")).toBe("false");
    expect(dashed.getAttribute("aria-pressed")).toBe("true");
  });

  it("dispatches a dashed line-style patch from the dash flyout", async () => {
    const selected = connection({ style: "solid" });
    const layer = await openFlyout(selected, "dash");
    fireEvent.click(screen.getByRole("menuitem", { name: "Dashed" }));
    await settle();

    expect(layer.events).toEqual([SelectionToolbarLayerEvents.RequestedConnectionStyle({ style: "dashed" })]);
    expect(dispatched(selected, layer.events.at(-1))).toEqual({
      _tag: "Dispatch",
      actions: [{ type: "canvas.updateConnection", connectionId: "connection-a", patch: { style: "dashed" } }],
    });
    // The pick closes the flyout.
    expect(screen.queryByRole("menuitem", { name: "Dashed" })).toBeNull();
  });

  it("renders exactly the four icon-only arrowhead options", async () => {
    await openFlyout(connection({ arrow: "both" }), "arrowhead");

    const labels = ["No arrowheads", "Arrow right", "Arrow left", "Arrows both ends"];
    const buttons = labels.map((label) => screen.getByRole("menuitem", { name: label }));
    expect(screen.getAllByRole("menuitem")).toHaveLength(4);
    expect(buttons.map((button) => button.textContent)).toEqual(["", "", "", ""]);
    expect(buttons.map((button) => button.getAttribute("data-connector-arrowhead"))).toEqual([
      "none",
      "forward",
      "back",
      "both",
    ]);
    expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "true"]);
  });

  it("dispatches an arrowhead patch from the arrowhead flyout", async () => {
    const selected = connection({ arrow: "forward" });
    const layer = await openFlyout(selected, "arrowhead");
    fireEvent.click(screen.getByRole("menuitem", { name: "Arrow left" }));
    await settle();

    expect(layer.events).toEqual([SelectionToolbarLayerEvents.RequestedConnectionArrow({ arrow: "back" })]);
    expect(dispatched(selected, layer.events.at(-1))).toEqual({
      _tag: "Dispatch",
      actions: [{ type: "canvas.updateConnection", connectionId: "connection-a", patch: { arrow: "back" } }],
    });
    expect(screen.queryByRole("menuitem", { name: "Arrow left" })).toBeNull();
  });
});
