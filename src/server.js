// The dashboard's web server. It listens on this computer only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, settingsAreUsable } from './config.js';
import { createApp, UserError } from './app.js';
import { createReviews } from './reviews.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100_000) throw new UserError(413, 'The request is too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new UserError(400, 'The request is not valid JSON.');
  }
}

// app is the saved review. reviews decides which review a request is for.
export function createServer(app, reviews = createReviews(app)) {
  return http.createServer(async (req, res) => {
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
    };
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      // Only this computer's own pages may talk to the dashboard.
      const host = (req.headers.host ?? '').split(':')[0];
      if (!['127.0.0.1', 'localhost'].includes(host)) return send(403, { error: 'This dashboard only answers on this computer.' });

      if (req.method === 'GET' && url.pathname === '/api/state') return send(200, reviews.getState());

      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        // A page on another website cannot set this header without permission,
        // which keeps a stray link from recording a decision.
        if (req.headers['x-requested-with'] !== 'dashboard') return send(403, { error: 'Request not accepted.' });
        const body = await readJson(req);
        if (url.pathname === '/api/run') return send(200, { result: await reviews.runCheckNow('manual', body?.review), state: reviews.getState() });
        if (url.pathname === '/api/decide') {
          const result = await reviews.decide(body);
          return send(200, { ...result, state: reviews.getState() });
        }
        // Works out what unsaved answers would lead to. Nothing is recorded.
        if (url.pathname === '/api/review/preview') return send(200, await reviews.previewReview(body));
        if (url.pathname === '/api/review/submit') {
          const result = await reviews.submitReview(body);
          return send(200, { ...result, state: reviews.getState() });
        }
        if (url.pathname === '/api/review/reset' || url.pathname === '/api/review/return') {
          await (url.pathname.endsWith('reset') ? reviews.reset() : reviews.returnToSaved());
          return send(200, { state: reviews.getState() });
        }
        return send(404, { error: 'Not found.' });
      }

      if (req.method === 'GET') {
        const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        const file = path.join(PUBLIC_DIR, name);
        if (file.startsWith(PUBLIC_DIR) && TYPES[path.extname(file)] && fs.existsSync(file)) return send(200, fs.readFileSync(file), TYPES[path.extname(file)]);
      }
      return send(404, { error: 'Not found.' });
    } catch (error) {
      if (error instanceof UserError) return send(error.status, { error: error.message });
      console.error(`Request failed: ${error.message}`);
      return send(500, { error: 'Something went wrong. The details are in the server log.' });
    }
  });
}

async function main() {
  const config = loadConfig();
  if (!settingsAreUsable(config)) return 1;
  const app = await createApp(config);
  const reviews = createReviews(app);
  const server = createServer(app, reviews);

  // Closing properly on Ctrl+C lets the database finish what it was writing.
  let closing = false;
  const shutDown = async () => {
    if (closing) return;
    closing = true;
    server.close();
    server.closeAllConnections?.();
    await reviews.close().catch(() => {});
    await app.close().catch(() => {});
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, shutDown);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, '127.0.0.1', resolve);
  }).catch(async (error) => {
    await app.close().catch(() => {});
    if (error.code === 'EADDRINUSE') throw new UserError(500, `Port ${config.port} (PORT) is already in use. The dashboard may already be running. Close it, or set PORT to a free port.`);
    throw error;
  });
  console.log(`Dashboard: http://127.0.0.1:${server.address().port}/  (${app.mode.label})`);
  if (app.sim) console.log(`Simulated CRM browser: ${app.sim.browserUrl}${app.sim.isSeeded ? '' : '  (empty: run "npm run sim:seed")'}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const code = await main();
    if (code) process.exitCode = code;
  } catch (error) {
    console.error(`Could not start: ${error.message}`);
    process.exitCode = 1;
  }
}
