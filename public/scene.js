import { BOSS_SPOT, DOOR, ROOM, besideDesk, findPath, makeLayout } from './layout.js';

const MANAGER = 'Manager';
const BOSS = 'Boss';
const WALK_SPEED = 330;
const PERSON_SCALE = 1.22;
const SKIN = ['#e8b48c', '#c98d62', '#a86f48', '#d9a077', '#8a5a3b'];
const HAIR_COLORS = ['#241a17', '#3b2620', '#17171c', '#4a2f22'];
/** Which hair suits whom. Without a gender, any of them. */
const HAIR_FOR = { male: [0, 2, 4], female: [1, 3] };
const HAIR = [
  'M-15 -56 Q-16 -75 0 -75 Q16 -75 15 -56 Q10 -65 0 -66 Q-10 -65 -15 -56Z',
  'M-16 -42 Q-20 -76 0 -76 Q20 -76 16 -42 L11 -44 Q14 -62 4 -66 Q-12 -66 -11 -44Z',
  'M-15 -55 Q-17 -77 3 -77 Q18 -75 15 -55 Q14 -64 6 -67 Q-4 -61 -15 -55Z',
  'M-15 -56 Q-16 -75 -6 -74 A8 7 0 1 1 6 -74 Q16 -75 15 -56 Q8 -67 0 -67 Q-8 -67 -15 -56Z',
  'M-15 -54 Q-21 -62 -14 -68 Q-14 -78 -4 -75 Q4 -81 10 -74 Q19 -72 16 -63 Q19 -58 15 -54 Q12 -64 0 -65 Q-12 -64 -15 -54Z',
];

/** Mouth and eyebrows for each mood. */
const FACES = {
  calm: ['M-4 -47q4 3 8 0', ''],
  happy: ['M-6 -48q6 7 12 0', ''],
  excited: ['M-5 -49h10q-1 8 -5 8t-5 -8Z', 'M-8 -60q3 -2 6 0M2 -60q3 -2 6 0'],
  worried: ['M-4 -45q4 -4 8 0', 'M-9 -58l6 -3M9 -58l-6 -3'],
  annoyed: ['M-4 -46h8', 'M-9 -61l6 3M9 -61l-6 3'],
  angry: ['M-6 -43q6 -8 12 0Z', 'M-10 -63l8 5M10 -63l-8 5'],
};

function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

function drawRoom() {
  const room = svg('g');
  const add = (tag, attributes, ...children) => room.append(svg(tag, attributes, ...children));
  add('rect', { width: ROOM.width, height: ROOM.height, class: 'floor' });
  for (let y = 134; y < ROOM.height; y += 44) add('path', { d: `M0 ${y}H${ROOM.width}`, class: 'plank' });
  add('rect', { width: ROOM.width, height: 90, class: 'wall' });
  add('rect', { y: 90, width: ROOM.width, height: 8, class: 'skirting' });
  // Door
  add('rect', { x: 38, y: 12, width: 68, height: 86, rx: 3, class: 'door-frame' });
  add('rect', { x: 44, y: 18, width: 56, height: 80, class: 'door' });
  add('circle', { cx: 91, cy: 62, r: 3, class: 'metal' });
  // Windows
  for (const x of [170, 290, 850]) {
    add('rect', { x, y: 16, width: 90, height: 52, rx: 3, class: 'window-frame' });
    add('rect', { x: x + 5, y: 21, width: 37, height: 42, class: 'glass' });
    add('rect', { x: x + 48, y: 21, width: 37, height: 42, class: 'glass' });
  }
  // Whiteboard
  add('rect', { x: 650, y: 12, width: 170, height: 62, rx: 3, class: 'board' });
  add('text', { x: 735, y: 38, class: 'board-text', id: 'board-top' });
  add('text', { x: 735, y: 60, class: 'board-text small', id: 'board-bottom' });
  // Rug under the Manager's desk
  add('ellipse', { cx: 500, cy: 200, rx: 150, ry: 44, class: 'rug' });
  // Plants
  for (const [x, y] of [[955, 150], [38, 545], [962, 545]]) {
    add('path', { d: `M${x} ${y - 16}q-28 -14 -20 -40q16 8 20 32q-4 -34 4 -48q14 20 2 50q8 -24 24 -28q2 26 -24 36Z`, class: 'leaf' });
    add('path', { d: `M${x - 14} ${y - 20}h28l-4 26h-20Z`, class: 'pot' });
  }
  return room;
}

