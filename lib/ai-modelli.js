// Modello per le attività AI semplici (ALM2-194, Dante 14/12/2026): classificare, estrarre dati in JSON, riassunti brevi,
// testi corti. Le complesse (ricerche web, analisi, email al cliente, la chat di Alma) restano sul loro modello.
// Il nome sta solo qui: OPENAI_SIMPLE_MODEL su Railway lo cambia senza deploy (di partenza gpt-6-luna).
// Ripiego: se il modello semplice dà errore, una risposta vuota o un JSON non valido, la richiesta si ripete una volta
// con il modello complesso della chiamata e lo si scrive nei log («[ai] ...»). Se succede spesso, quell'attività va su complex.
const LUNA = 'gpt-6-luna';
const simpleModel = (override = '') => String(override || process.env.OPENAI_SIMPLE_MODEL || LUNA).trim();
// Dollari per milione di token (input, output).
const SIMPLE_PRICES = { [LUNA]: { in: 0.1, out: 0.5 } };
const priceOf = (model, fallback) => SIMPLE_PRICES[model] || fallback;
// Luna (gpt-6) ragiona prima di rispondere e il ragionamento consuma i token d'uscita: con i tetti bassi (32–500) la
// risposta usciva vuota (prova 14/12). Per le attività semplici il ragionamento si spegne; i modelli gpt-4.x non lo
// accettano, quindi solo per i gpt-6.
const thinks = model => /^gpt-6/.test(String(model || ''));
const responsesExtra = model => (thinks(model) ? { reasoning: { effort: 'none' } } : {});   // Responses API
const chatExtra = model => (thinks(model) ? { reasoning_effort: 'none' } : {});           // Chat Completions

// run(model) fa la richiesta; ok(risultato) dice se la risposta è buona. → { result, model, fallback }
async function trySimple(task, { simple = simpleModel(), complex }, run, ok = r => r !== null && r !== undefined) {
  if (!complex || simple === complex) return { result: await run(simple), model: simple, fallback: false };
  let why;
  try {
    const r = await run(simple);
    if (ok(r)) return { result: r, model: simple, fallback: false };
    why = 'risposta vuota o non valida';
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) throw err;
    why = String((err && err.message) || err).slice(0, 200);
  }
  console.warn(`[ai] ${task}: ${simple} non ha risposto bene (${why}), riprovo con ${complex}`);
  return { result: await run(complex), model: complex, fallback: true };
}

module.exports = { LUNA, simpleModel, priceOf, trySimple, SIMPLE_PRICES, responsesExtra, chatExtra };
