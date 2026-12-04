import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
// TypeScript 7 (the pin) has no JS compiler API, so the layer check reads imports with TypeScript 5.
import ts from "typescript-compiler-api";

/**
 * Layout law for packages/canvas/src.
 *
 * Layer diagram (lower layers may never import higher layers):
 *
 *   ui (orthogonal; imports no first-party code outside ui/)
 *   lib (foundation; every layer may import it, and it imports no first-party
 *        code: the repo-local copies of shared packages such as invariant)
 *   theme -> state -> objects -> interaction (kernel) -> connectors -> stage core -> navigation
 *                                                                                           \
 *                                                                                            -> stage/viewer
 *                                                                                           \
 *                                                                                            -> stage/editor
 *
 *   No folder imports react, react-dom, radix-ui or cva.
 *
 * Tests are not layered: __tests__/ folders and the colocated `*.test.ts`
 * files (component scenes, browser checks) are left out.
 *
 * stage core is src/stage/* excluding stage/viewer/** and stage/editor/**.
 * stage/editor/features/* are vertical slices; sideways imports are forbidden
 * except into features/snapping/, which is the declared service slice.
 *
 * TODO(layout) exception lists below encode present-day reality where it does
 * not yet match the target architecture. Keep them narrow so drift is loud.
 */

const SRC_ROOT = join(import.meta.dir, "..");
const SOURCE_EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"] as const;

type ImportEdge = {
  importer: string;
  specifier: string;
  target: string | null;
  typeOnly: boolean;
};

function toPosix(path: string): string {
  return path.split(/[\\/]/).join("/");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;

    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(path);
    }
  }

  return out;
}

function resolveFirstPartyTarget(filePath: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;

  const base = resolve(dirname(filePath), specifier);
  const resolved =
    SOURCE_EXTENSIONS.map((extension) => base + extension).find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    ) ?? base;

  if (!resolved.startsWith(`${SRC_ROOT}/`)) return null;
  return toPosix(relative(SRC_ROOT, resolved));
}

function namedSpecifiersAreAllTypeOnly(
  bindings: ts.NamedImportBindings | ts.NamedExportBindings | undefined,
): boolean {
  return bindings !== undefined && "elements" in bindings && bindings.elements.length > 0
    && bindings.elements.every((element) => element.isTypeOnly);
}

