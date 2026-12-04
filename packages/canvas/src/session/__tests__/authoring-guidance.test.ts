import { describe, expect, test } from "bun:test";
import { CANVAS_COLORS, CANVAS_DIAGRAM_FAMILIES, CANVAS_ICON_GLYPHS, type CanvasIconGlyph } from "../../state/schema";
import { CANVAS_THEME_IDS } from "../../theme/canvas-style";
import { getCanvasAuthoringGuidance } from "../../authoring";
import { FAMILY_GUIDE_IDS, getCanvasFamilyGuides } from "@codecaine-ai/canvas/family-guides";
import { FAMILY_LIMITS } from "../../board/lints/family-limits";
import { NAME_MAX_CHARS, NAME_MAX_WORDS, NAME_TARGET_WORDS } from "../../board/text-rules";
import { OBJECT_PREFERENCES } from "../../objects/registry";
import { ICON_GLYPH_CATEGORIES, resolveIconGlyph } from "../../objects/shapes/icon/icon-glyphs";

function topicText(id: string): string {
  const topic = getCanvasAuthoringGuidance().topics.find(entry => entry.id === id);
  expect(topic, id).toBeDefined();
  return topic!.text;
}

/** An entry bullet is the name and its preferred color, nothing else on the line. */
const ENTRY = new RegExp(`^\\s*- (\\S+) \\((?:${CANVAS_COLORS.join("|")})\\)$`, "gm");

/** The catalog's groups in order: the group name, any lead text, and the entry names under it. */
function catalogGroups(vocabulary: string) {
  const catalog = vocabulary.slice(vocabulary.indexOf("<object_catalog>"), vocabulary.indexOf("</object_catalog>"));
  return [...catalog.matchAll(/<group name="([^"]*)">([\s\S]*?)<\/group>/g)].map(([, name, body]) => {
    const bullets = [...body!.matchAll(ENTRY)];
    return {
      name: name!.replaceAll("&amp;", "&"),
      lead: body!.slice(0, bullets[0]?.index ?? body!.length).trim(),
      entries: bullets.map(match => match[1]!),
    };
  });
}

const GLYPHS: ReadonlySet<string> = new Set(CANVAS_ICON_GLYPHS);

/** 0 = shape type, 1 = generic glyph, 2 = brand logo: the order the catalog groups them in. */
const kindRank = (name: string) => !GLYPHS.has(name) ? 0 : name.startsWith("brand-") ? 2 : 1;

