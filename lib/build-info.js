// Quale versione sta girando (ALM2-221): il commit scritto da `npm run deploy` in build-info.json,
// o quello che Railway dà da solo quando pubblica da GitHub. Serve a confrontare il sito con `main`.
const fs = require('fs');
const path = require('path');

function buildInfo(env = process.env, file = path.join(__dirname, '..', 'build-info.json')) {
  let stamp = {};
  try { stamp = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* nessun timbro: pubblicazione senza npm run deploy */ }
  const commit = stamp.commit || env.RAILWAY_GIT_COMMIT_SHA || null;
  const out = { commit: commit ? String(commit).slice(0, 7) : null };
  for (const k of ['branch', 'dirty', 'behind', 'deployedAt']) if (stamp[k] !== undefined && stamp[k] !== null) out[k] = stamp[k];
  return out;
}

module.exports = { buildInfo };
