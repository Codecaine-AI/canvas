import { afterEach, describe, expect, it, mock } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import { cssVar } from "@codecaine-ai/design-system";
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Schema } from "effect";
import {
  SelectionToolbar,
  SelectionToolbarEvents,
  type SelectionToolbarProps,
} from "../SelectionToolbar";
import {
  SelectionToolbarLayer,
  SelectionToolbarLayerProps,
  type SelectionToolbarLayerEvents,
} from "../SelectionToolbarLayer";
import { resolveConnectorControlState } from "../connector-control-state";
import {
  selectionToolbarHidden,
  selectionToolbarLayerProps,
  selectionToolbarOutcome,
} from "../selection-toolbar-model";
import { mountComponent, mountOptions, settle, unmountAll } from "./mount-component";
import { animateSectionFitToChildren } from "../../section-fit/animate-section-fit";
import {
  connectorDef,
  intersectToolbarControls,
  objectDefForType,
  type ObjectDef,
} from "../../../../../objects/object-def";
import { SECTION_TOOLBAR } from "../../../../../objects/section/toolbar";
import { SHAPE_TOOLBAR } from "../../../../../objects/shapes/toolbar";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
  type CanvasAction,
} from "../../../../../state/actions";
import { sectionFitGeometry } from "../../../../../state/geometry";
import type { InteractiveCanvasConnection, InteractiveCanvasDocument } from "../../../../../state/schema";
import { resolveCanvasStyle } from "../../../../../theme/canvas-style-context";

const SHAPE_CONTROLS = SHAPE_TOOLBAR.controls;
const SECTION_CONTROLS = SECTION_TOOLBAR.controls;
const CONNECTOR_CONTROLS = connectorDef.toolbar.controls; // ConnectorDef (D19): toolbar is a required field
const STICKY_CONTROLS = objectDefForType("sticky")!.toolbar!.controls;

const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;

/** Sets or removes the animation frame globals (undefined: none, as in a host without frames). */
function setFrameGlobals(request: unknown, cancel: unknown): void {
  Object.defineProperty(globalThis, "requestAnimationFrame", { value: request, configurable: true, writable: true });
  Object.defineProperty(globalThis, "cancelAnimationFrame", { value: cancel, configurable: true, writable: true });
}

afterEach(async () => {
  await unmountAll();
  setFrameGlobals(originalRequestAnimationFrame, originalCancelAnimationFrame);
});

function connection(overrides: Partial<InteractiveCanvasConnection> = {}): InteractiveCanvasConnection {
  return {
    id: "connection-a",
    from: { objectId: "a", anchor: "right" },
    to: { objectId: "b", anchor: "left" },
    ...overrides,
  };
}

function toolbarDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "toolbar-test-doc",
    mode: "diagram",
    objects: [
      {
        id: "a",
        type: "process",
        text: "A",
        geometry: { x: 0, y: 0, width: 120, height: 80 },
      },
      {
        id: "b",
        type: "process",
        text: "B",
        geometry: { x: 240, y: 0, width: 120, height: 80 },
      },
    ],
    connections: [connection()],
  };
}

function sectionToolbarDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "section-toolbar-action-test-doc",
    mode: "diagram",
    objects: [
      {
        id: "section-a",
        type: "section",
        text: "Section A",
        geometry: { x: 100, y: 80, width: 520, height: 360 },
        style: { shape: "section" },
      },
      {
        id: "child-a",
        type: "process",
        text: "Child A",
        parentId: "section-a",
        geometry: { x: 260, y: 220, width: 120, height: 80 },
      },
    ],
    connections: [],
  };
}

function actionIconSvg(container: HTMLElement, action: string): SVGSVGElement {
  const button = container.querySelector(`[data-toolbar-action="${action}"]`);
  const svg = button?.querySelector("svg");
  expect(svg).toBeTruthy();
  return svg as SVGSVGElement;
}

