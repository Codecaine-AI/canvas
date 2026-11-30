import { expect, test } from "bun:test";
import { serializeCapture } from "./read-capture.mjs";

test("capture preserves ordinary data and blob strings in HTTP JSON", () => {
  for (const data of ["A", "B"]) {
    const http = { "/sample": { body: { data, blob: data } } };
    expect(JSON.parse(serializeCapture(http, {})).http).toEqual(http);
  }
});
