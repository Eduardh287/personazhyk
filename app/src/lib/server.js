// Receives hook events on 127.0.0.1. A web page or another user's guess must not get through:
// a secret token is required, the Host must be ours and browser requests (Origin) are refused.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { pick } = require('../../hook/hook');

const MAX_BODY = 4096;

function sameToken(given, token) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// The token is created once per install and then reused.
function loadToken(file) {
  try {
    const { token } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (/^[0-9a-f]{64}$/.test(token)) return token;
  } catch {
    // first start, or a damaged file
  }
  return crypto.randomBytes(32).toString('hex');
}

// Without a port the file only keeps the token (the pet is not running).
function writeServerFile(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 }); // the token is private (Windows ignores this)
  fs.renameSync(tmp, file);
}

function startServer({ token, onEvent }) {
  const server = http.createServer((req, res) => {
    const reply = (status) => {
      res.writeHead(status, { connection: 'close' });
      res.end();
    };
    if (req.headers.host !== `127.0.0.1:${server.address().port}` || req.headers.origin !== undefined) return reply(403);
    if (!sameToken(req.headers['x-pet-token'], token)) return reply(401);
    if (req.method !== 'POST' || req.url !== '/event') return reply(404);
    if (Number(req.headers['content-length']) > MAX_BODY) return reply(413);

    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
      else if (!res.headersSent) reply(413);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return;
      let event;
      try {
        event = pick(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        return reply(400);
      }
      reply(204);
      onEvent(event);
    });
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { MAX_BODY, loadToken, writeServerFile, startServer };
