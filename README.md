# Agent Office

Give a goal to a manager AI. It hires a team of 1 to 10 agents, and you watch them walk around a small 2D office, talk, disagree and work out a plan together.

It is a simulation: the talking and decisions come from a real AI, but vendors, prices and bookings are made up.

![Arjun walks up to the Manager and accuses him, with the chat at the side](docs/images/fight.png)

## The case of the stolen samosa

This is a real run with Blame mode on. It took 17 AI calls and cost ₹0.67. The words below are exactly what the agents said, with some messages left out.

**The goal:** "Someone ate the Boss's last samosa from the office fridge in Pune. Find the samosa thief, then plan a samosa peace party for 25 people with ₹2,500"

![The start page with the samosa goal and Blame mode ticked](docs/images/start.png)

The Manager hired three people: **Arjun**, the Samosa Detective, **Sneha**, the Budget Keeper, and **Priya**, the Party Planner. It went wrong at once.

> **Arjun → Manager:** Manager, you announced this team with no staff list and no fridge log. Give me both now. I will not accept guesswork, only clear proof.
>
> **Manager → Arjun:** Staff list is Boss, me, you, Sneha and Priya, and the fridge log page for 3 pm is missing. Where were you then? Explain that yourself before you demand proof from me.
>
> **Arjun → Manager:** I was in the store room with Sneha then, and she will confirm it. Manager, you lost the log page, so bring me the clean backup copy now, no blurry photocopy.

Then the samosa shop ran short, and Sneha had to deal with it.

![A surprise: the shop has only 18 samosas ready](docs/images/surprise.png)

> **Sneha → Priya:** Priya, you still haven't sorted a backup food plan, so I'm scrambling now. I'll take what's ready from Sharma and get the rest from Patel Bakery, total 695 rupees will cover us.
>
> **Priya → Sneha:** Sneha, you took whatever was ready and left me short for this party. I'll get the rest hot from Patel Bakery, total 695.
>
> **Sneha → Priya:** Priya, you forgot the plates last time and made us order twice, and I'm not paying extra for that again. I'm sticking with our set total and that's final.

