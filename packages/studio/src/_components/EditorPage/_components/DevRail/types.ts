import type { CanvasSelection } from "@codecaine-ai/canvas";

export type Rect = { x: number; y: number; width: number; height: number };

/** The editor's last change, as its EditorStateChanged event reports it. */
export type EditorLastChange = {
  readonly source: string;
  readonly summary?: string | undefined;
  readonly changedObjectIds: ReadonlyArray<string>;
  readonly changedConnectionIds: ReadonlyArray<string>;
  readonly changedAnnotationIds: ReadonlyArray<string>;
};

/** What the dev rail shows of the editor's live state. */
export type EditorSnapshot = {
  readonly selection: CanvasSelection;
  readonly viewport: { readonly x: number; readonly y: number; readonly zoom: number };
  readonly lastChange?: EditorLastChange | undefined;
};
