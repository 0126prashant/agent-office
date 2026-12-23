import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOSS_SPOT, DESK, DOOR, ROOM, besideDesk, findPath, makeLayout } from '../public/layout.js';

const crosses = (a, b, seat) =>
  Math.max(a.x, b.x) > seat.x - DESK.halfWidth && Math.min(a.x, b.x) < seat.x + DESK.halfWidth &&
  Math.max(a.y, b.y) > seat.y + DESK.top && Math.min(a.y, b.y) < seat.y + DESK.bottom;

test('nobody walks through a desk or out of the room, for any team size', () => {
  for (let count = 1; count <= 10; count++) {
    const layout = makeLayout(count);
    const everyone = [layout.manager, ...layout.seats];
    const check = (from, to) => {
      let last = from;
      for (const point of findPath(layout, from, to)) {
        assert.ok(point.x > 20 && point.x < ROOM.width - 20 && point.y < ROOM.height, `out of room, team of ${count}`);
        assert.ok(point.x === last.x || point.y === last.y, 'walks in straight lines');
        for (const seat of everyone) assert.ok(!crosses(last, point, seat), `through a desk, team of ${count}`);
        last = point;
      }
      assert.deepEqual([last.x, last.y], [to.x, to.y]);
    };
    for (const seat of [...layout.seats, BOSS_SPOT]) check({ ...DOOR, row: 0 }, seat);
    const placesToStand = [...everyone, BOSS_SPOT];
    for (const from of placesToStand) {
      for (const to of placesToStand) {
        if (from === to) continue;
        const spot = besideDesk(to, from.x);
        check(from, spot);
        check(spot, from);
      }
    }
  }
});
