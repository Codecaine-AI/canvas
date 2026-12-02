import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "@codecaine-ai/canvas";
import type { Html } from "@effect/ui/html";
import { AnnotationsSection } from "./_components/AnnotationsSection";
import { Empty } from "./_components/Empty";
import { LastChangeSection } from "./_components/LastChangeSection";
import { Section } from "./_components/Section";
import { SelectionSection } from "./_components/SelectionSection";
import { ViewportSection } from "./_components/ViewportSection";
import type { EditorSnapshot } from "./types";
import { annotationRect, rectsIntersect, selectedObjectIds, toRect, unionRects } from "./utils";

/**
 * The dev rail (HARNESS-SETUP-PLAN.md §2b "The dev rail") — a right-docked
 * sidebar on the canvas route, behind the dev-pages flag, showing live editor
 * internals: selection, viewport, last change (halo debugging), annotations,
 * and the agent snapshot — the invoke payload the agent would receive right
 * now. The session section is a placeholder until the agent service exists.
 *
 * Fed by the editor's EditorStateChanged event; until the first one arrives
 * nothing is selected and the viewport is unknown. Fixed overlay with its
 * own scroll; it never intercepts events outside its own box, so the canvas
 * underneath is undisturbed.
 */

export type DevRailProps<M> = {
  /** The document as last edited. */
  board: InteractiveCanvasDocument;
  editorState: EditorSnapshot | null;
  open: boolean;
  onOpen: M;
  onClose: M;
};

export const DevRail = <M>(h: Html.H<M>, { board, editorState, open, onOpen, onClose }: DevRailProps<M>) => {
  if (!open) {
    return h.button
      .attr("type", "button")
      .on("click", onOpen)
      .attr("title", "Open the dev rail")
      .attr("data-canvas-chrome", "true")
      .class(
        "fixed right-0 top-1/2 z-raised -translate-y-1/2 rounded-l border border-r-0 border-border bg-card px-1.5 py-3 text-micro font-medium uppercase tracking-micro text-muted-foreground shadow-glass transition-colors hover:text-foreground",
      )
      .style({ writingMode: "vertical-rl" })
      .children("Dev");
  }

  const selection = editorState?.selection ?? { kind: "none" as const };
  const viewport = editorState?.viewport ?? null;
  const scopeObjectIds = selectedObjectIds(selection);
  const selectedObjects = scopeObjectIds
    .map((id) => board.objects.find((object) => object.id === id))
    .filter((object): object is InteractiveCanvasObject => object !== undefined);
  const selectionBounds = unionRects(selectedObjects.map((object) => toRect(object.geometry)));

  // Connections crossing the selection boundary: exactly one endpoint inside
  // the scope. TODO(plan §2 scope.ts): section descendants join the scope
  // when the real Ring 0/1/2 scoping lands in the agent pipeline.
  const scope = new Set(scopeObjectIds);
  const boundaryConnectionCount = scope.size === 0
    ? 0
    : board.connections.filter((connection) => scope.has(connection.from.objectId) !== scope.has(connection.to.objectId)).length;

  const annotations = board.annotations ?? [];
  const annotationsInScope = selectionBounds
    ? annotations.filter((annotation) => {
      const rect = annotationRect(annotation, board);
      return rect ? rectsIntersect(rect, selectionBounds) : false;
    })
    : [];

  // The invoke payload as the plan defines it (§4 POST .../agent/sessions).
  // TODO(next wave): instruction comes from the invoke popover and
  // baselineHash from the saved file once the agent service exists.
  const agentSnapshot = {
    scopeObjectIds,
    boundaryConnectionCount,
    annotations: annotationsInScope.map((annotation) => ({
      id: annotation.id,
      intent: annotation.intent,
      status: annotation.status,
      body: annotation.body,
    })),
    viewport,
  };

  return h.aside
    .attr("data-canvas-chrome", "true")
    .class("fixed inset-y-0 right-0 z-raised flex w-80 flex-col border-l border-border bg-card shadow-glass")
    .children(
      h.header.class("flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3").children(
        h.h2.class("truncate text-ui-md font-semibold leading-title text-ink").children("Dev rail"),
        h.button
          .attr("type", "button")
          .on("click", onClose)
          .class("rounded px-2 py-1 text-ui-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground")
          .children("Close"),
      ),
      h.div.class("flex-1 space-y-4 overflow-y-auto overscroll-contain p-3").children(
        SelectionSection(h, { selection, selectedObjects, selectionBounds }).key("selection"),
        ViewportSection(h, viewport).key("viewport"),
        LastChangeSection(h, editorState?.lastChange).key("last-change"),
        AnnotationsSection(h, annotations).key("annotations"),
        Section(h, {
          title: "Agent snapshot",
          children: [
            h.pre
              .class("overflow-x-auto rounded border border-border bg-muted p-2 font-mono text-micro leading-ui")
              .children(JSON.stringify(agentSnapshot, null, 2)),
          ],
        }).key("agent-snapshot"),
        Section(h, { title: "Session", children: [Empty(h, "No session running.")] }).key("session"),
      ),
    );
};