function actionIconPathData(container: HTMLElement, action: string): readonly (string | null)[] {
  return Array.from(actionIconSvg(container, action).querySelectorAll("path")).map((path) =>
    path.getAttribute("d"),
  );
}

function actionButton(container: HTMLElement, action: string): HTMLButtonElement {
  return container.querySelector(`[data-toolbar-action="${action}"]`) as HTMLButtonElement;
}

const mountToolbar = (props: SelectionToolbarProps) =>
  mountComponent<SelectionToolbarProps, SelectionToolbarEvents>((node, events) =>
    BrowserHost.mountEffect(SelectionToolbar, props, node, mountOptions(events)),
  );

const canvasStyle = resolveCanvasStyle();

/** The layer props for a selected connector, as the editor builds them. */
function connectorLayerProps(overrides: Partial<SelectionToolbarLayerProps> = {}): SelectionToolbarLayerProps {
  return {
    signature: "connector:connection-a:",
    controls: CONNECTOR_CONTROLS,
    variantLabel: "connector",
    flyoutKind: "connector",
    anchor: { x: 0, y: 200, width: 360, height: 80 },
    stageWidth: 1200,
    stageHeight: 900,
    selectedConnection: connection(),
    primarySectionFitted: false,
    canvasStyle,
    ...overrides,
  };
}

const mountLayer = (props: SelectionToolbarLayerProps) =>
  mountComponent<SelectionToolbarLayerProps, SelectionToolbarLayerEvents>((node, events) =>
    BrowserHost.mountEffect(SelectionToolbarLayer, props, node, mountOptions(events)),
  );

/**
 * The editor's part, reduced: it renders the layer only while the toolbar
 * is not hidden (the React layer's `hidden` prop).
 */
const LayerHost = Html.component({
  name: "LayerHost",
  props: Schema.Struct({ hidden: Schema.Boolean, layer: SelectionToolbarLayerProps }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ Ignored: {} }),
}).make({
  init: () => null,
  update: { Ignored: ($) => $.model },
  view: (h) =>
    h.div.children(h.props.hidden ? null : SelectionToolbarLayer(h, { props: h.props.layer, onEmit: () => undefined })),
});

const mountLayerHost = (props: { hidden: boolean; layer: SelectionToolbarLayerProps }) =>
  mountComponent<{ hidden: boolean; layer: SelectionToolbarLayerProps }, never>((node, events) =>
    BrowserHost.mountEffect(LayerHost, props, node, mountOptions(events)),
  );

describe("SelectionToolbar registry-driven control sets", () => {
  const cases = [
    ["shape", SHAPE_CONTROLS, ["color", "text", "shape-swap"], 1],
    ["sticky", STICKY_CONTROLS, ["color", "text"], 0],
    ["section", SECTION_CONTROLS, ["color", "rename", "fit-children", "section-border-style", "lock"], 2],
    ["connector", CONNECTOR_CONTROLS, ["color", "text", "dash", "arrowhead"], 1],
  ] as const;
  for (const [variantLabel, controls, expectedActions, expectedDividers] of cases) {
    it(`${variantLabel} controls render exactly their registry controls in order, with their dividers`, async () => {
      const { node } = await mountToolbar({ controls, variantLabel });
      const actions = Array.from(node.querySelectorAll("[data-toolbar-action]")).map((el) =>
        el.getAttribute("data-toolbar-action"),
      );
      expect(actions).toEqual([...expectedActions]);
      expect(node.querySelectorAll("[data-divider]").length).toBe(expectedDividers);
      expect(node.querySelector("[role=toolbar]")?.getAttribute("aria-label")).toBe(
        `${variantLabel} selection toolbar`,
      );
    });
  }

  it("every selection kind resolves a non-empty control list (incl. the multi intersection)", () => {
    const kinds: Record<string, readonly unknown[]> = {
      shape: SHAPE_CONTROLS,
      section: SECTION_CONTROLS,
      connector: CONNECTOR_CONTROLS,
      sticky: STICKY_CONTROLS,
      multi: intersectToolbarControls([
        objectDefForType("process") as ObjectDef,
        objectDefForType("sticky") as ObjectDef,
      ]),
    };
    expect(Object.keys(kinds).sort()).toEqual(["connector", "multi", "section", "shape", "sticky"].sort());
    for (const controls of Object.values(kinds)) {
      expect(controls.length).toBeGreaterThan(0);
    }
  });
});

