/**
 * The canvas guidance source manifest: every text `canvas_guidance` serves,
 * in one list. The guidance snapshot id hashes this list, so
 * `canvas_capabilities` and the action log name the guidance a process served.
 * `canvasGuidanceTopics` builds the eight served topics from these sources:
 * `core` (<= 6 KB), the five family guides (<= 4 KB each), and the two lookup
 * topics (`visual_vocabulary`, `state_grammar`) outside the caps.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { DEFAULT_CANVAS_STYLE } from "../theme/canvas-style";
import { renderXmlMarkdown, type PromptDocument } from "@codecaine-ai/prompt-kit";

import { formatStateGrammar } from "./state-grammar";
import { buildVocabularyDocument } from "../session/perception/contact-sheet";
import { type AuthoringTopic } from "./design";
import { visualVocabulary } from "./vocabulary";
import { invariant } from "../lib/invariant";

export function canvasAuthoringTopics(): readonly AuthoringTopic[] {
  return [visualVocabulary()];
}

/** One source: its id, the canvas-repo file that owns it, and the text rendered from it. */
export interface GuidanceSource {
  readonly id: string;
  readonly path: string;
  readonly text: string;
  /** A `canvas_guidance` topic's title. */
  readonly title?: string;
}

const CANVAS = "packages/canvas/src";

export const GUIDE_TOPIC_IDS = [
  "core",
  "system-map",
  "flow",
  "hierarchy",
  "state-machine",
  "data-model",
] as const;

export const LOOKUP_TOPIC_IDS = [
  "visual_vocabulary",
  "state_grammar",
] as const;

export const CORE_GUIDE_MAX_BYTES = 6 * 1024;
export const FAMILY_GUIDE_MAX_BYTES = 4 * 1024;

function loadPromptGuide(id: (typeof GUIDE_TOPIC_IDS)[number]): { title: string; text: string } {
  const raw = readFileSync(new URL(`./guides/${id}.prompt.json`, import.meta.url), "utf8");
  const doc = JSON.parse(raw) as PromptDocument;
  return {
    title: doc.title ?? id,
    text: renderXmlMarkdown(doc),
  };
}

/**
 * Every source, in manifest order. The contact sheet's source is its input
 * document in the default style, so hashing it needs no rasterization.
 */
export function canvasGuidanceSources(topics: readonly AuthoringTopic[] = canvasAuthoringTopics()): GuidanceSource[] {
  const guides: GuidanceSource[] = GUIDE_TOPIC_IDS.map((id) => {
    const rendered = loadPromptGuide(id);
    return {
      id,
      path: `${CANVAS}/authoring/guides/${id}.prompt.json`,
      text: rendered.text,
      title: rendered.title,
    };
  });

  const vocab = topics.find((t) => t.id === "visual_vocabulary") ?? visualVocabulary();

  return [
    ...guides,
    {
      id: "visual_vocabulary",
      path: `${CANVAS}/authoring/vocabulary.ts`,
      text: vocab.text,
      title: vocab.title,
    },
    {
      id: "state_grammar",
      path: `${CANVAS}/authoring/state-grammar.ts`,
      text: formatStateGrammar(),
      title: "State Grammar",
    },
    {
      id: "contact_sheet",
      path: `${CANVAS}/session/perception/contact-sheet.ts`,
      text: JSON.stringify(buildVocabularyDocument(DEFAULT_CANVAS_STYLE)),
    },
  ];
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** The per-source hashes and the snapshot id over all of them, in manifest order. */
export function guidanceSnapshot(sources: readonly GuidanceSource[] = canvasGuidanceSources()) {
  const hashed = sources.map((source) => ({ id: source.id, path: source.path, sha256: sha256(source.text) }));
  const snapshotId = `sha256:${sha256(hashed.map((source) => `${source.id} ${source.sha256}\n`).join(""))}`;
  return { snapshotId, sources: hashed };
}

/** One served topic: the heading `canvas_guidance` prints, and its text. */
export interface GuidanceTopic {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  /** The source ids the topic is built from, for the generated file's stamp. */
  readonly sources: readonly string[];
}

/** The eight `canvas_guidance` topics, the gated `core` guide first, built from `sources`. */
export function canvasGuidanceTopics(sources: readonly GuidanceSource[] = canvasGuidanceSources()): GuidanceTopic[] {
  const source = (id: string) => {
    const found = sources.find((entry) => entry.id === id);
    invariant(found, `canvas guidance manifest has no "${id}" source`);
    return found;
  };
  const plain = (id: string, title?: string): GuidanceTopic =>
    ({ id, title: title ?? source(id).title ?? id, text: source(id).text, sources: [id] });

  return [
    ...GUIDE_TOPIC_IDS.map((id) => plain(id)),
    plain("visual_vocabulary"),
    plain("state_grammar", "State Grammar"),
  ];
}
