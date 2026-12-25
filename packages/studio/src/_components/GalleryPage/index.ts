import { backendSwitches as switchCount } from "@codecaine-ai/text-measure";
import { Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema, Stream } from "effect";
import { ResolvedStyle } from "@/shared/schemas";
import "./styles.css";
import { OBJECT_TYPES } from "./constants";
import { backendSwitchesSince } from "./text-measure-version";
import type { GalleryGroup } from "./types";
import { buildGalleryGroups } from "./utils";
import { GalleryCard } from "./_components/GalleryCard";

/** The Object Gallery page's content; the app shell supplies its title and navigation. */

const GalleryPageProps = Schema.Struct({
  /** Workspace style settings (Style rail), so the gallery matches the boards. */
  canvasStyle: ResolvedStyle,
});

const GalleryPageModel = Schema.Struct({
  /** Counts text-measure backend switches seen while the page is open. */
  measureVersion: Schema.Number,
});

export const GalleryPageMessage = UiSchema.TaggedEnum({
  SwitchedTextMeasureBackend: {},
});

/** The tiles, and the backend switch count they were built at. The page can be closed when a switch comes. */
let built: { readonly version: number; readonly groups: ReadonlyArray<GalleryGroup> } | undefined;

/**
 * Tile documents are sized around measured caption bands
 * (belowExtendedBoundsPx): build them again when the measuring backend
 * switches (the bundled fonts finished loading).
 */
const currentGroups = (): ReadonlyArray<GalleryGroup> => {
  const version = switchCount();
  if (built === undefined || built.version !== version) built = { version, groups: buildGalleryGroups() };
  return built.groups;
};

export const GalleryPage = Html.component({
  name: "GalleryPage",
  props: GalleryPageProps,
  model: GalleryPageModel,
  message: GalleryPageMessage,
}).make({
  init: () => ({ measureVersion: 0 }),
  update: {
    SwitchedTextMeasureBackend: ($) => $.evolve({ measureVersion: (version) => version + 1 }),
  },
  subscriptions: () => [
    Subscription.make(
      "text-measure-backend",
      backendSwitchesSince(() => built?.version ?? switchCount()).pipe(Stream.map(() => GalleryPageMessage.SwitchedTextMeasureBackend())),
    ),
  ],
  view: (h) =>
    h.div.class("flex flex-col gap-6").children(
      h.p.class("text-ui-lg text-muted-foreground").children(
        `${OBJECT_TYPES.length} object types rendered through the real canvas viewer`,
      ),
      h.div
        .class("grid gap-4")
        // A track never wider than the lane, so a narrow window does not scroll sideways.
        .style({ gridTemplateColumns: "repeat(auto-fill, minmax(min(320px, 100%), 1fr))" })
        .children(
          currentGroups().map((group) =>
            GalleryCard(h, { group, canvasStyle: h.props.canvasStyle }).key(group.id)
          ),
        ),
    ),
});