function drawDesk(name, seat, color) {
  const plate = svg('text', { x: 0, y: 43, class: 'plate' });
  plate.textContent = name.length > 11 ? `${name.slice(0, 10)}…` : name;
  return svg('g', { transform: `translate(${seat.x} ${seat.y})`, class: 'desk' },
    svg('ellipse', { cy: 52, rx: 56, ry: 7, class: 'shadow' }),
    svg('rect', { x: -52, y: 12, width: 104, height: 16, rx: 3, class: 'desk-top' }),
    svg('rect', { x: -49, y: 26, width: 98, height: 25, class: 'desk-front' }),
    svg('rect', { x: -49, y: 26, width: 98, height: 3, fill: color }),
    svg('rect', { x: -17, y: -2, width: 34, height: 20, rx: 2, class: 'laptop' }),
    svg('circle', { cy: 8, r: 2.5, class: 'laptop-dot' }),
    svg('rect', { x: 30, y: 10, width: 10, height: 11, rx: 2, class: 'cup' }),
    plate);
}

function drawPerson(name, index, color, gender) {
  const styles = HAIR_FOR[gender] ?? HAIR.map((_, i) => i);
  const skin = SKIN[(index * 2 + 1) % SKIN.length];
  const mouth = svg('path', { d: FACES.calm[0] });
  const brows = svg('path');
  const eyes = svg('g', { class: 'eyes' },
    svg('circle', { cx: -5, cy: -54, r: 1.9 }), svg('circle', { cx: 5, cy: -54, r: 1.9 }),
    mouth, brows);
  const label = svg('text', { y: 18, class: 'label' });
  label.textContent = name === BOSS ? 'You' : name;
  const mark = svg('text', { y: -84 });
  mark.textContent = '!';
  const inSuit = name === MANAGER || name === BOSS;
  const node = svg('g', { class: 'person' },
    svg('ellipse', { class: 'ring', rx: 27, ry: 10 }),
    svg('ellipse', { class: 'shadow', rx: 17, ry: 5 }),
    svg('g', { class: 'body' },
      svg('rect', { class: 'leg left', x: -10, y: -17, width: 8, height: 17, rx: 3 }),
      svg('rect', { class: 'leg right', x: 2, y: -17, width: 8, height: 17, rx: 3 }),
      svg('path', { d: 'M-15 -13V-30Q-15 -41 -5 -41H5Q15 -41 15 -30V-13Z', fill: color }),
      ...(inSuit ? [svg('path', { d: 'M-6 -41L0 -28L6 -41Z', fill: '#fff' }), svg('path', { d: 'M-2 -37h4l1 14l-3 4l-3 -4Z', fill: name === BOSS ? '#e0a92e' : '#c0432f' })] : []),
      svg('rect', { x: -19, y: -37, width: 7, height: 21, rx: 3.5, fill: color, class: 'arm left' }),
      svg('rect', { x: 12, y: -37, width: 7, height: 21, rx: 3.5, fill: color, class: 'arm right' }),
      svg('circle', { cy: -55, r: 14, fill: skin }),
      eyes,
      svg('path', { d: HAIR[styles[index % styles.length]], fill: HAIR_COLORS[index % HAIR_COLORS.length] })),
    svg('g', { class: 'tick' }, svg('circle', { cx: 17, cy: -72, r: 9 }), svg('path', { d: 'M12.5 -72l3 3.5l6 -7' })),
    svg('g', { class: 'dots' }, svg('rect', { x: -21, y: -101, width: 42, height: 20, rx: 10 }),
      ...[-10, 0, 10].map((cx) => svg('circle', { cx, cy: -91, r: 3 }))),
    svg('g', { class: 'alert' }, svg('circle', { cy: -91, r: 13 }), mark),
    label);
  const title = svg('title');
  title.textContent = name === BOSS ? 'You, the boss' : name;
  node.append(title);
  return { node, eyes, mouth, brows };
}

