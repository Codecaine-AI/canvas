import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
});