describe("SelectionToolbar interaction", () => {
  it("text is a plain Edit text button that fires the text action", async () => {
    const { node, events } = await mountToolbar({ controls: STICKY_CONTROLS, variantLabel: "sticky" });
    const textButton = actionButton(node, "text");
    expect(textButton.getAttribute("aria-label")).toBe("Edit text");
    expect(textButton.getAttribute("aria-expanded")).toBeNull();

    fireEvent.click(textButton);
    await settle();
    expect(events).toEqual([SelectionToolbarEvents.RequestedAction({ action: "text" })]);
  });

  it("connector text is a plain Text button that fires the text action", async () => {
    const { node, events } = await mountToolbar({ controls: CONNECTOR_CONTROLS, variantLabel: "connector" });
    const textButton = actionButton(node, "text");
    expect(textButton.getAttribute("aria-label")).toBe("Text");
    expect(textButton.getAttribute("aria-expanded")).toBeNull();

    fireEvent.click(textButton);
    await settle();
    expect(events).toEqual([SelectionToolbarEvents.RequestedAction({ action: "text" })]);
  });

  it("opens connector label editing from the connector text action", () => {
    const document = toolbarDocument();
    expect(
      selectionToolbarOutcome(
        document,
        { kind: "connection", connectionId: "connection-a" },
        { _tag: "RequestedAction", action: "text" },
      ),
    ).toEqual({ _tag: "OpenConnectionLabelEditor", connectionId: "connection-a" });
  });

  it("fits the selected section from the fit-children action", () => {
    setFrameGlobals(undefined, undefined);
    const document = sectionToolbarDocument();
    const outcome = selectionToolbarOutcome(
      document,
      { kind: "objects", objectIds: ["section-a"] },
      { _tag: "RequestedAction", action: "fit-children" },
    );
    expect(outcome).toEqual({ _tag: "FitSection", sectionId: "section-a" });

    // The editor runs the fit for that outcome; with no animation frames it commits at once.
    const dispatch = mock((_action: CanvasAction) => {});
    if (outcome._tag === "FitSection") animateSectionFitToChildren({ document, dispatch, sectionId: outcome.sectionId });
    expect(dispatch).toHaveBeenCalledWith({
      type: "canvas.fitSectionToChildren",
      sectionId: "section-a",
    });
  });

  it("toggles aria-expanded on flyout controls but not on plain buttons", async () => {
    const { node } = await mountToolbar({ controls: SECTION_CONTROLS, variantLabel: "section" });
    const renameButton = actionButton(node, "rename");
    expect(renameButton.getAttribute("aria-expanded")).toBeNull();
    expect(renameButton.style.background).not.toBe(cssVar("color.fill.active"));

    const colorButton = actionButton(node, "color");
    expect(colorButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(colorButton);
    await settle();
    expect(colorButton.getAttribute("aria-expanded")).toBe("true");
    expect(colorButton.style.background).toBe(cssVar("color.fill.active"));
  });

  it("shows a tooltip with the control's label on hover", async () => {
    const { node } = await mountToolbar({ controls: CONNECTOR_CONTROLS, variantLabel: "connector" });
    const dashButton = actionButton(node, "dash");
    fireEvent.pointerEnter(dashButton.parentElement as HTMLElement);
    await settle();
    expect(node.querySelector("[role=tooltip]")?.textContent).toBe("Line style");
    fireEvent.pointerLeave(dashButton.parentElement as HTMLElement);
    await settle();
    expect(node.querySelector("[role=tooltip]")).toBeNull();
  });

  it("section style controls are editor-owned flyouts", async () => {
    const { node, events } = await mountToolbar({ controls: SECTION_CONTROLS, variantLabel: "section" });
    const fill = actionButton(node, "color");
    const border = actionButton(node, "section-border-style");

    fireEvent.click(fill);
    await settle();
    expect(events.at(-1)).toEqual(SelectionToolbarEvents.RequestedAction({ action: "color" }));
    expect(fill.getAttribute("aria-expanded")).toBe("true");
    expect(node.querySelector("[data-color-palette-popover]")).toBeNull();

    fireEvent.click(border);
    await settle();
    expect(events.at(-1)).toEqual(SelectionToolbarEvents.RequestedAction({ action: "section-border-style" }));
    expect(border.getAttribute("aria-expanded")).toBe("true");
    expect(node.querySelector("[data-color-palette-popover]")).toBeNull();
  });
});

describe("SelectionToolbarLayer visibility", () => {
  it("is hidden while hidden flags are set, even with a valid toolbar and position", async () => {
    const base = { cameraOnly: false, annotateModeActive: false, selectionDragActive: false, activeTool: "select" as const };
    expect(selectionToolbarHidden(base)).toBe(false);
    expect(selectionToolbarHidden({ ...base, selectionDragActive: true })).toBe(true);
    expect(selectionToolbarHidden({ ...base, cameraOnly: true })).toBe(true);
    expect(selectionToolbarHidden({ ...base, annotateModeActive: true })).toBe(true);

    const { node } = await mountLayerHost({ hidden: true, layer: connectorLayerProps() });
    expect(node.querySelector("[data-selection-toolbar]")).toBeNull();
  });

  it("is hidden while the connector tool is active", () => {
    expect(
      selectionToolbarHidden({
        cameraOnly: false,
        annotateModeActive: false,
        selectionDragActive: false,
        activeTool: "connector",
      }),
    ).toBe(true);
  });

  it("closes an open flyout when hidden flips true", async () => {
    const host = await mountLayerHost({ hidden: false, layer: connectorLayerProps() });
    fireEvent.click(actionButton(host.node, "color"));
    await settle();
    expect(host.node.querySelector("[data-canvas-color-picker]")).toBeTruthy();

    await host.setProps({ hidden: true, layer: connectorLayerProps() });
    expect(host.node.querySelector("[data-canvas-color-picker]")).toBeNull();
    await host.setProps({ hidden: false, layer: connectorLayerProps() });
    expect(host.node.querySelector("[data-selection-toolbar]")).toBeTruthy();
    expect(host.node.querySelector("[data-canvas-color-picker]")).toBeNull();
    expect(actionButton(host.node, "color").getAttribute("aria-expanded")).toBe("false");
  });

  it("renders again as a fresh toolbar mount when hidden flips back false", async () => {
    const host = await mountLayerHost({ hidden: false, layer: connectorLayerProps() });
    const firstToolbar = host.node.querySelector("[data-selection-toolbar]");
    expect(firstToolbar).toBeTruthy();

    await host.setProps({ hidden: true, layer: connectorLayerProps() });
    expect(host.node.querySelector("[data-selection-toolbar]")).toBeNull();

    await host.setProps({ hidden: false, layer: connectorLayerProps() });
    const secondToolbar = host.node.querySelector("[data-selection-toolbar]");
    expect(secondToolbar).toBeTruthy();
    expect(secondToolbar).not.toBe(firstToolbar);
  });
});

describe("SelectionToolbar connector current-value icons", () => {
  const arrowIcons = [
    { arrow: "none", paths: ["M3 9H15"] },
    { arrow: "forward", paths: ["M3 9H12.5", "M15 9L11 6.5V11.5Z"] },
    { arrow: "back", paths: ["M5.5 9H15", "M3 9L7 6.5V11.5Z"] },
    {
      arrow: "both",
      paths: ["M5.5 9H12.5", "M3 9L7 6.5V11.5Z", "M15 9L11 6.5V11.5Z"],
    },
  ] as const;

  for (const { arrow, paths } of arrowIcons) {
    it(`arrowhead button reflects ${arrow}`, async () => {
      const { node } = await mountToolbar({
        controls: CONNECTOR_CONTROLS,
        variantLabel: "connector",
        controlState: resolveConnectorControlState([connection({ arrow })]),
      });
      expect(actionIconPathData(node, "arrowhead")).toEqual(paths);
    });
  }

  it("dash button reflects solid and dashed connector styles", async () => {
    const solid = await mountToolbar({
      controls: CONNECTOR_CONTROLS,
      variantLabel: "connector",
      controlState: resolveConnectorControlState([connection({ style: "solid" })]),
    });
    expect(actionIconSvg(solid.node, "dash").querySelector("path")?.getAttribute("stroke-dasharray")).toBeNull();
    await unmountAll();

    const dashed = await mountToolbar({
      controls: CONNECTOR_CONTROLS,
      variantLabel: "connector",
      controlState: resolveConnectorControlState([connection({ style: "dashed" })]),
    });
    expect(actionIconSvg(dashed.node, "dash").querySelector("path")?.getAttribute("stroke-dasharray")).toBe("3 2");
  });

  it("mixed connector selections fall back to the default connector glyphs", async () => {
    const { node } = await mountToolbar({
      controls: CONNECTOR_CONTROLS,
      variantLabel: "connector",
      controlState: resolveConnectorControlState([
        connection({ id: "connection-a", style: "dashed", arrow: "both" }),
        connection({ id: "connection-b", style: "solid", arrow: "none" }),
      ]),
    });

    expect(actionIconSvg(node, "dash").querySelector("path")?.getAttribute("stroke-dasharray")).toBeNull();
    expect(actionIconPathData(node, "arrowhead")).toEqual(["M3 9H12.5", "M15 9L11 6.5V11.5Z"]);
  });

  it("treats absent connector fields as their schema defaults", async () => {
    const { node } = await mountToolbar({
      controls: CONNECTOR_CONTROLS,
      variantLabel: "connector",
      controlState: resolveConnectorControlState([
        connection({ id: "connection-a" }),
        connection({ id: "connection-b", style: "solid", arrow: "forward" }),
      ]),
    });

    expect(actionIconSvg(node, "dash").querySelector("path")?.getAttribute("stroke-dasharray")).toBeNull();
    expect(actionIconPathData(node, "arrowhead")).toEqual(["M3 9H12.5", "M15 9L11 6.5V11.5Z"]);
  });

  it("shows no arrowhead for a connector that draws its cardinality marks instead", async () => {
    const { node } = await mountToolbar({
      controls: CONNECTOR_CONTROLS,
      variantLabel: "connector",
      controlState: resolveConnectorControlState([connection({ cardinality: { from: "1" } })]),
    });

    expect(actionIconPathData(node, "arrowhead")).toEqual(["M3 9H15"]);
  });

  it("layer feeds selected connector values into collapsed toolbar buttons", async () => {
    const { node } = await mountLayer(
      connectorLayerProps({ selectedConnection: connection({ style: "dashed", arrow: "back", color: "blue" }) }),
    );

    expect(actionIconSvg(node, "dash").querySelector("path")?.getAttribute("stroke-dasharray")).toBe("3 2");
    expect(actionIconPathData(node, "arrowhead")).toEqual(["M5.5 9H15", "M3 9L7 6.5V11.5Z"]);
    expect(actionIconSvg(node, "color").querySelector("circle")?.getAttribute("fill")).toBe("#1A5CDF");
  });

  it("remounts the toolbar pill on selection identity changes but not position changes", async () => {
    const layer = await mountLayer(
      connectorLayerProps({ signature: "connector:connection-a:", anchor: { x: 0, y: 200, width: 360, height: 80 } }),
    );
    const firstToolbar = layer.node.querySelector("[data-selection-toolbar]");
    expect(firstToolbar).toBeTruthy();

    await layer.setProps(
      connectorLayerProps({ signature: "connector:connection-a:", anchor: { x: 72, y: 240, width: 360, height: 80 } }),
    );
    expect(layer.node.querySelector("[data-selection-toolbar]")).toBe(firstToolbar);

    await layer.setProps(
      connectorLayerProps({
        signature: "connector:connection-b:",
        anchor: { x: 72, y: 240, width: 360, height: 80 },
        selectedConnection: connection({ id: "connection-b" }),
      }),
    );
    expect(layer.node.querySelector("[data-selection-toolbar]")).not.toBe(firstToolbar);
  });

  it("keeps a flyout closed when the selection comes back to where it was open", async () => {
    const first = connectorLayerProps({ signature: "connector:connection-a:" });
    const second = connectorLayerProps({
      signature: "connector:connection-b:",
      selectedConnection: connection({ id: "connection-b" }),
    });
    const layer = await mountLayer(first);
    fireEvent.click(actionButton(layer.node, "color"));
    await settle();
    expect(actionButton(layer.node, "color").getAttribute("aria-expanded")).toBe("true");

    await layer.setProps(second);
    await layer.setProps(first);
    expect(actionButton(layer.node, "color").getAttribute("aria-expanded")).toBe("false");
  });
});

function sectionToolbarDocumentWithGeometry(
  geometry: InteractiveCanvasDocument["objects"][number]["geometry"],
): InteractiveCanvasDocument {
  return {
    ...sectionToolbarDocument(),
    objects: sectionToolbarDocument().objects.map((object) =>
      object.id === "section-a" ? { ...object, geometry } : object,
    ),
  };
}

function fittedSectionToolbarDocument(): InteractiveCanvasDocument {
  let state = createInteractiveCanvasState(sectionToolbarDocument());
  const targetGeometry = sectionFitGeometry(state.document, "section-a");
  if (!targetGeometry) throw new Error("section-a has no fit geometry");
  state = reduceInteractiveCanvasState(state, {
    type: "canvas.fitSectionToChildren",
    sectionId: "section-a",
  });
  const section = state.document.objects.find((object) => object.id === "section-a");
  expect(section?.geometry).toEqual(targetGeometry);
  return state.document;
}

async function renderSectionToolbarLayer(document: InteractiveCanvasDocument) {
  const props = selectionToolbarLayerProps({
    document,
    selection: { kind: "objects", objectIds: ["section-a"] },
    viewport: { x: 0, y: 0, zoom: 1 },
    stageWidth: 1200,
    stageHeight: 900,
    canvasStyle,
  });
  expect(props).not.toBeNull();
  return mountLayer(props as SelectionToolbarLayerProps);
}

describe("SelectionToolbar section fit disabled state", () => {
  it("renders disabled fit-children controls without firing onAction", async () => {
    const { node, events } = await mountToolbar({
      controls: SECTION_CONTROLS,
      variantLabel: "section",
      controlState: { "fit-children": { disabled: true } },
    });
    const fitButton = actionButton(node, "fit-children");

    expect(fitButton.disabled).toBe(true);
    expect(fitButton.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(fitButton);
    await settle();
    expect(events).toEqual([]);
  });

  it("disables fit-children in layer controlState only when the section is already fitted", async () => {
    const fitted = await renderSectionToolbarLayer(fittedSectionToolbarDocument());
    expect(actionButton(fitted.node, "fit-children").disabled).toBe(true);

    const oversized = await renderSectionToolbarLayer(sectionToolbarDocument());
    expect(actionButton(oversized.node, "fit-children").disabled).toBe(false);

    const undersized = await renderSectionToolbarLayer(
      sectionToolbarDocumentWithGeometry({ x: 280, y: 230, width: 40, height: 30 }),
    );
    expect(actionButton(undersized.node, "fit-children").disabled).toBe(false);
  });
});