function importEdges(filePath: string): ImportEdge[] {
  const source = ts.createSourceFile(filePath, readFileSync(filePath, "utf8"), ts.ScriptTarget.Latest);
  const importer = toPosix(relative(SRC_ROOT, filePath));
  const edges: ImportEdge[] = [];

  function addEdge(specifier: ts.Expression | undefined, typeOnly: boolean): void {
    if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return;
    edges.push({
      importer,
      specifier: specifier.text,
      target: resolveFirstPartyTarget(filePath, specifier.text),
      typeOnly,
    });
  }

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const typeOnly = clause?.isTypeOnly === true
        || (clause?.name === undefined && namedSpecifiersAreAllTypeOnly(clause?.namedBindings));
      addEdge(node.moduleSpecifier, typeOnly);
    } else if (ts.isExportDeclaration(node)) {
      addEdge(node.moduleSpecifier, node.isTypeOnly || namedSpecifiersAreAllTypeOnly(node.exportClause));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      addEdge(node.argument.literal, true);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      addEdge(node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return edges;
}

// Every layout rule checks the same source tree.
const sourceImportEdges = sourceFiles(SRC_ROOT).flatMap(importEdges);

/** First-party edges between layers. lib/ is a foundation every layer may use, so its edges are left out. */
function firstPartyEdges(): ImportEdge[] {
  return sourceImportEdges.filter((edge) => edge.target !== null && !edge.target.startsWith("lib/"));
}

function edgesFromDir(dir: string): ImportEdge[] {
  const prefix = `${dir}/`;
  return firstPartyEdges().filter((edge) => edge.importer.startsWith(prefix));
}

function allEdgesFromDir(dir: string): ImportEdge[] {
  const prefix = `${dir}/`;
  return sourceImportEdges.filter((edge) => edge.importer.startsWith(prefix));
}

function topLevel(relPath: string): string {
  return relPath.split("/")[0] ?? relPath;
}

function targetStartsWith(edge: ImportEdge, prefixes: string[]): boolean {
  return edge.target !== null && prefixes.some((prefix) => edge.target!.startsWith(prefix));
}

function formatEdge(edge: ImportEdge): string {
  return `${edge.importer} -> ${edge.specifier}`;
}

function formatEdges(edges: ImportEdge[]): string[] {
  return edges.map(formatEdge).sort();
}

function isStageCorePath(relPath: string): boolean {
  return (
    relPath.startsWith("stage/") &&
    !relPath.startsWith("stage/editor/") &&
    !relPath.startsWith("stage/viewer/")
  );
}

function featureSlice(relPath: string): string | null {
  const match = /^stage\/editor\/features\/([^/]+)\//.exec(relPath);
  return match?.[1] ?? null;
}

describe("import boundaries", () => {
  test("classifies import edges and ignores import syntax inside comments", () => {
    const dir = mkdtempSync(join(tmpdir(), "canvas-import-boundaries-"));
    try {
      const file = join(dir, "source.ts");
      writeFileSync(file, [
        'import "./setup";',
        'import { type Shape } from "./shape";',
        'export { color } from "./palette";',
        'void import("./active");',
        'type Color = import("./colors").CanvasColor;',
        'type Palette = typeof import("./palette-module");',
        '// void import("./commented");',
      ].join("\n"));

      expect(importEdges(file).map(({ specifier, typeOnly }) => [specifier, typeOnly])).toEqual([
        ["./setup", false],
        ["./shape", true],
        ["./palette", false],
        ["./active", false],
        ["./colors", true],
        ["./palette-module", true],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("lib/ is a foundation: it imports no first-party code", () => {
    expect(
      formatEdges(
        sourceImportEdges.filter((edge) => edge.importer.startsWith("lib/") && edge.target !== null),
      ),
    ).toEqual([]);
  });

  test("ui/ is orthogonal: first-party imports stay inside ui/", () => {
    expect(
      formatEdges(edgesFromDir("ui").filter((edge) => !targetStartsWith(edge, ["ui/"]))),
    ).toEqual([]);
  });

  // theme/canvas-style.ts is the pure-data canvas style leaf (it imports only
  // the color-id vocabulary and the pure color math); the stroke resolver,
  // the palette paints, and the React style context build on it.
  // theme/text-measure.ts is the measuring leaf: it imports only the
  // @codecaine-ai/text-measure package, never first-party code.
  test("theme/ imports no first-party code outside state/schema vocabulary and the canvas-style leaf", () => {
    expect(
      formatEdges(
        edgesFromDir("theme").filter(
          (edge) =>
            !targetStartsWith(edge, [
              "state/schema",
              "theme/canvas-style.ts",
              "theme/color-math.ts",
              "theme/text-measure.ts",
            ]),
        ),
      ),
    ).toEqual([]);
    expect(
      formatEdges(firstPartyEdges().filter((edge) => edge.importer === "theme/text-measure.ts")),
    ).toEqual([]);
    // The leaf stays Node-safe (it is served to Node via ./style): the color
    // math is import-free and the leaf adds only the color vocabulary and the
    // design-system JS tokens (Node-safe data: the schematic presets' colors).
    expect(
      formatEdges(sourceImportEdges.filter((edge) => edge.importer === "theme/canvas-style.ts")),
    ).toEqual([
      "theme/canvas-style.ts -> ../lib/invariant",
      "theme/canvas-style.ts -> ../state/schema/colors",
      "theme/canvas-style.ts -> ./color-math",
      "theme/canvas-style.ts -> @codecaine-ai/design-system",
    ]);
    expect(
      formatEdges(sourceImportEdges.filter((edge) => edge.importer === "theme/color-math.ts")),
    ).toEqual([]);
    // The static family-guides subpath stays bundle-safe (no node:fs, contact-sheet, or rasterize).
    expect(
      formatEdges(sourceImportEdges.filter((edge) => edge.importer === "authoring/family-guides.ts")),
    ).toEqual([
      "authoring/family-guides.ts -> ../state/schema/document",
      "authoring/family-guides.ts -> ./guides/data-model.prompt.json",
      "authoring/family-guides.ts -> ./guides/flow.prompt.json",
      "authoring/family-guides.ts -> ./guides/hierarchy.prompt.json",
      "authoring/family-guides.ts -> ./guides/state-machine.prompt.json",
      "authoring/family-guides.ts -> ./guides/system-map.prompt.json",
      "authoring/family-guides.ts -> @codecaine-ai/prompt-kit",
    ]);
  });

  test("theme/ has only the current runtime palette vocabulary and canvas-style exceptions", () => {
    const themeEdges = edgesFromDir("theme");

    // TODO(layout): tighten theme to type-only state/schema imports once
    // palette.ts no longer imports and re-exports CANVAS_COLORS at runtime.
    expect(formatEdges(themeEdges.filter((edge) => !edge.typeOnly))).toEqual([
      "theme/canvas-style-context.ts -> ./canvas-style",
      "theme/canvas-style.ts -> ../state/schema/colors",
      "theme/canvas-style.ts -> ./color-math",
      "theme/palette.ts -> ../state/schema/colors",
      "theme/palette.ts -> ./color-math",
      "theme/tokens.ts -> ./canvas-style",
    ]);
  });

  test("state/ is first-party self-contained except the Effect UI schema edges", () => {
    // TODO(layout): the Effect UI flip added state/schema/schemas.ts, the
    // Schemas of the shared types for component props. Its CanvasStyle
    // Schemas need the theme id list (CANVAS_THEME_IDS) from the pure-data
    // canvas-style leaf at runtime, and it proves the viewport Schema against
    // the stage ViewportState type (type-only). Move ViewportState and the
    // theme ids below state/ to drop these.
    expect(
      formatEdges(edgesFromDir("state").filter((edge) => !targetStartsWith(edge, ["state/"]))),
    ).toEqual([
      "state/schema/schemas.ts -> ../../stage/viewport",
      "state/schema/schemas.ts -> ../../theme/canvas-style",
    ]);
    expect(
      edgesFromDir("state")
        .filter((edge) => edge.target === "stage/viewport.ts")
        .every((edge) => edge.typeOnly),
    ).toBe(true);
  });

  test("objects/ imports only objects/, state/, and theme/ except current connector-def exceptions", () => {
    const outsideObjectsStateTheme = edgesFromDir("objects").filter(
      (edge) => !targetStartsWith(edge, ["objects/", "state/", "theme/"]),
    );

    // TODO(layout): tighten objects/ so connector definitions no longer flow
    // upward from connectors/ into object definitions.
    expect(formatEdges(outsideObjectsStateTheme)).toEqual([
      "objects/object-def.ts -> ../connectors/def",
      "objects/section/def.ts -> ../../connectors/def",
    ]);
  });

  test("interaction/ kernel imports only interaction/, state/, and objects/", () => {
    expect(
      formatEdges(
        edgesFromDir("interaction").filter(
          (edge) => !targetStartsWith(edge, ["interaction/", "state/", "objects/"]),
        ),
      ),
    ).toEqual([]);
  });

  test("interaction/ kernel has no React imports", () => {
    expect(
      formatEdges(
        allEdgesFromDir("interaction").filter(
          (edge) => edge.specifier === "react" || edge.specifier.startsWith("react/"),
        ),
      ),
    ).toEqual([]);
  });

  test("connectors/ imports only connectors/, state/, objects/, interaction/, and theme/ except current stage-core exceptions", () => {
    const outsideConnectorLayers = edgesFromDir("connectors").filter(
      (edge) =>
        !targetStartsWith(edge, [
          "connectors/",
          "state/",
          "objects/",
          "interaction/",
          "theme/",
        ]),
    );

    // TODO(layout): tighten connectors/ so presentation pieces no longer reach
    // into stage core for viewport projection or ObjectShape previews.
    expect(formatEdges(outsideConnectorLayers)).toEqual([
      "connectors/AnchorDots.ts -> ../stage/viewport",
      "connectors/ConnectorDragPreview.ts -> ../stage/ObjectShape",
      "connectors/ConnectorDragPreview.ts -> ../stage/viewport",
    ]);
  });

  test("connectors/pathfinding/ imports no first-party code outside its MPL island", () => {
    expect(
      formatEdges(
        edgesFromDir("connectors/pathfinding").filter(
          (edge) => !targetStartsWith(edge, ["connectors/pathfinding/"]),
        ),
      ),
    ).toEqual([]);
  });

  test("connectors/pathfinding/ is consumed only by connectors/ plus the snapping gfx exception", () => {
    const incomingPathfindingEdges = firstPartyEdges().filter(
      (edge) =>
        edge.target?.startsWith("connectors/pathfinding/") &&
        !edge.importer.startsWith("connectors/pathfinding/"),
    );

    expect(
      formatEdges(
        incomingPathfindingEdges.filter((edge) => {
          if (edge.importer.startsWith("connectors/")) return false;
          return !(
            edge.importer === "stage/editor/features/snapping/snap-distribution.ts" &&
            edge.target === "connectors/pathfinding/gfx-types.ts"
          );
        }),
      ),
    ).toEqual([]);
  });

  test("features/snapping/snap-distribution.ts reaches only pathfinding gfx types", () => {
    const incomingPathfindingEdges = firstPartyEdges().filter(
      (edge) =>
        edge.target?.startsWith("connectors/pathfinding/") &&
        !edge.importer.startsWith("connectors/pathfinding/"),
    );

    expect(
      formatEdges(
        incomingPathfindingEdges.filter(
          (edge) => edge.importer === "stage/editor/features/snapping/snap-distribution.ts",
        ),
      ),
    ).toEqual([
      "stage/editor/features/snapping/snap-distribution.ts -> ../../../../connectors/pathfinding/gfx-types",
    ]);
  });

  test("stage core never imports nested viewer/editor domains", () => {
    const stageCoreEdges = firstPartyEdges().filter((edge) => isStageCorePath(edge.importer));

    expect(
      formatEdges(
        stageCoreEdges.filter(
          (edge) =>
            edge.target?.startsWith("stage/editor/") ||
            edge.target?.startsWith("stage/viewer/"),
        ),
      ),
    ).toEqual([]);
  });

  test("stage core imports only lower first-party layers", () => {
    const stageCoreEdges = firstPartyEdges().filter((edge) => isStageCorePath(edge.importer));

    expect(
      formatEdges(
        stageCoreEdges.filter((edge) => {
          if (edge.target === null) return false;
          return !["stage", "state", "objects", "theme", "connectors", "interaction"].includes(
            topLevel(edge.target),
          );
        }),
      ),
    ).toEqual([]);
  });

  test("stage core imports interaction only through type-only interaction/types.ts and the input frame coalescer", () => {
    const stageCoreEdges = firstPartyEdges().filter((edge) => isStageCorePath(edge.importer));

    // The stage input mount (stage/stage-input.ts) took over the pointer and
    // wheel listeners of the React stage, and commits coalesced moves once
    // per animation frame with the kernel's frame coalescer.
    expect(
      formatEdges(
        stageCoreEdges.filter(
          (edge) =>
            edge.target?.startsWith("interaction/") &&
            (!edge.typeOnly || edge.target !== "interaction/types.ts") &&
            !(edge.importer === "stage/stage-input.ts" && edge.target === "interaction/frame-coalescer.ts"),
        ),
      ),
    ).toEqual([]);
  });

  test("navigation/ imports only viewport and lower interaction/state layers", () => {
    expect(
      formatEdges(
        edgesFromDir("navigation").filter(
          (edge) =>
            !targetStartsWith(edge, [
              "navigation/",
              "stage/viewport",
              "interaction/",
              "state/",
            ]),
        ),
      ),
    ).toEqual([]);
  });

  test("stage/viewer/ imports only stage core plus lower layers", () => {
    const viewerEdges = edgesFromDir("stage/viewer");

    expect(
      formatEdges(
        viewerEdges.filter((edge) => {
          if (edge.target === null) return false;
          if (edge.target.startsWith("stage/editor/")) return false;
          if (edge.target.startsWith("stage/viewer/")) return false;
          if (isStageCorePath(edge.target)) return false;
          return !targetStartsWith(edge, [
            "state/",
            "objects/",
            "theme/",
            "interaction/",
            "connectors/",
            "navigation/",
            "ui/",
          ]);
        }),
      ),
    ).toEqual([]);
  });

  test("stage/viewer/ has only the current editor feedback exception", () => {
    const viewerEdges = edgesFromDir("stage/viewer");

    // TODO(layout): tighten viewer so interaction feedback is exposed from
    // stage core or viewer instead of reaching into stage/editor.
    expect(
      formatEdges(viewerEdges.filter((edge) => edge.target?.startsWith("stage/editor/"))),
    ).toEqual([
      "stage/viewer/CanvasViewer.ts -> ../editor/pipeline/InteractionFeedback",
    ]);
  });

  test("stage/editor/ is imported only by composition entries plus the current viewer TODO", () => {
    const incomingEditorEdges = firstPartyEdges().filter(
      (edge) =>
        edge.target?.startsWith("stage/editor/") &&
        !edge.importer.startsWith("stage/editor/"),
    );

    expect(
      formatEdges(
        incomingEditorEdges.filter((edge) => {
          // Public package composition entry.
          if (edge.importer === "index.ts") return false;
          // DOM-equivalence composition harness, queued for retirement.
          if (edge.importer === "zz-dom-fixtures.ts") return false;
          // TODO(layout): remove when viewer no longer imports editor feedback.
          if (edge.importer === "stage/viewer/CanvasViewer.ts") return false;
          return true;
        }),
      ),
    ).toEqual([]);
  });

  test("stage/editor/features/ slices do not import sideways except snapping service imports and current section-fit and focus-mount exceptions", () => {
    const sidewaysFeatureEdges = firstPartyEdges().filter((edge) => {
      const importerSlice = featureSlice(edge.importer);
      const targetSlice = edge.target ? featureSlice(edge.target) : null;
      return importerSlice !== null && targetSlice !== null && importerSlice !== targetSlice;
    });

    // TODO(layout): tighten section-fit into a declared service slice or move
    // the fit orchestration behind each consuming feature.
    // TODO(layout): text-editing/focus-mounts.ts holds the focus and caret
    // Mounts of the Effect UI flip; the annotate popup and the inspector's
    // inputs reuse them. Move it to a shared editor module (or declare it a
    // service slice) to drop these.
    expect(
      formatEdges(
        sidewaysFeatureEdges.filter((edge) => featureSlice(edge.target ?? "") !== "snapping"),
      ),
    ).toEqual([
      "stage/editor/features/annotate/AnnotationPopup.ts -> ../text-editing/focus-mounts",
      "stage/editor/features/context-menu/context-menu-model.ts -> ../section-fit/animate-section-fit",
      "stage/editor/features/inspector/IconGlyphPicker.ts -> ../text-editing/focus-mounts",
      "stage/editor/features/inspector/Inspector.ts -> ../section-fit/animate-section-fit",
      "stage/editor/features/inspector/Inspector.ts -> ../text-editing/focus-mounts",
      "stage/editor/features/selection-toolbar/selection-toolbar-model.ts -> ../section-fit/animate-section-fit",
    ]);
  });

  test("no source imports React, react-dom, radix-ui or class-variance-authority", () => {
    const reactPackage = /^(react|react-dom|radix-ui|@radix-ui\/[^/]+|class-variance-authority)(\/.*)?$/;
    expect(formatEdges(sourceImportEdges.filter((edge) => reactPackage.test(edge.specifier)))).toEqual([]);
  });

  test("no source imports legacy vendor/blocksuite paths", () => {
    expect(
      formatEdges(sourceImportEdges.filter((edge) => /vendor\/blocksuite/.test(edge.specifier))),
    ).toEqual([]);
  });
});
