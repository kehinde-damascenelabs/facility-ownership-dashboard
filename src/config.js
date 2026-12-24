// Settings come from the environment (npm scripts load .env). Nothing here
// reads a secret into a log or a response.
//
// A value already set in the shell wins over the same name in .env. That is
// how Node loads the file, and it is how the rehearsal commands in the README
// point one run at a different data folder.
import path from 'node:path';
import { OPERATORS, DEFAULT_OPERATOR } from './operators.js';

export function loadConfig(env = process.env) {
  const target = (env.CRM_TARGET || 'simulator').toLowerCase();
  if (!['simulator', 'live'].includes(target)) throw new Error('CRM_TARGET must be "simulator" or "live".');
  // Each target keeps its own folder, so decisions made against the simulated
  // CRM and decisions made against the live CRM never share a database.
  const dataDir = path.resolve(env.DATA_DIR || 'data', target);
  return {
    target,
    // The only switch that lets a write reach the live CRM.
    liveWritesEnabled: target === 'live' && env.CRM_LIVE_WRITES === 'enabled',
    port: Number(env.PORT || 4320),
    simPort: Number(env.SIM_PORT || 4321),
    dataDir,
    dbPath: path.join(dataDir, 'review.db'),
    simStorePath: path.join(path.resolve(env.DATA_DIR || 'data', 'simulator'), 'crm-simulator.json'),
    liveCrm: { baseUrl: env.CRM_API_BASE || '', token: env.CRM_API_TOKEN || '' },
    operator: OPERATORS[DEFAULT_OPERATOR],
    operators: Object.values(OPERATORS).map((o) => ({ key: o.key, name: o.name, source: true })),
    siteUrl: env[OPERATORS[DEFAULT_OPERATOR].siteUrlEnv] || '',
  };
}

const EXAMPLE_HOST = /(^|\.)example\.(com|org|net)$/i;
const THIS_COMPUTER = ['127.0.0.1', 'localhost', '[::1]'];

// What is wrong with the settings a command is about to use, as plain
// sentences that name the setting. A value is never repeated back, because the
// addresses are private and the token is a secret.
//   site     the command reads the operator website
//   liveCrm  the command talks to the real CRM (reading counts)
export function configProblems(config, { site = true, liveCrm = config.target === 'live' } = {}) {
  const problems = [];
  const address = (name, value, { mustBeHttps }) => {
    if (!value) return problems.push(`${name} is not set. Copy .env.example to .env and fill it in.`);
    let url;
    try {
      url = new URL(value);
    } catch {
      return problems.push(`${name} is not a web address. It must start with https://`);
    }
    if (!['http:', 'https:'].includes(url.protocol)) return problems.push(`${name} must start with https://`);
    if (EXAMPLE_HOST.test(url.hostname)) return problems.push(`${name} still holds the example value from .env.example. Put the real address in .env.`);
    if (mustBeHttps && url.protocol !== 'https:' && !THIS_COMPUTER.includes(url.hostname)) {
      return problems.push(`${name} must start with https://, because the API token is sent with every request.`);
    }
    return null;
  };
  if (site) address(config.operator.siteUrlEnv, config.siteUrl, { mustBeHttps: false });
  if (liveCrm) {
    address('CRM_API_BASE', config.liveCrm.baseUrl, { mustBeHttps: true });
    const token = config.liveCrm.token;
    if (!token) problems.push('CRM_API_TOKEN is not set. Copy it from the assessment workspace into .env.');
    else if (/^change_?me$/i.test(token)) problems.push('CRM_API_TOKEN still holds the example value from .env.example. Put the real token in .env.');
    else if (!/^[\x21-\x7E]+$/.test(token)) problems.push('CRM_API_TOKEN contains a space, a line break or another character that cannot be sent. Check .env for stray quotes or blank characters around it.');
  }
  for (const [name, value] of [['PORT', config.port], ['SIM_PORT', config.simPort]]) {
    if (!Number.isInteger(value) || value < 0 || value > 65535) problems.push(`${name} must be a whole number between 0 and 65535.`);
  }
  return problems;
}

// For command-line entry points: print what is wrong and report failure.
export function settingsAreUsable(config, needs) {
  const problems = configProblems(config, needs);
  for (const problem of problems) console.error(`Setup problem: ${problem}`);
  return problems.length === 0;
}

// Human-readable description of where approvals go, shown in the header.
export function describeMode(config) {
  if (config.target === 'simulator') return { key: 'simulator', label: 'Simulated CRM', detail: 'Approved changes are written to a local copy of the CRM. The real CRM is never changed.', writes: true };
  if (config.liveWritesEnabled) return { key: 'live-writes', label: 'Live CRM, writes ON', detail: 'Approved changes are sent to the real CRM.', writes: true };
  return { key: 'live-readonly', label: 'Live CRM, read-only', detail: 'Approvals are saved but nothing is sent. They are never sent later; each must be approved again once writes are enabled.', writes: false };
}
