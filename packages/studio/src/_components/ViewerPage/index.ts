import { CanvasViewer } from "@codecaine-ai/canvas";
import { Button } from "@codecaine-ai/canvas/ui/button";
import { ArrowLeftIcon } from "@codecaine-ai/canvas/ui/icons";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { CanvasDocument, ResolvedStyle } from "@/shared/schemas";

/**
 * One board, read-only and full-bleed, outside the shell: /view with its
 * floating header, or /embed (the board alone).
 *
 * Events: `RequestedBack {}` (Back to boards) and `RequestedEdit {}` (Edit
 * board); the React page navigated itself.
 */

const ViewerPageProps = Schema.Struct({
  route: Schema.Struct({
    name: Schema.Literals(["view", "embed"]),
    id: Schema.String,
    view: Schema.optional(Schema.String),
  }),
  document: CanvasDocument,
  canvasStyle: ResolvedStyle,
});

export const ViewerPageMessage = UiSchema.TaggedEnum({
  ClickedBack: {},
  ClickedEdit: {},
});

export const ViewerPageEvents = UiSchema.TaggedEnum({
  RequestedBack: {},
  RequestedEdit: {},
});

export const ViewerPage = Html.component({
  name: "ViewerPage",
  props: ViewerPageProps,
  model: Schema.Null,
  message: ViewerPageMessage,
  events: ViewerPageEvents,
}).make({
  init: () => null,
  update: {
    ClickedBack: ($) => $.emit(ViewerPageEvents.RequestedBack()),
    ClickedEdit: ($) => $.emit(ViewerPageEvents.RequestedEdit()),
  },
  view: (h) => {
    const { route, document: board, canvasStyle } = h.props;
    const viewer = CanvasViewer(h, {
      props: route.view === undefined
        ? { document: board, interactive: true, bare: true, showNavigationControls: true, canvasStyle }
        : { document: board, view: route.view, interactive: true, bare: true, showNavigationControls: true, canvasStyle },
    });
    // The page behind the viewer is the board itself: a dark theme gets no light frame.
    const page = h.main.class("fixed inset-0 overflow-hidden").style({ background: canvasStyle.boardBackground });
    if (route.name === "embed") return page.children(viewer);
    return page.children(
      viewer,
      h.header
        .class("pointer-events-none absolute inset-x-0 top-0 z-panel flex items-start justify-between gap-3 p-4")
        .attr("data-canvas-chrome", "true")
        .children(
          h.div
            .class("pointer-events-auto flex min-w-0 items-center gap-2 rounded border border-border bg-background/95 p-1.5 shadow-glass backdrop-blur-glass")
            .children(
              Button(h, { size: "icon-sm", variant: "ghost" })
                .attr("type", "button")
                .attr("aria-label", "Back to boards")
                .attr("title", "Back to boards")
                .on("click", ViewerPageMessage.ClickedBack())
                .children(ArrowLeftIcon(h, { class: "h-4 w-4" })),
              h.span.class("max-w-[50vw] truncate px-1 text-ui-lg font-medium text-ink").children(board.title ?? board.id),
            ),
          Button(h, {
            size: "sm",
            variant: "outline",
            class: "pointer-events-auto bg-background/95 shadow-glass backdrop-blur-glass dark:bg-background/95",
          })
            .attr("type", "button")
            .on("click", ViewerPageMessage.ClickedEdit())
            .children("Edit board"),
        ),
    );
  },
});
