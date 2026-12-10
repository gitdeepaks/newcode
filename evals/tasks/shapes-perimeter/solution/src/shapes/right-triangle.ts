/** A right triangle with legs `base` and `height`. */
export function area(base: number, height: number): number {
  return (base * height) / 2;
}

export function perimeter(base: number, height: number): number {
  return base + height + Math.hypot(base, height);
}
