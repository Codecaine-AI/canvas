import { describe, expect, test } from "bun:test";
import { fitText, fontToCss, InvalidInput, measureWidth, wrapRuns, wrapText, type TextRun } from "../src/index.ts";

/** The thrown value of `call`, or a failure when it returns. */
function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

const inter = { family: "Inter", size: 16 };

// Each message is the one main threw (`throw new TypeError(...)`) before the Effect port.
const cases: Array<[string, () => unknown, string]> = [
  ["measureWidth", () => measureWidth("x", { family: "Inter", size: 0 }), "text-measure: font.size must be a positive finite number, got 0"],
  ["measureWidth", () => measureWidth("x", null as never), "text-measure: font must be a FontSpec object"],
  ["wrapText", () => wrapText("x", inter, null as never), "text-measure: wrapText needs { maxWidth, lineHeight }"],
  ["wrapText", () => wrapText("x", inter, { maxWidth: Number.NaN, lineHeight: 20 }), "text-measure: maxWidth must be a number >= 0, got NaN"],
  ["wrapText", () => wrapText("x", inter, { maxWidth: 100, lineHeight: 20, whiteSpace: "pre" as "normal" }), 'text-measure: whiteSpace must be "normal" or "pre-wrap", got pre'],
  ["fitText", () => fitText("x", inter, null as never), "text-measure: fitText needs a FitBox"],
  ["fitText", () => fitText("x", inter, { width: 100, lineHeight: 20, maxLines: -1 }), "text-measure: box.maxLines must be a number >= 0, got -1"],
  ["wrapRuns", () => wrapRuns("text" as unknown as TextRun[], { maxWidth: 100, lineHeight: 20 }), "text-measure: wrapRuns needs an array of TextRun"],
  ["wrapRuns", () => wrapRuns([{ text: "x", font: inter, padStart: -1 }], { maxWidth: 100, lineHeight: 20 }), "text-measure: runs[0].padStart must be a number >= 0, got -1"],
  ["fontToCss", () => fontToCss({ family: "Inter", size: 12, weight: -1 }), "text-measure: font.weight must be a positive finite number, got -1"],
];

describe("the synchronous API's bad-input errors", () => {
  test.each(cases)("%s throws the same TypeError and message as before the port (%#)", (_name, call, message) => {
    const error = thrown(call);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).toBeInstanceOf(InvalidInput);
    expect((error as Error).message).toBe(message);
  });
});
