'use strict';
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function required(env, name) {
  const value = (env[name] ?? '').trim();
  if (!value) throw new Error(`${name} is not set. Add it to .env (see .env.example).`);
  return value.replace(/\/+$/, '');
}

function loadConfig(env = process.env) {
  return {
    siteUrl: required(env, 'BELLHAVEN_SITE_URL'),
    crmBase: required(env, 'CRM_API_BASE'),
    crmToken: required(env, 'CRM_API_TOKEN'),
  };
}

const dbPath = () => path.resolve(ROOT, process.env.DB_PATH || 'data/ownership.db');
const port = () => Number(process.env.PORT) || 4310;

module.exports = { ROOT, loadConfig, dbPath, port };
