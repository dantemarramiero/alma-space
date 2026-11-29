// Foto del biglietto → schede già compilate (ALM2-111, canvas approvato da Dante il 29/11/2026).
// Una chiamata sola al modello con le foto e uno strumento obbligato («biglietti_letti»): niente chat, niente giri.
// Torna un elenco di biglietti con i campi scritti come sul biglietto e quelli letti male in «incerti».
// Le foto non si salvano: passano al modello e basta.

const FIELDS = ['titolo', 'nome', 'cognome', 'qualifica', 'azienda', 'email', 'cellulare', 'telefono', 'sito', 'citta', 'tipo_ente'];
const KINDS = ['impresa', 'ente_pubblico', 'partecipata', 'consorzio', 'professionista', 'altro'];
const MAX = { titolo: 20, nome: 120, cognome: 120, qualifica: 120, azienda: 200, email: 200, cellulare: 40, telefono: 40, sito: 200, citta: 100 };

const s = description => ({ type: 'string', description });
const TOOL = {
  name: 'biglietti_letti',
  description: 'I biglietti da visita che si vedono nelle foto, uno per persona. Se fronte e retro dello stesso biglietto sono in due foto, è un biglietto solo.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['biglietti'],
    properties: {
      biglietti: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [...FIELDS, 'incerti'],
          properties: {
            titolo: s('Titolo davanti al nome: Ing., Arch., Geom., Dott., Avv., Prof.… Vuoto se non c\'è.'),
            nome: s('Nome di battesimo.'),
            cognome: s('Cognome.'),
            qualifica: s('Ruolo scritto sul biglietto (es. Direttore tecnico, RUP).'),
            azienda: s('Azienda o ente, con maiuscole normali («Comune di Lanciano», non «COMUNE DI LANCIANO»).'),
            email: s('Email, esattamente come è scritta.'),
            cellulare: s('Cellulare (di solito inizia con 3).'),
            telefono: s('Telefono fisso o dell\'ufficio.'),
            sito: s('Sito web.'),
            citta: s('Solo il nome del comune, senza CAP e provincia.'),
            tipo_ente: { type: 'string', enum: ['', ...KINDS], description: 'Che cosa è l\'azienda: impresa, ente_pubblico (Comuni, Province, Regioni, ASL…), partecipata, consorzio, professionista (studio tecnico, libero professionista), altro. Vuoto se non si capisce.' },
            incerti: { type: 'array', items: { type: 'string', enum: FIELDS }, description: 'I campi che non si leggono bene sulla foto (sfocati, tagliati, lettere ambigue).' },
          },
        },
      },
    },
  },
};
const SYSTEM = `Leggi i biglietti da visita nelle foto per il CRM di Almacis (impresa italiana di costruzioni, impianti e servizi).
Copia i dati esattamente come sono scritti: non inventare niente, non completare email o numeri che non si vedono.
Un campo che non c'è resta vuoto. Metti in «incerti» ogni campo che hai dovuto indovinare anche solo in parte.
Numeri di telefono con gli spazi come sul biglietto. Nomi e aziende con maiuscole normali, non tutto maiuscolo.
Se nella foto non c'è nessun biglietto da visita, rispondi con un elenco vuoto.`;

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
function normalize(raw) {
  const out = {};
  for (const f of FIELDS) {
    if (f === 'tipo_ente') { if (KINDS.includes(raw?.tipo_ente)) out.tipo_ente = raw.tipo_ente; continue; }
    const v = clean(raw?.[f], MAX[f]);
    if (v) out[f] = f === 'email' ? v.toLowerCase().replace(/\s+/g, '') : v;
  }
  const inc = Array.isArray(raw?.incerti) ? raw.incerti.filter(x => FIELDS.includes(x) && out[x]) : [];
  if (inc.length) out.incerti = [...new Set(inc)];
  return out;
}

