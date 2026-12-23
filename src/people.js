/** Natures are handed out at random, so the same goal gives a different team each time. */
export const NATURES = [
  { label: 'Careful worrier', shows: 'You always think of what can go wrong and want a backup before you say yes.' },
  { label: 'Blunt and direct', shows: 'You use very short, straight sentences and dislike long talk.' },
  { label: 'Cheerful optimist', shows: 'You see the bright side, laugh easily and believe there is always a way.' },
  { label: 'Tough bargainer', shows: 'You never accept the first price or offer, and you always ask for something in return.' },
  { label: 'Perfectionist', shows: 'You are fussy about quality and hate cheap shortcuts, even when they save money.' },
  { label: 'Big dreamer', shows: 'You get carried away with grand ideas and need others to pull you back to earth.' },
  { label: 'Peacemaker', shows: 'You stay calm, hear both sides and look for a middle path.' },
  { label: 'Proud expert', shows: 'You have done this for years, tell people so, and get a little hurt when questioned.' },
  { label: 'Impatient doer', shows: 'You decide fast, hate waiting and push others to hurry up.' },
  { label: 'Dry joker', shows: 'You make small sarcastic jokes, even in a crisis, but you are kind and get things done.' },
];

export const MOODS = ['calm', 'happy', 'excited', 'worried', 'annoyed'];

export const SURPRISE_KINDS = [
  'someone who was booked cancels at the last moment',
  'a price that was agreed goes up',
  'the wrong thing arrives, or something important breaks',
  'bad weather, a power cut or a road problem gets in the way',
  'the number of people or orders suddenly changes',
  'a permission, rule or timing problem blocks part of the plan',
  'a tempting offer turns up, but it comes with a catch',
];

export function shuffle(items, random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
