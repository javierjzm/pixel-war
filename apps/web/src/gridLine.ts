/** Every cell from one to another, both included, so that a fast stroke leaves no holes. */
export function gridLine(x0: number, y0: number, x1: number, y1: number) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  const cells: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const at = steps ? i / steps : 0;
    cells.push([Math.round(x0 + (x1 - x0) * at), Math.round(y0 + (y1 - y0) * at)]);
  }
  return cells;
}
