// ALM2-194: attività semplici su gpt-6-luna, una volta sul modello complesso se la risposta non va.
const test = require('node:test');
const assert = require('node:assert/strict');
const AM = require('../lib/ai-modelli');
const P = require('../lib/crm-posta');

const quiet = async fn => { const w = console.warn, logs = []; console.warn = (...a) => logs.push(a.join(' ')); try { return { out: await fn(), logs }; } finally { console.warn = w; } };

test('il modello semplice è gpt-6-luna, OPENAI_SIMPLE_MODEL lo cambia, un override vince', () => {
  const was = process.env.OPENAI_SIMPLE_MODEL;
  delete process.env.OPENAI_SIMPLE_MODEL;
  assert.equal(AM.simpleModel(), 'gpt-6-luna');
  process.env.OPENAI_SIMPLE_MODEL = 'gpt-4.1-mini';
  assert.equal(AM.simpleModel(), 'gpt-4.1-mini');
  assert.equal(AM.simpleModel('gpt-4o-mini'), 'gpt-4o-mini');
  if (was === undefined) delete process.env.OPENAI_SIMPLE_MODEL; else process.env.OPENAI_SIMPLE_MODEL = was;
  assert.deepEqual(AM.priceOf('gpt-6-luna', null), { in: 0.1, out: 0.5 });
});

test('risposta buona: un solo giro, sul modello semplice', async () => {
  const seen = [];
  const r = await AM.trySimple('prova', { simple: 'gpt-6-luna', complex: 'gpt-4.1' }, async m => { seen.push(m); return { ok: 1 }; });
  assert.deepEqual(seen, ['gpt-6-luna']);
  assert.equal(r.model, 'gpt-6-luna');
  assert.equal(r.fallback, false);
});

test('errore, risposta vuota o JSON rotto: una volta sola sul complesso, e lo si scrive nei log', async () => {
  for (const bad of [async () => { throw new Error('OpenAI 500'); }, async () => null, async () => JSON.parse('{rotto')]) {
    const seen = [];
    const { out, logs } = await quiet(() => AM.trySimple('prova', { simple: 'gpt-6-luna', complex: 'gpt-4.1' }, async m => { seen.push(m); return m === 'gpt-6-luna' ? bad() : { ok: 1 }; }));
    assert.deepEqual(seen, ['gpt-6-luna', 'gpt-4.1']);
    assert.equal(out.model, 'gpt-4.1');
    assert.equal(out.fallback, true);
    assert.ok(logs.some(l => /\[ai\] prova: gpt-6-luna .*gpt-4\.1/.test(l)), logs.join('|'));
  }
});

test('l\'estrazione dalla posta chiede prima Luna e ripiega sul modello della Posta', async () => {
  const models = [];
  const fetchImpl = async (url, opts) => {
    const b = JSON.parse(opts.body);
    models.push(b.model);
    const text = b.model === 'gpt-6-luna' ? 'niente json' : JSON.stringify({ title: 'Data center Chieti' });
    return { ok: true, json: async () => ({ output_text: text, usage: { input_tokens: 1000, output_tokens: 100 } }) };
  };
  const msg = { date: '2026-12-14T10:00', from: { name: 'A', address: 'a@b.it' }, to: [{ address: 'c@d.it' }], cc: [], subject: 'Data center', body: 'Vi chiedo un\'offerta.' };
  const { out } = await quiet(() => P.extract([msg], { key: 'k', fetchImpl, today: '2026-12-14' }));
  assert.deepEqual(models, ['gpt-6-luna', process.env.OPENAI_MAIL_MODEL || process.env.OPENAI_BUSINESS_MODEL || 'gpt-4.1-mini']);
  assert.equal(out.ai, true);
  assert.equal(out.fields.title, 'Data center Chieti');
});

test('Luna con il ragionamento spento (sennò con i tetti bassi la risposta esce vuota), i gpt-4.x senza il parametro', () => {
  assert.deepEqual(AM.responsesExtra('gpt-6-luna'), { reasoning: { effort: 'none' } });
  assert.deepEqual(AM.chatExtra('gpt-6-luna'), { reasoning_effort: 'none' });
  assert.deepEqual(AM.responsesExtra('gpt-4.1-mini'), {});
  assert.deepEqual(AM.chatExtra('gpt-4.1'), {});
  assert.equal(require('../lib/assistente-openai').routerParams('ciao', null, 'gpt-6-luna').reasoning_effort, 'none');
});
