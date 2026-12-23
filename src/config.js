'use strict';
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function required(env, name) {
  const value = (env[name] ?? '').trim();
  if (!value) throw new Error(`${name} is not set. Add it to .env (see .env.example).`);
  if (value === 'CHANGE_ME') throw new Error(`${name} still has the example value. Set it in .env.`);
  return value;
}

// The token travels with every CRM request, so plain http is only allowed for this computer.
function address(env, name) {
  const value = required(env, name).replace(/\/+$/, '');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a web address`);
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error(`${name} must start with https://`);
  return value;
}

function loadConfig(env = process.env) {
  return {
    siteUrl: address(env, 'BELLHAVEN_SITE_URL'),
    crmBase: address(env, 'CRM_API_BASE'),
    crmToken: required(env, 'CRM_API_TOKEN'),
  };
}

const dbPath = () => path.resolve(ROOT, process.env.DB_PATH || 'data/ownership.db');
function port() {
  const value = (process.env.PORT ?? '').trim();
  if (!value) return 4310;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 65535) throw new Error('PORT must be a number from 0 to 65535');
  return number;
}

module.exports = { ROOT, loadConfig, dbPath, port };
