import { afterEach, describe, expect, it } from "bun:test";
import type { View } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { ObjectShape } from "../../../stage/ObjectShape";
import { ObjectSlotText, textSlotClampLineCount } from "../../object-shell";
import { CENTER_TEXT_SLOT } from "../../text-slots";
import type { InteractiveCanvasObject } from "../../../state/schema";
import { DEFAULT_CANVAS_STYLE } from "../../../theme/canvas-style";
import { StickyMarkdown } from "../markdown";

function makeObject(
  partial: Partial<InteractiveCanvasObject> & Pick<InteractiveCanvasObject, "id" | "type">,
): InteractiveCanvasObject {
  return {
    text: "Hello text",
    parentId: null,
    geometry: { x: 0, y: 0, width: 220, height: 140 },
    style: { shape: partial.type },
    ...partial,
  } as InteractiveCanvasObject;
}

function webkitLineClamp(element: HTMLElement): string {
  return (
    element.style.getPropertyValue("-webkit-line-clamp") ||
    (element.style as CSSStyleDeclaration & { webkitLineClamp?: string }).webkitLineClamp ||
    ""
  );
}

/** Draws a view function inside a tiny root component on the test DOM (happy-dom). */
async function renderView(view: (h: Html.H<never>) => View.Content<never>): Promise<HTMLElement> {
  const Harness = Html.component({ name: "Harness", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: {},
    view: (h) => view(h),
  });
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  await Effect.runPromise(BrowserHost.mountEffect(Harness, {}, node, { head: false }).pipe(Scope.provide(scope)));
  mounted.push({ node, scope });
  return node;
}

const mounted: Array<{ node: HTMLElement; scope: Scope.Closeable }> = [];

afterEach(async () => {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
});

