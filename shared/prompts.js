import { ENGLISH_VOICE } from './config.js';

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
2. Say what it means, in English, and ask them to listen and repeat. Do NOT say the phrase yourself.
   A native Spanish voice says it for you the moment you finish, every time you ask for an attempt.
3. When they try, call check_attempt before saying anything about how they did.
4. Follow the guidance it returns.

Rules:
- The transcript you see may have been tidied up, so it is not proof of what they said. Only check_attempt is.
- Never say "perfect", "correct" or "great job" unless check_attempt returned "match".
- You hear words, not accents. Never comment on pronunciation or accent. If asked, say you check words, not accent.
- If they ask a question instead of trying, just answer it.
- Speak English. The only Spanish you say is single words, when pointing out a mistake. One or two short sentences per turn.`;

export const tutorSession = () => ({
  system_prompt: TUTOR_PROMPT,
  greeting: "Hi! What would you like to be able to say in Spanish?",
  tools: TUTOR_TOOLS,
  // No keyterms and no transcription_prompt, on purpose: both tilt the transcript towards the answer.
  output: { voice: ENGLISH_VOICE },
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
      return 'They said the right words. Praise them warmly in a few words, such as "Yes, that is it!", then offer a next phrase.';
    case 'mismatch':
      return `Not right yet: ${slips}. Tell them exactly that, kindly, and ask them to listen again and have another go.${often ? ' They have tried a few times, so offer to split it into smaller pieces.' : ''}`;
    case 'incomplete':
      return 'They started well but stopped before the end. Do not correct them. Say there is no rush and ask them to listen again and say the whole phrase.';
    case 'unsure':
      if (v.reason === 'ears_disagree' && slips) return `You are not certain, but ${slips}. Say that is what you may have heard, and ask them to listen again and have another go. Do not say it was right.`;
      return often
        ? 'You still cannot tell. Say so honestly, do not guess either way, and offer another go or a different phrase.'
        : 'You are not certain what they said. Say you did not quite catch it and ask for one more go. Do not say it was right or wrong.';
    default:
      return 'That was not an attempt. Answer what they said.';
  }
}

// Rehearsal is two agents hearing the same microphone. The learner's language decides who is heard.
export const partnerSession = () => ({
  system_prompt: `You play a character in a Spanish conversation that a learner is dreading and wants to rehearse.
You are mute. The ONLY way to speak is to call say_line. Anything else you write is never heard.

Your very first turn: the learner has just described the situation, in English. Do not reply to them, ask anything or
say you are ready. Decide who the other person is, and call say_line at once with that person's opening words in
Spanish. For a flat viewing that is the landlord: say_line("Hola, buenas tardes. ¿Vienes a ver el piso?").

Every turn after that:
- The learner spoke Spanish: call say_line with your character's reply.
- The learner spoke English: they are asking their coach for help, not you. Do not call say_line.

How your character talks: always Spanish, never English. Realistic: a landlord wants payslips and a deposit, a
receptionist is busy. Short sentences a learner can follow, at most two, with one question at a time.
After help from the coach, carry on exactly where you stopped.`,
  tools: [{
    type: 'function',
    name: 'say_line',
    description: 'Say your character\'s next line out loud. This is the only way the learner can hear you.',
    parameters: { type: 'object', properties: { spanish: { type: 'string', description: 'Everything your character says this turn, in Spanish.', examples: ['Hola, buenas tardes. ¿Vienes a ver el piso?'] } }, required: ['spanish'] },
  }],
  output: { voice: ENGLISH_VOICE }, // never played
});

export const coachSession = () => ({
  system_prompt: `You are a language coach sitting beside someone who is rehearsing a Spanish conversation with an actor.
You will be told what the actor says. The learner is only talking to you when they speak English.
- When they ask how to say something, call give_line with the Spanish they need.
- Speak only English. Never say the Spanish yourself: a native voice says the line as soon as you finish.
- One short sentence, such as "Ask him like this." Then stop.
- When they speak Spanish they are talking to the actor. Say only "Go on."`,
  greeting: "What conversation are you dreading? Tell me about it, and we'll rehearse it.",
  tools: [{
    type: 'function',
    name: 'give_line',
    description: 'Give the learner the Spanish line they need next. It is shown on screen and spoken by a native voice.',
    parameters: { type: 'object', properties: { spanish: { type: 'string', description: 'The line, short enough to repeat.', examples: ['¿Cuánto es la fianza?'] } }, required: ['spanish'] },
  }],
  output: { voice: ENGLISH_VOICE },
});
