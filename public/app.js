import { Tutor } from '/shared/tutor.js';
import { Rehearsal } from '/shared/rehearsal.js';
import { tutorSession, rehearsalSession } from '/shared/prompts.js';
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
function showScene(s) { document.body.dataset.scene = s; $('scene').textContent = SCENES[s]; }

// ---------- session ----------
async function socketUrl(kind, options = {}) {
  const res = await fetch(`/api/socket/${kind}`, { method: 'POST', body: JSON.stringify(options) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.url;
}

async function start() {
  const c = { ws: null, audio: null, tutor: null, ear: null, ready: false, ended: false };
  call = c;
  $('call').disabled = true;
  status('Connecting');
  $('log').replaceChildren();
  $('caption').textContent = '';
  showScene('setup');
  $('lines').hidden = true; $('hint').hidden = false;

  try {
    c.audio = await openAudio((chunk) => {
      if (!c.ready || c.ws.readyState !== WebSocket.OPEN) return;
      c.ws.send(JSON.stringify({ type: 'input.audio', audio: toBase64(chunk) }));
      c.ear?.push(chunk, c.audio.speaking);
    });
    c.ws = new WebSocket(await socketUrl('agent'));
  } catch (e) {
    return end(c, e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this page, then start again.' : e.message);
  }

  const send = (ev) => { if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(ev)); };
  const scene = new Rehearsal(showScene);
  if (mode === 'tutor') {
    c.tutor = new Tutor({
      send,
      openEar: (target, soundAlikes) => (c.ear = openEar(() => socketUrl('ear', { target, soundAlikes }))),
      play: c.audio.play,
      flush: c.audio.flush,
      ui: tutorUi,
      patience: $('patience').checked,
    });
  }

  c.ws.onopen = () => {
    if (c.ended) return c.ws.close();
    send({ type: 'session.update', session: mode === 'tutor' ? tutorSession() : rehearsalSession() });
  };
  c.ws.onmessage = ({ data }) => {
    const ev = JSON.parse(data);
    if (ev.type === 'session.ready') {
      c.ready = true;
      console.info('session', ev.session_id); // support needs this ID to look anything up
      status('Listening');
      $('call').disabled = false;
      $('call').textContent = 'Stop';
    } else if (ev.type === 'session.error') {
      console.error(ev);
      c.error = `AssemblyAI: ${ev.message}`;
      status(c.error, true);
    } else if (ev.type === 'session.ended') end(c);
    else if (c.tutor) c.tutor.handle(ev);
    else rehearse(ev, scene, c.audio);
  };
  c.ws.onclose = () => end(c, c.error || 'The connection dropped. Start again to carry on.');
}

function rehearse(ev, scene, audio) {
  if (ev.type === 'reply.audio') audio.play(ev.data);
  if (ev.type === 'reply.done' && ev.status === 'interrupted') audio.flush();
  if (ev.type === 'transcript.user.delta') $('caption').textContent = ev.text;
  if (ev.type === 'transcript.user') { scene.user(ev.text); $('caption').textContent = ev.text; log('You', ev.text); }
  if (ev.type === 'transcript.agent') {
    scene.agent(ev.text);
    $('caption').textContent = ev.text;
    log(scene.state === 'scene' ? 'Them' : 'Coach', ev.text);
  }
}

function end(c, error = '') {
  if (c.ended) return;
  c.ended = true;
  c.tutor?.close();
  c.audio?.close();
  if (c.ws?.readyState === WebSocket.OPEN) c.ws.send('{"type":"session.end"}'); // stops billing at once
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