![Sneha stands at Priya's desk and brings up the forgotten plates](docs/images/plates.png)

Everyone had an alibi, except one person.

> **Priya → Manager:** Patel gave me the oven note. I was there at 3 pm and the trays were hot. Manager, you scheduled that store room check then vanished, not me.
>
> **Arjun → Manager:** Manager, you scheduled the 3 pm store room check then vanished. Priya has Patel's oven note, Sneha confirmed me, so you are the only one unaccounted for. Bring the clean backup log copy now.
>
> **Manager → Everyone:** Enough blame court, even the samosas are nervous. I just got the clean backup log, that last one was me checking the party batch at 3 pm. Let's enjoy the hot split order together.

![The Manager admits that he took the last samosa](docs/images/thief.png)

The Manager was the thief. He also writes the final plan, so he had to give the verdict on himself: a paper samosa hat, and no samosa until everyone else has taken one.

![The final plan with the costs and the verdict against the Manager](docs/images/plan.png)

It works on a phone too:

<img src="docs/images/phone.png" alt="The office on a phone" width="300">

## Start it

You need [uv](https://docs.astral.sh/uv/getting-started/installation/). It gets the right Python and the one package the app uses the first time you start it.

```bash
git clone https://github.com/0126prashant/agent-office.git
cd agent-office
./start
```

On Windows, run `uv run python -m agent_office` instead of `./start`.

Open the link it prints, normally http://localhost:4310. If an older copy is still using that address, the app moves to the next free one. Then add your own API key, as described below.

To look around without a key or any cost, run `./start --practice`. It plays ready-made wedding replies.

## Use your own API keys

The app has no keys of its own. You bring yours, and you pay the AI service directly.

![The form for your own API keys](docs/images/keys.png)

1. Open **Your API keys** on the start page and choose your AI service: Meta Muse, OpenAI, Google Gemini, OpenRouter or another one.
2. Fill in the key, the model and its prices. For Meta Muse everything except the key is filled in already. For the others, the link in the form opens the page with their models and prices.
3. Press **Check and save**. The app makes one tiny AI call and saves the key only if it works.

- **Another service** works if it takes the same requests as OpenAI's chat completions. That includes models on your own computer, for example Ollama at `http://localhost:11434/v1`. Write anything as the key and 0 as both prices.
- **The prices matter.** The cost limit is worked out from them. With a price of 0 there is no cost limit, only the limit on turns.
- **Voices** need a separate key from [Sarvam](https://www.sarvam.ai/). You can leave it out.
- **Your keys stay with you.** They are saved in the `.env` file on your computer, which git ignores. Each key is sent only to the service it belongs to, and never back to the page.
- You can also copy `.env.example` to `.env` and fill it in by hand. To remove a key, delete its line there.

The app was built and tested with Meta Muse Ember 1.1, where a run costs about ₹0.20 to ₹1 without voices. Other services and models have not been tried with real keys yet. A very small model may give answers the app cannot read.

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

## Blame mode

Tick **Blame mode** on the start page or while the team works, or tell the Manager to let them fight. People then accuse each other by name, make excuses, hit back and dig up old mistakes, while the work still moves on. Whoever is accused gets to answer.

- The chat shows who blames whom, and the team list counts how often each person was blamed. A red mark jumps up over the accused.
- At the end the two who got the most of it make up, and the plan has the Manager's verdict: who was most to blame, and a silly punishment.
- The same rules as for angry people apply: it is about the work, with no swearing, threats or insults about someone's family, religion or looks.
- A fight takes more messages, so it costs a little more.

## Voices

Tick **Speak out loud** on the start page, or **Voices** while the team works. Everyone gets their own voice, for a man or a woman. The bubble stays until the person has finished speaking, and Pause, Speed and Skip work on the voices too. With voices off, **Play** under a message speaks only that one.

- The voices come from Sarvam (`bulbul:v4-flash`). Add a key under **Your API keys**, or put the path of another project's `.env` file after `SARVAM_KEY_FILE=` to use the `SARVAM_API_KEY` in there.
- Cost: about ₹2.36 for 1,000 letters with GST, so roughly ₹0.35 for a message. That includes a small AI call that first turns the line into one to act out, which is counted as audio.
- The audio cost is shown separately and has its own limit. When it is reached, the voices stop and the team carries on.
- Sounds are saved in `audio/`, so the same line is only paid for once.
- Sarvam has no setting for feelings, so each line is acted: it gets short bursts, stops and small words such as "Arre!", which are heard but not shown. Sarcasm is spoken in two parts, fake sweet praise and then a dry taunt. The numbers must stay the same. Speed and loudness follow the feeling, and many speakers switch to a second, stronger style when angry, excited or dramatic.

## Speaking as the boss

Write in the box under the office, to one person or to everyone. The team waits while you write. You walk into the room, and the person you spoke to answers first. When you speak to everyone, the Manager answers. What you say counts above earlier decisions. Once the Manager starts writing the plan, it is too late to add anything.

## Watching earlier runs

Finished and stopped runs are listed on the start page. Watching one again costs nothing, unless you change its language or play voices that were not made before.

## Running it on a server

`deploy/` puts the app on a Kubernetes cluster, in a namespace of its own called `agent-office`. It has no public address and cannot reach anything else in the cluster. It is opened through Tailscale, so only your own signed-in devices can use it.

1. `CONTEXT=<cluster> deploy/deploy.sh` adds it, and later puts new code there.
2. `CONTEXT=<cluster> deploy/deploy.sh keys` copies the two AI keys without showing them. Do this once, and again when a key changes.
3. Open the sign-in link from the log of the `private-link` container, and turn on HTTPS in Tailscale's DNS settings.
4. Save the private name, without `https://`, in a config map called `private-host` under `name`, and restart. The app refuses every other name.

Runs and voices are kept on a small disk. Deleting the namespace removes everything, with the saved runs.

## What it is written in

The server side is Python 3.12 with one package, `aiohttp`, for the web server and the calls to the AI services. Everything runs in one process that never blocks while it waits for an answer. The page is plain HTML, CSS and JavaScript, because that is what browsers run.

## Files

| File | What it does |
|---|---|
| `agent_office/office.py` | Runs the team: hiring, whose turn it is, when to stop |
| `agent_office/people.py` | The list of natures, moods, languages, ways of talking and kinds of surprises |
| `agent_office/prompts.py` | What the Manager and agents are told, including how to talk |
| `agent_office/ai.py` | Talks to the AI service, retries, and adds up the cost |
| `agent_office/translate.py` | Translates what was already said |
| `agent_office/speech.py` | Makes the voices with Sarvam, saves them, and keeps to the audio limit |
| `agent_office/voices.py` | The list of voices, and how each feeling is spoken |
| `agent_office/config.py` | Reads the settings and keys from `.env` |
| `agent_office/practice.py` | The pretend AI for practice mode and the tests |
| `agent_office/server.py` | Small local server. Only this computer can open it |
| `public/app.js` | The page: plays the conversation at reading speed |
| `public/sound.js` | Gets the spoken lines for the page |
| `public/words.js` | Keeps the words on the page in the chosen language |
| `public/scene.js` | Draws the office and moves the people |
| `public/layout.js` | Where desks stand and how to walk around them |
| `tests/` | Tests. Run them with `uv run pytest` |

Finished runs are saved in `runs/` and sounds in `audio/`. Those folders and `.env` are never uploaded to GitHub.

## Licence

MIT, see [LICENSE](LICENSE). You may use, change and share it.

## Plan

- [x] Phase 1: agent brain with a plain chat view
- [x] Phase 2: 2D office with walking characters and speech bubbles
- [x] Phase 3: stronger personalities and surprises, such as a vendor cancelling
- [x] Phase 4: pause, speed, replay, and joining the talk as the boss
- [x] English, Hinglish and Hindi, and ways of talking set by the Manager or the boss
- [x] Voices from Sarvam, with their own cost and limit
- [x] Blame mode, with a verdict at the end
- [x] Your own API keys, for Muse or another AI service
