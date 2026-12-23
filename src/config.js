// Settings come from the environment (npm scripts load .env). Nothing here
// reads a secret into a log or a response.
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
    operators: Object.values(OPERATORS).map((o) => ({ key: o.key, name: o.name })),
    siteUrl: env[OPERATORS[DEFAULT_OPERATOR].siteUrlEnv] || '',
  };
}

// Human-readable description of where approvals go, shown in the header.
export function describeMode(config) {
  if (config.target === 'simulator') return { key: 'simulator', label: 'Simulated CRM', detail: 'Approved changes are written to a local copy of the CRM. The real CRM is never changed.', writes: true };
  if (config.liveWritesEnabled) return { key: 'live-writes', label: 'Live CRM, writes ON', detail: 'Approved changes are sent to the real CRM.', writes: true };
  return { key: 'live-readonly', label: 'Live CRM, read-only', detail: 'Approvals are saved but nothing is sent. They are never sent later; each must be approved again once writes are enabled.', writes: false };
}
