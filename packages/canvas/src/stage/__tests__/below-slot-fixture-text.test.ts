import { afterEach, describe, expect, it } from "bun:test";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { FIGJAM_CANVAS_STYLE } from "../../theme/__tests__/figjam";
import v2FlowElementsDocumentJson from "../../__tests__/__fixtures__/v2-flow-elements.json";
import v2FlowDocumentJson from "../../../../../canvases/v2-flow.canvas.json";
import { belowBandSize, belowExtendedBoundsPx } from "../../objects/text-slots";
import { validateInteractiveCanvasDocument, type InteractiveCanvasObject } from "../../state/schema";
import { ObjectShape } from "../ObjectShape";
import { mountView, unmountViews } from "./canvas-stage-test-utils";

const validation = validateInteractiveCanvasDocument(v2FlowElementsDocumentJson);
if (!validation.ok) {
  throw new Error(
    `v2-flow-elements fixture failed validation: ${validation.issues.map((issue) => issue.path).join(", ")}`,
  );
}
const fixtureDocument = validation.document;
const v2FlowValidation = validateInteractiveCanvasDocument(v2FlowDocumentJson);
if (!v2FlowValidation.ok) {
  throw new Error(
    `v2-flow fixture failed validation: ${v2FlowValidation.issues.map((issue) => issue.path).join(", ")}`,
  );
}
const v2FlowDocument = v2FlowValidation.document;

function fixtureObject(id: string): InteractiveCanvasObject {
  const object = fixtureDocument.objects.find((candidate) => candidate.id === id);
  if (!object) throw new Error(`Missing fixture object: ${id}`);
  return object;
}

function v2FlowObject(id: string): InteractiveCanvasObject {
  const object = v2FlowDocument.objects.find((candidate) => candidate.id === id);
  if (!object) throw new Error(`Missing v2-flow object: ${id}`);
  return object;
}

afterEach(unmountViews);

/** ObjectShape alone, at rest, under the figjam theme (the object is test data, never encoded). */
const ObjectShapeHost = Html.component({
  name: "ObjectShapeHost",
  props: Schema.Struct({
    object: Schema.declare((value: unknown): value is InteractiveCanvasObject => typeof value === "object" && value !== null),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.children(
      ObjectShape(h, {
        object: h.props.object,
        selected: false,
        changed: false,
        style: FIGJAM_CANVAS_STYLE,
        sectionDepths: new Map(),
        containerColors: new Map(),
      }),
    ),
});

const render = (object: InteractiveCanvasObject) => mountView(ObjectShapeHost, { object });

describe("ObjectShape real fixture below-slot text", () => {
  it("renders person and chat labels from a real v2-flow fixture document", async () => {
    for (const [id, text] of [
      ["restyled-person", "Interviewee"],
      ["restyled-chat", "Live Q&A\nRealtime exchange between interviewer and interviewee."],
    ] as const) {
      const { container } = await render(fixtureObject(id));
      const object = container.querySelector(`[data-canvas-object-id="${id}"]`);
      const label = object?.querySelector(".interactive-canvas-label-below-icon");

      expect(label).not.toBeNull();
      expect(label?.textContent).toBe(text);
    }
  });

  it("renders the v2-flow 87px person label and extends bounds for its below band", async () => {
    const person = v2FlowObject("person-interviewee-response");
    // Preserve the compact geometry from the original v2-flow regression.
    const object = { ...person, geometry: { ...person.geometry, width: 94.5, height: 87 } };
    expect(object.type).toBe("icon");
    expect(object.icon).toBe("human");
    expect(object.geometry.height).toBe(87);

    const band = belowBandSize(object.text, object, FIGJAM_CANVAS_STYLE);
    const extendedBounds = belowExtendedBoundsPx(object, FIGJAM_CANVAS_STYLE);

    expect(band.lines).toBeGreaterThan(0);
    expect(band.heightPx).toBeGreaterThan(0);
    expect(extendedBounds.height).toBeGreaterThan(object.geometry.height);

    const { container } = await render(object);
    const label = container.querySelector(".interactive-canvas-label-below-icon");

    expect(label).not.toBeNull();
    expect(label?.textContent).toBe("Interviewee Response");
  });
});
