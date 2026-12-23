// ALM2-221: /entra, gli operai entrano senza la password di Microsoft (canvas operai, tavole 28–31 e 33, via di Dante 21/12/2026).
// QR unico (/entra?c=…) → app sulla Home → «Chi sei?» → PIN (due volte) → richiesta inviata → l'HR conferma → si entra.
// Dopo: questo telefono ricorda la persona (cookie alma_op) e per rientrare basta il PIN.
import { h } from './ui.js';
import { icon } from './icons.js';

const root = document.getElementById('entra');
const params = new URLSearchParams(location.search);
const C_KEY = 'alma.entra.c';
const SKIP_KEY = 'alma.entra.installata';
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } return v; };
let codice = params.get('c') || store(C_KEY) || '';
if (params.get('c')) store(C_KEY, params.get('c'));
document.getElementById('entra-manifest')?.setAttribute('href', `/entra/manifest.webmanifest${codice ? `?c=${encodeURIComponent(codice)}` : ''}`);

const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isAndroid = /Android/i.test(navigator.userAgent);
const ic = (name, size = 20) => icon(name, { size });
const initials = name => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const show = (...nodes) => { root.replaceChildren(...nodes.filter(Boolean)); window.scrollTo(0, 0); };

async function api(method, path, body) {
  const res = await fetch(path, {
    method, credentials: 'same-origin',
    headers: method === 'GET' ? {} : { 'X-Alma': '1', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  if (!res.ok) { const e = new Error(data?.error || `Errore ${res.status}`); e.status = res.status; e.code = data?.code; throw e; }
  return data;
}
const head = (eb, title, lead) => h('div.en-head', h('span.en-eb', eb), h('h1.en-h', ...title), lead ? h('p.en-lead', lead) : null);
const back = (label, run) => h('button.en-back', { type: 'button', on: { click: run } }, ic('chevron-left'), label);
const who = (p, right) => h('div.en-card.en-who', h('span.en-av', initials(p.name)), h('span.en-t', h('strong', p.name), p.sub ? h('small', p.sub) : null), right || null);
const msButton = () => h('a.en-btn', { href: '/auth/login?ms=1&returnTo=/app' }, ic('briefcase', 18), 'Lavoro in ufficio: entro con Microsoft');

// ── tastierino del PIN ──
function pinPad({ onChange }) {
  let digits = '';
  const boxes = h('div.en-pin', { role: 'img', 'aria-label': 'PIN: 0 numeri su 4' }, ...[0, 1, 2, 3].map(() => h('span')));
  const draw = () => {
    [...boxes.children].forEach((b, i) => { b.className = i < digits.length ? 'f' : i === digits.length ? 'cur' : ''; });
    boxes.setAttribute('aria-label', `PIN: ${digits.length} numeri su 4`);
    onChange(digits);
  };
  const press = d => { if (digits.length < 4) { digits += d; draw(); } };
  const del = () => { digits = digits.slice(0, -1); draw(); };
  const key = d => h('button.en-key', { type: 'button', on: { click: () => press(d) } }, d);
  const keys = h('div.en-keys',
    ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(key),
    h('span.en-key.nb', { 'aria-hidden': 'true' }),
    key('0'),
    h('button.en-key.nb', { type: 'button', 'aria-label': 'Cancella', on: { click: del } }, ic('x', 24)));
  const onKey = e => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') del(); };
  document.addEventListener('keydown', onKey);
  draw();
  return {
    boxes, keys,
    reset() { digits = ''; draw(); boxes.classList.remove('shake'); void boxes.offsetWidth; boxes.classList.add('shake'); },
    stop() { document.removeEventListener('keydown', onKey); },
  };
}
// come sul server (routes/entra.js): 0000, 1111…, 1234, 4321…
const facile = p => /^(\d)\1{3}$/.test(p) || '0123456789012'.includes(p) || '9876543210987'.includes(p);
let activePad = null;
const newPad = opts => { activePad?.stop(); activePad = pinPad(opts); return activePad; };
const noPad = () => { activePad?.stop(); activePad = null; };

// ── 28 · metti l'app sulla Home ──
function installa() {
  noPad();
  let android = isAndroid;
  const steps = h('div.en-list');
  const note = h('div.en-card.soft');
  const chips = h('div.en-chips', { role: 'tablist', 'aria-label': 'Il tuo telefono' });
  const row = (ico, title, sub) => h('div.en-row', h('span.en-ic', ic(ico)), h('span.en-t', h('strong', title), h('small', sub)));
  const draw = () => {
    chips.replaceChildren(
      h('button.en-chip', { type: 'button', role: 'tab', 'aria-selected': String(!android), on: { click: () => { android = false; draw(); } } }, 'iPhone'),
      h('button.en-chip', { type: 'button', role: 'tab', 'aria-selected': String(android), on: { click: () => { android = true; draw(); } } }, 'Android'));
    steps.replaceChildren(...(android ? [
      row('more', '1. Tocca i tre puntini', 'In alto a destra, nel browser'),
      row('plus', '2. «Installa app»', 'Oppure «Aggiungi a schermata Home»'),
      row('smartphone', '3. Apri l\'icona Alma Space', 'La trovi tra le tue app'),
    ] : [
      row('share', '1. Tocca «Condividi»', 'Il quadrato con la freccia, in basso'),
      row('plus', '2. «Aggiungi alla schermata Home»', 'Scorri un po\' in giù se non lo vedi'),
      row('smartphone', '3. Apri l\'icona Alma Space', 'La trovi sulla schermata Home'),
    ]));
    note.replaceChildren(h('span.en-muted', android
      ? 'Se compare il riquadro «Installa Alma Space», tocca «Installa»: è la stessa cosa.'
      : 'Usa Safari: da altre app (WhatsApp, Instagram…) tocca prima «Apri in Safari».'));
  };
  draw();
  show(
    head('BENVENUTO', ['Metti ', h('strong', 'Alma Space'), ' sul telefono'], 'Una volta sola: poi la apri dalla sua icona, come un\'app.'),
    chips, steps, note,
    h('div.en-fill'),
    h('button.en-btn.pr', { type: 'button', on: { click: () => { store(SKIP_KEY, '1'); chiSei(); } } }, 'Ho fatto: entra'),
    h('button.en-link', { type: 'button', on: { click: () => { store(SKIP_KEY, '1'); chiSei(); } } }, 'Continua qui senza installarla'));
}

// ── senza il codice del QR ──
function senzaCodice() {
  noPad();
  show(
    head('PRIMO ACCESSO', ['Inquadra il ', h('strong', 'QR')], 'Per entrare la prima volta serve il QR di Alma Space: te lo mostra l\'HR o il tuo capo cantiere.'),
    h('div.en-fill'),
    msButton());
}

// ── 29 · Chi sei? ──
function chiSei() {
  noPad();
  if (!codice) return senzaCodice();
  const input = h('input', { type: 'search', placeholder: 'Il tuo cognome', 'aria-label': 'Il tuo cognome', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'search' });
  const list = h('div.en-list', { hidden: true });
  const hint = h('p.en-muted.en-center', { hidden: true });
  let timer = null, seq = 0;
  const pick = p => {
    if (p.entrato === 'pin') return rientro(p, { scelto: true });
    if (p.entrato === 'microsoft') return; // entra con Microsoft: il tasto in fondo
    scegliPin(p);
  };
  const cerca = async () => {
    const q = input.value.trim();
    const my = ++seq;
    if (q.length < 2) { list.hidden = true; hint.hidden = true; return; }
    let found;
    try { found = await api('GET', `/entra/api/cerca?c=${encodeURIComponent(codice)}&q=${encodeURIComponent(q)}`); } catch (e) {
      if (e.code === 'codice') { store(C_KEY, ''); codice = ''; return senzaCodice(); }
      hint.textContent = e.message; hint.hidden = false; return;
    }
    if (my !== seq) return;
    list.hidden = !found.length;
    hint.hidden = Boolean(found.length);
    hint.textContent = 'Nessuno con questo nome. Prova solo il cognome.';
    list.replaceChildren(...found.map(p => {
      const sub = p.entrato === 'pin' ? 'Già entrato: entra col tuo PIN' : p.entrato === 'microsoft' ? 'Entra con Microsoft, qui sotto' : p.sub;
      return h('button.en-row', { type: 'button', class: p.entrato === 'microsoft' ? 'off' : '', on: { click: () => pick(p) } },
        h('span.en-av', { class: p.entrato ? 'gy' : '' }, initials(p.name)),
        h('span.en-t', h('strong', p.name), sub ? h('small', sub) : null),
        p.entrato === 'pin' ? ic('lock', 16) : p.entrato ? null : ic('chevron-right'));
    }));
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(cerca, 250); });
  show(
    standalone() ? null : back('Indietro', installa),
    head('PRIMO ACCESSO', ['Chi ', h('strong', 'sei'), '?'], 'Scrivi il tuo cognome e tocca il tuo nome.'),
    h('label.en-search', ic('search'), input),
    list, hint,
    h('div.en-fill'),
    h('div.en-card', h('strong', 'Non ti trovi?'), h('small', 'Chiedi al tuo capo cantiere o all\'HR: ti aggiungono loro.')),
    msButton());
  input.focus();
}

// ── 30 · scegli il PIN (e ripetilo) ──
function scegliPin(p, primo = null) {
  let pin = '';
  const err = h('p.en-err', primo ? '' : '');
  const avanti = h('button.en-btn.pr', { type: 'button', disabled: true, on: { click: () => go() } }, primo ? 'Invia la richiesta' : 'Avanti');
  const pad = newPad({ onChange: d => { pin = d; avanti.disabled = d.length < 4; err.textContent = ''; } });
  const go = async () => {
    if (pin.length < 4) return;
    if (!primo) {
      if (facile(pin)) { pad.reset(); err.textContent = 'Troppo facile da indovinare: scegline un altro.'; return; }
      return scegliPin(p, pin);
    }
    if (pin !== primo) { scegliPin(p); return setTimeout(() => { root.querySelector('.en-err').textContent = 'I due PIN non sono uguali: sceglilo di nuovo.'; }, 0); }
    avanti.disabled = true;
    try {
      await api('POST', '/entra/api/richiesta', { c: codice, id: p.id, pin });
      attesa({ name: p.name, sub: p.sub });
    } catch (e) {
      if (e.code === 'entrato') return rientro(p, { scelto: true });
      if (e.code === 'codice') { store(C_KEY, ''); codice = ''; return senzaCodice(); }
      err.textContent = e.message; avanti.disabled = false;
    }
  };
  show(
    back('Non sono io', chiSei),
    who(p),
    head(primo ? 'ANCORA UNA VOLTA' : 'IL TUO PIN', primo ? ['Ripeti il ', h('strong', 'PIN')] : ['Scegli un ', h('strong', 'PIN')],
      primo ? 'Scrivi di nuovo gli stessi 4 numeri.' : '4 numeri da ricordare. Ti servono solo se esci dall\'app o cambi telefono.'),
    pad.boxes, err, pad.keys,
    h('div.en-fill'),
    avanti);
}

// ── 31 · richiesta inviata: si aspetta la conferma ──
let poll = null;
function attesa(r) {
  noPad();
  clearInterval(poll);
  const check = async () => {
    try {
      const s = await api('GET', `/entra/api/stato${codice ? `?c=${encodeURIComponent(codice)}` : ''}`);
      if (s.entrato) { clearInterval(poll); location.replace('/app'); return; }
      if (s.richiesta?.stato === 'rifiutata') { clearInterval(poll); rifiutata(s.richiesta); }
    } catch { /* rete: si riprova */ }
  };
  poll = setInterval(check, 4000 + Math.random() * 2000); // non tutti insieme: in sala sono sulla stessa rete
  const ora = r.created_at ? new Date(r.created_at) : new Date();
  show(
    h('span.en-big-ic', ic('clock', 28)),
    h('div.en-head.en-center', h('span.en-eb', 'QUASI FATTO'), h('h1.en-h', 'Richiesta ', h('strong', 'inviata')),
      h('p.en-lead', 'Tra poco qualcuno dell\'HR conferma che sei proprio tu. Lascia aperta l\'app: entri da solo.')),
    who({ name: r.name, sub: `Inviata alle ${ora.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}` }, h('span.en-tag', 'In attesa')),
    h('div.en-fill'),
    h('button.en-link', { type: 'button', on: { click: async () => { clearInterval(poll); await api('DELETE', '/entra/api/richiesta').catch(() => null); chiSei(); } } }, 'Ho sbagliato nome'));
}

function rifiutata(r) {
  noPad();
  show(
    h('span.en-big-ic', ic('alert-triangle', 28)),
    h('div.en-head.en-center', h('span.en-eb', 'NON CONFERMATA'), h('h1.en-h', 'Parla con l\'', h('strong', 'HR')),
      h('p.en-lead', `La richiesta per ${r.name} non è stata confermata. Chiedi all'HR o al tuo capo cantiere.`)),
    h('div.en-fill'),
    h('button.en-btn.pr', { type: 'button', on: { click: async () => { await api('DELETE', '/entra/api/richiesta').catch(() => null); chiSei(); } } }, 'Riprova'));
}

// ── 33 · rientro: nome già scelto + PIN ──
function rientro(p, { scelto = false } = {}) {
  const err = h('p.en-err');
  let busy = false;
  const pad = newPad({ onChange: async d => {
    if (d.length < 4 || busy) return;
    busy = true;
    try {
      await api('POST', '/entra/api/pin', scelto ? { c: codice, id: p.id, pin: d } : { pin: d });
      location.replace('/app');
    } catch (e) {
      busy = false;
      err.textContent = e.message;
      if (e.code === 'nopin') return setTimeout(chiSei, 1500);
      pad.reset();
    }
  } });
  const nonSeiTu = h('button.en-link', { type: 'button', style: 'text-decoration:underline;color:#B54E0A', on: { click: async () => {
    if (!scelto) await api('POST', '/entra/api/dimentica').catch(() => null);
    chiSei();
  } } }, 'Non sei tu?');
  show(
    scelto ? back('Indietro', chiSei) : null,
    head('BENTORNATO', ['Ciao ', h('strong', p.nome || p.name)], 'Scrivi il tuo PIN per entrare.'),
    who(p, nonSeiTu),
    pad.boxes, err, pad.keys,
    h('div.en-fill'),
    h('div.en-card', h('strong', 'PIN dimenticato?'), h('small', 'Chiedi all\'HR: lo azzera e ne scegli uno nuovo. Dopo 5 tentativi sbagliati il PIN si blocca e serve l\'HR.')));
}

// ── partenza ──
(async () => {
  let s;
  try { s = await api('GET', `/entra/api/stato${codice ? `?c=${encodeURIComponent(codice)}` : ''}`); } catch {
    return show(head('ALMA SPACE', ['Nessuna ', h('strong', 'connessione')], 'Controlla internet e riapri l\'app.'));
  }
  if (s.entrato) return location.replace('/app');
  if (codice && !s.codice_ok) { store(C_KEY, ''); codice = ''; }
  if (s.richiesta?.stato === 'attesa') return attesa(s.richiesta);
  if (s.richiesta?.stato === 'rifiutata') return rifiutata(s.richiesta);
  if (s.persona) return rientro(s.persona);
  if (!codice) return senzaCodice();
  if (!standalone() && !store(SKIP_KEY)) return installa();
  chiSei();
})();
