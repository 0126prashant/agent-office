# Agent Office

Give a goal to a manager AI. It hires a team of 1 to 10 agents, and you watch them walk around a small 2D office, talk, disagree and work out a plan together.

It is a simulation: the talking and decisions come from a real AI, but vendors, prices and bookings are made up.

## Start it

You need Node.js 22 or newer. There is nothing to install.

1. Copy `.env.example` to `.env` and put your Muse API key after `MUSE_API_KEY=`.
2. Run `npm start`.
3. Open the link it prints, normally http://localhost:4310. If an older copy is still using that address, the app moves to the next free one.

To look around without a key or any cost, run `npm run practice`. It plays ready-made wedding replies.

## How a run works

1. **Hiring:** the Manager reads the goal and picks 1 to 10 people. Each has a job and something they care about. The app then gives everyone a different nature at random, such as a tough bargainer or a careful worrier, so the same goal plays out differently each time.
2. **Talking:** one person speaks at a time. The person spoken to answers next, or else whoever has been quiet longest. Someone who has finished speaks again only if they are asked something. The Manager checks in regularly and settles arguments.
3. **Surprises:** something goes wrong with a thing the team already decided, such as a price going up or a booking being cancelled. The person it hits must answer first, and the plan has to change. Teams of up to 3 get one surprise, larger teams get two. You can turn this off on the start page.
4. **Final plan:** the Manager writes up what was decided, the costs, how the surprises were handled, and what is still open.

Talking stops when the work is done, when it runs out of turns (at most 70, fewer for smaller teams), or when 85% of the cost limit is used. The rest is kept for writing the plan. One AI call can go slightly past the limit, because its cost is only known afterwards.

## The office

- New people walk in through the door and go to their desks. The Manager sits at the top.
- To talk to someone, a person walks over to their desk. The words show in a speech bubble, and the full chat is at the side.
- Click a person, or their name under the picture, to see their job and decisions. A green tick means they have finished, and a red mark means a surprise has hit their work.
- Faces change with the mood: calm, happy, excited, worried, annoyed or angry.
- **Pause** stops the office and the AI, so no more money is spent. **Speed** changes how fast people walk and talk. **Skip to the plan** jumps to the result.
- The AI stays at most one message ahead of what you are watching.
- If you refresh the page, the run carries on where it was. If nobody watches for two minutes, the run stops by itself.

## Language and way of talking

- **Language:** English, Hinglish or Hindi. Choose it on the start page, or change it while the team works. The agents switch, and everything already said is translated too. An earlier run can also be watched in another language.
- **How they talk:** normal, angry, sarcastic, funny, polite, dramatic or strict. The Manager gives each person a way of talking when hiring, and can change it later, for example to calm a fight. You can set it for everyone, the Manager or one person at any time. Your choice always wins until you set it back to "The Manager decides".
- Angry people blame, snap and shout about the work, but the agents are told never to swear, threaten or insult someone's family, religion or looks.
- Translating is a separate small AI cost. It is shown next to the cost at the top, and does not count towards the cost limit.

## Speaking as the boss

Write in the box under the office, to one person or to everyone. The team waits while you write. You walk into the room, and the person you spoke to answers first. When you speak to everyone, the Manager answers. What you say counts above earlier decisions. Once the Manager starts writing the plan, it is too late to add anything.

## Watching earlier runs

Finished and stopped runs are listed on the start page. Watching one again costs nothing, unless you change its language.

## Files

| File | What it does |
|---|---|
| `src/office.js` | Runs the team: hiring, whose turn it is, when to stop |
| `src/people.js` | The list of natures, moods, languages, ways of talking and kinds of surprises |
| `src/prompts.js` | What the Manager and agents are told, including how to talk |
| `src/ai.js` | Talks to the AI service, retries, and adds up the cost |
| `src/translate.js` | Translates what was already said |
| `src/server.js` | Small local server. Only this computer can open it |
| `public/app.js` | The page: plays the conversation at reading speed |
| `public/words.js` | Keeps the words on the page in the chosen language |
| `public/scene.js` | Draws the office and moves the people |
| `public/layout.js` | Where desks stand and how to walk around them |
| `test/` | Tests and the pretend AI. Run them with `npm test` |

Finished runs are saved in `runs/`. That folder and `.env` are never uploaded to GitHub.

## Plan

- [x] Phase 1: agent brain with a plain chat view
- [x] Phase 2: 2D office with walking characters and speech bubbles
- [x] Phase 3: stronger personalities and surprises, such as a vendor cancelling
- [x] Phase 4: pause, speed, replay, and joining the talk as the boss
- [x] English, Hinglish and Hindi, and ways of talking set by the Manager or the boss
