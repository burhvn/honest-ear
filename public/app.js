import { Tutor } from '/shared/tutor.js';
import { Rehearsal } from '/shared/rehearsal.js';
import { coachSession, partnerSession, tutorSession } from '/shared/prompts.js';
import { openAudio, toBase64 } from './audio.js';
import { openEar } from './ear.js';

const $ = (id) => document.getElementById(id);
let mode = 'tutor';
let call = null; // the live session

// ---------- screen ----------
const status = (text, error = false) => { $('status').textContent = text; $('status').classList.toggle('error', error); };

function log(who, text, cls = '') {
  if (!text) return;
  const li = document.createElement('li');
  const b = document.createElement('b');
  const span = document.createElement('span');
  b.textContent = who; span.textContent = text; span.className = cls;
  li.append(b, span);
  $('log').prepend(li); // newest first, so nothing needs scrolling on a recording
}

function line(el, items) {
  el.replaceChildren(...items.map(([text, cls]) => {
    const s = document.createElement('span');
    s.textContent = text; s.className = cls || '';
    return s;
  }));
}

const SAYS = {
  match: 'Those are the right words',
  mismatch: 'Not quite the phrase yet',
  incomplete: 'Good start. Say the whole phrase',
  unsure: 'Not sure what I heard. One more go',
};
const WHY = {
  ears_disagree: 'The two ears heard different things, so this is not a pass',
  heard_twice: 'Heard the same slip twice. Not quite the phrase yet',
  no_second_ear: 'The second ear is offline, so this can’t be confirmed',
};

const tutorUi = {
  user: (t) => log('You', t),
  agent: (t) => log('Tutor', t),
  withheld: (t) => log('Held back', t, 'withheld'),
  attempt({ target }) {
    $('hint').hidden = true;
    $('lines').hidden = false;
    line($('expected'), [[target]]);
    line($('heard'), []);
    $('verdict').textContent = 'Your turn';
    $('verdict').dataset.kind = '';
    $('primary').textContent = $('second').textContent = 'Nothing yet';
  },
  waiting(v) {
    tutorUi.verdict(v);
    $('verdict').textContent = 'Take your time';
    $('verdict').dataset.kind = 'incomplete';
  },
  verdict(v) {
    line($('heard'), v.slots.map((s) => (s.status === 'missing' ? ['\u00a0'.repeat(s.expected.length + 1), 'missing'] : [s.heard, s.status])));
    $('verdict').textContent = WHY[v.reason] || SAYS[v.kind];
    $('verdict').dataset.kind = v.kind;
    $('primary').textContent = v.primary || 'Nothing';
    $('second').textContent = v.ear ?? 'Offline';
  },
};

const SCENES = {
  setup: "Describe the conversation you're dreading",
  scene: 'In the scene. Speak English if you get stuck',
  coaching: 'Paused. Speak Spanish to carry on',
};
const NAMES = { partner: 'Them', coach: 'Coach', line: 'Say' };
const rehearsalUi = {
  scene: (s) => showScene(s),
  caption: (t) => { $('caption').textContent = t; },
  user: (t) => log('You', t),
  agent: (who, t) => log(NAMES[who], t),
};
function showScene(s) { document.body.dataset.scene = s; $('scene').textContent = SCENES[s]; }

