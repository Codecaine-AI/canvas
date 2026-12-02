/// <reference types="bun" />

import { expect, it } from "bun:test";
import { normalizeCanvasStyleSettings, resolveCanvasStyle } from "@codecaine-ai/canvas/style";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { ReadOpenGroups, StoreOpenGroups, StyleRailEvents, StyleRailMessage, StyleRailNoDeps } from "./index.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const settings = normalizeCanvasStyleSettings({ theme: "schematic-light", themes: {} });
const props = { settings, style: resolveCanvasStyle(settings), overrides: {} };

it("story: opens the groups it remembers, and remembers a toggled one", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(StyleRailNoDeps, props);
    s.resolve(ReadOpenGroups, StyleRailMessage.CompletedReadOpenGroups({ groups: ["icons"] }));
    expect(s.model.openGroups).toEqual(["icons"]);
    s.send(StyleRailMessage.ClickedGroup({ group: "text" })).expectExact(StoreOpenGroups);
    s.resolve(StoreOpenGroups, Component.noop);
    expect(s.model.openGroups).toEqual(["icons", "text"]);
  })));

it("story: a typed weight applies snapped while the field keeps the typed text, until it blurs", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(StyleRailNoDeps, props);
    s.resolve(ReadOpenGroups, StyleRailMessage.CompletedReadOpenGroups({ groups: [] }));
    s.send(StyleRailMessage.FocusedDraft({ id: "textFontWeight", text: "500" }));
    s.send(StyleRailMessage.UpdatedDraft({ id: "textFontWeight", text: "450" }));
    s.emitted(StyleRailEvents.Changed({ key: "textFontWeight", value: 500 }));
    expect(s.model.drafts).toEqual({ textFontWeight: "450" });
    // Text that does not parse yet applies nothing.
    s.send(StyleRailMessage.UpdatedDraft({ id: "textFontWeight", text: "" }));
    expect(s.model.drafts).toEqual({ textFontWeight: "" });
    s.send(StyleRailMessage.BlurredDraft({ id: "textFontWeight" }));
    expect(s.model.drafts).toEqual({});
  })));

it("story: the header and footer buttons ask the caller to close and to reset the theme", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(StyleRailNoDeps, props);
    s.resolve(ReadOpenGroups, StyleRailMessage.CompletedReadOpenGroups({ groups: [] }));
    s.send(StyleRailMessage.ClickedCollapse()).emitted(StyleRailEvents.RequestedClose());
    s.send(StyleRailMessage.ClickedResetTheme()).emitted(StyleRailEvents.RequestedResetTheme());
    s.send(StyleRailMessage.ClickedResetKey({ id: "palette.red" }))
      .emitted(StyleRailEvents.RequestedResetKey({ key: "palette", paletteColor: "red" }));
  })));
