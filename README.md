# Agent Office

Give a goal to a manager AI. It hires a team of 1 to 10 agents, and you watch them talk, disagree and work out a plan together.

It is a simulation: the talking and decisions come from a real AI, but vendors, prices and bookings are made up.

## Start it

You need Node.js 22 or newer. There is nothing to install.

1. Copy `.env.example` to `.env` and put your Muse API key after `MUSE_API_KEY=`.
2. Run `npm start`.
3. Open http://localhost:4310.

To look around without a key or any cost, run `npm run practice`. It plays ready-made wedding replies.

## How a run works

1. **Hiring:** the Manager reads the goal and picks 1 to 10 people. Each has a job, a nature and something they care about.
2. **Talking:** one person speaks at a time. The person spoken to answers next, or else whoever has been quiet longest. Someone who has finished speaks again only if they are asked something. The Manager checks in regularly and settles arguments.
3. **Final plan:** the Manager writes up what was decided, the costs, and what is still open.

Talking stops when the work is done, when it reaches 60 turns or fewer (smaller teams get less), or when 85% of the cost limit is used. The rest is kept for writing the plan. One AI call can go slightly past the limit, because its cost is only known afterwards.

## Files

| File | What it does |
|---|---|
| `src/office.js` | Runs the team: hiring, whose turn it is, when to stop |
| `src/prompts.js` | What the Manager and agents are told, including how to talk |
| `src/ai.js` | Talks to the AI service, retries, and adds up the cost |
| `src/server.js` | Small local server. Only this computer can open it |
| `public/` | The chat page |
| `test/` | Tests and the pretend AI. Run them with `npm test` |

Finished runs are saved in `runs/`. That folder and `.env` are never uploaded to GitHub.

## Plan

- [x] Phase 1: agent brain with a plain chat view
- [ ] Phase 2: 2D office with walking characters and speech bubbles
- [ ] Phase 3: stronger personalities and surprises, such as a vendor cancelling
- [ ] Phase 4: pause, speed, replay, and joining the talk as the boss
