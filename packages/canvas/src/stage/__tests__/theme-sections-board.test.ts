import { afterEach, describe, expect, it } from "bun:test";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { CanvasStage, resolveStageStyle, stageSectionDepths } from "../CanvasStage";
import { TextEditingOverlay } from "../editor/features/text-editing/TextEditingOverlay";
import { mountStage, mountView, unmountViews } from "./canvas-stage-test-utils";
import { connectorDashArray } from "../../connectors/def";
import { renderDocumentToSvg } from "../../render/static-svg";
import { canvasThemePreset, type CanvasThemeId } from "../../theme/canvas-style";
import { contrastRatio, parseColor } from "../../theme/color-math";
import { resolveStickyPaint } from "../../theme/palette";
import type { InteractiveCanvasDocument } from "../../state/schema";
import { measureWidth } from "../../theme/text-measure";

/**
 * Sections, board, connectors, and stickies under the schematic themes —
 * live stage AND static SVG (contract §4: they must agree). Expected numbers
 * are worked from the theme tables; live-vs-static checks compare the two
 * renderers' own output.
 */

afterEach(unmountViews);

/** Teal nested three deep (same-hue layer cake), a labelled edge, a sticky. */
function themedDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "theme-board",
    mode: "diagram",
    objects: [
      {
        id: "outer",
        type: "section",
        text: "Bun services",
        icon: "brand-bun",
        detail: "127.0.0.1",
        color: "teal",
        geometry: { x: 100, y: 80, width: 700, height: 500 },
        style: { shape: "section" },
      },
      {
        id: "middle",
        type: "section",
        text: "Sandbox",
        color: "teal",
        parentId: "outer",
        geometry: { x: 140, y: 140, width: 600, height: 400 },
        style: { shape: "section", strokeStyle: "dashed" },
      },
      {
        id: "inner",
        type: "section",
        text: "Jail",
        color: "teal",
        parentId: "middle",
        geometry: { x: 180, y: 200, width: 500, height: 300 },
        style: { shape: "section" },
      },
      { id: "a", type: "process", text: "A", parentId: "inner", geometry: { x: 220, y: 260, width: 120, height: 64 } },
      { id: "b", type: "process", text: "B", parentId: "inner", geometry: { x: 520, y: 260, width: 120, height: 64 } },
      {
        id: "note",
        type: "sticky",
        text: "Read-only `fs`",
        color: "yellow",
        geometry: { x: 900, y: 80, width: 240, height: 160 },
        style: { shape: "note" },
      },
    ],
    connections: [
      { id: "edge", from: { objectId: "a", anchor: "right" }, to: { objectId: "b", anchor: "left" }, label: "HTTP" },
    ],
  };
}

const VIEWPORT = { x: 0, y: 0, zoom: 1 };

async function renderLive(theme: CanvasThemeId): Promise<HTMLElement> {
  const stage = await mountStage({ document: themedDocument(), viewport: VIEWPORT, canvasStyle: { theme }, feedback: "none" });
  return stage.container;
}

function staticSvg(theme: CanvasThemeId): string {
  return renderDocumentToSvg(themedDocument(), { canvasStyle: { theme } }).svg;
}

function attributesOf(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((pair) => [pair[1], pair[2]]));
}

/** The static <rect> tags whose x/y put them at a section's frame (inset by half the stroke). */
function staticSectionFill(svg: string, x: number, y: number, inset: number): string | undefined {
  for (const match of svg.matchAll(/<rect [^>]*\/>/g)) {
    const attributes = attributesOf(match[0]);
    if (Number(attributes.x) === x + inset && Number(attributes.y) === y + inset) return attributes.fill;
  }
  return undefined;
}

describe("board surface", () => {
  it("live and static paint the theme's board color; the live grid dots take its dot color", async () => {
    const stage = (await renderLive("schematic-dark")).querySelector<HTMLElement>("[data-canvas-stage]")!;
    expect(stage.style.backgroundColor).toBe("#0D1117");
    expect(stage.style.backgroundImage).toContain("#3D444D");
    expect(staticSvg("schematic-dark")).toContain('fill="#0D1117"/>');
  });
});

