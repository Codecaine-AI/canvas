import { CanvasEditor, type CanvasSelection } from "@codecaine-ai/canvas";
import { Button } from "@codecaine-ai/canvas/ui/button";
import { ArrowLeftIcon } from "@codecaine-ai/canvas/ui/icons";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import {
  CanvasDocument,
  PaletteColor,
  ProjectSaveIssue,
  ResolvedStyle,
  StyleKey,
  StyleOverrides,
  StyleSettings,
  ThemeId,
  TokenValue,
} from "@/shared/schemas";
import { DevRail } from "./_components/DevRail";
import type { EditorSnapshot } from "./_components/DevRail/types";
import { EditorActions } from "./_components/EditorActions";
import { EditorOverlay } from "./_components/EditorOverlay";
import { StyleRail } from "./_components/StyleRail";

/**
 * The full-screen board editor, outside the shell: the canvas package's
 * editor with the Style rail, the save-issue overlay, and (dev pages) the
 * Dev rail. App owns the board, the panels and the style settings; the page
 * owns the dev rail and the editor's live state it shows.
 *
 * | Part and control                | Event                                    |
 * |---------------------------------|------------------------------------------|
 * | editor, on each document change | DocumentChanged { document }             |
 * | Back button                     | RequestedBack {}                         |
 * | Inspect button                  | RequestedInspectorToggle {}              |
 * | Style button                    | RequestedStyleToggle {}                  |
 * | Style rail: close               | RequestedStyleClose {}                   |
 * | Style rail: theme card          | SelectedTheme { theme }                  |
 * | Style rail: token control       | Changed { key, value, paletteColor? }    |
 * | Style rail: override dot        | RequestedResetKey { key, paletteColor? } |
 * | Style rail: reset footer        | RequestedResetTheme {}                   |
 * | Reload, project board           | RequestedProjectReload {}                |
 * | Reload, local board             | RequestedLocalReload {}                  |
 * | Keep mine                       | RequestedKeepMine {}                     |
 */

const EditorSnapshotSchema = Schema.declare(
  (value: unknown): value is EditorSnapshot => typeof value === "object" && value !== null && "selection" in value,
);

const EditorPageProps = Schema.Struct({
  /** A local board (/canvas/<id>), else a linked project's board (/?src=). */
  isLocalBoard: Schema.Boolean,
  /** The document the editor opens with. */
  document: CanvasDocument,
  /** Bumped by an in-place reload: the editor loads `document` again and keeps its camera. */
  documentRevision: Schema.String,
  /** The document as last edited, for the dev rail; null without dev pages. */
  activeDocument: Schema.NullOr(CanvasDocument),
  settings: StyleSettings,
  style: ResolvedStyle,
  overrides: StyleOverrides,
  showStyle: Schema.Boolean,
  showInspector: Schema.Boolean,
  diskConflict: Schema.Boolean,
  projectSaveIssue: ProjectSaveIssue,
  devPages: Schema.Boolean,
});

const EditorPageModel = Schema.Struct({
  /** The editor's live state, as its last EditorStateChanged reported it. */
  editorState: Schema.NullOr(EditorSnapshotSchema),
  devRailOpen: Schema.Boolean,
});

export const EditorPageMessage = UiSchema.TaggedEnum({
  ChangedEditorDocument: { document: CanvasDocument },
  ChangedEditorState: { state: EditorSnapshotSchema },
  ClickedBack: {},
  ClickedInspect: {},
  ClickedStyle: {},
  RequestedCloseStyleRail: {},
  SelectedStyleRailTheme: { theme: ThemeId },
  ChangedStyleRailToken: { key: StyleKey, value: TokenValue, paletteColor: Schema.optional(PaletteColor) },
  RequestedResetKeyStyleRail: { key: StyleKey, paletteColor: Schema.optional(PaletteColor) },
  RequestedResetThemeStyleRail: {},
  ClickedReloadProject: {},
  ClickedReloadLocal: {},
  ClickedKeepMine: {},
  ClickedOpenDevRail: {},
  ClickedCloseDevRail: {},
});

export const EditorPageEvents = UiSchema.TaggedEnum({
  DocumentChanged: { document: CanvasDocument },
  RequestedBack: {},
  RequestedInspectorToggle: {},
  RequestedStyleToggle: {},
  RequestedStyleClose: {},
  SelectedTheme: { theme: ThemeId },
  Changed: { key: StyleKey, value: TokenValue, paletteColor: Schema.optional(PaletteColor) },
  RequestedResetKey: { key: StyleKey, paletteColor: Schema.optional(PaletteColor) },
  RequestedResetTheme: {},
  RequestedProjectReload: {},
  RequestedLocalReload: {},
  RequestedKeepMine: {},
});

const EditorPageDef = Html.component({
  name: "EditorPage",
  props: EditorPageProps,
  model: EditorPageModel,
  message: EditorPageMessage,
  events: EditorPageEvents,
});

/** What the editor's EditorStateChanged reports, kept for the dev rail. */
const snapshotOf = (state: {
  readonly selection: CanvasSelection;
  readonly viewport: EditorSnapshot["viewport"];
  readonly lastChange?: EditorSnapshot["lastChange"];
}): EditorSnapshot =>
  state.lastChange === undefined
    ? { selection: state.selection, viewport: state.viewport }
    : { selection: state.selection, viewport: state.viewport, lastChange: state.lastChange };

