import { WorldBoxCollider } from '../types';

const CELL_SIZE = 4.0;
const INV_CELL_SIZE = 1 / CELL_SIZE;
const LARGE_BOX_MAX_CELLS = 24;

/**
 * Static 2D XZ uniform spatial hash grid over `WorldBoxCollider[]` for O(1) cell lookup
 * and zero-allocation neighborhood queries while preserving original collider index ordering.
 */
export class ColliderGrid {
  public readonly colliders: WorldBoxCollider[];
  private readonly minCellX: number;
  private readonly minCellZ: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly cells: (Int32Array | null)[];
  private readonly largeIndices: Int32Array;
  private readonly seenStamp: Uint32Array;
  private stamp = 1;
  private readonly sharedBuf: Int32Array;

  constructor(colliders: WorldBoxCollider[]) {
    this.colliders = colliders;
    const n = colliders.length;
    this.seenStamp = new Uint32Array(n);
    this.sharedBuf = new Int32Array(n);

    if (n === 0) {
      this.minCellX = 0;
      this.minCellZ = 0;
      this.cols = 1;
      this.rows = 1;
      this.cells = [null];
      this.largeIndices = new Int32Array(0);
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const b = colliders[i];
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }

    this.minCellX = Math.floor(minX * INV_CELL_SIZE) - 1;
    this.minCellZ = Math.floor(minZ * INV_CELL_SIZE) - 1;
    const maxCellX = Math.floor(maxX * INV_CELL_SIZE) + 1;
    const maxCellZ = Math.floor(maxZ * INV_CELL_SIZE) + 1;
    this.cols = Math.max(1, maxCellX - this.minCellX + 1);
    this.rows = Math.max(1, maxCellZ - this.minCellZ + 1);

    const cellBuckets: (number[] | null)[] = new Array(this.cols * this.rows).fill(null);
    const largeList: number[] = [];

    for (let i = 0; i < n; i++) {
      const b = colliders[i];
      const cx0 = Math.max(0, Math.min(this.cols - 1, Math.floor(b.minX * INV_CELL_SIZE) - this.minCellX));
      const cx1 = Math.max(0, Math.min(this.cols - 1, Math.floor(b.maxX * INV_CELL_SIZE) - this.minCellX));
      const cz0 = Math.max(0, Math.min(this.rows - 1, Math.floor(b.minZ * INV_CELL_SIZE) - this.minCellZ));
      const cz1 = Math.max(0, Math.min(this.rows - 1, Math.floor(b.maxZ * INV_CELL_SIZE) - this.minCellZ));
      const span = (cx1 - cx0 + 1) * (cz1 - cz0 + 1);
      if (span > LARGE_BOX_MAX_CELLS) {
        largeList.push(i);
        continue;
      }
      for (let cz = cz0; cz <= cz1; cz++) {
        const rowOff = cz * this.cols;
        for (let cx = cx0; cx <= cx1; cx++) {
          const cellIdx = rowOff + cx;
          let arr = cellBuckets[cellIdx];
          if (!arr) {
            arr = [];
            cellBuckets[cellIdx] = arr;
          }
          arr.push(i);
        }
      }
    }

    this.cells = new Array(cellBuckets.length);
    for (let i = 0; i < cellBuckets.length; i++) {
      const b = cellBuckets[i];
      this.cells[i] = b ? Int32Array.from(b) : null;
    }
    this.largeIndices = Int32Array.from(largeList);
  }

  public getSharedBuffer(): Int32Array {
    return this.sharedBuf;
  }

  /**
   * Collects unique collider indices overlapping the given XZ AABB into `out`.
   * When `sort` is true, sorts collected indices ascending so evaluation order matches a linear scan.
   */
  public collectAabb(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    out: Int32Array = this.sharedBuf,
    sort = false
  ): number {
    let stamp = ++this.stamp;
    if (stamp >= 0x7fffffff) {
      this.seenStamp.fill(0);
      this.stamp = 1;
      stamp = 1;
    }

    const seen = this.seenStamp;
    let count = 0;

    const large = this.largeIndices;
    for (let i = 0; i < large.length; i++) {
      const idx = large[i];
      seen[idx] = stamp;
      out[count++] = idx;
    }

    let cx0 = Math.floor(minX * INV_CELL_SIZE) - this.minCellX;
    let cx1 = Math.floor(maxX * INV_CELL_SIZE) - this.minCellX;
    let cz0 = Math.floor(minZ * INV_CELL_SIZE) - this.minCellZ;
    let cz1 = Math.floor(maxZ * INV_CELL_SIZE) - this.minCellZ;

    if (cx1 >= 0 && cx0 < this.cols && cz1 >= 0 && cz0 < this.rows) {
      if (cx0 < 0) cx0 = 0;
      if (cx1 >= this.cols) cx1 = this.cols - 1;
      if (cz0 < 0) cz0 = 0;
      if (cz1 >= this.rows) cz1 = this.rows - 1;

      const cells = this.cells;
      const cols = this.cols;
      for (let cz = cz0; cz <= cz1; cz++) {
        const rowOff = cz * cols;
        for (let cx = cx0; cx <= cx1; cx++) {
          const cell = cells[rowOff + cx];
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const idx = cell[k];
            if (seen[idx] !== stamp) {
              seen[idx] = stamp;
              out[count++] = idx;
            }
          }
        }
      }
    }

    if (sort && count > 1) {
      for (let i = 1; i < count; i++) {
        const key = out[i];
        let j = i - 1;
        while (j >= 0 && out[j] > key) {
          out[j + 1] = out[j];
          j--;
        }
        out[j + 1] = key;
      }
    }

    return count;
  }
}

const gridCache = new WeakMap<WorldBoxCollider[], ColliderGrid>();

export function getColliderGrid(colliders: WorldBoxCollider[]): ColliderGrid {
  let grid = gridCache.get(colliders);
  if (!grid || grid.colliders.length !== colliders.length) {
    grid = new ColliderGrid(colliders);
    gridCache.set(colliders, grid);
  }
  return grid;
}
