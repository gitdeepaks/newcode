/** A rhombus with sides of length `side` and the given height. */
export function area(side: number, height: number): number {
  return side * height;
}

export function perimeter(side: number, _height: number): number {
  return 4 * side;
}
