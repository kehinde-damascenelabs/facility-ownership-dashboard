'use strict';
// Run Check: the same steps for the dashboard button and the daily schedule.
const { scrapeSite } = require('./scrape');
const { crmReader } = require('./crm');
const { analyse, wasApplied } = require('./match');

function sources(config) {
  const crm = crmReader(config);
  return { listings: () => scrapeSite(config.siteUrl), accounts: crm.accounts, contacts: crm.contacts };
}

async function runCheck(db, source, onStep = () => {}) {
  const id = db.startRun();
  if (id === null) return { status: 'busy' };
  let step = 'reading the Bellhaven website';
  try {
    onStep(step);
    const listings = await source.listings();
    step = 'reading CRM accounts';
    onStep(step);
    const [accounts, contacts] = [await source.accounts(), await source.contacts()];
    step = 'matching';
    onStep(step);
    const result = analyse({ listings, accounts, contacts });
    const summary = db.finishRun(id, { operatorId: result.operatorId, accounts: result.accounts, communities: result.communities }, result.proposals,
      (proposal, choice) => wasApplied(proposal, choice, { accounts, contacts }));
    return { status: 'success', summary };
  } catch (error) {
    const message = `Failed while ${step}: ${error.message}`;
    db.failRun(id, message);
    return { status: 'failed', message };
  }
}

module.exports = { runCheck, sources };
