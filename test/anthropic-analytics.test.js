'use strict';
// Consumi di Claude dalla Usage and Cost Analytics API (ALM2-132): richieste giuste, centesimi → dollari, paginazione.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const analytics = require('../lib/anthropic-analytics');

const NOW = new Date('2026-12-02T10:00:00Z');

function fakeFetch() {
  const calls = [];
  const doFetch = async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    const u = new URL(url);
    const gb = u.searchParams.getAll('group_by[]');
    const page = u.searchParams.get('page');
    const ok = body => ({ ok: true, status: 200, json: async () => ({ data_refreshed_at: '2026-12-02T06:00:00Z', has_more: false, next_page: null, ...body }) });
    if (u.pathname.endsWith('/cost') && u.searchParams.get('time_bucket_width') === '1d') {
      if (!page) return ok({ has_more: true, next_page: 'p2', data: [{ starting_at: '2026-12-01T00:00:00Z', group: { model: 'claude-opus-5-5' }, cost: { amount: '1000.000000' } }] });
      return ok({ data: [{ starting_at: '2026-12-02T00:00:00Z', group: { model: 'claude-sonnet-5-5' }, cost: { amount: '250.5' } }] });
    }
    if (u.pathname.endsWith('/cost') && gb.includes('actor')) return ok({ data: [{ group: { actor: { type: 'user', email_address: 'a@almacis.it' } }, cost: { amount: '1250.5' } }] });
    if (u.pathname.endsWith('/cost') && gb.includes('product')) return ok({ data: [{ group: { product: 'claude_code' }, cost: { amount: '1250.5' } }] });
    if (u.pathname.endsWith('/cost') && gb.includes('model')) return ok({ data: [
      { group: { model: 'claude-opus-5-5' }, cost: { amount: '1000', requests: 40 } },
      { group: { model: 'claude-sonnet-5-5' }, cost: { amount: '250.5', requests: 10 } }] });
    if (u.pathname.endsWith('/usage') && u.searchParams.getAll('products[]').includes('claude_code'))
      return ok({ data: [{ group: { actor: { email_address: 'a@almacis.it' } }, usage: { total_tokens: 9000, requests: 12 } }] });
    if (u.pathname.endsWith('/usage')) return ok({ data: [{ usage: { total_tokens: 12000, output_tokens: 3000, requests: 50 } }] });
    return { ok: false, status: 500, json: async () => ({}) };
  };
  return { calls, doFetch };
}

let saved;
beforeEach(() => { saved = process.env.ANTHROPIC_ADMIN_KEY; process.env.ANTHROPIC_ADMIN_KEY = 'sk-ant-admin-test'; analytics._reset(); });
afterEach(() => { if (saved === undefined) delete process.env.ANTHROPIC_ADMIN_KEY; else process.env.ANTHROPIC_ADMIN_KEY = saved; analytics._reset(); });

test('riepilogo dei consumi: intestazioni beta, paginazione, centesimi in dollari, 30 giorni per modello', async () => {
  const f = fakeFetch();
  const s = await analytics.summary({ doFetch: f.doFetch, now: NOW });
  assert.ok(f.calls.every(c => c.headers['anthropic-beta'] === 'analytics-usage-cost-2026-08-24' && c.headers['x-api-key'] === 'sk-ant-admin-test'));
  assert.ok(f.calls.some(c => c.url.includes('page=p2')));
  assert.equal(s.mese_usd, 12.505);
  assert.equal(s.oggi_usd, 2.505);
  assert.equal(s.giorni.at(-1).day, '2026-12-02');
  assert.equal(s.giorni.at(-2).per_modello['claude-opus-5-5'], 10);
  assert.equal(s.per_persona[0].nome, 'a@almacis.it');
  assert.equal(s.per_modello[0].richieste, 40);
  assert.equal(s.token.totali, 12000);
  assert.equal(s.claude_code[0].richieste, 12);
  assert.equal(s.aggiornato, '2026-12-02T06:00:00Z');
  // in cache per un'ora
  const n = f.calls.length;
  await analytics.summary({ doFetch: f.doFetch, now: NOW });
  assert.equal(f.calls.length, n);
});

test('chiave rifiutata o piano senza API: messaggio chiaro, niente eccezioni non gestite', async () => {
  await assert.rejects(analytics.summary({ doFetch: async () => ({ ok: false, status: 401 }), now: NOW }), /Admin API key/);
  analytics._reset();
  await assert.rejects(analytics.summary({ doFetch: async () => ({ ok: false, status: 404 }), now: NOW }), /piano Team/);
});
