/**
 * FigJam-style section fit as pure steps for the editor's `update`: live
 * frames are non-history geometry updates, while the final fit action remains
 * the single undoable commit.
 *
 * It is the animation of features/section-fit/animate-section-fit.ts with the
 * clock taken out: the editor keeps the running fits in its Model, advances
 * them from its animation-frame Subscription with `advanceSectionFits`, and
 * runs the returned canvas actions through its reducer. Nothing here reads
 * the DOM or schedules a frame.
 *
 * | animateSectionFitToChildren(...)        | Here                                           |
 * | --------------------------------------- | ---------------------------------------------- |
 * | the call                                | `startSectionFit(fits, document, sectionId, o)` |
 * | each requestAnimationFrame step         | `advanceSectionFits(fits, deltaMs)`            |
 * | `prefersReducedMotion()` / no frame API | `options.animate === false` (commit at once)   |
 * | the module-level `activeAnimations` map | the `fits` list in the editor Model            |
 */
import { Schema } from "effect";
import type { CanvasAction } from "../../state/actions";
import { sectionFitGeometry } from "../../state/geometry";
import type { CanvasGeometry, InteractiveCanvasDocument } from "../../state/schema";
import { CanvasConnectionSchema, CanvasGeometrySchema } from "../../state/schema/schemas";

const SECTION_FIT_ANIMATION_MS = 180;

/** One running section fit. */
export const SectionFitAnimationSchema = Schema.Struct({
  sectionId: Schema.String,
  /** The section's geometry before the fit: what a cancel restores, and what the commit starts from. */
  originalGeometry: CanvasGeometrySchema,
  /** The section's connectors with manual bends, before the fit: the live frames drop the bends. */
  bentConnections: Schema.Array(CanvasConnectionSchema),
  targetGeometry: CanvasGeometrySchema,
  padding: Schema.UndefinedOr(Schema.Number),
  durationMs: Schema.Number,
  /** Time since the animation's first frame; null before that frame. */
  elapsedMs: Schema.NullOr(Schema.Number),
});
type SectionFitAnimation = typeof SectionFitAnimationSchema.Type;

export type SectionFitStep = {
  readonly fits: ReadonlyArray<SectionFitAnimation>;
  /** Canvas actions to run through the reducer, in order. */
  readonly actions: ReadonlyArray<CanvasAction>;
};

type StartSectionFitOptions = {
  readonly padding?: number;
  readonly durationMs?: number;
  /** False commits the fit at once: reduced motion. */
  readonly animate: boolean;
};

function geometryEquals(a: CanvasGeometry, b: CanvasGeometry): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function geometryIsFinite(geometry: CanvasGeometry): boolean {
  return (
    Number.isFinite(geometry.x) &&
    Number.isFinite(geometry.y) &&
    Number.isFinite(geometry.width) &&
    Number.isFinite(geometry.height)
  );
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function interpolateGeometry(from: CanvasGeometry, to: CanvasGeometry, progress: number): CanvasGeometry {
  const t = easeOutCubic(progress);
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    width: from.width + (to.width - from.width) * t,
    height: from.height + (to.height - from.height) * t,
  };
}

function geometryFrame(sectionId: string, geometry: CanvasGeometry): CanvasAction {
  return {
    type: "canvas.updateObjectGeometries",
    geometries: { [sectionId]: geometry },
    recordHistory: false,
    snap: false,
    summary: "Fit section",
  };
}

/** Puts the section and its connectors' manual bends back as they were before the fit. */
function restoreActions(fit: SectionFitAnimation): ReadonlyArray<CanvasAction> {
  return [
    geometryFrame(fit.sectionId, fit.originalGeometry),
    ...fit.bentConnections.map(
      (connection): CanvasAction => ({
        type: "canvas.updateConnection",
        connectionId: connection.id,
        patch: { waypoints: connection.waypoints },
        recordHistory: false,
      }),
    ),
  ];
}

function fitCommit(sectionId: string, padding: number | undefined): CanvasAction {
  return padding === undefined
    ? { type: "canvas.fitSectionToChildren", sectionId }
    : { type: "canvas.fitSectionToChildren", sectionId, padding };
}

/**
 * Starts fitting a section around its children. A fit already running for
 * the section is cancelled first (its original geometry is restored and
 * becomes this fit's start). A section that is already fitted, is missing or
 * has no children starts nothing.
 */
export function startSectionFit(
  fits: ReadonlyArray<SectionFitAnimation>,
  document: InteractiveCanvasDocument,
  sectionId: string,
  options: StartSectionFitOptions,
): SectionFitStep {
  const running = fits.find((fit) => fit.sectionId === sectionId);
  const others = running ? fits.filter((fit) => fit !== running) : fits;
  const restore: ReadonlyArray<CanvasAction> = running ? restoreActions(running) : [];

  const section = document.objects.find((object) => object.id === sectionId);
  if (!section || section.type !== "section") return { fits: others, actions: restore };
  const targetGeometry = sectionFitGeometry(document, sectionId, options.padding);
  const originalGeometry = running?.originalGeometry ?? section.geometry;
  if (targetGeometry === null || geometryEquals(originalGeometry, targetGeometry)) {
    return { fits: others, actions: restore };
  }

  const durationMs = options.durationMs ?? SECTION_FIT_ANIMATION_MS;
  if (
    !options.animate ||
    durationMs <= 0 ||
    !geometryIsFinite(originalGeometry) ||
    !geometryIsFinite(targetGeometry)
  ) {
    return { fits: others, actions: [...restore, fitCommit(sectionId, options.padding)] };
  }

  const bentConnections =
    running?.bentConnections ??
    document.connections.filter(
      ({ from, to, waypoints }) => waypoints?.length && (from.objectId === sectionId || to.objectId === sectionId),
    );
  return {
    fits: [
      ...others,
      {
        sectionId,
        originalGeometry,
        bentConnections,
        targetGeometry,
        padding: options.padding,
        durationMs,
        elapsedMs: null,
      },
    ],
    actions: restore,
  };
}

/**
 * Ends every running fit now: the original geometry and bends come back and
 * the fit commits. An edit made during a fit runs after it, so history never
 * holds a half-animated section.
 */
export function finishSectionFits(fits: ReadonlyArray<SectionFitAnimation>): SectionFitStep {
  return { fits: [], actions: fits.flatMap((fit) => [...restoreActions(fit), fitCommit(fit.sectionId, fit.padding)]) };
}

/**
 * One animation frame, `deltaMs` after the previous one. Each running fit
 * moves its section to the eased in-between geometry. A fit that reached its
 * end puts the original geometry and connector bends back and commits the
 * fit, so undo sees one step from the original to the fitted section.
 */
export function advanceSectionFits(fits: ReadonlyArray<SectionFitAnimation>, deltaMs: number): SectionFitStep {
  if (fits.length === 0) return { fits, actions: [] };
  const next: Array<SectionFitAnimation> = [];
  const actions: Array<CanvasAction> = [];
  for (const fit of fits) {
    // The first frame starts the clock: it draws the start geometry.
    const elapsedMs = fit.elapsedMs === null ? 0 : fit.elapsedMs + Math.max(0, deltaMs);
    const progress = Math.min(1, Math.max(0, elapsedMs / fit.durationMs));
    if (progress < 1) {
      actions.push(geometryFrame(fit.sectionId, interpolateGeometry(fit.originalGeometry, fit.targetGeometry, progress)));
      next.push({ ...fit, elapsedMs });
      continue;
    }
    actions.push(...restoreActions(fit), fitCommit(fit.sectionId, fit.padding));
  }
  return { fits: next, actions };
}
