// /healthz dice quale versione è online (ALM2-221)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildInfo } = require('../lib/build-info');

const tmp = body => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bi-')), 'b.json'); if (body !== undefined) fs.writeFileSync(f, body); return f; };

test('il timbro di npm run deploy: commit corto, ramo, modifiche e ora', () => {
  const f = tmp(JSON.stringify({ commit: 'd92c3ac1234567890', branch: 'main', dirty: false, behind: 0, deployedAt: '2026-12-22T09:00:00.000Z' }));
  assert.deepEqual(buildInfo({}, f), { commit: 'd92c3ac', branch: 'main', dirty: false, behind: 0, deployedAt: '2026-12-22T09:00:00.000Z' });
});
test('senza timbro vale il commit di Railway, e se manca anche quello è null', () => {
  assert.equal(buildInfo({ RAILWAY_GIT_COMMIT_SHA: 'abcdef0123456' }, tmp('{"commit":null}')).commit, 'abcdef0');
  assert.deepEqual(buildInfo({}, tmp()), { commit: null });
  assert.deepEqual(buildInfo({}, tmp('non è json')), { commit: null });
});
test('il file nel repository è vuoto: il timbro lo scrive solo il deploy', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'build-info.json'), 'utf8')).commit, null);
});
