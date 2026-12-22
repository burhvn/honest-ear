// Every AssemblyAI setting that matters, in one place.

// No Voice Agent voice does both languages well. Measured live: 'lola', the Spanish one, garbles
// English ("those were the right words" came out as "that's where the race was") and takes 5 to 14
// seconds over the same Spanish line. The English voices garble less common Spanish. So the agent
// speaks only English, and anything in Spanish is said by text-to-speech.
export const ENGLISH_VOICE = 'anna';
export const SPANISH_VOICE = 'aai-antonioluis';
export const SAMPLE_RATE = 24000; // Voice Agent API default; the second ear is told to match
export const EAR_MODEL = 'assemblyai-stt-3-7-realtime-agent';

// Below this, the second ear counts as "unsure". A starting guess: calibrate on real learners.
export const MIN_WORD_CONFIDENCE = 0.5;

// How long the tutor keeps quiet when the learner has stopped partway through the phrase.
export const PATIENCE_MS = 6000;

// Silence limits, changed live. Measured: max_silence delays EVERY reply by that amount, so we
// raise it only once we know the phrase is unfinished, and lower it when the phrase is complete.
// Sending either one turns off the API's adaptive pacing for the rest of the session. min_silence must be strictly below max_silence or the API rejects both.
export const PACE = {
  waiting: { min_silence: PATIENCE_MS - 500, max_silence: PATIENCE_MS },
  normal: { min_silence: 400, max_silence: 1280 },
};
