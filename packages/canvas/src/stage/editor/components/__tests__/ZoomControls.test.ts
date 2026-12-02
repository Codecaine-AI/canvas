import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, getByLabelText, getByText, queryByLabelText, queryByRole } from "@testing-library/dom";
import { BrowserHost } from "@effect/ui/html";
import { ZoomControls, type ZoomControlsEvents, type ZoomControlsProps } from "../ZoomControls";
import { mountChrome, settle, unmountChrome } from "./chrome-mount";

afterEach(unmountChrome);

async function renderZoom(props: ZoomControlsProps = {}, events: ZoomControlsEvents[] = []) {
  const { container } = await mountChrome((node) =>
    BrowserHost.mountEffect(ZoomControls, props, node, { head: false, onEmit: (event) => events.push(event) }),
  );
  return container;
}

describe("ZoomControls geometry", () => {
  it("renders only - and + when zoomPercent is omitted (matches the observed frames with no % readout)", async () => {
    const container = await renderZoom();
    expect(queryByLabelText(container, "Zoom out")).toBeTruthy();
    expect(queryByLabelText(container, "Zoom in")).toBeTruthy();
    expect(container.querySelector("[data-zoom-percent]")).toBeNull();
  });

  it("renders the rounded percentage when zoomPercent is supplied", async () => {
    const container = await renderZoom({ zoomPercent: 0.753 });
    expect(getByText(container, "75%")).toBeTruthy();
  });
});

describe("ZoomControls interaction", () => {
  it("emits RequestedZoomIn / RequestedZoomOut on click", async () => {
    const events: ZoomControlsEvents[] = [];
    const container = await renderZoom({}, events);
    fireEvent.click(getByLabelText(container, "Zoom in"));
    await settle();
    fireEvent.click(getByLabelText(container, "Zoom out"));
    await settle();
    expect(events.map((event) => event._tag)).toEqual(["RequestedZoomIn", "RequestedZoomOut"]);
  });

  it("emits ZoomPercentClicked when the percentage label is clicked", async () => {
    const events: ZoomControlsEvents[] = [];
    const container = await renderZoom({ zoomPercent: 1 }, events);
    fireEvent.click(getByText(container, "100%"));
    await settle();
    expect(events.map((event) => event._tag)).toEqual(["ZoomPercentClicked"]);
  });

  it("disables all controls when disabled", async () => {
    const container = await renderZoom({ disabled: true, zoomPercent: 1 });
    expect((getByLabelText(container, "Zoom in") as HTMLButtonElement).disabled).toBe(true);
    expect((getByLabelText(container, "Zoom out") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a tooltip on hover for zoom in/out", async () => {
    const container = await renderZoom();
    fireEvent.pointerEnter(getByLabelText(container, "Zoom out"));
    await settle();
    expect(queryByRole(container, "tooltip")?.textContent).toBe("Zoom out");
  });
});
