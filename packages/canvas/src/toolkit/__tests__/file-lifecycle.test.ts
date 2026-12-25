import { afterEach, describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect, Exit } from "effect";
import {
  CanvasDocumentInvalidError,
  CanvasFileConflictError,
  CanvasFileIoError,
  callToolkitTool,
  createCanvasFile,
  openCanvasFile,
  openCanvasFileEffect,
  persistCanvasFile,
  persistCanvasFileEffect,
} from "..";
import type { InteractiveCanvasDocument } from "../../state/schema";

const dirs: string[] = [];
function boardPath(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), "canvas-toolkit-"));
  dirs.push(dir);
  return join(dir, `${name}.canvas.json`);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function failureOf<A, E>(effect: Effect.Effect<A, E>): E {
  const exit = Effect.runSyncExit(effect);
  if (Exit.isSuccess(exit)) throw new Error("expected a failure");
  const error = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  if (error?._tag !== "Fail") throw new Error("expected a typed failure");
  return error.error;
}

describe("toolkit file lifecycle", () => {
  it("a file saved elsewhere fails the persist with the tagged conflict, and the facade throws it", () => {
    const path = boardPath("conflict");
    const file = createCanvasFile(path, "Conflict");
    writeFileSync(path, readFileSync(path, "utf8").replace("Conflict", "Saved elsewhere"));
    file.session.draft = { ...file.session.draft, title: "Changed in the session" };

    const error = failureOf(persistCanvasFileEffect(file));
    expect(error).toBeInstanceOf(CanvasFileConflictError);
    expect(error).toBeInstanceOf(Error);
    expect(error._tag).toBe("CanvasFileConflictError");
    expect(file.conflicted).toBe(true);

    let thrown: unknown;
    try {
      persistCanvasFile(file);
    } catch (caught) {
      thrown = caught;
    }
    expect(thrown).toBeInstanceOf(CanvasFileConflictError);
    expect((thrown as Error).name).toBe("CanvasFileConflictError");
    expect((thrown as Error).message).toContain("conflict.canvas.json changed on disk since it was opened");
  });

  it("a conflicted session refuses every further call with the conflict message", async () => {
    const path = boardPath("refused");
    const file = createCanvasFile(path, "Refused");
    file.conflicted = true;
    const result = await callToolkitTool(file, "look", {});
    expect(result.isError).toBe(true);
    expect(result.text).toBe(new CanvasFileConflictError(path).message);
  });

  it("an invalid document fails the open with a tagged error naming the file", () => {
    const path = boardPath("broken");
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, id: "broken", objects: "nope" }));
    const error = failureOf(openCanvasFileEffect(path));
    expect(error).toBeInstanceOf(CanvasDocumentInvalidError);
    expect(error.message).toStartWith("broken.canvas.json is not a valid canvas document: ");
    expect(() => openCanvasFile(path)).toThrow("broken.canvas.json is not a valid canvas document");
  });

  it("text that is not JSON fails the open at the Schema decode", () => {
    const path = boardPath("garbled");
    writeFileSync(path, "{ not json");
    const error = failureOf(openCanvasFileEffect(path));
    expect(error).toBeInstanceOf(CanvasDocumentInvalidError);
    expect(error.message).toStartWith("garbled.canvas.json is not valid JSON");
  });

  it("a missing file fails with the file system's own message", () => {
    const path = boardPath("missing");
    const error = failureOf(openCanvasFileEffect(path));
    expect(error).toBeInstanceOf(CanvasFileIoError);
    expect(error.message).toContain("ENOENT");
  });

  /** A saved board of two boxes, with one open request from a person on the first. */
  function openTwoBoxes(name: string) {
    const path = boardPath(name);
    const at = (y: number) => ({ x: 100, y, width: 200, height: 100 });
    writeFileSync(path, JSON.stringify({
      schemaVersion: 1,
      id: name,
      mode: "diagram",
      objects: [
        { id: "page", type: "section", text: "Page", geometry: { x: 0, y: 0, width: 900, height: 900 } },
        { id: "a", type: "process", text: "Old", parentId: "page", geometry: at(100) },
        { id: "b", type: "process", text: "Next", parentId: "page", geometry: at(600) },
      ],
      connections: [],
      annotations: [{
        id: "annotation-1", target: { kind: "object", objectId: "a" }, intent: "agent-request",
        body: "Rename this", status: "open", createdBy: "human", replies: [],
      }],
    }));
    const saved = () => JSON.parse(readFileSync(path, "utf8")) as InteractiveCanvasDocument;
    return { path, file: openCanvasFile(path), saved };
  }

  it("an edit the validator refuses at the save does not block the next edit", async () => {
    const { file, saved } = openTwoBoxes("refused-at-save");

    const wire = await callToolkitTool(file, "connect", {
      id: "w", from: { objectId: "a", position: [160, 50] }, to: { objectId: "b" },
    });
    expect(wire.isError).toBe(true);
    expect(wire.text).toContain("SAVE FAILED");

    const move = await callToolkitTool(file, "move", { id: "a", to: { x: 100, y: 300 } });
    expect(move.isError).toBeUndefined();
    expect(saved().objects.find((object) => object.id === "a")?.geometry.y).toBe(300);
    expect(saved().connections).toEqual([]);
  });

  it("two calls sent together do not lose an edit silently when the first save fails", async () => {
    const { path, file, saved } = openTwoBoxes("together");
    // The board can still be read, but no save can write beside it.
    chmodSync(dirname(path), 0o555);
    const [first, second] = await Promise.all([
      callToolkitTool(file, "annotate", { objectId: "a", body: "First" }),
      callToolkitTool(file, "annotate", { objectId: "b", body: "Second" }),
    ]);
    chmodSync(dirname(path), 0o755);
    expect(first.text).toContain("SAVE FAILED");
    expect(second.text).toContain("SAVE FAILED");
    expect([first.isError, second.isError]).toEqual([true, true]);
    expect(saved().annotations?.map((annotation) => annotation.body)).toEqual(["Rename this"]);
  });

  it.each([
    ["update_text", { id: "a", text: "New" }, { text: "New", status: "open", replies: [] }],
    ["resolve_request", { id: "R1", status: "done", note: "Renamed" }, { text: "Old", status: "applied", replies: ["Renamed"] }],
  ])("%s can be sent again after its save failed", async (tool, args, expected) => {
    const { path, file, saved } = openTwoBoxes("retry");
    renameSync(path, `${path}.away`);
    const failed = await callToolkitTool(file, tool, args);
    renameSync(`${path}.away`, path);
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("SAVE FAILED");

    const retried = await callToolkitTool(file, tool, args);
    expect(retried.isError).toBeUndefined();
    const { objects, annotations } = saved();
    expect({
      text: objects.find((object) => object.id === "a")?.text,
      status: annotations?.[0]?.status,
      replies: annotations?.[0]?.replies.map((reply) => reply.body),
    }).toEqual(expected);
  });
});
