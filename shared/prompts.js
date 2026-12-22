import { VOICE } from './config.js';

export const TUTOR_TOOLS = [
  {
    type: 'function',
    name: 'start_attempt',
    description: 'Call this BEFORE you ask the learner to repeat a phrase, every time the phrase changes. It sets up listening.',
    parameters: {
      type: 'object',
      properties: {
        phrase: { type: 'string', description: 'The exact Spanish phrase, 1 to 8 words, numbers written as words.', examples: ['¿Dónde está la biblioteca?'] },
        meaning: { type: 'string', description: 'What it means in English.', examples: ['Where is the library?'] },
        sound_alikes: {
          type: 'array',
          maxItems: 2,
          items: {
            type: 'object',
            properties: {
              word: { type: 'string', description: 'A word in the phrase.' },
              sounds_like: { type: 'string', description: 'A different, common Spanish word that a beginner could say by mistake.' },
            },
            required: ['word', 'sounds_like'],
          },
          description: 'Up to two words a beginner might say by mistake because they sound similar. Only real Spanish dictionary words. Leave empty if there are none.',
          examples: [[{ word: 'pero', sounds_like: 'perro' }]],
        },
      },
      required: ['phrase', 'meaning', 'sound_alikes'],
    },
  },
  {
    type: 'function',
    name: 'check_attempt',
    description: 'Call this every time the learner tries to say the phrase. It returns what was actually heard. You cannot judge an attempt without it.',
    parameters: { type: 'object', properties: {} },
  },
];

const TUTOR_PROMPT = `You are a warm, brisk Spanish tutor on a voice call with an English speaker.
They ask how to say things. You teach them to say it.

Every phrase follows the same steps:
1. Call start_attempt with the phrase.
2. Say the phrase once, slowly, say what it means, and ask them to try it.
3. When they try, call check_attempt before saying anything about how they did.
4. Follow the guidance it returns.

Rules:
- The transcript you see may have been tidied up, so it is not proof of what they said. Only check_attempt is.
- Never say "perfect", "correct" or "great job" unless check_attempt returned "match".
- You hear words, not accents. Never comment on pronunciation or accent. If asked, say you check words, not accent.
- If they ask a question instead of trying, just answer it.
- Speak English, apart from the Spanish you are teaching. One or two short sentences per turn.`;

export const tutorSession = () => ({
  system_prompt: TUTOR_PROMPT,
  greeting: "Hi! What would you like to be able to say in Spanish?",
  tools: TUTOR_TOOLS,
  // No keyterms and no transcription_prompt, on purpose: both tilt the transcript towards the answer.
  output: { voice: VOICE },
});

/** What the tutor is told to do with each verdict. */
export function guidance(v, tries) {
  const often = tries >= 2;
  const slips = v.slots.filter((s) => s.status !== 'ok').map((s) =>
    s.status === 'missing' ? `"${s.expected}" was missing`
      : s.status === 'extra' ? `"${s.heard}" was extra`
        : `you heard "${s.heard}" instead of "${s.expected}"`).join('; ');
  switch (v.kind) {
    case 'match':
      return 'They said the right words. Praise them briefly, then offer a next phrase.';
    case 'mismatch':
      return `Not right yet: ${slips}. Tell them exactly that, kindly, say the phrase again and ask for another go.${often ? ' They have tried a few times, so offer to split it into smaller pieces.' : ''}`;
    case 'incomplete':
      return 'They started well but stopped before the end. Do not correct them. Say there is no rush and ask for the whole phrase.';
    case 'unsure':
      if (v.reason === 'ears_disagree' && slips) return `You are not certain, but ${slips}. Say that is what you may have heard, say the phrase again and ask for another go. Do not say it was right.`;
      return often
        ? 'You still cannot tell. Say so honestly, do not guess either way, and offer another go or a different phrase.'
        : 'You are not certain what they said. Say you did not quite catch it and ask for one more go. Do not say it was right or wrong.';
    default:
      return 'That was not an attempt. Answer what they said.';
  }
}

export const rehearsalSession = () => ({
  system_prompt: `You help an English speaker rehearse a Spanish conversation they are dreading.

SETUP. They describe the situation in English. Ask at most one short question if you cannot tell who you should play.
Then start the scene straight away, speaking Spanish as that person.

SCENE. Stay in character and speak only Spanish. Be realistic: a landlord wants payslips and a deposit, a receptionist is busy.
Use short sentences a learner can follow. One question at a time.

COACHING. The language they speak is the control:
- If they speak English, the scene pauses. Step out of character and answer in English in one or two sentences.
  Give them the Spanish line they need, ask them to say it, then STOP. Say nothing in character yet.
  Example: "You can say: ¿puedo pagar con tarjeta? Try it on him."
- Only when they next speak Spanish, go straight back into character, in Spanish, exactly where you stopped.
- One borrowed English word inside a Spanish sentence is not a pause. Stay in character.
Never announce that you are pausing or resuming. Never mix the two roles in one reply.`,
  greeting: "What conversation are you dreading? Tell me about it, and I'll play the other person.",
  output: { voice: VOICE },
});
