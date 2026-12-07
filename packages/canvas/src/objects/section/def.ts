import { placeAttrs } from "@codecaine-ai/design-system/place";
import type { Html } from "@effect/ui/html";
import { resolveSectionPaint } from "../../theme/palette";
import { FIRST_USE_COLORS, objectTypeDefaults } from "../../state/schema/object-defaults";
import { sectionDashedFrame } from "../../connectors/def";
import { BBOX_OUTLINE } from "../geometry";
import { px, resolveObjectBorderWidth } from "../object-shell";
import { sectionDepthOf, type ObjectDef, type ObjectNode, type ObjectRenderArgs } from "../object-def";
import { TITLE_CHIP, TITLE_CHIP_TEXT_SLOT } from "../text-slots";
import { DEFAULT_CANVAS_STYLE } from "../../theme/canvas-style";
import { canvasStyleCssVar } from "../../theme/canvas-style-context";
import { SECTION_TOOLBAR } from "./toolbar";

/**
 * DEFAULT section frame geometry (back-compat export). The live radius and
 * border width come from the workspace canvas style
 * (`CanvasStyle.sectionCornerRadiusPx` / `sectionBorderWidthPx`, read via
 * ObjectRenderArgs.style). The title CHIP's geometry/typography/scale live on the
 * "title-chip" text-slot preset (objects/text-slots.ts TITLE_CHIP) — the
 * single source the at-rest chip, the in-place title editor, and this def's
 * CSS all consume.
 */
const SECTION_GEOMETRY = {
  cornerRadiusPx: DEFAULT_CANVAS_STYLE.sectionCornerRadiusPx,
  borderWidthPx: DEFAULT_CANVAS_STYLE.sectionBorderWidthPx,
} as const;

/**
 * FigJam section (W2) — a large tinted backdrop with a title chip in the
 * top-left corner, per the title-chip slot preset. Deliberately NOT built on
 * the generic button/label trim the shape family shares: sections have no
 * centered text, no shadow, and no edge ports.
 *
 * CanvasStage owns the title chip layer; this renderer is only the section
 * body/backdrop and optional dashed frame.
 */
const SectionObjectView = <M>(h: Html.H<M>, args: ObjectRenderArgs): ObjectNode<M> => {
  const { object, selected, dropTarget, editable } = args;
  // The color pick at this nesting depth resolves through the theme's
  // section paint (theme/palette.ts resolveSectionPaint): figjam's flat wash
  // with the frame border = the title chip's FILL color (§3.2), or the
  // layer-cake tint that deepens per level with an ink frame.
  const canvasStyle = args.style;
  const paint = resolveSectionPaint(
    object.color ?? FIRST_USE_COLORS.section,
    sectionDepthOf(args, object.id),
    canvasStyle,
  );
  const borderColor = paint.border;
  const borderStyle = object.style?.strokeStyle ?? "solid";
  const borderWidth = resolveObjectBorderWidth(object, "section", "painted", undefined, canvasStyle);
  const frame = sectionDashedFrame(object.style?.strokeWidth ?? canvasStyle.sectionBorderWidthPx, canvasStyle);
  const cornerRadius = canvasStyle.sectionCornerRadiusPx;
  const title = object.text;
  return h.button
    .attr("type", "button")
    .attrs(placeAttrs("canvas-object", object.id))
    .class("interactive-canvas-object interactive-canvas-object-section")
    .attr("data-docs-target", "true")
    .attr("data-docs-target-type", "canvas-section")
    .attr("data-source-id", object.id)
    .attr("data-docs-target-label", `canvas: ${title}`)
    .attr("data-canvas-object-id", object.id)
    .attr("data-canvas-object-type", object.type)
    .attr("data-canvas-object-shape", "section")
    .attr("data-selected", selected ? "true" : undefined)
    .attr("data-drop-target", dropTarget ? "true" : undefined)
    .attr("data-editable", editable ? "true" : undefined)
    .attr("aria-label", title)
    .style({
      left: `${object.geometry.x}px`,
      top: `${object.geometry.y}px`,
      width: `${object.geometry.width}px`,
      height: `${object.geometry.height}px`,
      background: paint.fill,
      borderColor,
      borderStyle,
      borderWidth: px(borderWidth),
      borderRadius: px(cornerRadius),
      // W4 z-layering: section backdrops stay below the connector layer (z 1).
      zIndex: "0",
    })
    .children(
      borderStyle === "dashed" &&
        h.svg
          .attr("aria-hidden", "true")
          .attr("data-section-border-dash", "")
          .style({
            position: "absolute",
            inset: "0",
            width: "100%",
            height: "100%",
            overflow: "visible",
            pointerEvents: "none",
          })
          .children(
            h.rect
              .attr("x", String(frame.strokeWidth / 2))
              .attr("y", String(frame.strokeWidth / 2))
              .attr("width", `calc(100% - ${frame.strokeWidth}px)`)
              .attr("height", `calc(100% - ${frame.strokeWidth}px)`)
              .attr("rx", String(cornerRadius))
              .attr("ry", String(cornerRadius))
              .attr("fill", "none")
              .attr("stroke", borderColor)
              .attr("stroke-width", String(frame.strokeWidth))
              .attr("stroke-dasharray", frame.dashArray),
          ),
    );
};

