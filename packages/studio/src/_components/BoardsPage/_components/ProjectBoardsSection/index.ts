import { placeAttrs } from "@codecaine-ai/design-system/place";
import { Button } from "@codecaine-ai/canvas/ui/button";
import { LinkIcon } from "@codecaine-ai/canvas/ui/icons";
import { Input } from "@codecaine-ai/canvas/ui/input";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import {
  DEFAULT_PROJECT_SERVER_ORIGIN,
  listProjectBoards,
  normalizeProjectServerOrigin,
  PROJECT_SERVER_ORIGIN_STORAGE_KEY,
} from "@/shared/docs-server";
import { StudioBrowser } from "@/shared/studio-browser";

/**
 * "Project boards" list section — boards from a linked docs project's
 * docs-server, edited in place over HTTP (never copied into canvases/).
 * When the linked server is unreachable this stays a quiet one-liner.
 *
 * Events: `RequestedOpen { src }` asks the app to open a board (the React
 * section navigated to `/?src=` itself).
 */

const LIST_TIMEOUT = "4 seconds";

const ProjectBoard = Schema.Struct({
  src: Schema.String,
  canvas_path: Schema.String,
  id: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  updated_at: Schema.String,
});

const ProjectBoardsSectionModel = Schema.Struct({
  /** The linked server; empty until the stored origin is read. */
  origin: Schema.String,
  boards: Schema.Array(ProjectBoard),
  state: Schema.Literals(["loading", "idle", "offline"]),
  editingOrigin: Schema.Boolean,
  originDraft: Schema.String,
});

export const ProjectBoardsSectionMessage = UiSchema.TaggedEnum({
  CompletedReadProjectOrigin: { origin: Schema.String },
  SucceededListProjectBoards: { boards: Schema.Array(ProjectBoard) },
  FailedListProjectBoards: {},
  ClickedOrigin: {},
  UpdatedOriginDraft: { value: Schema.String },
  SubmittedOrigin: {},
  ClickedCancelOrigin: {},
  ClickedProjectBoard: { src: Schema.String },
});

export const ProjectBoardsSectionEvents = UiSchema.TaggedEnum({
  RequestedOpen: { src: Schema.String },
});

/** The origin field: focus moves to it when it opens. */
const OriginInput = Html.ref("ProjectOriginInput", "input");

/** The stored linked server origin, else http://localhost:4803. */
export class ReadProjectOrigin extends Command.Service<ReadProjectOrigin>()("studio/ReadProjectOrigin", {
  success: ProjectBoardsSectionMessage,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return () =>
      Effect.map(browser.readStorage(PROJECT_SERVER_ORIGIN_STORAGE_KEY), (stored) =>
        ProjectBoardsSectionMessage.CompletedReadProjectOrigin({
          origin: (stored ? normalizeProjectServerOrigin(stored) : null) ?? DEFAULT_PROJECT_SERVER_ORIGIN,
        }));
  }));
}

export class StoreProjectOrigin extends Command.Service<StoreProjectOrigin>()("studio/StoreProjectOrigin", {
  args: { origin: Schema.String },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return ({ origin }) => Effect.as(browser.writeStorage(PROJECT_SERVER_ORIGIN_STORAGE_KEY, origin), Component.noop);
  }));
}

/** The linked project's boards, newest first. A server down or unreachable answers within 4 s. */
export class ListProjectBoards extends Command.Service<ListProjectBoards>()("studio/ListProjectBoards", {
  args: { origin: Schema.String },
  success: ProjectBoardsSectionMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ origin }: { readonly origin: string }) =>
    listProjectBoards(origin).pipe(
      Effect.timeout(LIST_TIMEOUT),
      Effect.match({
        onSuccess: (boards) =>
          ProjectBoardsSectionMessage.SucceededListProjectBoards({
            boards: [...boards].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
          }),
        // Server down or unreachable — quiet not-connected state, no error spam.
        onFailure: () => ProjectBoardsSectionMessage.FailedListProjectBoards(),
      }),
    )
  ));
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const ProjectBoardsSectionDef = Html.component({
  name: "ProjectBoardsSection",
  model: ProjectBoardsSectionModel,
  message: ProjectBoardsSectionMessage,
  events: ProjectBoardsSectionEvents,
});