describe.each(["schematic-light", "schematic-dark"] as const)("layer-cake sections (%s)", (theme) => {
  it("same-hue nesting deepens per level, and live fills equal static fills", async () => {
    const container = await renderLive(theme);
    const svg = staticSvg(theme);
    const live = ["outer", "middle", "inner"].map(
      (id) => container.querySelector<HTMLElement>(`button[data-canvas-object-id="${id}"]`)!.style.background,
    );
    expect(new Set(live).size).toBe(3);
    // Static: solid frames inset by half their 2px border; the dashed frame by half its 1.5px stroke.
    expect([staticSectionFill(svg, 100, 80, 1), staticSectionFill(svg, 140, 140, 0.75), staticSectionFill(svg, 180, 200, 1)]).toEqual(
      live.map((background) => background.toUpperCase()),
    );
  });

  it("draws a dashed frame as a short 5/4 dash at 1.5px, live as static; wires keep their dash", async () => {
    const dash = (await renderLive(theme)).querySelector('button[data-canvas-object-id="middle"] [data-section-border-dash] rect')!;
    expect([dash.getAttribute("stroke-width"), dash.getAttribute("stroke-dasharray"), dash.getAttribute("x")]).toEqual(["1.5", "5 4", "0.75"]);
    const frame = attributesOf(staticSvg(theme).match(/<rect [^>]*x="140.75"[^>]*\/>/)![0]);
    expect([frame["stroke-width"], frame["stroke-dasharray"]]).toEqual(["1.5", "5 4"]);
    expect(connectorDashArray(canvasThemePreset(theme))).toBe("11.88 4.38");
  });
});