export const sectionDef: ObjectDef = {
  kind: "section",
  render: SectionObjectView,
  css: `
        /* W2 — section: tint fill, subtle border (= chip fill), no shadow, no
           button-style trim; the floating title chip renders in CanvasStage's
           section-header layer. */
        .interactive-canvas-object-section {
          border-style: solid;
          border-width: ${canvasStyleCssVar("sectionBorderWidthPx")};
          border-radius: ${canvasStyleCssVar("sectionCornerRadiusPx")};
          padding: 0;
          box-shadow: none;
          align-items: stretch;
          justify-content: flex-start;
        }
        /* Drop-target state while a drag hovers this section: keep the section's
           2px outline weight (softer than the generic shape drop glow) with a
           faint wash of the board's ink (a stage mark takes the board's
           colors, not the app theme's) so the capture area reads without
           shouting. */
        .interactive-canvas-object-section[data-drop-target="true"] {
          outline: 2px solid ${canvasStyleCssVar("textColor")};
          outline-offset: 2px;
          box-shadow: 0 0 0 4px color-mix(in oklab, ${canvasStyleCssVar("textColor")} 16%, transparent);
        }
        .interactive-canvas-section-title-chip {
          position: absolute;
          box-sizing: border-box;
          left: ${TITLE_CHIP.insetFromSectionCornerPx}px;
          top: ${TITLE_CHIP.insetFromSectionCornerPx}px;
          height: ${TITLE_CHIP.heightPx}px;
          display: flex;
          align-items: center;
          border-style: solid;
          border-width: ${canvasStyleCssVar("titleChipBorderWidthPx")};
          border-radius: ${canvasStyleCssVar("titleChipCornerRadiusPx")};
          padding: 0 ${TITLE_CHIP.paddingXPx}px;
          font-size: ${TITLE_CHIP.fontSizePx}px;
          font-weight: ${TITLE_CHIP.fontWeight};
          transform-origin: top left;
          color: ${TITLE_CHIP.textColor};
          white-space: nowrap;
          overflow: hidden;
        }
        /* Zoomed-out truncation: the chip's max-width caps the scaled chip to
           its section's inner width; the flex-item inner span turns the
           overflow into an ellipsis instead of a mid-letter clip. */
        .interactive-canvas-section-title-chip > span {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
`,
  // Stamped from the schema-vocabulary defaults leaf (P4); sections default
  // large there (a container-like footprint reads better than a shape-sized
  // default).
  defaults: objectTypeDefaults("section"),
  colorRole: "section",
  buttonBorder: "painted",
  // Sections get corner-only handles; locked sections refuse resize/drag.
  handles: "corners",
  outline: BBOX_OUTLINE,
  // Section membership is a persisted, auto-managed parentId (assigned on
  // drop into a section, cleared on drop onto open canvas); dragging a
  // section carries its transitive parentId descendants along.
  dragCapture: "descendants",
  toolbar: SECTION_TOOLBAR,
  textSlot: TITLE_CHIP_TEXT_SLOT,
  textEditing: { editable: true },
};
