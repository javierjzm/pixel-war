import assert from "node:assert/strict";
import { test } from "node:test";
import { gridLine } from "../src/gridLine.ts";

test("a line keeps both ends and never skips a cell", () => {
  for (const [x0, y0, x1, y1] of [[3, 3, 3, 3], [0, 0, 9, 4], [9, 4, 0, 0], [5, 20, 2, -7], [0, 0, -6, 6]] as const) {
    const cells = gridLine(x0, y0, x1, y1);
    assert.deepEqual(cells[0], [x0, y0]);
    assert.deepEqual(cells.at(-1), [x1, y1]);
    for (let i = 1; i < cells.length; i++) {
      const [dx, dy] = [cells[i]![0] - cells[i - 1]![0], cells[i]![1] - cells[i - 1]![1]];
      assert.equal(Math.max(Math.abs(dx), Math.abs(dy)), 1);
    }
  }
});