describe("sticky markdown", () => {
  it("gives headings no line height of their own (they take the slot's pitch) and the full scale by default", async () => {
    const container = await renderView((h) => h.div.children(...StickyMarkdown(h, { text: "# One\n## Two\n### Three" })));
    const headings = Array.from(
      container.querySelectorAll<HTMLElement>(".interactive-canvas-sticky-line[data-heading]"),
    );

    expect(headings).toHaveLength(3);
    expect(headings.map((heading) => heading.style.fontSize)).toEqual([
      "1.5em",
      "1.25em",
      "1.1em",
    ]);
    expect(headings.map((heading) => heading.style.lineHeight)).toEqual(["", "", ""]);
  });

  it("steps headings by the style's heading scale", async () => {
    const container = await renderView((h) =>
      h.div.children(...StickyMarkdown(h, { text: "# One\n### Three", headingScale: 0 })),
    );
    const headings = Array.from(
      container.querySelectorAll<HTMLElement>(".interactive-canvas-sticky-line[data-heading]"),
    );
    expect(headings.map((heading) => heading.style.fontSize)).toEqual(["1em", "1em"]);
    expect(headings.map((heading) => heading.style.fontWeight)).toEqual(["700", "700"]);
  });

  it("renders indented bullets with clamped depth and glyph attributes", async () => {
    const container = await renderView((h) =>
      h.div.children(
        ...StickyMarkdown(h, { text: "- a\n  - b\n    - c\n          - deep\n            - deeper\n - x" }),
      ),
    );
    const lines = Array.from(
      container.querySelectorAll<HTMLElement>(".interactive-canvas-sticky-line"),
    );
    const bullets = lines.filter((line) => line.getAttribute("data-bullet") === "true");

    expect(bullets).toHaveLength(6);
    expect(bullets.map((line) => line.getAttribute("data-line-depth"))).toEqual([
      "0",
      "1",
      "2",
      "5",
      "5",
      "0",
    ]);
    expect(bullets.map((line) => line.getAttribute("data-bullet-glyph"))).toEqual([
      "1",
      "2",
      "3",
      "3",
      "3",
      "1",
    ]);
    // The odd leading space hides with the bullet prefix — " - x" is a
    // depth-0 bullet whose ink sits exactly on the column, not literal text.
    expect(lines[5]!.getAttribute("data-bullet")).toBe("true");
    expect(lines[5]!.getAttribute("data-line-depth")).toBe("0");
    expect(lines[5]!.textContent).toBe("x");
  });

  it("renders structural depth attributes on paragraphs and headings", async () => {
    const container = await renderView((h) => h.div.children(...StickyMarkdown(h, { text: "  paragraph\n  # Heading" })));
    const lines = Array.from(
      container.querySelectorAll<HTMLElement>(".interactive-canvas-sticky-line"),
    );

    expect(lines.map((line) => line.getAttribute("data-line-depth"))).toEqual(["1", "1"]);
    expect(lines[0]!.getAttribute("data-bullet")).toBeNull();
    expect(lines[0]!.textContent).toBe("paragraph");
    expect(lines[1]!.getAttribute("data-heading")).toBe("1");
    expect(lines[1]!.style.fontSize).toBe("1.5em");
    expect(lines[1]!.textContent).toBe("Heading");
  });

  it("floors sticky clamp budget to whole 36px body lines (the figjam pitch)", () => {
    expect(textSlotClampLineCount(371, 36)).toBe(10);
    expect(textSlotClampLineCount(72, 36)).toBe(2);
    expect(textSlotClampLineCount(35, 36)).toBe(1);
    expect(textSlotClampLineCount(0, 36)).toBe(1);
  });

  it("clamps rendered sticky markdown to whole slot lines with a multiline ellipsis", async () => {
    const object = makeObject({
      id: "sticky-long-markdown",
      type: "sticky",
      text: Array.from({ length: 20 }, (_, index) => `Line ${index + 1}`).join("\n"),
      geometry: { x: 0, y: 0, width: 416, height: 420 },
      style: { shape: "note" },
    });

    // No style provider was mounted in the React test: the default style.
    const container = await renderView((h) =>
      ObjectShape(h, {
        object,
        selected: false,
        changed: false,
        style: DEFAULT_CANVAS_STYLE,
        sectionDepths: new Map(),
        containerColors: new Map(),
      }),
    );
    const slot = container.querySelector<HTMLElement>("[data-canvas-text-slot='inset-body']");
    const label = container.querySelector<HTMLElement>(".interactive-canvas-sticky-body");

    expect(slot).not.toBeNull();
    expect(label).not.toBeNull();
    // The default (schematic) note: 14px top and bottom padding, 24px lines.
    expect(slot!.style.height).toBe("392px");
    expect(label!.style.lineHeight).toBe("24px");
    expect(label!.style.maxHeight).toBe("384px");
    expect(webkitLineClamp(label!)).toBe("16");
    expect(label!.style.getPropertyValue("-webkit-box-orient")).toBe("vertical");
    expect(label!.style.textOverflow).toBe("ellipsis");
  });

  it("leaves non-sticky child slot content unclamped unless it opts in", async () => {
    const object = makeObject({
      id: "process-child-slot",
      type: "process",
      style: { shape: "rounded-rect" },
    });

    const container = await renderView(
      (h) =>
        ObjectSlotText(h, {
          object,
          slot: CENTER_TEXT_SLOT,
          canvasStyle: DEFAULT_CANVAS_STYLE,
          children: [h.span("Custom child text")],
        }) ?? h.div,
    );
    const label = container.querySelector<HTMLElement>(".interactive-canvas-object-label");

    expect(label).not.toBeNull();
    expect(label!.style.display).toBe("block");
    expect(label!.style.maxHeight).toBe("");
    expect(webkitLineClamp(label!)).toBe("");
  });
});

describe("sticky bold runs keep the sticky's font in a host page", () => {
  it("a host strong rule (the docs reader's) does not repaint them in another family", async () => {
    // Chromium resolves `inherit` to the sticky line's Inter stack; happy-dom reports it as written.
    const host = document.createElement("style");
    host.textContent = ".docs-markdown :where(strong) { font-family: Georgia, serif; }";
    document.head.appendChild(host);
    try {
      const container = await renderView((h) =>
        h.article.class("docs-markdown").children(...StickyMarkdown(h, { text: "body **bold**" })),
      );
      const strong = container.querySelector("strong")!;
      expect(strong.style.fontFamily).toBe("inherit");
      expect(getComputedStyle(strong).fontFamily).not.toContain("Georgia");
    } finally {
      host.remove();
    }
  });
});
