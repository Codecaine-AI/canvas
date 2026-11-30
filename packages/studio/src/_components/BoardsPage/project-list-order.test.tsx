import { expect, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProjectBoardsSection } from "./_components/ProjectBoardsSection";

test("a linked server change keeps that server's board list when an older request completes", async () => {
  const originalFetch = globalThis.fetch;
  const pending = new Map<string, (response: Response) => void>();
  globalThis.fetch = Object.assign(
    (input: RequestInfo | URL) => new Promise<Response>((resolve) => pending.set(String(input), resolve)),
    { preconnect: originalFetch.preconnect },
  );
  const newOrigin = "http://latest.example:4803";
  const reply = async (origin: string, title: string) => {
    const respond = pending.get(origin + "/api/canvases");
    if (!respond) throw new Error("Expected a list request for " + origin);
    await act(async () => {
      respond(Response.json({ canvases: [{
        src: title + ".canvas.json",
        title,
        id: title,
        canvas_path: title + ".canvas.json",
        updated_at: "2026-11-30T12:00:00Z",
      }] }));
    });
  };
  try {
    render(<ProjectBoardsSection />);
    fireEvent.click(screen.getByTitle("Change the linked project server"));
    fireEvent.change(screen.getByRole("textbox", { name: "Linked project server origin" }), {
      target: { value: newOrigin },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await reply(newOrigin, "Current server board");
    expect(screen.getByText("Current server board")).toBeTruthy();
    await reply("http://localhost:4803", "Previous server board");
    expect({
      current: Boolean(screen.queryByText("Current server board")),
      previous: Boolean(screen.queryByText("Previous server board")),
    }).toEqual({ current: true, previous: false });
  } finally {
    cleanup();
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
  }
});
