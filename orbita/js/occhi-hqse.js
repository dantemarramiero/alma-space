// ALM2-225 · Occhi aperti, lato HQSE sul computer: elenco di quello che arriva dai cantieri e scheda
// (canvas UTuozyADxfDq3xNxxuoDD8, tavole 9–10, approvate da Dante il 23/12/2026).
import { h, fill, toast, loading } from './ui.js';
import { get, put } from './api.js';
import { store } from './store.js';
import { ic, pageTop, title, emptyState, seg } from './crm-v2.js';
import { segno, statoTag, dove, quando, giorno, mini, grande, campoFoto } from './occhi-aperti.js';

const HOME = '#/hqse/occhi';
const lbl = t => h('span.hq-lbl', t);
const tile = (label, n, sub, acc) => h('div.cv-card.hq-tile', { class: acc ? 'acc' : '' }, lbl(label), h('span.hq-big', String(n)), h('span.hq-sub', sub));
const punti = (...x) => x.filter(Boolean).join(' · ');
const breve = nome => { const p = String(nome || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || 'Un collega'; };
const nomeProprio = nome => String(nome || '').trim().split(/\s+/)[0] || 'chi ha segnalato';
const senzaAccenti = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const giorni = n => (n <= 0 ? 'in giornata' : `in media in ${n} ${n === 1 ? 'giorno' : 'giorni'}`);
const aggiornaMenu = () => document.dispatchEvent(new CustomEvent('badges-changed'));

export async function occhiHqse(box, id) {
  if (id) return scheda(box, id);
  return elenco(box);
}

// ── tavola 9: elenco ──
async function elenco(box) {
  const d = await get('/api/occhi-aperti/gestione');
  const n = d.numeri;
  let f = 'aperte', q = '';
  const aperta = s => s.stato === 'inviata' || s.stato === 'presa';
  const FILTRI = { aperte: aperta, segnalazioni: s => s.tipo === 'segnalazione', proposte: s => s.tipo === 'proposta', sistemate: s => !aperta(s) };
  const tb = h('div');
  const riga = s => h('tr', { on: { click: e => { if (!e.target.closest('a')) location.hash = `${HOME}/${s.id}`; } } },
    h('td', h('div.oa-che', mini(s), h('span', h('a', { href: `${HOME}/${s.id}` }, s.titolo), h('small', punti(dove(s), quando(s.created_at, { ora: Date.now() - new Date(s.created_at) < 86400000 && quando(s.created_at) === 'oggi', sep: ', ' })))))),
    h('td', h('span.oa-cat', ic(segno(s).icon, 17), segno(s).breve)),
    h('td', { title: s.autore || '' }, breve(s.autore)),
    h('td', s.stato === 'inviata' ? h('strong.oa-no', 'Da assegnare') : punti(s.assegnata_nome || '—', aperta(s) && s.entro ? (s.entro < d.oggi ? '' : `entro ${giorno(s.entro)}`) : ''),
      aperta(s) && s.entro && s.entro < d.oggi ? h('strong.oa-no', `doveva essere fatto ${giorno(s.entro)}`) : null),
    h('td', statoTag(s)));
  const draw = () => {
    const w = senzaAccenti(q).split(/\s+/).filter(Boolean);
    const v = d.casi.filter(FILTRI[f]).filter(s => { const t = senzaAccenti(`${s.testo} ${s.cantiere || ''} ${s.cantiere_code || ''} ${s.autore || ''} ${s.assegnata_nome || ''} ${segno(s).label}`); return w.every(x => t.includes(x)); });
    fill(tb, v.length ? h('div.oa-scroll', h('table.oa-tb', h('thead', h('tr', ['Che cosa', 'Tipo', 'Da chi', 'Se ne occupa', 'Stato'].map(t => h('th', t)))), h('tbody', v.map(riga))))
      : emptyState('eye', q ? 'Niente con queste parole.' : f === 'aperte' ? 'Niente da sistemare: quello che arriva dai cantieri compare qui.' : 'Ancora niente qui.'));
  };
  const cerca = h('input.input.hq-search', { type: 'search', placeholder: 'Cantiere, persona o parola', 'aria-label': 'Cerca' });
  cerca.addEventListener('input', () => { q = cerca.value.trim(); draw(); });
  draw();
  fill(box,
    pageTop({ eyebrow: 'Sicurezza e ambiente', heading: title('Occhi', 'aperti'), actions: [h('a.btn', { href: '/api/occhi-aperti/gestione/elenco.csv', download: 'occhi-aperti.csv' }, "Esporta l'elenco")] }),
    h('div.hq-tiles',
      tile('Da prendere in carico', n.inviate, n.piu_vecchia ? `la più vecchia è di ${quando(n.piu_vecchia)}` : 'niente in attesa', true),
      tile('In corso', n.presa, n.in_ritardo ? `${n.in_ritardo} oltre la data` : n.presa ? 'tutte nei tempi' : 'niente in corso'),
      tile('Sistemate nel mese', n.mese, n.mese ? giorni(n.giorni_medi) : 'ancora nessuna'),
      tile("Proposte dell'anno", n.proposte, n.proposte_attesa ? `${n.proposte_attesa} ${n.proposte_attesa === 1 ? 'aspetta' : 'aspettano'} una risposta` : 'nessuna in attesa')),
    h('div.hq-bar.oa-bar', seg([['aperte', 'Aperte'], ['segnalazioni', 'Segnalazioni'], ['proposte', 'Proposte'], ['sistemate', 'Sistemate']], f, k => { f = k; draw(); }), cerca),
    h('section.cv-card.oa-elenco', tb));
}

// ── tavola 10: scheda ──
const fld = (label, el, hint) => h('label.cv-fld', h('span', label), el, hint ? h('span.cv-hint', hint) : null);
const area = (value, rows, placeholder) => { const el = h('textarea.input', { rows, maxLength: 2000, placeholder: placeholder || '' }); el.value = value || ''; return el; };

async function scheda(box, id) {
  const s = await get(`/api/occhi-aperti/${id}`).catch(err => { fill(box, h('a.oa-indietro', { href: HOME }, ic('chevron-left', 18), 'Occhi aperti'), emptyState('eye', err.message)); return null; });
  if (!s) return;
  const p = s.tipo === 'proposta';
  const chi = nomeProprio(s.autore);
  const chiusa = s.stato === 'sistemata' || s.stato === 'rifiutata';
  const rifai = () => { aggiornaMenu(); return scheda(box, id); };
  const salva = async (btn, fn) => { btn.disabled = true; try { await fn(); await rifai(); } catch (err) { toast(err.message || 'Non salvato', 'err'); btn.disabled = false; } };

  // prendi in carico
  const persone = h('select.input', s.gestori.map(g => h('option', { value: String(g.id) }, g.name)));
  const scelta = s.assegnata_a || (s.gestori.find(g => g.id === store.me?.id) || s.gestori.find(g => g.qhse) || s.gestori[0])?.id;
  if (scelta) persone.value = String(scelta);
  const entro = h('input.input', { type: 'date', value: s.entro || '' });
  const risposta = area('', 3, s.stato === 'inviata' ? `Grazie ${chi}. Scrivi che cosa succede adesso` : 'Un aggiornamento, se serve');
  const prendi = h('button.btn.btn-primary', { type: 'button' }, s.stato === 'inviata' ? `Prendi in carico e avvisa ${chi}` : 'Salva');
  if (s.stato === 'presa') risposta.addEventListener('input', () => { prendi.textContent = risposta.value.trim() ? `Salva e avvisa ${chi}` : 'Salva'; });
  prendi.addEventListener('click', () => salva(prendi, async () => {
    await put(`/api/occhi-aperti/${id}/presa`, { assegnata_a: Number(persone.value) || null, entro: entro.value || null, risposta: risposta.value });
    toast(s.stato === 'inviata' ? `Presa in carico: ${chi} riceve un avviso` : 'Salvato');
  }));
  const carico = h('section.cv-card.oa-form', h('strong.oa-ct', s.stato === 'inviata' ? 'Prendi in carico' : 'In carico'), fld('Se ne occupa', persone), fld('Entro', entro), fld(`Rispondi a ${chi}`, risposta), prendi);

  // quando è sistemato
  let esito = s.stato === 'rifiutata' ? 'rifiutata' : 'sistemata';
  const lista = s.dopo.map(f => ({ ...f }));
  const chiudi = h('button.btn', { type: 'button' });
  const foto = campoFoto(lista, { vuoto: 'Aggiungi la foto quando è sistemato', onChange: () => { chiudi.disabled = lista.some(x => x.uploading); } });
  const come = area(s.chiusura, 3);
  const comeLbl = h('span');
  const tick = h('input', { type: 'checkbox', checked: s.condivisa });
  const condividi = h('label.oa-tick', tick, h('span', h('strong', 'Condividi con tutti i cantieri'), h('br'), `Senza il nome di ${chi}. Prima controlla volti e targhe nelle foto, e i nomi nel testo.`));
  const drawEsito = () => {
    const no = esito === 'rifiutata';
    comeLbl.textContent = no ? 'Perché non si può fare' : p ? 'Come si fa adesso' : 'Come si è risolto';
    come.placeholder = no ? `Due frasi semplici: le legge ${chi}` : 'Due frasi semplici: le leggono tutti';
    condividi.hidden = no;
    chiudi.textContent = chiusa && s.stato === esito ? 'Salva le modifiche' : no ? 'Segna che non si può fare' : p ? 'Segna come realizzata' : 'Segna come sistemata';
  };
  drawEsito();
  chiudi.addEventListener('click', () => {
    if (!come.value.trim()) { toast(`Scrivi ${comeLbl.textContent.toLowerCase()}`, 'err'); come.focus(); return; }
    salva(chiudi, async () => {
      await put(`/api/occhi-aperti/${id}/chiusura`, { esito, chiusura: come.value, condivisa: tick.checked, dopo_ids: foto.ids });
      toast(chiusa && s.stato === esito ? 'Salvato' : `Fatto: ${chi} riceve un avviso`);
    });
  });
  const fine = h('section.cv-card.oa-form', h('strong.oa-ct', chiusa ? 'Come è andata' : p ? 'Quando è deciso' : 'Quando è sistemato'),
    p ? seg([['sistemata', 'Realizzata'], ['rifiutata', 'Non si può fare']], esito, k => { esito = k; drawEsito(); }, { label: 'Esito' }) : null,
    h('label.cv-fld', comeLbl, come), condividi, chiudi);

  const messaggi = s.messaggi.length ? h('section.cv-card.oa-form', lbl('Che cosa vi siete detti'), s.messaggi.map(m => h('div.oa-riga', h('strong', m.nome || 'Un collega'), h('small', ` · ${quando(m.created_at, { ora: true })}`), m.testo ? h('p', m.testo) : null, m.foto.map(f => grande(f, 'in'))))) : null;
  const parole = s.titolo.split(' '), k = Math.min(3, Math.max(1, Math.floor(parole.length / 2)));
  fill(box,
    h('a.oa-indietro', { href: HOME }, ic('chevron-left', 18), 'Occhi aperti'),
    h('header.oa-sch', statoTag(s), h('h1.cv-h1', title(parole.slice(0, k).join(' '), parole.slice(k).join(' '))),
      h('span', punti(segno(s).label, dove(s), s.autore, quando(s.created_at, { ora: true, sep: ', ' })))),
    h('div.oa-due',
      h('div.hq-col',
        h('section.cv-card.oa-foglio', s.prima.map(f => grande(f, 'sch')),
          h('div', h('div', lbl(p ? 'La proposta' : 'Due parole'), h('p', s.testo)), s.soluzione ? h('div', lbl(p ? 'A che cosa serve' : `La soluzione di ${chi}`), h('p', s.soluzione)) : null)),
        messaggi,
        h('section.cv-card.oa-form', lbl('Foto del dopo'), foto.el, chiusa ? h('span.hq-sub', 'Dopo aver cambiato le foto premi «Salva le modifiche».') : null)),
      h('div.hq-col', chiusa ? null : carico, fine,
        chiusa ? h('span.hq-sub', punti(s.assegnata_nome ? `Se ne occupava ${s.assegnata_nome}` : '', `chiusa ${quando(s.chiusa_at)}`)) : null)));
}
