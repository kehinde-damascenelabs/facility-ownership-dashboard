'use strict';
// Local dashboard server. It listens on this computer only and never writes to the CRM.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, loadConfig, dbPath, port } = require('./config');
const { openDb } = require('./db');
const OPERATORS = require('./operators');
const { runCheck, sources } = require('./pipeline');

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/table.js': ['table.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};
const HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function createServer({ db, source }) {
  let step = null; // set while this process is running a check

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };

  async function readJson(req) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) throw new Error('Request too large');
    }
    return JSON.parse(body || '{}');
  }

  async function route(req, res) {
    // Only answer to the local address, so another website cannot reach this server by renaming itself.
    const local = [`127.0.0.1:${req.socket.localPort}`, `localhost:${req.socket.localPort}`];
    if (!local.includes(req.headers.host)) return send(res, 403, { error: 'Forbidden' });

    if (req.method === 'GET' && Object.hasOwn(FILES, req.url)) {
      const [file, type] = FILES[req.url];
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'public', file)), type);
    }
    if (req.method === 'GET' && req.url === '/api/state') return send(res, 200, { ...db.state(), step, operators: OPERATORS });

    if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });
    if (req.headers.origin !== `http://${req.headers.host}` || req.headers['content-type'] !== 'application/json') {
      return send(res, 403, { error: 'Forbidden' });
    }
    if (req.url === '/api/run') {
      if (step) return send(res, 409, { error: 'A check is already running' });
      step = 'starting';
      const done = runCheck(db, source, s => { step = s; }).finally(() => { step = null; });
      done.catch(error => console.error(error.message));
      return send(res, 202, { started: true });
    }
    if (req.url === '/api/decision') {
      try {
        const { fingerprint, decision, choice, note } = await readJson(req);
        db.decide(String(fingerprint), decision, { choice, note });
        return send(res, 200, { saved: true });
      } catch (error) {
        return send(res, 409, { error: error.message });
      }
    }
    return send(res, 404, { error: 'Not found' });
  }

  return http.createServer((req, res) => {
    route(req, res).catch(error => {
      console.error(error.message);
      send(res, 500, { error: 'The dashboard could not process this request.' });
    });
  });
}

if (require.main === module) {
  const server = createServer({ db: openDb(dbPath()), source: sources(loadConfig()) });
  server.listen(port(), '127.0.0.1', () => console.log(`Dashboard: http://127.0.0.1:${server.address().port}/`));
}

module.exports = { createServer };
