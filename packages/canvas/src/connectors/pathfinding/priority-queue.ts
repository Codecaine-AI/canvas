/**
 * Vendored verbatim from BlockSuite.
 *
 * Upstream source: packages/affine/blocks/surface/src/utils/priority-queue.ts
 * License: MPL-2.0 (see repo-root PROVENANCE.md for details)
 *
 * No algorithmic edits — copied as-is.
 */

type PriorityQueueNode<T, K> = {
  value: T;
  priority: K;
};

export class PriorityQueue<T, K> {
  heap: PriorityQueueNode<T, K>[] = [];

  constructor(private readonly _compare: (a: K, b: K) => number) {}

  bubbleDown(): void {
    let index = 0;
    const length = this.heap.length;
    const element = this.heap[0];
    if (element === undefined) return;

    for (;;) {
      const leftChildIndex = 2 * index + 1;
      const rightChildIndex = 2 * index + 2;
      let swap = -1;

      if (leftChildIndex < length) {
        const leftChild = this.heap[leftChildIndex];
        if (
          leftChild !== undefined &&
          this._compare(leftChild.priority, element.priority) < 0
        ) {
          swap = leftChildIndex;
        }
      }

      if (rightChildIndex < length) {
        const leftChild = this.heap[leftChildIndex];
        const rightChild = this.heap[rightChildIndex];
        if (
          leftChild !== undefined &&
          rightChild !== undefined &&
          ((swap === null &&
            this._compare(rightChild.priority, element.priority) < 0) ||
            (swap !== null &&
              this._compare(rightChild.priority, leftChild.priority) < 0))
        ) {
          swap = rightChildIndex;
        }
      }

      if (swap === -1) break;

      const swapped = this.heap[swap];
      if (swapped === undefined) break;
      this.heap[index] = swapped;
      this.heap[swap] = element;
      index = swap;
    }
  }

  bubbleUp(index: number = this.heap.length - 1): void {
    const element = this.heap[index];
    if (element === undefined) return;

    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const parent = this.heap[parentIndex];
      if (parent === undefined) break;

      if (this._compare(parent.priority, element.priority) <= 0) break;

      this.heap[parentIndex] = element;
      this.heap[index] = parent;
      index = parentIndex;
    }
  }

  dequeue(): T | null {
    const min = this.heap[0];
    const end = this.heap.pop();
    if (this.heap.length > 0 && end) {
      this.heap[0] = end;
      this.bubbleDown();
    }
    return min?.value ?? null;
  }

  empty(): boolean {
    return this.heap.length === 0;
  }

  enqueue(value: T, priority: K): void {
    const node = { value, priority };
    this.heap.push(node);
    this.bubbleUp();
  }
}