// call: openaiCall o il client dei test. images: blocchi { type: 'image', source: { base64 } }.
// → { cards: [campi…], usage, model }
async function readCards({ call, model, images }) {
  const res = await call({
    model,
    max_tokens: 2000,
    system: SYSTEM,
    tools: [TOOL],
    tool_choice: { type: 'tool', name: TOOL.name },
    messages: [{ role: 'user', content: [{ type: 'text', text: images.length === 1 ? 'Ecco la foto.' : `Ecco ${images.length} foto.` }, ...images] }],
  });
  const use = (res.content || []).find(b => b.type === 'tool_use' && b.name === TOOL.name);
  const list = Array.isArray(use?.input?.biglietti) ? use.input.biglietti : [];
  const cards = list.map(normalize).filter(c => c.cognome || c.nome || c.email || c.azienda).slice(0, 10);
  return { cards, usage: res.usage || {}, model };
}

// La modalità finta (DEV_LOGIN + ALMA_FAKE): un biglietto d'esempio per provare la pagina senza OpenAI.
const fakeCards = n => [
  { titolo: 'Ing.', nome: 'Marco', cognome: 'Ferri', qualifica: 'Direttore tecnico', azienda: 'Studio Tecnico Ferri', email: 'm.ferri@studioferri.it', cellulare: '333 123 4567', citta: 'Pescara', tipo_ente: 'professionista', incerti: ['email'] },
  { nome: 'Giulia', cognome: 'Rossi', qualifica: 'Responsabile acquisti', azienda: 'Edilnord', email: 'g.rossi@edilnord.it', cellulare: '347 555 0199', tipo_ente: 'impresa' },
].slice(0, Math.max(1, Math.min(2, n)));

// ── dalla scheda (anche corretta a mano) a cosa succede con «Salva nel CRM» ────────────────────────────
// Stesse regole della scheda di Alma (lib/assistente-azioni.js contactPreview): persona già presente → si aggiornano
// solo i dati diversi; azienda trovata, dal dominio dell'email, o nuova come lead.
const { contactPreview } = require('./assistente-azioni');

// dati: i campi della scheda; dove: «Fiera», «Cantiere»… (diventa la prima nota); scelta: la risposta a «Quale azienda?»
function inputOf(dati, dove, scelta) {
  const i = normalize(dati || {});
  delete i.incerti; // i campi da controllare li segna la pagina, non servono alla proposta
  const nota = clean(dove, 200);
  if (nota) i.nota = nota;
  if (scelta && typeof scelta === 'object') {
    if (scelta.azienda !== undefined && /^\d{1,12}$/.test(String(scelta.azienda))) i.azienda = String(scelta.azienda);
    if (scelta.azienda_nuova === true) i.azienda_nuova = true;
    if (scelta.senza_azienda === true) { i.senza_azienda = true; delete i.azienda; }
  }
  return i;
}
// → { mode, title, fields, warnings, company: { stato, nome }, data } | { choices } | { blocked }
async function previewCard(input, get) {
  try {
    const p = await contactPreview(input, get, {});
    const d = p.data;
    const company = d.mode === 'nuova' ? { stato: 'nuova', nome: d.subject.name }
      : d.mode === 'contatto' ? (d.subject_name ? { stato: 'crm', nome: d.subject_name } : { stato: 'nessuna', nome: '' })
        : { stato: 'persona', nome: ((p.fields || []).find(f => f[0] === 'Azienda') || [])[1] || '' };
    return { mode: d.mode, title: p.title, fields: p.fields, warnings: (p.warnings || []).filter(w => !/^Da controllare/.test(w)), company, data: d };
  } catch (e) {
    if (e.choices) return { choices: e.choices };
    return { blocked: String(e.message || 'Non si riesce a preparare la scheda.').replace(/ Dillo all'utente\.$/, '').replace(/: chiedi all'utente di ripeterla\.$/, '.') };
  }
}
const publicPreview = p => (p && p.data ? (({ data, ...rest }) => rest)(p) : p);

module.exports = { readCards, normalize, fakeCards, inputOf, previewCard, publicPreview, TOOL, FIELDS };