// ---------- session ----------
async function socketUrl(kind, options = {}) {
  const res = await fetch(`/api/${kind}`, { method: 'POST', body: JSON.stringify(options) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.url;
}

/** Queue a Spanish phrase in a native voice, after a short breath. */
async function saySpanish(c, text) {
  c.phrases ??= {};
  try {
    const pcm = await (c.phrases[text] ??= fetch('/api/say', { method: 'POST', body: JSON.stringify({ text }) }).then(async (res) => {
      if (!res.ok) throw new Error((await res.json()).error);
      return new Uint8Array(await res.arrayBuffer());
    }));
    if (!c.ended) c.audio.play(toBase64(new Int16Array(6000).buffer)), c.audio.play(toBase64(pcm.buffer));
  } catch (e) {
    delete c.phrases[text];
    status(`Couldn't play the phrase. ${e.message}`, true);
  }
}

/** One Voice Agent connection. */
async function connect(c, session, onEvent) {
  const agent = { ready: false };
  const ws = (agent.ws = new WebSocket(await socketUrl('agent')));
  agent.send = (ev) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(ev)); };
  c.agents.push(agent);
  await new Promise((resolve) => {
    ws.onopen = () => (c.ended ? ws.close() : agent.send({ type: 'session.update', session }));
    ws.onmessage = ({ data }) => {
      const ev = JSON.parse(data);
      if (ev.type === 'session.ready') {
        console.info('session', ev.session_id); // support needs this ID to look anything up
        agent.ready = true;
        resolve();
      } else if (ev.type === 'session.error') {
        console.error(ev);
        c.error = `AssemblyAI: ${ev.message}`;
        status(c.error, true);
      } else if (ev.type === 'session.ended') end(c);
      else onEvent(ev);
    };
    ws.onclose = () => { end(c, c.error || 'The connection dropped. Start again to carry on.'); resolve(); };
  });
  return agent;
}

async function start() {
  const c = { agents: [], audio: null, tutor: null, ear: null, ended: false };
  call = c;
  $('call').disabled = true;
  status('Connecting');
  $('log').replaceChildren();
  $('caption').textContent = '';
  showScene('setup');
  $('lines').hidden = true; $('hint').hidden = false;

  try {
    c.audio = await openAudio((chunk) => {
      const audio = toBase64(chunk);
      for (const a of c.agents) if (a.ready) a.send({ type: 'input.audio', audio });
      c.ear?.push(chunk, c.audio.speaking);
    });
    const { play, flush } = c.audio;
    if (mode === 'tutor') {
      c.tutor = new Tutor({
        send: (ev) => c.agents[0].send(ev),
        openEar: (target, soundAlikes) => (c.ear = openEar(() => socketUrl('ear', { target, soundAlikes }))),
        sayPhrase: (text) => saySpanish(c, text),
        play, flush, ui: tutorUi, patience: $('patience').checked,
      });
      await connect(c, tutorSession(), (ev) => c.tutor.handle(ev));
    } else {
      const scene = new Rehearsal({
        send: { partner: (ev) => c.partner?.send(ev), coach: (ev) => c.coach?.send(ev) },
        sayLine: (text) => saySpanish(c, text),
        play, flush, ui: rehearsalUi,
      });
      c.partner = await connect(c, partnerSession(), (ev) => scene.handle('partner', ev));
      if (!c.ended) c.coach = await connect(c, coachSession(), (ev) => scene.handle('coach', ev));
    }
  } catch (e) {
    return end(c, e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this page, then start again.' : e.message);
  }
  if (c.ended) return;
  status('Listening');
  $('call').disabled = false;
  $('call').textContent = 'Stop';
}

function end(c, error = '') {
  if (c.ended) return;
  c.ended = true;
  c.tutor?.close();
  c.audio?.close();
  c.agents.forEach((a) => a.send({ type: 'session.end' })); // stops billing at once
  if (call === c) call = null;
  $('call').disabled = false;
  $('call').textContent = 'Start talking';
  status(error, Boolean(error));
}

$('call').onclick = () => (call ? end(call) : start());
$('patience').onchange = () => { if (call?.tutor) call.tutor.patience = $('patience').checked; };
document.querySelectorAll('[data-go]').forEach((b) => {
  b.onclick = () => {
    if (call) end(call);
    mode = b.dataset.go;
    document.body.dataset.mode = mode;
    showScene('setup');
    $('caption').textContent = '';
    $('log').replaceChildren();
    document.querySelectorAll('[data-go]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    $('tutor').hidden = $('patienceRow').hidden = mode !== 'tutor';
    $('rehearsal').hidden = mode === 'tutor';
  };
});
addEventListener('pagehide', () => call && end(call));
