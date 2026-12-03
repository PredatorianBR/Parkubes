/**
 * High-performance MinBinaryHeap / PriorityQueue for A* pathfinding.
 */
export class MinBinaryHeap<T> {
  private heap: { element: T; priority: number }[] = [];

  public get size(): number {
    return this.heap.length;
  }

  public isEmpty(): boolean {
    return this.heap.length === 0;
  }

  public push(element: T, priority: number): void {
    this.heap.push({ element, priority });
    this.bubbleUp(this.heap.length - 1);
  }

  public pop(): T | undefined {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0].element;
    const bottom = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = bottom;
      this.sinkDown(0);
    }
    return top;
  }

  public peek(): T | undefined {
    return this.heap.length > 0 ? this.heap[0].element : undefined;
  }

  private bubbleUp(index: number): void {
    const item = this.heap[index];
    while (index > 0) {
      const parentIdx = (index - 1) >> 1;
      const parent = this.heap[parentIdx];
      if (item.priority >= parent.priority) break;
      this.heap[index] = parent;
      index = parentIdx;
    }
    this.heap[index] = item;
  }

  private sinkDown(index: number): void {
    const length = this.heap.length;
    const item = this.heap[index];
    while (true) {
      const leftIdx = (index << 1) + 1;
      const rightIdx = leftIdx + 1;
      let smallestIdx = index;
      let smallestPriority = item.priority;

      if (leftIdx < length && this.heap[leftIdx].priority < smallestPriority) {
        smallestIdx = leftIdx;
        smallestPriority = this.heap[leftIdx].priority;
      }
      if (rightIdx < length && this.heap[rightIdx].priority < smallestPriority) {
        smallestIdx = rightIdx;
      }
      if (smallestIdx === index) break;

      this.heap[index] = this.heap[smallestIdx];
      index = smallestIdx;
    }
    this.heap[index] = item;
  }

  public clear(): void {
    this.heap.length = 0;
  }
}

/**
 * Zero-allocation primitive min-heap mapping integer node indices to float priorities.
 */
export class NumberMinHeap {
  private elements: Int32Array;
  private priorities: Float64Array;
  private length = 0;

  constructor(initialCapacity: number = 256) {
    const cap = Math.max(16, initialCapacity);
    this.elements = new Int32Array(cap);
    this.priorities = new Float64Array(cap);
  }

  public get size(): number {
    return this.length;
  }

  public isEmpty(): boolean {
    return this.length === 0;
  }

  public clear(): void {
    this.length = 0;
  }

  public push(element: number, priority: number): void {
    if (this.length >= this.elements.length) {
      const nextCap = this.elements.length * 2;
      const nextEl = new Int32Array(nextCap);
      const nextPr = new Float64Array(nextCap);
      nextEl.set(this.elements);
      nextPr.set(this.priorities);
      this.elements = nextEl;
      this.priorities = nextPr;
    }

    let idx = this.length++;
    const elements = this.elements;
    const priorities = this.priorities;

    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      if (priority >= priorities[parentIdx]) break;
      elements[idx] = elements[parentIdx];
      priorities[idx] = priorities[parentIdx];
      idx = parentIdx;
    }
    elements[idx] = element;
    priorities[idx] = priority;
  }

  public pop(): number {
    if (this.length === 0) return -1;
    const elements = this.elements;
    const priorities = this.priorities;
    const top = elements[0];
    this.length--;

    if (this.length > 0) {
      const lastEl = elements[this.length];
      const lastPr = priorities[this.length];
      const len = this.length;
      let idx = 0;

      while (true) {
        const leftIdx = (idx << 1) + 1;
        const rightIdx = leftIdx + 1;
        let smallestIdx = idx;
        let smallestPr = lastPr;

        if (leftIdx < len && priorities[leftIdx] < smallestPr) {
          smallestIdx = leftIdx;
          smallestPr = priorities[leftIdx];
        }
        if (rightIdx < len && priorities[rightIdx] < smallestPr) {
          smallestIdx = rightIdx;
        }
        if (smallestIdx === idx) break;

        elements[idx] = elements[smallestIdx];
        priorities[idx] = priorities[smallestIdx];
        idx = smallestIdx;
      }

      elements[idx] = lastEl;
      priorities[idx] = lastPr;
    }
    return top;
  }
}