export const ProjectBoardsSectionNoDeps = ProjectBoardsSectionDef.make({
  init: ($) =>
    $.set({ origin: "", boards: [], state: "loading", editingOrigin: false, originDraft: "" }).run(ReadProjectOrigin.make()),
  update: {
    CompletedReadProjectOrigin: ($, { origin }) =>
      $.evolve({ origin, originDraft: origin, state: "loading" }).run(ListProjectBoards.make({ origin })),
    SucceededListProjectBoards: ($, { boards }) => $.evolve({ boards, state: "idle" }),
    FailedListProjectBoards: ($) => $.evolve({ boards: [], state: "offline" }),
    ClickedOrigin: ($) =>
      $.evolve({ editingOrigin: true })
        .run(HtmlCommand.Focus.make({ ref: OriginInput, options: { preventScroll: false } }).pipe(Command.asNoop)),
    UpdatedOriginDraft: ($, { value }) => $.evolve({ originDraft: value }),
    SubmittedOrigin: ($) => {
      const normalized = normalizeProjectServerOrigin($.model.originDraft);
      if (!normalized) return $.model;
      return $.evolve({ originDraft: normalized, editingOrigin: false, origin: normalized, state: "loading" })
        .run(StoreProjectOrigin.make({ origin: normalized }))
        .run(ListProjectBoards.make({ origin: normalized }));
    },
    ClickedCancelOrigin: ($) => $.evolve({ originDraft: $.model.origin, editingOrigin: false }),
    ClickedProjectBoard: ($, { src }) => $.emit(ProjectBoardsSectionEvents.RequestedOpen({ src })),
  },
  view: (h, model) =>
    h.section.children(
      h.div.class("mb-3 flex flex-wrap items-center justify-between gap-3").children(
        h.h2.class("text-ui-xs font-medium uppercase tracking-micro text-muted-foreground").children("Project boards"),
        model.editingOrigin
          ? h.form
            .key("origin-form")
            .on("submit", ProjectBoardsSectionMessage.SubmittedOrigin())
            .class("flex items-center gap-2")
            .children(
              Input(h, { class: "h-8 w-56 text-ui-xs" })
                .ref(OriginInput)
                .value(model.originDraft)
                .attr("placeholder", "http://localhost:4803")
                .attr("aria-label", "Linked project server origin")
                .on("input", ({ value }) => ProjectBoardsSectionMessage.UpdatedOriginDraft({ value })),
              Button(h, { size: "sm", variant: "outline" }).attr("type", "submit").children("Save"),
              Button(h, { size: "sm", variant: "ghost" })
                .attr("type", "button")
                .on("click", ProjectBoardsSectionMessage.ClickedCancelOrigin())
                .children("Cancel"),
            )
          : h.button
            .key("origin")
            .attr("type", "button")
            .on("click", ProjectBoardsSectionMessage.ClickedOrigin())
            .attr("title", "Change the linked project server")
            .class(
              "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded px-2 py-1 text-ui-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            )
            .children(
              LinkIcon(h, { class: "h-3.5 w-3.5 shrink-0" }),
              h.span.class("min-w-0 truncate").children(model.origin),
            ),
      ),
      model.state === "loading"
        ? h.p.class("text-ui-lg text-muted-foreground").children("Loading project boards...")
        : model.state === "offline"
        ? h.p.class("text-ui-lg text-muted-foreground wrap-break-word").children(`No linked project connected at ${model.origin}.`)
        : model.boards.length === 0
        ? h.p.class("text-ui-lg text-muted-foreground").children("The linked project has no canvas boards yet.")
        : h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-3").children(
          model.boards.map((board) =>
            h.button
              .key(board.src)
              .attr("type", "button")
              .attrs(board.id === null ? {} : placeAttrs("board", board.id))
              .on("click", ProjectBoardsSectionMessage.ClickedProjectBoard({ src: board.src }))
              .class("group overflow-hidden rounded border border-border bg-card text-left transition-colors hover:bg-muted/50")
              .children(
                h.span.class("block px-4 py-3").children(
                  h.span.class("block truncate text-ui-lg font-medium text-ink").children(board.title ?? board.id ?? board.src),
                  h.span.class("mt-1 block truncate font-mono text-ui-2xs text-muted-foreground").children(board.src),
                  h.span.class("mt-1 block text-ui-2xs text-muted-foreground").children(
                    `Updated ${formatUpdatedAt(board.updated_at)}`,
                  ),
                ),
              )
          ),
        ),
    ),
});

export const ProjectBoardsSection = ProjectBoardsSectionNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(ReadProjectOrigin.layer, StoreProjectOrigin.layer, ListProjectBoards.layer).pipe(
      Layer.provide(StudioBrowser.layer),
    ),
  ),
);
