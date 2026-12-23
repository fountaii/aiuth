export type Shape = { P: Float32Array; ratio: number; wander?: number };
export type Stage = {
  zone: Element;
  el: Element;
  shape: Shape;
  fit?: number;
  rx?: number;
  ry?: number;
  turn?: number;
  sway?: number;
  size?: number;
  light?: number;
  flash?: number;
  lit?: number;
};
export const shapes: {
  word(count: number, text: string): Shape;
  stack(count: number, options?: Record<string, number>): Shape;
  dust(count: number): Shape;
};
export function createSwarm(
  canvas: HTMLCanvasElement,
  stages: Stage[],
  options: { N: number; still?: boolean; limeEl?: Element | null },
): { sweep(stage: Stage, ms?: number): void; destroy(): void } | null;
