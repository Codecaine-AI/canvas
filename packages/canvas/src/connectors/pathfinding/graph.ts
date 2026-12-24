/**
 * Vendored from BlockSuite.
 *
 * Upstream source: packages/affine/blocks/surface/src/utils/graph.ts
 * License: MPL-2.0 (see repo-root PROVENANCE.md for details)
 *
 * Two edits: the import specifier below points at this repo's local,
 * dependency-free `./gfx-types` instead of `@blocksuite/global/gfx`, and
 * `_isBlock` skips a block that lies far from the segment (`isFar`) before
 * the full test. The skip changes no answer, only the time.
 */

import type { Bound, IVec, IVec3 } from "./gfx-types";
import { almostEqual, isOverlap as _isOverlap, linePolygonIntersects } from "./gfx-types";

function isOverlap(line: IVec[], line2: IVec[]) {
  const [a0, a1] = line;
  const [b0, b1] = line2;
  if (a0 === undefined || a1 === undefined || b0 === undefined || b1 === undefined) {
    return false;
  }
  if (
    [a0[1], a1[1], b0[1], b1[1]].every(y => almostEqual(y, a0[1], 0.02))
  ) {
    return _isOverlap(line, line2, 0);
  } else if (
    [a0[0], a1[0], b0[0], b1[0]].every(x => almostEqual(x, a0[0], 0.02))
  ) {
    return _isOverlap(line, line2, 1);
  }
  return false;
}

function arrayAlmostEqual(point: IVec | IVec3, point2: IVec | IVec3) {
  return almostEqual(point[0], point2[0]) && almostEqual(point[1], point2[1]);
}

/** The box of a block, min and max sorted. */
interface Box {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

function boxOf(block: Bound): Box {
  return {
    minX: Math.min(block.x, block.maxX),
    maxX: Math.max(block.x, block.maxX),
    minY: Math.min(block.y, block.maxY),
    maxY: Math.max(block.y, block.maxY),
  };
}

/** Wider than every absolute tolerance of the full test (0.02 at most). */
const FAR_PX = 1;
/** The full test also has a tolerance of 1e-8 of a segment's length: past this it could reach FAR_PX. */
const FAR_COORDINATE_LIMIT = 1e7;

/** True only when the segment is too far from `box` for the full test to hit. NaN is never far. */
function isFar(sp: IVec | IVec3, ep: IVec | IVec3, box: Box): boolean {
  const minX = Math.min(sp[0], ep[0]);
  const maxX = Math.max(sp[0], ep[0]);
  const minY = Math.min(sp[1], ep[1]);
  const maxY = Math.max(sp[1], ep[1]);
  return (
    (minX > box.maxX + FAR_PX || maxX < box.minX - FAR_PX || minY > box.maxY + FAR_PX || maxY < box.minY - FAR_PX) &&
    Math.min(minX, minY, box.minX, box.minY) > -FAR_COORDINATE_LIMIT &&
    Math.max(maxX, maxY, box.maxX, box.maxY) < FAR_COORDINATE_LIMIT
  );
}

export class Graph<V extends IVec | IVec3 = IVec> {
  private readonly _xMap = new Map<number, V[]>();

  private readonly _yMap = new Map<number, V[]>();

  private readonly _blockBoxes: Box[];

  /** Each expanded block pulled in by 0.5, with its box. */
  private readonly _insetBlocks: { points: IVec[]; box: Box }[];

  constructor(
    private readonly points: V[],
    private readonly blocks: Bound[] = [],
    expandedBlocks: Bound[] = [],
    private readonly excludedPoints: V[] = []
  ) {
    this._blockBoxes = blocks.map(boxOf);
    this._insetBlocks = expandedBlocks.map(block => {
      const inset = block.expand(-0.5);
      return { points: inset.points, box: boxOf(inset) };
    });
    const xMap = this._xMap;
    const yMap = this._yMap;
    this.points.forEach(point => {
      const [x, y] = point;
      if (!xMap.has(x)) xMap.set(x, []);
      if (!yMap.has(y)) yMap.set(y, []);
      xMap.get(x)?.push(point);
      yMap.get(y)?.push(point);
    });
  }

  private _canSkipBlock(point: IVec | IVec3) {
    return this.excludedPoints.some(excludedPoint => {
      return arrayAlmostEqual(point, excludedPoint);
    });
  }

  private _isBlock(sp: IVec | IVec3, ep: IVec | IVec3) {
    return (
      this.blocks.some((block, index) => {
        if (isFar(sp, ep, this._blockBoxes[index]!)) return false;
        const rst = linePolygonIntersects(sp as IVec, ep as IVec, block.points);
        return (
          rst?.length === 2 ||
          block.isPointInBound(sp as IVec, 0) ||
          block.isPointInBound(ep as IVec, 0) ||
          [
            block.leftLine,
            block.upperLine,
            block.rightLine,
            block.lowerLine,
          ].some(line => {
            return isOverlap(line, [sp, ep] as IVec[]);
          })
        );
      }) ||
      this._insetBlocks.some(({ points, box }) => {
        if (isFar(sp, ep, box)) return false;
        const result = linePolygonIntersects(sp as IVec, ep as IVec, points);
        return result?.length === 2;
      })
    );
  }

  neighbors(curPoint: V): V[] {
    const [x, y] = curPoint;
    const neighbors = new Set<V>();
    const xPoints = this._xMap.get(x);
    const yPoints = this._yMap.get(y);
    if (xPoints) {
      let plusMin = Infinity;
      let minusMin = Infinity;
      let plusPoint: V | undefined;
      let minusPoint: V | undefined;
      xPoints.forEach(point => {
        if (arrayAlmostEqual(point, curPoint as unknown as IVec)) return;
        const dif = point[1] - curPoint[1];
        if (dif > 0 && dif < plusMin) {
          plusMin = dif;
          plusPoint = point;
        }
        if (dif < 0 && Math.abs(dif) < minusMin) {
          minusMin = Math.abs(dif);
          minusPoint = point;
        }
      });
      if (
        plusPoint &&
        (this._canSkipBlock(plusPoint) || !this._isBlock(curPoint, plusPoint))
      ) {
        neighbors.add(plusPoint);
      }
      if (
        minusPoint &&
        (this._canSkipBlock(minusPoint) || !this._isBlock(curPoint, minusPoint))
      )
        neighbors.add(minusPoint);
    }
    if (yPoints) {
      let plusMin = Infinity;
      let minusMin = Infinity;
      let plusPoint: V | undefined;
      let minusPoint: V | undefined;
      yPoints.forEach(point => {
        if (arrayAlmostEqual(point, curPoint)) return;
        const dif = point[0] - curPoint[0];
        if (dif > 0 && dif < plusMin) {
          plusMin = dif;
          plusPoint = point;
        }
        if (dif < 0 && Math.abs(dif) < minusMin) {
          minusMin = Math.abs(dif);
          minusPoint = point;
        }
      });
      if (
        plusPoint &&
        (this._canSkipBlock(plusPoint) || !this._isBlock(curPoint, plusPoint))
      )
        neighbors.add(plusPoint);
      if (
        minusPoint &&
        (this._canSkipBlock(minusPoint) || !this._isBlock(curPoint, minusPoint))
      )
        neighbors.add(minusPoint);
    }

    return Array.from(neighbors);
  }
}
