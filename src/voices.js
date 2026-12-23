/** Sarvam voices that were checked to work and to sound clearly like a man or a woman. */
const hindi = {
  manager: 'shubh_enhi_companion',
  male: ['mohit', 'aditya', 'kabir', 'manan', 'tarun', 'rahul', 'aayan', 'sumit', 'ashutosh', 'amit'].map((name) => `${name}_hi_conversational`),
  female: [
    'ritu_hi_conversation', 'roopa_hi_conversational', 'priya_hi_recovery', 'simran_hi_conversation', 'kavya_hi_conversational',
    'shreya_hi_conversational', 'suhani_hi_social', 'sanchita_hi_interview', 'shalini_hi_companion', 'sarika_hi_conversation',
  ],
};
export const VOICES = {
  hindi,
  hinglish: hindi,
  english: {
    manager: 'shubh_en_narration',
    male: [
      'ojas_en_social', 'rohan_en_recovery', 'varun_en_ads', 'sunny_en_social', 'nachiket_en_ads', 'sarang_en_narration', 'ashwin_en_sports',
      'mohit_hi_conversational', 'manan_hi_conversational', 'kabir_hi_conversational',
    ],
    female: [
      'simran_en_conversation', 'neha_en_customer', 'ishita_en_customer', 'zarina_en_conversation', 'roopa_en_conversational',
      'ritu_en_edtech', 'shalini_en_companion', 'aparna_en_companion', 'sanchita_en_companion', 'payal_en_edtech',
    ],
  },
};

/** Sarvam has no setting for feelings, so speed, loudness and liveliness stand in for them. */
const DELIVERY = {
  angry: { pace: 1.18, loudness: 1.5, temperature: 0.9 },
  annoyed: { pace: 1.1, loudness: 1.25, temperature: 0.8 },
  excited: { pace: 1.1, loudness: 1.15, temperature: 0.9 },
  happy: { pace: 1.04, temperature: 0.75 },
  worried: { pace: 0.96, temperature: 0.75 },
  sarcastic: { pace: 0.94, temperature: 0.95 },
  dramatic: { pace: 0.92, loudness: 1.2, temperature: 0.95 },
  funny: { pace: 1.04, temperature: 0.95 },
};

export const deliveryFor = (mood, tone) => (mood === 'angry' ? DELIVERY.angry : DELIVERY[tone] ?? DELIVERY[mood]) ?? {};

export function voiceFor({ language, gender, slot }) {
  const voices = VOICES[language];
  if (slot === 'manager') return voices.manager;
  const list = voices[gender === 'female' ? 'female' : 'male'];
  return list[slot % list.length];
}