describe("pinned title chip with icon (a stored detail never paints)", () => {
  it("live: flush inside the 2px frame, right + bottom edges, the icon tile, the uppercased title alone", async () => {
    const chip = (await renderLive("schematic-light")).querySelector<HTMLElement>('[data-canvas-section-title-chip="outer"]')!;
    // The schematic section frame is 2px since stage B round 4 (at 1.5px
    // sibling sections parted by a thin line), so the chip sits 2px in.
    expect(chip.style.left).toBe("102px");
    expect(chip.style.top).toBe("82px");
    // 27px outer extent from the section's top edge, less the 2px frame.
    expect(chip.style.height).toBe("25px");
    expect(chip.style.borderWidth).toBe("0px 1.5px 1.5px 0px");
    // The frame's inner corner: the 2px frame corner less its 2px border.
    expect(chip.style.borderTopLeftRadius).toBe("0px");
    expect(chip.style.borderTopRightRadius).toBe("0px");
    expect(chip.style.borderBottomRightRadius).toBe("2px");
    expect(chip.style.borderBottomLeftRadius).toBe("0px");
    expect(chip.style.padding).toBe("0px 10px 0px 6px");
    expect(chip.style.textTransform).toBe("uppercase");
    expect(chip.style.fontFamily).toContain("IBM Plex Mono");
    const [icon, title] = [...chip.children];
    expect(icon?.getAttribute("data-canvas-section-icon")).toBe("brand-bun");
    expect(title?.textContent).toBe("Bun services");
    expect(chip.textContent).not.toContain("127.0.0.1");
  });

  it("static: the same box at the same origin, edges, icon, and title", async () => {
    const svg = staticSvg("schematic-light");
    // Fill path from the frame's inner corner (square: the 2px frame corner less its 2px border) at (102, 82).
    expect(svg).toContain('<path d="M102 82H');
    // Title at box x + 28 (6 lead + 16 tile + 6 gap), centered in the 25px box less its bottom edge.
    expect(svg).toContain('x="130" y="93.75" fill="#1F1F1F" font-size="14" font-weight="600"');
    expect(svg).toMatch(/>BUN SERVICES<\/text>/);
    // 12 tracked Plex Mono cells, 114.24px → 114.25 in layout units; the stored detail paints nothing.
    const titleWidth = measureWidth("BUN SERVICES", { family: "IBM Plex Mono", size: 14, weight: 600, letterSpacing: 1.12 });
    expect(titleWidth).toBe(114.25);
    expect(svg).not.toContain("127.0.0.1");
    // The 16px icon box sits 6px in, centered on the content line (93.75). Bun is a brand logo: its
    // full-color mark, set in its optical box, drawn bare and filling the box. The header tile and its
    // 11px glyph read as a smudge at 1:1 (stage B round 0: fable on 11 and 13), so no tile is drawn.
    expect(svg).not.toContain('<rect x="108" y="86" width="15" height="15"');
    expect(svg).toContain('transform="translate(108 85.75) scale(0.0573) translate(11.6751 27.4726)" fill="#000000"');
    expect(svg).toContain('fill="#FBF0DF"');
    // Only the right and bottom edges are stroked, inside the box like a CSS border
    // (box: 6 lead + 22 icon + 114.25 title + 10 + 1.5 edge).
    expect(svg).toMatch(/<path d="M255 82V105A1\.25 1\.25 0 0 1 253\.75 106\.25H102" fill="none" stroke="rgba\(13, 113, 100, 0\.5\)" stroke-width="1\.5"/);
  });

  it("figjam keeps the floating chip markup for a plain title (live and static)", async () => {
    const plain: InteractiveCanvasDocument = {
      ...themedDocument(),
      objects: themedDocument().objects.map((object) =>
        object.id === "outer" ? { ...object, icon: undefined, detail: undefined } : object,
      ),
    };
    const { container } = await mountStage({ document: plain, viewport: VIEWPORT, canvasStyle: { theme: "figjam" }, feedback: "none" });
    const chip = container.querySelector<HTMLElement>('[data-canvas-section-title-chip="outer"]')!;
    expect(chip.style.left).toBe("103px");
    expect(chip.getAttribute("style")).not.toContain("height");
    expect(chip.innerHTML).toBe("<span>Bun services</span>");
    // The static chip is the measured title (Inter Bold 16) + 10px padding a
    // side + the 1.5px borders, stroked on its centerline — no char-count estimate.
    const title = measureWidth("Bun services", { family: "Inter", size: 16, weight: 700 });
    const width = Math.round((title + 20 + 3 - 1.5) * 100) / 100;
    expect(renderDocumentToSvg(plain, { canvasStyle: { theme: "figjam" } }).svg).toContain(
      `x="103.75" y="83.75" width="${width}" height="25.5" rx="2" fill="#C6FAF6" stroke="#369E94" stroke-width="1.5"`,
    );
  });
});

const TitleEditorMessage = UiSchema.TaggedEnum({ EditedTitle: {} });
const edited = () => TitleEditorMessage.EditedTitle();

