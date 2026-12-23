// Pubblica su Railway scrivendo prima il commit in build-info.json, così /healthz dice che versione è online (ALM2-221).
// Uso: npm run deploy
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'build-info.json');
const original = fs.readFileSync(file, 'utf8');
const git = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

git('fetch', '-q', 'origin', 'main');
const commit = git('rev-parse', 'HEAD');
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
const dirty = (git('status', '--porcelain', '--', '.', ':(exclude)build-info.json') || '').length > 0;
const behind = Number(git('rev-list', '--count', 'HEAD..origin/main') || 0);

if (!commit) { console.error('Non trovo il commit: lancia il comando dentro la cartella di alma-space.'); process.exit(1); }
if (branch !== 'main') console.warn(`ATTENZIONE: sei sul ramo «${branch}», non su main.`);
if (dirty) console.warn('ATTENZIONE: ci sono modifiche non salvate in un commit: finiscono online ma non su GitHub.');
if (behind) console.warn(`ATTENZIONE: manca${behind > 1 ? 'no' : ''} ${behind} commit di origin/main: fai prima «git pull origin main».`);

fs.writeFileSync(file, JSON.stringify({ commit, branch, dirty, behind, deployedAt: new Date().toISOString() }) + '\n');
try {
  const r = spawnSync('railway', ['up', '--service', 'alma-planner'], { stdio: 'inherit', shell: true });
  process.exitCode = r.status ?? 1;
} finally {
  fs.writeFileSync(file, original); // il timbro serve solo al caricamento: nel repository resta vuoto
}
