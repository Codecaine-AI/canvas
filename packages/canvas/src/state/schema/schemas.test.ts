import { describe, expect, it } from "bun:test";
import { Schema } from "effect";

import { CANVAS_THEME_IDS, canvasThemePreset } from "../../theme/canvas-style";
import type { InteractiveCanvasDocument } from "./document";
import {
  CanvasDocumentSchema,
  CanvasSelectionSchema,
  CanvasStyleInputSchema,
  CanvasStyleSchema,
  CanvasToolSchema,
} from "./schemas";

const document: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "doc",
  title: "Board",
  mode: "diagram",
  viewport: { x: 0, y: 0, zoom: 1 },
  objects: [
    {
      id: "sec",
      type: "section",
      text: "Zone",
      color: "blue",
      geometry: { x: 0, y: 0, width: 400, height: 300 },
      style: { shape: "section", strokeStyle: "dashed" },
      locked: "background",
      icon: "agent",
    },
    { id: "p", type: "process", text: "Step", parentId: "sec", geometry: { x: 40, y: 80, width: 160, height: 80 } },
  ],
  connections: [
    {
      id: "c",
      from: { objectId: "sec", anchor: "center", position: [0.5, 0.5] },
      to: { objectId: "p" },
      waypoints: [[1, 2]],
      labelPosition: { along: 0.5 },
    },
  ],
  annotations: [
    {
      id: "a",
      target: { kind: "region", region: { x: 1, y: 2, width: 3, height: 4 } },
      intent: "agent-request",
      body: "Fix",
      status: "open",
      createdBy: "human",
      replies: [{ id: "r", author: "agent", body: "Done" }],
      thread: { id: "t" },
    },
  ],
};

describe("canvas Schemas", () => {

  it("decode a full document unchanged", () => {
    expect(Schema.decodeUnknownSync(CanvasDocumentSchema)(document)).toEqual(document);
  });

  it("reject a color outside the roster and an unknown object type", () => {
    const badColor = { ...document, objects: [{ ...document.objects[1]!, color: "black" }] };
    expect(() => Schema.decodeUnknownSync(CanvasDocumentSchema)(badColor)).toThrow();
    const badType = { ...document, objects: [{ ...document.objects[1]!, type: "container" }] };
    expect(() => Schema.decodeUnknownSync(CanvasDocumentSchema)(badType)).toThrow();
  });

  it("decode every theme preset as a full style, and a partial input", () => {
    for (const theme of CANVAS_THEME_IDS) {
      const preset = canvasThemePreset(theme);
      expect(Schema.decodeUnknownSync(CanvasStyleSchema)(preset)).toEqual(preset);
    }
    expect(() => Schema.decodeUnknownSync(CanvasStyleSchema)({ theme: "figjam" })).toThrow();
    const input = { theme: "figjam", palette: { teal: "#00AA88" } } as const;
    expect(Schema.decodeUnknownSync(CanvasStyleInputSchema)(input)).toEqual(input);
  });

  it("decode selections and tools", () => {
    const selection: { kind: "objects"; objectIds: string[] } = { kind: "objects", objectIds: ["a", "b"] };
    expect(Schema.decodeUnknownSync(CanvasSelectionSchema)(selection)).toEqual(selection);
    expect(() => Schema.decodeUnknownSync(CanvasSelectionSchema)({ kind: "objects" })).toThrow();
    expect(Schema.decodeUnknownSync(CanvasToolSchema)("connector")).toBe("connector");
    expect(() => Schema.decodeUnknownSync(CanvasToolSchema)("lasso")).toThrow();
  });
});
