"""The natures, moods, ways of talking, languages and kinds of surprises."""

from collections.abc import Callable

# Natures are handed out at random, so the same goal gives a different team each time.
NATURES = [
    {"label": "Careful worrier", "shows": "You always think of what can go wrong and want a backup before you say yes."},
    {"label": "Blunt and direct", "shows": "You use very short, straight sentences and dislike long talk."},
    {"label": "Cheerful optimist", "shows": "You see the bright side, laugh easily and believe there is always a way."},
    {"label": "Tough bargainer", "shows": "You never accept the first price or offer, and you always ask for something in return."},
    {"label": "Perfectionist", "shows": "You are fussy about quality and hate cheap shortcuts, even when they save money."},
    {"label": "Big dreamer", "shows": "You get carried away with grand ideas and need others to pull you back to earth."},
    {"label": "Peacemaker", "shows": "You stay calm, hear both sides and look for a middle path."},
    {"label": "Proud expert", "shows": "You have done this for years, tell people so, and get a little hurt when questioned."},
    {"label": "Impatient doer", "shows": "You decide fast, hate waiting and push others to hurry up."},
    {"label": "Dry joker", "shows": "You make small sarcastic jokes, even in a crisis, but you are kind and get things done."},
]

MOODS = ["calm", "happy", "excited", "worried", "annoyed", "angry"]

# How someone talks right now. The Manager sets it, and the boss can overrule that.
TONES = {
    "normal": "",
    "angry": (
        "You have lost your temper. Use short, sharp sentences. Complain, blame and snap at people, and shout a "
        "word or two in capital letters when the script has them. Your mood is annoyed or angry. You still do "
        "your job."
    ),
    "sarcastic": (
        "You are sarcastic. Say the opposite of what you mean, make dry remarks and tease people about their "
        "choices."
    ),
    "funny": "You joke all the time. Use funny comparisons and light teasing, and make people laugh while you work.",
    "polite": "You are very polite and warm. Say please and thank you, and be kind even when you refuse something.",
    "dramatic": (
        "You are dramatic, like someone in a TV serial. Every small problem is the end of the world and every "
        "small win is a miracle."
    ),
    "strict": "You are strict and firm. Give clear orders, accept no excuses and do not joke.",
}

LANGUAGES = {
    "english": "Simple everyday English, like people in an office. A person with basic English must understand it.",
    "hinglish": (
        "Hinglish: everyday spoken Hindi mixed with common English words, written only in English letters, the "
        "way friends chat on WhatsApp in India. Never use Devanagari letters, and never write full English "
        "sentences. Say \"aap\" to the Boss. For example: \"4 lakh sirf hall ke liye? Phir flowers ke liye kya "
        "bachega, yaar?\""
    ),
    "hindi": (
        "Everyday spoken Hindi, written in Devanagari letters. Use easy words that people really say, not "
        "bookish Hindi. Common English words are fine, written in Devanagari, like बजट or होटल. Say आप to the "
        "Boss. For example: \"सिर्फ हॉल के लिए 4 लाख? फिर फूलों के लिए क्या बचेगा?\""
    ),
}

SURPRISE_KINDS = [
    "someone who was booked cancels at the last moment",
    "a price that was agreed goes up",
    "the wrong thing arrives, or something important breaks",
    "bad weather, a power cut or a road problem gets in the way",
    "the number of people or orders suddenly changes",
    "a permission, rule or timing problem blocks part of the plan",
    "a tempting offer turns up, but it comes with a catch",
]


def shuffle(items: list, random: Callable[[], float]) -> list:
    copy = list(items)
    for i in range(len(copy) - 1, 0, -1):
        j = int(random() * (i + 1))
        copy[i], copy[j] = copy[j], copy[i]
    return copy