describe("in-place section title editor", () => {
  /** The stage with the title editor open on `outer` (its at-rest chip hidden, as in the editor). */
  async function editing(theme?: CanvasThemeId): Promise<HTMLInputElement> {
    const document = themedDocument();
    const target = document.objects.find((object) => object.id === "outer")!;
    const canvasStyle = theme ? { theme } : undefined;
    const style = resolveStageStyle(canvasStyle);
    // The title editor holds a focus mount, which a stage harness overlay
    // cannot carry, so a tiny host draws the stage with the editor in its
    // world overlay. The editor's callbacks never fire here (nothing types).
    const TitleEditorStage = Html.component({
      name: "TitleEditorStage",
      model: Schema.Null,
      message: TitleEditorMessage,
    }).make({
      init: () => null,
      update: { EditedTitle: ($) => $.model },
      view: (h) =>
        CanvasStage(h, {
          document,
          viewport: VIEWPORT,
          style,
          editingTextObjectId: target.id,
          worldOverlay: TextEditingOverlay(h, {
            state: {
              labelEditConnectionId: null,
              labelEditValue: "",
              objectTextEditId: target.id,
              objectTextEditValue: target.text,
            },
            document,
            zoom: 1,
            style,
            sectionDepths: stageSectionDepths(document),
            onChangeObjectText: edited,
            onCommitObjectText: edited,
            onCancelObjectText: edited,
            onChangeLabel: edited,
            onCommitLabel: edited,
            onCancelLabel: edited,
          }),
        }),
    });
    const { container } = await mountView(TitleEditorStage, {});
    return container.querySelector<HTMLInputElement>('input[data-canvas-section-title-editor="outer"]')!;
  }

  it("pinned: the input takes the chip's box and edges, and its text starts where the title does (past the icon)", async () => {
    const input = await editing("schematic-light");
    expect(input.style.left).toBe("102px");
    expect(input.style.top).toBe("82px");
    expect(input.style.height).toBe("25px");
    expect(input.style.borderWidth).toBe("0px 1.5px 1.5px 0px");
    expect(input.style.padding).toBe("0px 10px 0px 28px");
    expect(input.style.fontFamily).toContain("IBM Plex Mono");
    expect(input.style.textTransform).toBe("uppercase");
    // The chip fill at its depth — the same color the static chip paints
    // (stage C: the lighter tab Ford picked from mockup2, 0.045 L under its section).
    expect(input.style.background).toBe("#D1F2F2");
    expect(staticSvg("schematic-light")).toContain('fill="#D1F2F2"/>');
  });

  it("floating (figjam): the original inset chip editor", async () => {
    const input = await editing("figjam");
    expect(input.style.left).toBe("103px");
    expect(input.style.top).toBe("83px");
    expect(input.style.height).toBe("27px");
    // The section's icon pushes the title past a 16px glyph + 6px gap.
    expect(input.style.padding).toBe("0px 10px 0px 28px");
  });
});

describe("connector label chip per theme", () => {
  it("schematic: a 26px mono chip sized to the measured label + 0.5em padding a side, live == static", async () => {
    // "HTTP" at 15px: 4 Plex Mono cells (36px) + 2 × 7.5.
    const width = measureWidth("HTTP", { family: "IBM Plex Mono", size: 15, weight: 600 }) + 2 * 7.5;
    expect(width).toBe(51);
    const container = await renderLive("schematic-light");
    const rect = container.querySelector('[data-canvas-connection-label="edge"] rect')!;
    expect(Number(rect.getAttribute("width"))).toBe(width);
    expect(rect.getAttribute("height")).toBe("26");
    expect(rect.getAttribute("fill")).toBe("#FDFDFD");
    expect(rect.getAttribute("stroke")).toBe("#838280"); // the hairline 70% toward the gray wire's stroke
    const text = container.querySelector('[data-canvas-connection-label="edge"] text')!;
    expect(text.getAttribute("font-family")).toContain("IBM Plex Mono");
    // A neutral wire's chip text is the name color, not the body gray: the body gray read thin and
    // light beside the node names (stage B round 0: fable on 12).
    expect(text.getAttribute("fill")).toBe("#1F1F1F");
    expect(text.getAttribute("font-size")).toBe("15");
    // Medium, was SemiBold: the bolder mono chip competed with the node names (stage B round 4: astra).
    expect(text.getAttribute("font-weight")).toBe("500");

    const svg = staticSvg("schematic-light");
    const chip = [...svg.matchAll(/<rect ([^>]*?)\/><text ([^>]*)>HTTP<\/text>/g)][0]!;
    expect(attributesOf(chip[1]!)).toMatchObject({ width: "51", height: "26", fill: "#FDFDFD", stroke: "#838280" });
    expect(attributesOf(chip[2]!)).toMatchObject({ fill: "#1F1F1F", "font-size": "15", "font-weight": "500" });
  });

  it("figjam: the 30px sans chip with black text (live now matches static)", async () => {
    const container = await renderLive("figjam");
    const rect = container.querySelector('[data-canvas-connection-label="edge"] rect')!;
    // "HTTP" measured in Inter Bold 16 + 12px a side (the old 0.6em estimate said 62.4).
    expect(rect.getAttribute("width")).toBe(String(measureWidth("HTTP", { family: "Inter", size: 16, weight: 700 }) + 24));
    expect(Number(rect.getAttribute("width"))).toBe(67.6875);
    expect(rect.getAttribute("height")).toBe("30");
    const text = container.querySelector('[data-canvas-connection-label="edge"] text')!;
    expect(text.getAttribute("fill")).toBe("#000000");
    expect(text.hasAttribute("font-family")).toBe(false);
  });
});

