// Serves the page and hands out short-lived socket addresses.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { saySpanish, socketUrl } from './tokens.js';

const root = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const env = process.env;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const kind = pathname.match(/^\/api\/(agent|ear|say)$/)?.[1];
  if (kind && req.method === 'POST') {
    if (!env.ASSEMBLYAI_API_KEY) return json(res, 500, { error: 'ASSEMBLYAI_API_KEY is missing. Copy .env.example to .env, add your key, then restart.' });
    try {
      let body = '';
      for await (const part of req) if ((body += part).length > 10000) throw new Error('Request too large');
      const options = JSON.parse(body || '{}');
      if (kind !== 'say') return json(res, 200, { url: await socketUrl(kind, options) });
      const pcm = await saySpanish(options.text);
      return res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(pcm);
    } catch (e) { return json(res, 502, { error: e.message }); }
  }
  const path = normalize(pathname === '/' ? '/public/index.html' : pathname);
  const allowed = path.startsWith(`${sep}public${sep}`) || path.startsWith(`${sep}shared${sep}`);
  try {
    if (!allowed) throw new Error();
    const body = await readFile(join(root, path));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  } catch { res.writeHead(404).end('Not found'); }
});

// Localhost only: anyone who can reach /api can spend your credit.
const port = env.PORT || 3000;
server.listen(port, '127.0.0.1', () => console.log(`Honest Ear is on http://localhost:${port}`));
