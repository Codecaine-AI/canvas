/// <reference types="bun" />

import { BrowserHost } from "@effect/ui/html";
import { Window } from "happy-dom";
import { App } from "../App";
import { readStartup } from "../shared/startup";
import { mount, settle, unmountAll } from "./mount";

/**
 * Runs `body` with the whole app mounted at `url` in a fresh happy-dom window
 * (its own history and location), as the browser opens the studio at a deep
 * link. The app's DOM lives in the test document.
 */
export async function withStudioWindow(
  url: string,
  body: (app: { readonly container: HTMLElement; readonly window: Window }) => Promise<void>,
) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")!;
  const originalTitle = document.title;
  const browser = new Window({ url: "http://studio.test/" });
  try {
    Object.defineProperty(globalThis, "window", { ...originalWindow, value: browser });
    browser.history.pushState({}, "", url);
    const { node } = await mount((node: HTMLElement) => BrowserHost.mountEffect(App, readStartup(), node, { head: false }));
    await settle(20);
    await body({ container: node, window: browser });
  } finally {
    await unmountAll();
    document.title = originalTitle;
    Object.defineProperty(globalThis, "window", originalWindow);
    await browser.happyDOM.close();
  }
}

/** Waits until `check` holds, at most `timeoutMs`; the test's own assertion then fails if it never did. */
export async function waitFor(check: () => boolean, timeoutMs = 2_000): Promise<boolean> {
  const start = Date.now();
  while (!check() && Date.now() - start <= timeoutMs) await settle(5);
  return check();
}
