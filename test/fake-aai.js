// A stand-in for AssemblyAI that follows the documented message shapes. It lets the app and the
// swap test run end to end without a key. It says nothing about how the real models behave.
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

/**
 * @param script what "the learner" says on each turn: [{ primary, ear, reply }]
 * @param turnMs audio received after which the agent side ends a turn (no real audio analysis)
 */
export async function fakeAssemblyAI({ script = [], port = 0, turnMs = 1500 } = {}) {
  const seen = { ear: [], earConfig: [], agent: [], tokens: [], earBytes: 0 };
  const http = createServer((req, res) => {
    if (req.url === '/v1/speech') return req.resume().on('end', () => res.writeHead(200).end(Buffer.alloc(24000)));
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      seen.tokens.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"token":"t","expires_in_seconds":60}');
    });
  });
  const wss = new WebSocketServer({ server: http });
  let turn = -1;

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://x');
    const send = (o) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(o));
    if (url.pathname === '/v3/ws') return ear(ws, send, Object.fromEntries(url.searchParams));
    agent(ws, send);
  });

  function ear(ws, send, params) {
    seen.ear.push(params);
    send({ type: 'Begin', id: 'e', configuration: { model: params.speech_model } });
    let ms = 0, ended = false;
    const final = (text) => send({ type: 'Turn', end_of_turn: true, turn_is_formatted: true, transcript: text, words: text.split(' ').filter(Boolean).map((t) => ({ text: t, confidence: 0.93 })) });
    ws.on('message', (data, binary) => {
      if (binary) {
        ms += data.length / 48; seen.earBytes += data.length;
        if (params.mode !== 'manual' && ms > turnMs && !ended) { ended = true; final(script[0].ear); }
        return;
      }
      const m = JSON.parse(data);
      if (m.type === 'UpdateConfiguration') seen.earConfig.push(m);
      if (m.type === 'ForceEndpoint') final(script[turn]?.ear ?? '');
      if (m.type === 'Terminate') { send({ type: 'Termination' }); ws.close(1000); }
    });
  }

  function agent(ws, send) {
    let n = 0, pending = null;
    const tone = Buffer.alloc(4800).toString('base64'); // 100 ms
    const reply = (text) => {
      const reply_id = `r${n++}`;
      send({ type: 'reply.started', reply_id });
      send({ type: 'reply.audio', data: tone });
      send({ type: 'transcript.agent', reply_id, text, interrupted: false });
      send({ type: 'reply.done', reply_id, status: 'completed' });
    };
    const call = (name, args = {}) => {
      pending = name;
      send({ type: 'reply.started', reply_id: 'fc' });
      send({ type: 'tool.call', call_id: `c${n++}`, name, arguments: args });
      send({ type: 'reply.done', reply_id: 'fc', status: 'completed' });
    };
    let ms = 0, tutor = false, coach = false, partner = false, mine = -1;
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.type !== 'input.audio') seen.agent.push(m);
      if (m.type === 'session.update' && !ws.ready) {
        ws.ready = true; coach = Boolean(m.session.tools?.some((t) => t.name === 'give_line')); partner = Boolean(m.session.tools?.some((t) => t.name === 'say_line')); tutor = Boolean(m.session.tools) && !coach && !partner;
        send({ type: 'session.ready', session_id: 'sess_fake' });
        if (m.session.greeting) reply(m.session.greeting);
      }
      if (m.type === 'session.end') { send({ type: 'session.ended' }); ws.close(); }
      if (m.type === 'reply.create') reply(`[told] ${m.instructions}`);
      if (m.type === 'tool.result') reply(pending === 'start_attempt' ? 'It means where is the library. Listen and repeat.' : coach ? 'Ask him like this.' : partner ? 'ok' : JSON.parse(m.result).guidance);
      if (m.type === 'input.audio') {
        ms += Buffer.byteLength(m.audio, 'base64') / 48;
        if (ms < turnMs) return;
        ms = -500;
        const line = script[++mine];
        turn = mine;
        if (!line) return;
        send({ type: 'input.speech.started' });
        setTimeout(() => {
          send({ type: 'input.speech.stopped' });
          send({ type: 'transcript.user', text: line.primary });
          if (tutor && line.start) call('start_attempt', line.start);
          else if (tutor && line.check) call('check_attempt');
          else if (partner) call('say_line', { spanish: line.reply });
          else if (coach && line.line) call('give_line', { spanish: line.line });
          else reply(coach ? 'Go on.' : line.reply ?? 'Perfect!');
        }, 300);
      }
    });
  }

  await new Promise((r) => http.listen(port, '127.0.0.1', r));
  const base = `127.0.0.1:${http.address().port}`;
  return {
    seen,
    env: { AAI_TOKEN_URL: `http://${base}/v1/token`, AAI_AGENT_URL: `ws://${base}/v1/ws`, AAI_TTS_URL: `http://${base}/v1/speech`, AAI_STREAM_URL: `ws://${base}/v3/ws`, ASSEMBLYAI_API_KEY: 'fake' },
    close: () => { wss.clients.forEach((c) => c.terminate()); http.close(); },
  };
}
