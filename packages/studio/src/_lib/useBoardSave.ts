import { useCallback, useRef, useState } from "react";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas";
import { CanvasSaveConflictError, putCanvas } from "@/shared/canvas-file-client";
import {
  ProjectBoardLockedError,
  ProjectSaveConflictError,
  saveProjectBoard,
} from "@/shared/docs-server";
import { adaptStudioDocumentToProject } from "./docs-board-adapter";

/** The open project board's save target — hash rotates on every 200 PUT. */
export type ProjectBoardHandle = {
  origin: string;
  src: string;
  hash: string;
  /** The exact docs-side wire document last loaded or saved (merge base). */
  raw: unknown;
};

export type SaveOptions = {
  keepalive?: boolean;
  /** Local boards only: skip the If-Match revision check ("Keep mine"). */
  force?: boolean;
};

type SaveResult = "saved" | "blocked" | "failed";

/**
 * The board's save pipeline: one save in flight at a time, the pending
 * document behind it, the revision hashes sent as If-Match, and the conflict
 * and lock states a failed save raises. useBoardDocument owns the document
 * and calls into this.
 */
export function useBoardSave() {
  const [, setSaveState] = useState<"idle" | "failed" | "saved">("idle");
  const [projectSaveIssue, setProjectSaveIssueState] =
    useState<"conflict" | "locked" | null>(null);
  const projectSaveIssueRef = useRef(projectSaveIssue);
  // Local board changed on disk under unsaved edits (or a PUT got 412).
  // Autosave pauses until the user picks Reload or Keep mine.
  const [diskConflict, setDiskConflictState] = useState(false);
  const diskConflictRef = useRef(false);
  /** sha256 of the local board file as last loaded or saved — sent as If-Match. */
  const canvasHashRef = useRef<string | null>(null);
  const activeCanvasIdRef = useRef<string | null>(null);
  const projectBoardRef = useRef<ProjectBoardHandle | null>(null);
  const pendingSaveRef = useRef<InteractiveCanvasDocument | null>(null);
  const saveInFlightRef = useRef<Promise<SaveResult> | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const savedSnapshotRef = useRef<string | null>(null);
  const savedFadeTimerRef = useRef<number | null>(null);

  const setProjectSaveIssue = useCallback((issue: typeof projectSaveIssue) => {
    projectSaveIssueRef.current = issue;
    setProjectSaveIssueState(issue);
  }, []);

  const setDiskConflict = useCallback((value: boolean) => {
    diskConflictRef.current = value;
    setDiskConflictState(value);
  }, []);

  const clearSaveTimer = useCallback(() => {
    if (!saveTimerRef.current) return;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
  }, []);

  const markSavedBriefly = useCallback(() => {
    setSaveState("saved");
    if (savedFadeTimerRef.current) window.clearTimeout(savedFadeTimerRef.current);
    savedFadeTimerRef.current = window.setTimeout(() => {
      setSaveState("idle");
      savedFadeTimerRef.current = null;
    }, 900);
  }, []);

  /**
   * Route-aware save: local boards PUT to the studio's own file API with the
   * last known file hash as If-Match; project boards adapt back to the
   * docs-side wire shape and PUT to the linked docs-server with the tracked
   * content hash. Both rotate their hash on success.
   */
  const saveDocument = useCallback(
    async (document: InteractiveCanvasDocument, options?: SaveOptions) => {
      const project = projectBoardRef.current;
      if (project) {
        const wire = adaptStudioDocumentToProject(document, project.raw);
        const { contentHash } = await saveProjectBoard(
          project.origin,
          project.src,
          project.hash,
          wire,
          options,
        );
        project.hash = contentHash;
        project.raw = wire;
        setProjectSaveIssue(null);
        return;
      }
      const id = activeCanvasIdRef.current;
      if (!id) return;
      const contentHash = await putCanvas(id, document, {
        ...options,
        baseHash: canvasHashRef.current,
      });
      if (activeCanvasIdRef.current === id) canvasHashRef.current = contentHash;
    },
    [setProjectSaveIssue],
  );

  const flushPendingSave = useCallback(
    async (options?: SaveOptions) => {
      clearSaveTimer();
      while (true) {
        const existingSave = saveInFlightRef.current;
        if (existingSave) {
          const result = await existingSave;
          if (saveInFlightRef.current === existingSave) saveInFlightRef.current = null;
          // Let the notice reach the user before a waiting caller retries the draft.
          if (result === "blocked" && !options?.force) return false;
          continue;
        }

        const id = activeCanvasIdRef.current;
        const project = projectBoardRef.current;
        const document = pendingSaveRef.current;
        if ((!id && !project) || !document) return true;
        pendingSaveRef.current = null;

        const save = (async (): Promise<SaveResult> => {
          try {
            await saveDocument(document, options);
            savedSnapshotRef.current = JSON.stringify(document);
            if (options?.force) setDiskConflict(false);
            setSaveState("idle");
            if (!options?.keepalive) markSavedBriefly();
            return "saved";
          } catch (error) {
            if (!pendingSaveRef.current) pendingSaveRef.current = document;
            setSaveState("failed");
            if (error instanceof CanvasSaveConflictError) {
              setDiskConflict(true);
            } else if (error instanceof ProjectSaveConflictError) {
              setProjectSaveIssue("conflict");
            } else if (error instanceof ProjectBoardLockedError) {
              setProjectSaveIssue("locked");
            } else {
              return "failed";
            }
            return "blocked";
          }
        })();
        saveInFlightRef.current = save;
        const result = await save;
        if (saveInFlightRef.current === save) saveInFlightRef.current = null;
        if (result !== "saved") return false;
      }
    },
    [clearSaveTimer, markSavedBriefly, saveDocument, setDiskConflict, setProjectSaveIssue],
  );

  const canLeaveBoard = useCallback(async () => {
    const saved = await flushPendingSave();
    // Browser history can leave on a conflict or lock as soon as the save detects it.
    return saved || diskConflictRef.current || projectSaveIssueRef.current !== null;
  }, [flushPendingSave]);

  return {
    setSaveState,
    projectSaveIssue,
    setProjectSaveIssue,
    diskConflict,
    setDiskConflict,
    diskConflictRef,
    canvasHashRef,
    activeCanvasIdRef,
    projectBoardRef,
    pendingSaveRef,
    saveInFlightRef,
    saveTimerRef,
    savedSnapshotRef,
    clearSaveTimer,
    flushPendingSave,
    canLeaveBoard,
  };
}
