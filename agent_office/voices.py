"""The Sarvam voices, and how each feeling is spoken.

The voices were checked to work and to sound clearly like a man or a woman.
Where one speaker has a second, stronger style, it is used for strong feelings,
so the person still sounds like themselves.
"""

HINDI = {
    "manager": ["shubh_enhi_companion", "shubh_hi_stories_dramatic"],
    "male": [
        ["ratan_hi_latenight_warm", "ratan_hi_sports"],
        ["aditya_hi_conversational", "aditya_hi_sales"],
        ["sunny_enhi_customer", "sunny_hi_reels"],
        ["mukul_hi_ads", "mukul_hi_suspense"],
        ["chirag_hi_social"],
        ["vaibhav_hi_social"],
        ["mohit_hi_conversational"],
        ["rehan_hi_social"],
        ["kabir_hi_conversational"],
        ["vipul_hi_social"],
    ],
    "female": [
        ["simran_hi_conversation", "simran_hi_social_excited"],
        ["ritu_hi_conversation", "ritu_hi_reels"],
        ["ishita_enhi_companion", "ishita_hi_social"],
        ["shalini_hi_companion", "shalini_hi_social"],
        ["sanchita_hi_interview", "sanchita_hi_ads_informal"],
        ["suhani_hi_social"],
        ["roopa_hi_conversational"],
        ["kavya_hi_conversational"],
        ["shreya_hi_conversational"],
        ["priya_hi_recovery"],
    ],
}
ENGLISH = {
    "manager": ["shubh_en_narration", "shubh_en_sports"],
    "male": [
        ["ashwin_en_sports", "ashwin_en_sports_energetic"],
        ["varun_en_ads", "varun_en_suspense"],
        ["sunny_en_social"],
        ["ojas_en_social"],
        ["rohan_en_recovery"],
        ["nachiket_en_ads"],
        ["sarang_en_narration"],
        ["aditya_hi_conversational", "aditya_hi_sales"],
        ["mohit_hi_conversational"],
        ["kabir_hi_conversational"],
    ],
    "female": [
        ["simran_en_conversation", "simran_en_ads"],
        ["ritu_en_edtech", "ritu_en_reels"],
        ["ishita_en_customer", "ishita_en_social"],
        ["sanchita_en_companion", "sanchita_en_social"],
        ["neha_en_customer"],
        ["zarina_en_conversation"],
        ["roopa_en_conversational"],
        ["shalini_en_companion"],
        ["aparna_en_companion"],
        ["payal_en_edtech"],
    ],
}
VOICES = {"hindi": HINDI, "hinglish": HINDI, "english": ENGLISH}

# How each feeling is spoken. `strong` picks the speaker's stronger style.
FEELINGS = {
    "calm": {"pace": 1, "temperature": 0.8},
    "happy": {"pace": 1.06, "loudness": 1.1, "temperature": 0.9},
    "excited": {"strong": True, "pace": 1.14, "loudness": 1.3, "temperature": 0.95},
    "angry": {"strong": True, "pace": 1.18, "loudness": 1.6, "temperature": 0.95},
    "annoyed": {"pace": 1.1, "loudness": 1.35, "temperature": 0.9},
    "worried": {"pace": 1.05, "loudness": 0.95, "temperature": 0.9},
    "sad": {"pace": 0.86, "loudness": 0.85, "temperature": 0.9},
    "dramatic": {"strong": True, "pace": 0.94, "loudness": 1.35, "temperature": 0.95},
    "strict": {"pace": 0.96, "loudness": 1.35, "temperature": 0.7},
}

# Sarcasm needs a contrast, so it is spoken in two parts: praise that is far too
# sweet, and then the dry truth.
SARCASM = [
    {"strong": True, "pace": 0.88, "loudness": 1.4, "temperature": 0.95},
    {"pace": 0.94, "loudness": 1.1, "temperature": 0.7},
]


def voice_for(language: str, gender: str, slot: int | str, *, strong: bool = False) -> str:
    voices = VOICES[language]
    speakers = voices["female" if gender == "female" else "male"]
    styles = voices["manager"] if slot == "manager" else speakers[slot % len(speakers)]
    return styles[-1] if strong else styles[0]