export const EditorPage = EditorPageDef.make({
  init: () => ({ editorState: null, devRailOpen: false }),
  update: {
    ChangedEditorDocument: ($, changed) => $.emit(EditorPageEvents.DocumentChanged({ document: changed.document })),
    ChangedEditorState: ($, { state }) => $.evolve({ editorState: state }),
    ClickedBack: ($) => $.emit(EditorPageEvents.RequestedBack()),
    ClickedInspect: ($) => $.emit(EditorPageEvents.RequestedInspectorToggle()),
    ClickedStyle: ($) => $.emit(EditorPageEvents.RequestedStyleToggle()),
    RequestedCloseStyleRail: ($) => $.emit(EditorPageEvents.RequestedStyleClose()),
    SelectedStyleRailTheme: ($, { theme }) => $.emit(EditorPageEvents.SelectedTheme({ theme })),
    ChangedStyleRailToken: ($, { key, value, paletteColor }) =>
      $.emit(EditorPageEvents.Changed(paletteColor === undefined ? { key, value } : { key, value, paletteColor })),
    RequestedResetKeyStyleRail: ($, { key, paletteColor }) =>
      $.emit(EditorPageEvents.RequestedResetKey(paletteColor === undefined ? { key } : { key, paletteColor })),
    RequestedResetThemeStyleRail: ($) => $.emit(EditorPageEvents.RequestedResetTheme()),
    ClickedReloadProject: ($) => $.emit(EditorPageEvents.RequestedProjectReload()),
    ClickedReloadLocal: ($) => $.emit(EditorPageEvents.RequestedLocalReload()),
    ClickedKeepMine: ($) => $.emit(EditorPageEvents.RequestedKeepMine()),
    ClickedOpenDevRail: ($) => $.evolve({ devRailOpen: true }),
    ClickedCloseDevRail: ($) => $.evolve({ devRailOpen: false }),
  },
  view: (h, model) => {
    const props = h.props;
    const slots = {
      topBarLeading: [
        Button(h, { size: "icon-sm", variant: "ghost" })
          .attr("type", "button")
          .attr("aria-label", "Back to boards")
          .attr("title", "Back to boards")
          .on("click", EditorPageMessage.ClickedBack())
          .children(ArrowLeftIcon(h, { class: "h-4 w-4" })),
      ],
      topBarActions: EditorActions(h, {
        showStyle: props.showStyle,
        showInspector: props.showInspector,
        onToggleInspector: EditorPageMessage.ClickedInspect(),
        onToggleStyle: EditorPageMessage.ClickedStyle(),
      }),
      screenOverlay: EditorOverlay(h, {
        isLocalBoard: props.isLocalBoard,
        diskConflict: props.diskConflict,
        projectSaveIssue: props.projectSaveIssue,
        onReloadProject: EditorPageMessage.ClickedReloadProject(),
        onReloadLocal: EditorPageMessage.ClickedReloadLocal(),
        onKeepMine: EditorPageMessage.ClickedKeepMine(),
      }),
      // A side panel, not a screenOverlay: the overlay sits inside the
      // stage, where a click would hit-test the board under the rail and
      // the wheel would pan the board instead of scrolling the rail.
      sidePanel: props.showStyle
        ? StyleRail(h, {
          props: { settings: props.settings, style: props.style, overrides: props.overrides },
          onEmit: {
            SelectedTheme: ({ theme }) => EditorPageMessage.SelectedStyleRailTheme({ theme }),
            Changed: ({ key, value, paletteColor }) =>
              EditorPageMessage.ChangedStyleRailToken(paletteColor === undefined ? { key, value } : { key, value, paletteColor }),
            RequestedResetKey: ({ key, paletteColor }) =>
              EditorPageMessage.RequestedResetKeyStyleRail(paletteColor === undefined ? { key } : { key, paletteColor }),
            RequestedResetTheme: () => EditorPageMessage.RequestedResetThemeStyleRail(),
            RequestedClose: () => EditorPageMessage.RequestedCloseStyleRail(),
          },
        })
        : null,
    };
    return h.div.class("min-h-screen bg-background p-4").children(
      CanvasEditor(h, {
        key: props.document.id,
        props: {
          document: props.document,
          documentRevision: props.documentRevision,
          editableTitle: true,
          hasTopBarActions: true,
          canvasStyle: props.style,
          showInspector: props.showInspector && !props.showStyle,
        },
        slots,
        onEmit: {
          DocumentChanged: (changed) => EditorPageMessage.ChangedEditorDocument({ document: changed.document }),
          EditorStateChanged: (state) => EditorPageMessage.ChangedEditorState({ state: snapshotOf(state) }),
          // The studio autosaves every change; the editor's Save and Cancel have nothing to add.
          Saved: () => undefined,
          Cancelled: () => undefined,
        },
      }),
      props.devPages && props.activeDocument !== null &&
        DevRail(h, {
          board: props.activeDocument,
          editorState: model.editorState,
          open: model.devRailOpen,
          onOpen: EditorPageMessage.ClickedOpenDevRail(),
          onClose: EditorPageMessage.ClickedCloseDevRail(),
        }),
    );
  },
});
