import { afterEach, describe, expect, it } from "bun:test";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";

import { Badge } from "../badge";
import { Button, buttonVariants } from "../button";
import { CheckIcon, ColorSwatchIcon, ConnectorDashedLineIcon } from "../icons";
import { Input } from "../input";
import { Textarea } from "../textarea";
import { Tooltip } from "../Tooltip";

/** The view functions under test, drawn by one tiny component. */
const Primitives = Html.component({
  name: "Primitives",
  props: Schema.Struct({ tooltipVisible: Schema.Boolean }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.children(
      Button(h, { variant: "ghost", size: "icon-sm", class: "extra" }).attr("aria-label", "Zoom in").children(CheckIcon(h, { class: "size-4" })),
      Button(h).children("Plain"),
      Input(h, { class: "w-20" }).attr("aria-label", "Name"),
      Textarea(h).attr("aria-label", "Body"),
      Badge(h, { variant: "outline" }).children("Draft"),
      ColorSwatchIcon(h, { color: "#FF0000", size: 12 }),
      ConnectorDashedLineIcon(h),
      h.div.children(Tooltip(h, { label: "Sticky note", visible: h.props.tooltipVisible, placement: "bottom", align: "start", caretOffset: 14, id: "tip" })),
    ),
});

const mounted: Array<{ node: HTMLElement; scope: Scope.Closeable }> = [];

async function mount(tooltipVisible: boolean): Promise<HTMLElement> {
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  await Effect.runPromise(BrowserHost.mountEffect(Primitives, { tooltipVisible }, node, { head: false }).pipe(Scope.provide(scope)));
  mounted.push({ node, scope });
  return node;
}

async function unmountAll(): Promise<void> {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
}

afterEach(unmountAll);

describe("ui primitives", () => {
  it("Button carries the slot, variant and size data and the cva classes", async () => {
    const node = await mount(false);
    const button = node.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!;
    expect(button.dataset.slot).toBe("button");
    expect(button.dataset.variant).toBe("ghost");
    expect(button.dataset.size).toBe("icon-sm");
    expect(button.getAttribute("class")).toBe(buttonVariants({ variant: "ghost", size: "icon-sm", class: "extra" }));
    expect(button.classList.contains("size-8")).toBe(true);
    expect(button.classList.contains("extra")).toBe(true);
    const plain = [...node.querySelectorAll("button")].find((element) => element.textContent === "Plain")!;
    expect(plain.dataset.variant).toBe("default");
    expect(plain.dataset.size).toBe("default");
    expect(plain.classList.contains("bg-primary")).toBe(true);
  });

  it("Input, Textarea and Badge carry their slots and merged classes", async () => {
    const node = await mount(false);
    const input = node.querySelector<HTMLInputElement>('input[aria-label="Name"]')!;
    expect(input.dataset.slot).toBe("input");
    // tailwind-merge drops w-full for the caller's w-20.
    expect(input.classList.contains("w-20")).toBe(true);
    expect(input.classList.contains("w-full")).toBe(false);
    expect(node.querySelector('textarea[aria-label="Body"]')!.getAttribute("data-slot")).toBe("textarea");
    const badge = node.querySelector<HTMLElement>('[data-slot="badge"]')!;
    expect(badge.tagName).toBe("SPAN");
    expect(badge.dataset.variant).toBe("outline");
    expect(badge.textContent).toBe("Draft");
  });

  it("icons render an aria-hidden svg with the viewBox, class, size and paint", async () => {
    const node = await mount(false);
    const check = node.querySelector("button svg")!;
    expect(check.getAttribute("viewBox")).toBe("0 0 18 18");
    expect(check.getAttribute("class")).toBe("size-4");
    expect(check.getAttribute("aria-hidden")).toBe("true");
    expect(check.getAttribute("fill")).toBe("none");
    expect(check.querySelector("polyline")!.getAttribute("stroke-width")).toBe("1.25");
    const swatch = node.querySelector('svg[viewBox="0 0 16 16"]')!;
    expect(swatch.getAttribute("width")).toBe("12");
    expect(swatch.querySelector("circle")!.getAttribute("fill")).toBe("#FF0000");
    expect(node.querySelector('path[stroke-dasharray="3 2"]')).not.toBeNull();
  });

  it("Tooltip renders nothing while hidden and the dark label with its caret while visible", async () => {
    expect((await mount(false)).querySelector('[role="tooltip"]')).toBeNull();
    await unmountAll();
    const tooltip = (await mount(true)).querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.id).toBe("tip");
    expect(tooltip.textContent).toBe("Sticky note");
    expect(tooltip.dataset.placement).toBe("bottom");
    expect(tooltip.dataset.align).toBe("start");
    expect(tooltip.dataset.theme).toBe("dark");
    expect(tooltip.style.top).toBe("calc(100% + 8px)");
    expect(tooltip.style.left).toBe("0px");
    const caret = tooltip.querySelector<HTMLElement>("[data-trim-tooltip-caret]")!;
    expect(caret.getAttribute("aria-hidden")).toBe("true");
    expect(caret.style.left).toBe("14px");
    expect(caret.style.top).toBe("-6px");
  });
});
