/** Where everything stands in the room, and how to walk without crossing a desk. */
export const ROOM = { width: 1000, height: 570 };
export const DOOR = { x: 72, y: 118 };
export const DESK = { halfWidth: 52, top: 12, bottom: 50 };
/** Where the boss stands after coming in. There is no desk here. */
export const BOSS_SPOT = { x: 800, y: 214, row: -1 };
const MANAGER_SEAT = { x: 500, y: 172 };
const COLUMN_GAP = 180;
const BESIDE = 80;
const LANE_ABOVE = 68;

/** Seats for a team of 1 to 10. Up to five sit in one row, more sit in two. */
export function makeLayout(count) {
  const rows = count > 5 ? 2 : 1;
  const columns = Math.ceil(count / rows);
  const firstX = ROOM.width / 2 - ((columns - 1) * COLUMN_GAP) / 2;
  const rowY = rows === 1 ? [400] : [332, 492];
  const seats = Array.from({ length: count }, (_, i) => ({
    x: firstX + (i % columns) * COLUMN_GAP,
    y: rowY[Math.floor(i / columns)],
    row: Math.floor(i / columns),
  }));
  const lanes = rowY.map((y) => y - LANE_ABOVE);
  const aisles = Array.from({ length: columns + 1 }, (_, i) => firstX + (i - 0.5) * COLUMN_GAP);
  return { manager: { ...MANAGER_SEAT, row: -1 }, seats, lanes, aisles };
}

/** The place next to a desk where a visitor stands, on the side they come from. */
export function besideDesk(seat, fromX) {
  const side = fromX < seat.x ? -1 : 1;
  return { x: seat.x + side * BESIDE, y: seat.y + 14, row: seat.row };
}

/** The points to walk through. Everyone uses the open lanes behind the chairs. */
export function findPath(layout, from, to) {
  const { lanes, aisles } = layout;
  const laneOf = (place) => Math.max(0, place.row);
  const points = [];

  if (from.row === -1 && from.x === layout.manager.x) {
    // The Manager steps out sideways, because the desk is in front.
    const x = from.x + (to.x < from.x ? -BESIDE : BESIDE);
    points.push({ x, y: from.y }, { x, y: lanes[0] });
  } else {
    points.push({ x: from.x, y: lanes[laneOf(from)] });
  }

  if (laneOf(from) !== laneOf(to)) {
    const start = points.at(-1).x;
    const aisle = aisles.reduce((best, x) =>
      Math.abs(x - start) + Math.abs(x - to.x) < Math.abs(best - start) + Math.abs(best - to.x) ? x : best);
    points.push({ x: aisle, y: lanes[laneOf(from)] }, { x: aisle, y: lanes[laneOf(to)] });
  }

  if (to.row === -1 && to.x === layout.manager.x) {
    const x = to.x + (points.at(-1).x < to.x ? -BESIDE : BESIDE);
    points.push({ x, y: lanes[0] }, { x, y: to.y });
  } else {
    points.push({ x: to.x, y: lanes[laneOf(to)] });
  }
  points.push({ x: to.x, y: to.y });
  return points;
}
