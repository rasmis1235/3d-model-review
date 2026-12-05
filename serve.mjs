// Tiny local server: `node serve.mjs` then open http://localhost:5173
// Optional: SAMPLES=<folder> serves that folder under /__samples/ for testing.
import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const samples = process.env.SAMPLES;
const port = +process.env.PORT || 5173;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let base = root;
    if (samples && p.startsWith('/__samples/')) {
      base = samples; p = p.slice('/__samples'.length);
      if (p === '/') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(await readdir(samples))); }
    }
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(base, p));
    if (!file.startsWith(normalize(base))) { res.writeHead(403); return res.end(); }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(port, () => console.log(`Model review running at http://localhost:${port}`));