describe("shared Canvas authoring guidance", () => {
  test("registry color changes reach the reference and change its snapshot identity", () => {
    const entry = OBJECT_PREFERENCES[0]!;
    const before = getCanvasAuthoringGuidance();
    const original = entry.color;
    try {
      // Model the registry editor supplying a different shared default.
      (entry as { color: string }).color = original === "blue" ? "red" : "blue";
      const after = getCanvasAuthoringGuidance();
      expect(after.snapshotId).not.toBe(before.snapshotId);
      const catalog = after.topics.find(topic => topic.id === "visual_vocabulary")!.text;
      expect(catalog).toContain(`- ${entry.name} (${entry.color})`);
    } finally {
      (entry as { color: string }).color = original;
    }
    expect(getCanvasAuthoringGuidance().snapshotId).toBe(before.snapshotId);
  });

  test("the catalog lists every entry and every glyph once: shapes, glyphs by registry category, brand logos last", () => {
    const groups = catalogGroups(topicText("visual_vocabulary"));
    const listed = groups.flatMap(group => group.entries);
    expect([...listed].sort()).toEqual(OBJECT_PREFERENCES.map(entry => entry.name).sort());
    expect(listed.filter(name => GLYPHS.has(name)).sort()).toEqual([...CANVAS_ICON_GLYPHS].sort());

    // One kind per group, the kinds in order, and each glyph under its own category.
    const ranks = groups.map(group => {
      const kinds = new Set(group.entries.map(kindRank));
      expect(kinds.size, group.name).toBe(1);
      return [...kinds][0]!;
    });
    expect(ranks).toEqual([...ranks].sort());
    const labels = new Map<string, string>(ICON_GLYPH_CATEGORIES.map(({ id, label }) => [id, label]));
    for (const group of groups) {
      for (const glyph of group.entries.filter(name => GLYPHS.has(name))) {
        expect(group.name, glyph).toBe(labels.get(resolveIconGlyph(glyph as CanvasIconGlyph, "nucleo").category)!);
      }
    }

    // The brand-versus-generic rule heads the brand logos.
    expect(groups.find(group => kindRank(group.entries[0]!) === 2)!.lead).not.toBe("");
  });

  test("the core guide teaches short node names and no topic teaches a node detail", () => {
    const core = topicText("core");
    expect(core).toContain(`1 to ${NAME_TARGET_WORDS} words`);
    for (const topic of getCanvasAuthoringGuidance().topics) {
      expect(topic.text, topic.id).not.toMatch(/`detail`|detail line|detail=/);
    }
  });

  test("every brand logo the guidance cites is a real glyph, and system-map cites one for a section icon", () => {
    const { topics } = getCanvasAuthoringGuidance();
    const cited = (text: string) => [...text.matchAll(/\bbrand-[a-z0-9]+(?:-[a-z0-9]+)*/g)].map(match => match[0]);
    for (const topic of topics) {
      for (const glyph of cited(topic.text)) expect(GLYPHS.has(glyph), `${topic.id}: ${glyph}`).toBe(true);
    }
    expect(cited(topicText("system-map")).length).toBeGreaterThan(0);
  });

  test("the core guide cites valid palette colors", () => {
    const core = topicText("core");
    for (const color of ["blue", "green", "yellow", "violet", "red", "gray"]) {
      expect(CANVAS_COLORS).toContain(color);
      expect(core).toContain(`\`${color}\``);
    }
  });

  test("every family guide quotes the exact numbers from FAMILY_LIMITS", () => {
    for (const [family, limits] of Object.entries(FAMILY_LIMITS)) {
      const text = topicText(family);
      if ("maxNodes" in limits && limits.maxNodes !== undefined) {
        expect(text, `${family} maxNodes`).toMatch(new RegExp(`\\b${limits.maxNodes} (?:nodes|states|entities)\\b`));
      }
      if ("maxNodesPerSection" in limits && limits.maxNodesPerSection !== undefined) {
        expect(text, `${family} maxNodesPerSection`).toMatch(new RegExp(`\\b${limits.maxNodesPerSection} (?:nodes|states|entities) per (?:domain )?section\\b`));
      }
      if ("maxArrows" in limits && limits.maxArrows !== undefined) {
        expect(text, `${family} maxArrows`).toMatch(new RegExp(`\\b${limits.maxArrows} (?:arrows|transitions|links)\\b`));
      }
      if ("maxSections" in limits && limits.maxSections !== undefined) {
        expect(text, `${family} maxSections`).toMatch(new RegExp(`\\b${limits.maxSections} ownership zones\\b`));
      }
      if ("maxDepth" in limits && limits.maxDepth !== undefined) {
        expect(text, `${family} maxDepth`).toMatch(new RegExp(`\\bdepth ${limits.maxDepth}\\b`));
      }
      if ("maxDecisionExits" in limits && limits.maxDecisionExits !== undefined) {
        expect(text, `${family} maxDecisionExits`).toMatch(new RegExp(`\\b${limits.maxDecisionExits} exits\\b`));
      }
      if ("maxEntityRows" in limits && limits.maxEntityRows !== undefined) {
        expect(text, `${family} maxEntityRows`).toMatch(new RegExp(`\\b${limits.maxEntityRows} field rows\\b`));
      }
    }
  });

  test("static family-guides subpath exports all 5 family guides matching authoring guidance", () => {
    const guides = getCanvasFamilyGuides();
    expect(FAMILY_GUIDE_IDS).toEqual(CANVAS_DIAGRAM_FAMILIES);
    expect(guides.map((guide) => guide.id)).toEqual([...CANVAS_DIAGRAM_FAMILIES]);
    for (const guide of guides) {
      expect(guide.text).toBe(topicText(guide.id));
    }
  });
});