describe("card stickies", () => {
  it("live: light boards paint a tinted callout with its hue's rule, a tinted edge and a two-layer lift", async () => {
    const note = (await renderLive("schematic-light")).querySelector<HTMLElement>('[data-canvas-object-id="note"]')!;
    const paint = resolveStickyPaint("yellow", canvasThemePreset("schematic-light"));
    expect(note.style.background).toBe(
      `linear-gradient(to right, transparent 1px, ${paint.rule} 1px, ${paint.rule} 5px, transparent 5px) ${paint.fill}`,
    );
    expect(note.style.boxShadow).toBe(
      `inset 0 0 0 1px ${paint.border}, 0 1px 2px ${paint.cardShadow}, 0 2px 6px ${paint.cardShadow}`,
    );
  });

  it("static: the same callout with 2px corners, the rule, the edge and the two-layer lift filter", async () => {
    const svg = staticSvg("schematic-light");
    const style = canvasThemePreset("schematic-light");
    const paint = resolveStickyPaint("yellow", style);
    const opacity = parseColor(paint.cardShadow!)!.a;
    expect(svg).toContain(
      `<feOffset in="b0" dy="1" result="o0"/><feFlood flood-color="${style.textColor}" flood-opacity="${opacity}" result="f0"/>`,
    );
    expect(svg).toContain('<feGaussianBlur in="SourceAlpha" stdDeviation="3" result="b1"/><feOffset in="b1" dy="2" result="o1"/>');
    expect(svg).toContain(
      `<rect x="900" y="80" width="240" height="160" rx="2" fill="${paint.fill}" filter="url(#theme-board-card-sticky-shadow)"/>`,
    );
    expect(svg).toContain(
      `<path d="M901 80.27A2 2 0 0 1 902 80H905V240H902A2 2 0 0 1 901 239.73Z" fill="${paint.rule}"/><rect x="900.5" y="80.5" width="239" height="159" rx="1.5" fill="none" stroke="${paint.border}" stroke-width="1"/>`,
    );
  });

  it("dark boards: a straight 4px neutral rule inside the hairline, live and static", async () => {
    const note = (await renderLive("schematic-dark")).querySelector<HTMLElement>('[data-canvas-object-id="note"]')!;
    // The rule is a background strip the corner radius clips, so its inner edge never curls into a hook.
    expect(note.style.background).toBe(
      "linear-gradient(to right, transparent 1px, #9198A1 1px, #9198A1 5px, transparent 5px) #32363E",
    );
    // x 901 to 904: only its ends follow the corner arcs, its inner edge is one straight line,
    // and it paints before the hairline, as the live background strip sits under the inset shadow.
    expect(staticSvg("schematic-dark")).toContain(
      '<path d="M901 80.27A2 2 0 0 1 902 80H905V240H902A2 2 0 0 1 901 239.73Z" fill="#9198A1"/><rect x="900.5" y="80.5"',
    );
  });

  it("dark boards: a card note has no lift (its raised card fill sets it off)", async () => {
    expect(staticSvg("schematic-dark")).not.toContain("card-sticky-shadow");
  });

  it("schematic note text reads under the node names: 16px on a 24px pitch, ink on the card at 4.5:1 or more", async () => {
    const style = canvasThemePreset("schematic-light");
    const svg = staticSvg("schematic-light");
    expect(svg).toContain('<text fill="#1F1F1F" font-size="16" font-weight="400"');
    expect(style.stickyFontSizePx).toBeLessThan(style.textFontSizePx);
    expect(contrastRatio(style.textColor, resolveStickyPaint("yellow", style).fill)).toBeGreaterThanOrEqual(4.5);
    const dark = canvasThemePreset("schematic-dark");
    expect(contrastRatio(dark.textColor, dark.cardFill)).toBeGreaterThanOrEqual(4.5);
  });
});
