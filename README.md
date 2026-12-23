# Honest Ear

A Spanish tutor that only praises what it actually heard, built on AssemblyAI.

A language tutor is only as good as its ear. Speech-to-text aims for clean text, so it can tidy a
learner's mistake away. The tutor then says "perfect!" to a bad attempt, and the learner keeps the mistake.

There are three parts in one codebase:

| Part | What it does |
| - | - |
| **Tutor** | Teaches a phrase, listens, shows expected against heard, and asks again when unsure |
| **Swap test** | Plays the same learner clips through two providers and prints a scorecard |
| **Rehearsal** | Practise a conversation you're dreading. Speak English and the scene pauses for coaching |

## Results so far

Run live on 22 December 2026. 15 deliberate mistakes, 13 correct attempts (4 with long pauses) and 4 questions
mixing English and Spanish.

| | Voice Agent API alone | This tutor |
| - | - | - |
| Mistakes praised as right | 6 of 15 | **3 of 15** |
| Correct attempts rejected | 1 of 13 | 1 of 13 |
| Hesitant learners talked over | 0 of 4 | 0 of 4 |
| Word errors in mixed-language questions | 0 of 28 | 0 of 28 |
| Typical time to reply to an attempt | 2.3 s | 2.4 s |

**These clips are synthetic voices, so this shows the approach works, not how it does with real learners.** Results move
by a clip or so each time: an earlier run, before the voices changed, gave 7 against 2. No other provider has been
measured yet. Both columns miss the draft marks for false praise and reply time.

## Run it