/** The office picture. It knows how people move, but nothing about the AI. */
export function createScene(root, { onPick }) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const stage = svg('g');
  let layout;
  let people = new Map();
  let instant = false;
  let frame = 0;
  let lastTime = 0;
  let speed = 1;
  let held = false;

  root.setAttribute('viewBox', `0 0 ${ROOM.width} ${ROOM.height}`);
  root.append(drawRoom(), stage);

  /** Things lower in the room are nearer, so they are drawn later. */
  function sortByDepth() {
    const items = [...stage.children];
    const sorted = [...items].sort((a, b) => a.depth - b.depth);
    if (sorted.some((item, i) => item !== items[i])) stage.append(...sorted);
  }

  function place(person) {
    person.node.setAttribute('transform', `translate(${person.x.toFixed(1)} ${person.y.toFixed(1)}) scale(${PERSON_SCALE})`);
    person.node.depth = person.y;
    // Seated people have their name on the desk already.
    person.node.classList.toggle('seated', Boolean(person.desk) && person.x === person.seat.x && person.y === person.seat.y);
  }

  function look(person, dx, up = false) {
    person.eyes.setAttribute('transform', `translate(${Math.sign(dx) * 4} 0)`);
    person.node.classList.toggle('away', up);
  }

  function arrive(person) {
    clearTimeout(person.late);
    const end = person.path.at(-1);
    if (end) Object.assign(person, { x: end.x, y: end.y });
    person.path = [];
    person.node.classList.remove('walking');
    look(person, 0);
    place(person);
    person.arrived?.();
    person.arrived = null;
  }

  function step(time) {
    const seconds = Math.max(0, time - lastTime) / 1000;
    lastTime = time;
    let moving = false;
    for (const person of people.values()) {
      let distance = WALK_SPEED * speed * seconds;
      while (person.path.length && distance > 0) {
        const next = person.path[0];
        const dx = next.x - person.x;
        const dy = next.y - person.y;
        const left = Math.hypot(dx, dy);
        if (left <= distance) {
          Object.assign(person, { x: next.x, y: next.y });
          distance -= left;
          person.path.shift();
          if (!person.path.length) arrive(person);
        } else {
          person.x += (dx / left) * distance;
          person.y += (dy / left) * distance;
          distance = 0;
          look(person, dx, dy < 0 && Math.abs(dy) > Math.abs(dx));
        }
      }
      if (person.path.length) {
        moving = true;
        place(person);
      }
    }
    sortByDepth();
    frame = moving ? requestAnimationFrame(step) : 0;
  }

  /** Starts or restarts movement, at the present speed. */
  function keepWalking() {
    for (const person of people.values()) {
      clearTimeout(person.late);
      if (held || !person.path.length) continue;
      const points = [person, ...person.path];
      const length = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);
      // Browsers can pause drawing when the window is covered. Never wait on that.
      person.late = setTimeout(() => {
        arrive(person);
        sortByDepth();
      }, (length / (WALK_SPEED * speed)) * 1000 + 600);
    }
    if (!held && !frame) {
      lastTime = performance.now();
      frame = requestAnimationFrame(step);
    }
  }

  function walk(person, to) {
    if (person.x === to.x && person.y === to.y) return Promise.resolve();
    person.path = findPath(layout, { x: person.x, y: person.y, row: person.row }, to);
    person.row = to.row;
    // A hidden tab does not animate, so people would never arrive.
    if (instant || calm.matches || document.hidden) {
      arrive(person);
      sortByDepth();
      return Promise.resolve();
    }
    person.node.classList.add('walking');
    keepWalking();
    return new Promise((resolve) => { person.arrived = resolve; });
  }

  function add(name, index, color, seat, start, gender) {
    const desk = name === BOSS ? null : drawDesk(name, seat, color);
    const person = { name, ...drawPerson(name, index, color, gender), desk, seat, x: start.x, y: start.y, row: start.row, path: [], arrived: null };
    people.set(name, person);
    stage.append(person.node);
    if (desk) {
      desk.depth = seat.y + 30;
      stage.append(desk);
      for (const node of [person.node, desk]) node.addEventListener('click', () => onPick(name));
    }
    place(person);
    return person;
  }

  const finishWalks = () => {
    for (const person of people.values()) if (person.path.length) arrive(person);
    sortByDepth();
  };
  document.addEventListener('visibilitychange', () => document.hidden && !held && finishWalks());

  return {
    reset() {
      cancelAnimationFrame(frame);
      for (const person of people.values()) clearTimeout(person.late);
      frame = 0;
      instant = false;
      held = false;
      root.classList.remove('held');
      stage.replaceChildren();
      people = new Map();
      layout = makeLayout(1);
      add(MANAGER, 0, '#33424f', layout.manager, layout.manager);
    },

    /** The hired people come in through the door, one after another. */
    async enter(team, pause) {
      layout = makeLayout(team.length);
      const walks = [];
      for (const [i, { name, color, gender }] of team.entries()) {
        const person = add(name, i + 1, color, layout.seats[i], { ...DOOR, row: 0 }, gender);
        walks.push(walk(person, person.seat));
        await pause(450);
      }
      await Promise.all(walks);
    },

    /** Brings the speaker to the listener. People no longer needed go back to their desks. */
    async meet(from, to) {
      if (from === BOSS && !people.has(BOSS)) add(BOSS, 7, '#3a2f5c', BOSS_SPOT, { ...DOOR, row: 0 });
      const speaker = people.get(from);
      const listener = people.get(to);
      if (!speaker) return;
      const beside = (a, b) => a.x !== a.seat.x && a.row === b.seat.row && Math.abs(a.x - b.seat.x) < 100 && b.x === b.seat.x && b.y === b.seat.y;
      const together = listener && (beside(speaker, listener) || beside(listener, speaker));
      const walks = [];
      for (const person of people.values()) {
        if (person === speaker || (person === listener && together)) continue;
        walks.push(walk(person, person.seat));
      }
      if (!together) walks.push(walk(speaker, listener ? besideDesk(listener.seat, speaker.x) : speaker.seat));
      await Promise.all(walks);
      if (listener) {
        look(speaker, listener.x - speaker.x);
        look(listener, speaker.x - listener.x);
      } else {
        for (const person of people.values()) look(person, person === speaker ? 0 : speaker.x - person.x);
      }
    },

    allHome: () => Promise.all([...people.values()].map((person) => walk(person, person.seat))),

    mark(kind, name) {
      for (const person of people.values()) {
        for (const node of [person.node, person.desk]) node?.classList.toggle(kind, person.name === name);
      }
    },

    setMood(name, mood) {
      const person = people.get(name);
      if (!person) return;
      const [mouth, brows] = FACES[mood] ?? FACES.calm;
      person.mouth.setAttribute('d', mouth);
      person.mouth.classList.toggle('open', mood === 'excited' || mood === 'angry');
      person.brows.setAttribute('d', brows);
    },

    /** Everyone goes back to their desk and looks at the person with bad news. */
    async alarm(name) {
      const person = people.get(name);
      await Promise.all([...people.values()].map((other) => walk(other, other.seat)));
      for (const other of people.values()) look(other, person.x - other.x);
      this.mark('alarmed', name);
      this.setMood(name, 'worried');
    },

    setDone: (name, done) => people.get(name)?.node.classList.toggle('done', done),

    setBoard(top, bottom) {
      root.querySelector('#board-top').textContent = top;
      root.querySelector('#board-bottom').textContent = bottom;
    },

    /** Where a speech bubble should point, as a share of the picture. */
    headOf(name) {
      const person = people.get(name);
      return { x: person.x / ROOM.width, top: (person.y - 80 * PERSON_SCALE) / ROOM.height, middle: (person.y - 52 * PERSON_SCALE) / ROOM.height };
    },

    /** Skips all walking while it is on. */
    hurry(on) {
      instant = on;
      if (on) finishWalks();
    },

    setSpeed(value) {
      speed = value;
      keepWalking();
    },

    hold(on) {
      held = on;
      root.classList.toggle('held', on);
      if (on) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      keepWalking();
    },
  };
}