You need Node 22 or later, and an [AssemblyAI API key](https://www.assemblyai.com/dashboard/api-keys).

```bash
npm install
cp .env.example .env    # then paste in your key
npm start               # http://localhost:3000, in Chrome
```

| Command | What it does |
| - | - |
| `npm test` | Unit and socket tests against the fake server. No key needed |
| `npm run demo:offline` | The real page against the fake server. Any sound moves the script along |
| `npm run clips` | Makes the 32 stand-in clips (macOS and ffmpeg) |
| `npm run swap-test` | Runs every provider you have a key for |
| `npm run swap-test:simulate` | Checks the scorecard itself, using made-up providers |

## How it works

```
                       ┌─► Voice Agent API ── talks, runs the lesson ───────┐
microphone ─► browser ─┤                                                    ├─► verdict ─► tutor speaks
                       └─► second ear ─── knows likely slips, not the answer┘   (plain code)
```

1. The tutor calls `start_attempt` with a phrase. The page opens the second ear and a native voice says the phrase.
2. The learner speaks. Both ears hear the same audio.
3. `shared/verdict.js` compares both transcripts with the phrase.
4. The tutor calls `check_attempt`, gets the verdict and responds to it.

| File | Role |
| - | - |
| `shared/tutor.js` | Lesson flow, patience, and holding back replies until the attempt is checked |
| `shared/ear-settings.js` | What the second ear is told, and the list of likely slips |
| `shared/verdict.js` | Word comparison and the verdict rules |
| `shared/prompts.js` | Prompts, tools, and what the tutor does with each verdict |
| `shared/rehearsal.js`, `shared/lang.js` | Who is heard in a rehearsal, and telling English from Spanish |
| `public/player-worklet.js` | Plays the voice as one stream, with a short reserve against late audio |
| `public/ear.js` | The second ear's connection |
| `server.js`, `tokens.js` | Serve the page and mint short-lived tokens, so the key stays on the server |

## Key decisions

**Give the ear the mistakes, not the answer.** Speech-to-text corrects learners: say "quiero *una* vaso" and it often
writes "un vaso", with confidence as high as 0.99. Leaving the phrase out of the keyterms isn't enough, because the
model does this unprompted. So a second streaming session hears the same audio, is told a beginner is speaking, and
gets the *likely slips* as keyterms. The phrase itself is always filtered out, and a test enforces that.

| What the ear was told (7 mistakes, streaming only, one run each) | Praised |
| - | - |
| The likely slips | 1 |
| Nothing | 3 |
| The slips, with the one actually made removed | 4 |

So it mostly catches slips we anticipate. Runs vary by a clip or so. Made-up words in the list stop it working, so
rules build the list and the tutor's model may add only two real, similar-sounding words.

**Each language gets a voice that can speak it.** No Voice Agent voice handled both. The Spanish one garbled English:
"those were the right words" came out as "that's where the race was". The English ones garbled less common Spanish. The
transcripts looked perfect throughout, because they show what the agent meant to say. Transcribing the *audio* is what
found it. So the agent speaks only English, and AssemblyAI's text-to-speech says anything in Spanish.

**Rehearsal is two agents sharing one microphone.** One plays the scene in Spanish and one coaches in English. The
language the learner uses decides which one is heard.

**Code decides the verdict, not the language model.** Praise needs both ears to agree. If the ears disagree, or the
second is offline, the answer is "unsure". The same slip twice becomes a firm correction.

| Second ear | Voice Agent | Verdict |
| - | - | - |
| Right words, confident | Right words | Match |
| Wrong words | Wrong words | Not yet, and it says which word |
| Wrong words | Right words | Unsure: "I may have heard...", then one more go |
| Only the start | Only the start | Unfinished, so take your time |
| Right words, confident | A hum where a short word goes ("um" for "un") | Match |
| Anything else | | Unsure, so one more go |

Fillers and restarts ("quiero un... un vaso") count as hesitation, not mistakes.

**Unchecked praise never plays.** If the model answers an attempt without calling `check_attempt`, that reply is
dropped and it is told to answer again using the verdict.

**Be patient only when the phrase is unfinished.** Raising `max_silence` delays *every* reply by that amount. We know
the phrase, so we know when someone has stopped partway. Only then does the code raise the limit, to 6 seconds, and
join the pieces. The cost: after the first long pause, the API's adaptive pacing is off for the rest of the session.

With "Take your time" off, the pieces are still joined, and the tutor's own reply takes a few seconds to arrive. So a
3-second pause gives the same result either way. In live runs with a synthetic voice, a 5-second pause was talked over
with it off, and waited for with it on.

## Limits

- **It checks words, not pronunciation.** Good words in a strong accent pass.
- An accent-mark difference (`hablo` / `habló`) counts as unsure, because a transcript can't settle it.
- It still praised 3 of 15 mistakes: "me gusta los gatos", "tengo hombre" and "me duelo la cabeza".
- The slip list is for Spanish learners who speak English. Other pairs need their own.
- Replies take about 2.4 s after an attempt and 3.2 s in chat.
- The 0.5 confidence cut-off and the 6 s wait are starting guesses. Tune them on real learners.
- The second ear costs an extra streaming session for as long as each phrase is being practised.
- Rehearsal uses two Voice Agent sessions, so it costs twice as much per minute.
- The native voice has a Mexican accent.

## The swap test

Every provider gets the same audio at real speed and the same text-only check.

| Measure | Why the customer should care |
| - | - |
| False praise | The mistake is taught, not fixed |
| False alarm | Stops a provider winning by failing everyone |
| Cut off mid-phrase | Learners pause, and being interrupted is why they quit |
| Mixed-language word errors | "How do I say *biblioteca*?" is the most common kind of question |
| Response time | Shown separately for chat and attempts, because patience is deliberate |

| Column | What it is |
| - | - |
| `honest-ear` | This tutor, end to end |
| `voice-agent` | The Voice Agent API on its own |
| `ear-plain`, `ear-mistakes`, `ear-answer` | Speech-to-text only, told nothing, the likely slips, or the answer |
| `recorded`, `deepgram` | The customer's own run, or a stand-in |

The speech-to-text columns always fail "cut off", because patience lives in the tutor. Compare like with like.

### Running it with the customer

1. **Agree the pass marks first**, in `eval/pass-marks.json`. The ones there are drafts.
2. **Record about 20 real clips** with consent and put them in `eval/clips/real`. The synthetic ones only check the
   tool: a computer voice makes its mistakes clearly, and learners don't.
3. **Add their current provider.** Either write a small adapter, or have them play the clips through their own stack
   and save `eval/incumbent.json` (format in `eval/providers/others.js`). `deepgram` is a stand-in
   until we know which provider they use. Let their team tune their side.
4. **Treat it as a pilot.** With 15 wrong attempts, even zero false praise fits a true rate as high as 20%. If the
   pilot looks good, run a few hundred clips, then a small share of live traffic with an easy way back.

Useful options: `npm run swap-test -- --only wrong --providers honest-ear,recorded`. Free AssemblyAI accounts can
open 5 new streams a minute, so a full run takes about 7 minutes. On a paid account, add `--per-minute 100`.

## More languages

The Voice Agent API understands 18 languages and speaks 6. For others, such as Arabic, join the parts yourself:
the 3.7 streaming model transcribes Arabic and `assemblyai-tts-1-1` speaks it. The verdict code and the swap test
carry over, but the small Spanish word lists would need replacing.
