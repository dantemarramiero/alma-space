// ALM2-225 · Occhi aperti: segnalazioni e proposte su sicurezza e ambiente, dal telefono
// (canvas UTuozyADxfDq3xNxxuoDD8, tavole 1–8, approvate da Dante il 23/12/2026). HQSE lavora in occhi-hqse.js.
import { h, fill, loading, toast, modal, isMobile, initials } from './ui.js';
import { api, get, post } from './api.js';
import { store, firstName, moduleVisible } from './store.js';
import { icon } from './icons.js';
import { mediaUrl, uploadImage } from './media.js';
import { sheet } from './app2.js';
import { campoCantiere, cantiereIniziale, nomeCantiere } from './cantiere-scelta.js';

const ic = (name, size = 22) => icon(name, { size });
const HOME = '#/occhi-aperti';
const back = (href = HOME, label = 'Occhi aperti') => h('a.a3-back', { href }, ic('chevron-left', 22), label);
const head = (eyebrow, ...title) => h('div.op-title', h('span.op-eyebrow', eyebrow), h('h1.a3-hello', ...title));
const page = (...c) => h('div.a3-page.op-page.oa-page', ...c);

// ── parole e segni in comune con la pagina di HQSE ──
export const CATEGORIE = {
  pericolo: { label: 'Un pericolo', breve: 'Pericolo', icon: 'alert-triangle' },
  mezzo: { label: 'Mezzo o attrezzo', breve: 'Mezzo o attrezzo', icon: 'truck' },
  ambiente: { label: 'Ambiente', breve: 'Ambiente', icon: 'leaf' },
  altro: { label: 'Altro', breve: 'Altro', icon: 'eye' },
};
export const segno = s => (s.tipo === 'proposta' ? { label: 'Proposta', breve: 'Proposta', icon: 'lightbulb' } : CATEGORIE[s.categoria] || CATEGORIE.altro);
export const statoDi = s => ({
  inviata: ['Inviata', 'send', 's1'], presa: ['Presa in carico', 'user-check', 's2'],
  sistemata: [s.tipo === 'proposta' ? 'Realizzata' : 'Sistemata', 'check', 's3'], rifiutata: ['Non si può fare', 'info', 's1'],
}[s.stato]);
export const statoTag = s => { const [t, i, c] = statoDi(s); return h('span.oa-tag', { class: c }, ic(i, 13), t); };
export const dove = s => (s.cantiere ? nomeCantiere({ name: s.cantiere, code: s.cantiere_code }).title : s.tipo === 'proposta' ? 'Per tutti i cantieri' : '');
const mezzanotte = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
// «oggi alle 10:42», «ieri», «14 gennaio» (con l'anno se non è questo)
export function quando(iso, { ora = false, sep = ' alle ' } = {}) {
  const d = new Date(iso), diff = Math.round((mezzanotte(new Date()) - mezzanotte(d)) / 86400000);
  const g = diff === 0 ? 'oggi' : diff === 1 ? 'ieri' : diff === -1 ? 'domani' : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  return ora ? `${g}${sep}${d.toLocaleTimeString('it-IT', { hour: 'numeric', minute: '2-digit' })}` : g;
}
export const giorno = data => quando(`${data}T12:00:00`);
const oggi = () => new Date().toLocaleDateString('sv-SE');
const maiusc = t => t.charAt(0).toUpperCase() + t.slice(1);
const punti = (...x) => x.filter(Boolean).join(' · ');
const quale = s => (s.tipo === 'proposta' ? 'proposta' : 'segnalazione');

// foto o video a tutta larghezza
export const grande = (f, cls = '') => (f.video
  ? h('video.oa-big', { src: mediaUrl(f.id), controls: true, preload: 'metadata', playsinline: true, class: cls })
  : h('a.oa-big-a', { href: mediaUrl(f.id), target: '_blank', rel: 'noopener', 'aria-label': 'Apri la foto intera' }, h('img.oa-big', { src: mediaUrl(f.id), alt: '', loading: 'lazy', class: cls })));
// miniatura: la foto, un video col suo segno o l'icona del tipo
export const mini = s => (s.foto && !s.foto.video ? h('img.oa-mini', { src: mediaUrl(s.foto.id), alt: '', loading: 'lazy' }) : h('span.oa-mini.ico', ic(s.foto?.video ? 'play' : segno(s).icon, 28)));

// ── scelta di foto e video ──
function scegliFile() {
  return new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*,video/*', multiple: true });
    input.addEventListener('change', () => resolve([...input.files]));
    input.click();
  });
}
const MAX_VIDEO = 60 * 1024 * 1024;
async function carica(file) {
  if (!file.type.startsWith('video/')) return uploadImage(file);
  if (file.size > MAX_VIDEO) throw new Error('Il video è troppo lungo: tienilo sotto il mezzo minuto');
  return api('POST', '/api/media/video', file, { raw: true, headers: { 'Content-Type': file.type } });
}
// riquadro con le foto già messe e «Aggiungi»; lista = [{ id, video, uploading }]
export function campoFoto(lista, { vuoto = 'Aggiungi', max = 6, onChange } = {}) {
  const el = h('div.oa-foto');
  const draw = () => {
    fill(el, lista.map(p => h('div.oa-foto-in',
      p.uploading ? h('span.oa-foto-wait', h('span.spinner'), p.isVideo ? 'Carico il video…' : 'Carico la foto…')
        : p.video ? h('video', { src: mediaUrl(p.id), preload: 'metadata', playsinline: true, muted: true, controls: true }) : h('img', { src: mediaUrl(p.id), alt: '' }),
      h('button.oa-foto-x', { type: 'button', 'aria-label': p.video ? 'Togli il video' : 'Togli la foto', on: { click: () => { p.tolta = true; lista.splice(lista.indexOf(p), 1); draw(); } } }, ic('x', 18)))),
    lista.length < max ? h('button.oa-foto-add', { type: 'button', on: { click: aggiungi } }, ic('camera', 28), lista.length ? 'Aggiungi' : vuoto) : null);
    onChange?.();
  };
  async function aggiungi() {
    const files = (await scegliFile()).slice(0, max - lista.length);
    for (const file of files) {
      const p = { uploading: true, isVideo: file.type.startsWith('video/') };
      lista.push(p);
      carica(file).then(m => { Object.assign(p, { id: m.id, video: Boolean(m.video), uploading: false }); })
        .catch(err => { const i = lista.indexOf(p); if (i >= 0) lista.splice(i, 1); toast(err.message || 'Foto non caricata', 'err'); })
        .finally(() => { if (!p.tolta) draw(); });
    }
    draw();
  }
  draw();
  return { el, get ids() { return lista.filter(p => p.id).map(p => p.id); }, get attesa() { return lista.some(p => p.uploading); } };
}

// ── tavola 1: riga nella home operai, sotto la Foto dell'anno ──
export function bannerOcchi() {
  if (!moduleVisible('occhi')) return null;
  return h('a.op-card.fa-banner', { href: HOME },
    h('span.fa-banner-ico', ic('eye', 24)),
    h('span.op-tile-t', h('strong', 'Occhi aperti'), h('small', 'Segnala un pericolo, fai una proposta')),
    ic('chevron-right', 20));
}

// ── tavola 8: tasto «i», regole e premio ──
export function regole(premio = 500) {
  let close = () => {};
  const p = (...c) => h('p.fa-rule', ...c);
  const b = t => h('strong', t);
  const content = [
    h('span.op-k', 'LE REGOLE'),
    p('Partecipano ', b('tutti'), ': cantiere e ufficio.'),
    p('Valgono sia le ', b('segnalazioni'), ' sia le ', b('proposte'), '.'),
    p('Racconta la ', b('situazione'), ", non chi c'era. Segnalare non è accusare."),
    p('Il tuo nome lo vede solo ', b('chi se ne occupa'), '. Negli altri cantieri non compare.'),
    p('Se il pericolo è immediato, prima ', b('fermati e avvisa il capo squadra'), '.'),
    h('span.op-k', 'IL PREMIO'),
    h('div.op-card.oa-premio', h('span.fa-banner-ico', ic('trophy', 24)),
      p(b(`${premio} euro`), " alla segnalazione o proposta più utile dell'anno. La sceglie HQSE, l'ufficio sicurezza: conta quanto serve, non quante ne mandi.")),
    h('span.op-k', 'COSA SUCCEDE DOPO'),
    p('Rispondiamo a ', b('tutte'), '. Se una cosa non si può fare, ti diciamo perché.'),
    p('Quando è sistemata la vedono anche gli altri cantieri, così il problema non si ripete.'),
    h('button.oa-go', { type: 'button', on: { click: () => close() } }, 'Ho capito')];
  if (!isMobile()) { close = modal({ title: 'Occhi aperti: come funziona', body: h('div.fa-info.op-page.oa-page.oa-desk', content) }).close; return; }
  close = sheet(h('div.op-sheet.fa-info',
    h('div.a3-sheet-head', h('div.op-title', h('span.op-eyebrow', 'OCCHI APERTI'), h('h2.oa-h2', 'Come ', b('funziona'))),
      h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))), content), { label: 'Come funziona Occhi aperti', tall: true });
}

const riga = (s, href, sub) => h('a.op-card.oa-row', { href }, mini(s),
  h('span.op-tile-t', h('strong', s.titolo), sub ? h('small', sub) : null, h('span', statoTag(s))));

// ── tavola 2: la pagina ──
async function paginaPrincipale(view) {
  const d = await get('/api/occhi-aperti');
  const vuoto = !d.mie.length;
  fill(view, page(
    back('#/benvenuto', 'Alma Space'),
    h('section.oa-hero',
      h('div.oa-hero-t', h('span.oa-hero-ico', ic('eye', 30)),
        h('div', h('span.op-eyebrow', 'SICUREZZA E AMBIENTE'), h('h1.a3-hello', 'Occhi ', h('strong', 'aperti'))),
        h('button.oa-i', { type: 'button', 'aria-label': 'Come funziona: regole e premio', on: { click: () => regole(d.premio) } }, ic('info', 22))),
      h('p', 'Quello che vedi tu oggi può evitare un infortunio a un collega domani.'),
      h('a.oa-go', { href: `${HOME}/segnala` }, ic('alert-triangle', 22), 'Segnala'),
      h('a.oa-go.dark', { href: `${HOME}/proponi` }, ic('lightbulb', 22), 'Proponi un miglioramento')),
    vuoto ? null : h('section.oa-sec', h('span.op-k', 'LE TUE'),
      d.mie.map(s => riga(s, `${HOME}/${s.id}`, s.tipo === 'proposta' ? punti('Proposta', quando(s.created_at)) : punti(dove(s), quando(s.created_at))))),
    d.altri.length ? h('section.oa-sec', h('div.op-row', h('span.op-k', 'DAGLI ALTRI CANTIERI'), h('a.op-more', { href: `${HOME}/altri` }, 'Vedi tutte ›')),
      d.altri.map(s => riga(s, `${HOME}/altri`, dove(s)))) : null,
    h('p.op-card.oa-nota', h('strong', 'Segnalare non è accusare.'), " Racconta la situazione, non chi c'era. Serve a sistemare.")));
}

// ── tavole 3 e 4: segnalazione e proposta. Passando da una all'altra quello che hai scritto resta ──
const nuovaBozza = () => ({ testo: '', soluzione: '', categoria: null, cantiere: undefined, tutti: true, foto: [] });
let bozza = nuovaBozza();

async function modulo(view, tipo) {
  const proposta = tipo === 'proposta';
  const cl = await get('/api/cantieri', { quiet: true }).catch(() => ({ cantieri: [] }));
  const cantieri = cl.cantieri || [];
  if (bozza.cantiere === undefined) bozza.cantiere = cantiereIniziale(cantieri, { ultimo: cl.ultimo, here: cl.here });
  const { voiceButton } = await import('./app3.js');
  const area = (id, k, rows, placeholder) => {
    const el = h('textarea.op-inp.op-area', { id, rows, maxLength: 2000, placeholder: placeholder || '' });
    el.value = bozza[k];
    el.addEventListener('input', () => { bozza[k] = el.value; });
    return el;
  };
  const conMic = el => {
    const mic = voiceButton({ label: '', onText: t => { el.value = el.value ? `${el.value} ${t}` : t; bozza.testo = el.value; } });
    mic?.classList.add('op-mic');
    mic?.setAttribute('aria-label', 'Detta a voce');
    return h('div.op-with-mic', el, mic);
  };
  const fld = (label, el, id) => h('div.op-fld', id ? h('label', { for: id }, label) : h('span.op-lbl', label), el);
  const scelta = (voci, val, set) => { // tasti a pillola, uno solo acceso
    const btns = voci.map(([k, label, ico]) => h('button.oa-chip', { type: 'button', on: { click: () => { set(k); segna(k); } } }, ico ? ic(ico, 20) : null, label));
    const segna = cur => btns.forEach((b, i) => { const on = voci[i][0] === cur; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    segna(val);
    return btns;
  };

  const testo = area('oa-testo', 'testo', proposta ? 4 : 2, proposta ? 'Per esempio: una cassetta attrezzi per ogni furgone' : 'Per esempio: manca il parapetto sul lato dello scavo');
  const soluzione = area('oa-soluzione', 'soluzione', 2, proposta ? "Per esempio: non si perde tempo e si usa l'attrezzo giusto" : 'Per esempio: due transenne dal magazzino');
  const invia = h('button.oa-go', { type: 'button' }, proposta ? 'Invia la proposta' : 'Invia la segnalazione');
  const foto = campoFoto(bozza.foto, { vuoto: proposta ? 'Aggiungi una foto' : 'Aggiungi', onChange: () => { invia.disabled = bozza.foto.some(p => p.uploading); } });
  const campo = campoCantiere({ cantieri, value: bozza.cantiere, ultimo: cl.ultimo, nessuno: !proposta, onChange: id => { bozza.cantiere = id; } });
  const doveBox = h('div.oa-dove', { hidden: bozza.tutti }, campo.el);

  invia.addEventListener('click', async () => {
    if (!proposta && !bozza.categoria) { toast('Scegli di che si tratta', 'err'); view.querySelector('.oa-chips')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    if (!bozza.testo.trim()) { toast(proposta ? 'Scrivi la tua proposta, oppure dettala' : 'Scrivi due parole, oppure dettale', 'err'); testo.focus(); return; }
    if (proposta && !bozza.tutti && !bozza.cantiere) { toast('Scegli il cantiere', 'err'); return; }
    if (foto.attesa) return;
    const t = invia.textContent;
    invia.disabled = true; invia.textContent = 'Invio…';
    try {
      const r = await post('/api/occhi-aperti', { tipo, categoria: proposta ? undefined : bozza.categoria, testo: bozza.testo, soluzione: bozza.soluzione,
        cantiere_id: proposta && bozza.tutti ? null : bozza.cantiere, media_ids: foto.ids });
      bozza = nuovaBozza();
      inviata(view, r);
    } catch (err) {
      toast(err.message || 'Non sono riuscito a inviare', 'err');
      invia.disabled = false; invia.textContent = t;
    }
  });

  const voce = (label, href, on) => h('a', { href, class: on ? 'on' : '', ...(on ? { 'aria-current': 'page' } : {}) }, label);
  const sw = h('nav.oa-sw', { 'aria-label': 'Che cosa vuoi mandare' }, voce('Segnalazione', `${HOME}/segnala`, !proposta), voce('Proposta', `${HOME}/proponi`, proposta));
  fill(view, proposta
    ? page(back(), head('SICUREZZA E AMBIENTE', 'Come faresti ', h('strong', 'meglio'), '?'), sw,
      fld('La tua proposta', conMic(testo), 'oa-testo'),
      fld('A che cosa serve (se vuoi)', soluzione, 'oa-soluzione'),
      h('div.op-fld', h('span.op-lbl', 'Dove'), h('div.oa-chips2', scelta([['tutti', 'In tutti i cantieri'], ['uno', 'In un cantiere']], bozza.tutti ? 'tutti' : 'uno', k => { bozza.tutti = k === 'tutti'; doveBox.hidden = bozza.tutti; })), doveBox),
      fld('Foto o disegno (se vuoi)', foto.el),
      invia, h('p.oa-sotto', 'Rispondiamo a tutte, anche quando non si può fare.'))
    : page(back(), head('SICUREZZA E AMBIENTE', 'Che cosa hai ', h('strong', 'visto'), '?'), sw,
      h('div.oa-stop', ic('alert-triangle', 24), h('span', h('strong', 'Pericolo immediato?'), h('br'), 'Prima fermati e avvisa il capo squadra. Poi segnala.')),
      fld('Foto o video', foto.el),
      h('div.op-fld', h('span.op-lbl', 'Di che si tratta'), h('div.oa-chips', scelta(Object.entries(CATEGORIE).map(([k, c]) => [k, c.label, c.icon]), bozza.categoria, k => { bozza.categoria = k; }))),
      h('div.op-fld', h('span.op-lbl', 'Quale cantiere'), campo.el),
      fld('Due parole', conMic(testo), 'oa-testo'),
      fld('Hai già una soluzione? (se vuoi)', soluzione, 'oa-soluzione'),
      invia, h('p.oa-sotto', "La legge l'ufficio sicurezza. Negli altri cantieri il tuo nome non si vede.")));
}

// ── i passi: inviata, presa in carico, come è finita ──
const passo = (ico, cls, t, sub) => h('li', h('span.oa-passo-ico', { class: cls }, ic(ico, 20)), h('span.op-tile-t', h('strong', t), sub ? h('small', sub) : null));
const passi = (titolo, ...li) => h('section.op-card.oa-passi', h('span.op-k', titolo), h('ol', li));

// ── tavola 5: inviata ──
function inviata(view, r) {
  const p = r.tipo === 'proposta';
  fill(view, page(back(),
    h('section.op-card.oa-grazie', h('span.oa-grazie-ico', ic('eye', 36)), h('h1.a3-hello', 'Grazie, ', h('strong', firstName(store.me))),
      h('p', `La tua ${quale(r)} è arrivata all'ufficio sicurezza.`)),
    passi('COSA SUCCEDE ADESSO',
      passo('send', 'or', 'Inviata', maiusc(quando(r.created_at, { ora: true }))),
      passo('user-check', 'gy', 'Presa in carico', 'Qualcuno se ne occupa: leggi chi'),
      p ? passo('check', 'gy', 'Realizzata', 'Se non si può fare, ti diciamo perché') : passo('check', 'gy', 'Sistemata', 'Vedi come, con la foto del dopo')),
    h('p.oa-avviso', ic('bell', 22), 'Ti arriva un avviso sul telefono a ogni passo.'),
    h('div.oa-spazio'),
    h('a.oa-go', { href: `${HOME}/${r.id}` }, `Vedi la tua ${quale(r)}`)));
  window.scrollTo(0, 0);
}

// ── tavola 6: la mia segnalazione ──
async function caso(view, id) {
  const s = await get(`/api/occhi-aperti/${id}`);
  const p = s.tipo === 'proposta';
  const chiusa = s.stato === 'sistemata' || s.stato === 'rifiutata';
  const messaggio = m => h('div.oa-msg', h('span.oa-av', { class: m.hqse ? '' : 'io' }, initials(m.nome || '?')),
    h('div', h('strong', m.hqse ? m.nome || 'Ufficio sicurezza' : s.mia ? 'Tu' : m.nome || 'Un collega'), h('small', ` · ${quando(m.created_at)}`),
      m.testo ? h('p', m.testo) : null, m.foto.length ? h('div.oa-msg-foto', m.foto.map(f => grande(f))) : null));
  const risposte = s.messaggi.filter(m => m.hqse), aggiunte = s.messaggi.filter(m => !m.hqse);
  const ultimo = s.stato === 'rifiutata' ? passo('info', 'gy', 'Non si può fare', maiusc(quando(s.chiusa_at)))
    : s.stato === 'sistemata' ? passo('check', 'gr', p ? 'Realizzata' : 'Sistemata', maiusc(quando(s.chiusa_at, { ora: true })))
      : passo('check', 'gy', p ? 'Realizzata' : 'Sistemata', s.entro && s.entro < oggi() ? 'Ci stiamo lavorando' : s.entro ? `Prevista per ${(g => (/^\d/.test(g) ? `il ${g}` : g))(giorno(s.entro))}` : 'Ti avvisiamo noi');
  fill(view, page(back(),
    s.prima.map(f => grande(f)),
    h('div.oa-testa', statoTag(s), h('h1.oa-tit', s.titolo),
      h('span.oa-meta', punti(segno(s).label, dove(s), quando(s.created_at)))),
    s.testo.replace(/[.\s]+$/, '') !== s.titolo ? h('p.oa-testo', s.testo) : null,
    s.soluzione ? h('p.oa-testo', h('strong', p ? 'A che cosa serve. ' : 'La tua soluzione. '), s.soluzione) : null,
    chiusa ? h('section.op-card.oa-box', h('span.op-k', s.stato === 'rifiutata' ? 'PERCHÉ NON SI PUÒ FARE' : p ? 'COME SI FA ADESSO' : 'COME SI È RISOLTO'), h('p', s.chiusura), s.dopo.map(f => grande(f, 'in'))) : null,
    risposte.length ? h('section.op-card.oa-box', h('span.op-k', "RISPONDE L'UFFICIO SICUREZZA"), risposte.map(messaggio)) : null,
    passi('A CHE PUNTO È',
      passo('send', 'or', 'Inviata', maiusc(quando(s.created_at, { ora: true }))),
      s.presa_at ? passo('user-check', 'bl', 'Presa in carico', punti(maiusc(quando(s.presa_at, { ora: true })), s.assegnata_nome ? `se ne occupa ${s.assegnata_nome}` : '')) : passo('user-check', 'gy', 'Presa in carico', 'Qualcuno se ne occupa: leggi chi'),
      ultimo),
    aggiunte.length ? h('section.op-card.oa-box', h('span.op-k', 'HAI AGGIUNTO'), aggiunte.map(messaggio)) : null,
    s.mia ? h('button.oa-go.line', { type: 'button', on: { click: () => aggiungi(s, () => caso(view, id)) } }, ic('camera', 22), 'Aggiungi una foto o due parole') : null));
}

function aggiungi(s, fatto) {
  let close = () => {};
  const lista = [];
  const testo = h('textarea.op-inp.op-area', { rows: 3, maxLength: 2000, 'aria-label': 'Due parole', placeholder: 'Che cosa è cambiato?' });
  const invia = h('button.oa-go', { type: 'button' }, 'Aggiungi');
  const foto = campoFoto(lista, { onChange: () => { invia.disabled = lista.some(p => p.uploading); } });
  invia.addEventListener('click', async () => {
    if (!testo.value.trim() && !foto.ids.length) { toast('Aggiungi una foto o scrivi due parole', 'err'); return; }
    invia.disabled = true;
    try { await post(`/api/occhi-aperti/${s.id}/aggiungi`, { testo: testo.value, media_ids: foto.ids }); close(); toast("Aggiunto: l'ufficio sicurezza lo vede"); fatto(); } catch (err) { toast(err.message, 'err'); invia.disabled = false; }
  });
  const body = [h('div.op-fld', h('span.op-lbl', 'Foto o video'), foto.el), h('div.op-fld', h('span.op-lbl', 'Due parole'), testo), invia];
  if (!isMobile()) { close = modal({ title: 'Aggiungi una foto o due parole', body: h('div.op-page.oa-page.oa-desk', body) }).close; return; }
  close = sheet(h('div.op-sheet', h('div.a3-sheet-head', h('h2', 'Aggiungi'), h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))), body), { label: 'Aggiungi una foto o due parole' });
}

// ── tavola 7: dagli altri cantieri ──
async function altriCantieri(view) {
  const { casi } = await get('/api/occhi-aperti/altri');
  const lista = h('div.oa-sec');
  let f = '';
  const carta = s => h('article.op-card.oa-caso', s.foto ? grande(s.foto, 'top') : null,
    h('div', h('div.op-row', h('span.oa-cat', ic(segno(s).icon, 18), segno(s).label), statoTag(s)),
      h('strong.oa-caso-t', s.titolo),
      h('p', h('strong', s.tipo === 'proposta' ? 'Come si fa adesso.' : 'Come si è risolto.'), ` ${s.chiusura}`),
      h('small', punti(dove(s), quando(s.chiusa_at)))));
  const btns = [['', 'Tutte'], ['pericolo', 'Pericoli', 'alert-triangle'], ['mezzo', 'Mezzi', 'truck']].map(([k, l, i]) => [k, h('button.oa-chip', { type: 'button', on: { click: () => { f = k; draw(); } } }, i ? ic(i, 18) : null, l)]);
  const draw = () => {
    for (const [k, b] of btns) { b.classList.toggle('on', k === f); b.setAttribute('aria-pressed', String(k === f)); }
    const v = casi.filter(s => !f || s.categoria === f);
    fill(lista, v.length ? v.map(carta) : h('p.op-card.oa-nota', casi.length ? 'Ancora niente di questo tipo.' : 'Qui trovi quello che è successo negli altri cantieri e come si è risolto. Per ora non c\'è ancora niente.'));
  };
  draw();
  fill(view, page(back(), head('OCCHI APERTI', 'Dagli altri ', h('strong', 'cantieri')), h('div.oa-chips2', btns.map(([, b]) => b)), lista));
}

export async function occhiApertiPage(view, parts) {
  fill(view, loading());
  if (!moduleVisible('occhi')) { fill(view, page(back('#/benvenuto', 'Alma Space'), h('p.op-card.oa-nota', 'Occhi aperti non è ancora partito.'))); return; }
  try {
    if (parts[1] === 'segnala' || parts[1] === 'proponi') await modulo(view, parts[1] === 'proponi' ? 'proposta' : 'segnalazione');
    else if (parts[1] === 'altri') await altriCantieri(view);
    else if (Number(parts[1])) await caso(view, Number(parts[1]));
    else await paginaPrincipale(view);
  } catch (err) {
    fill(view, page(back(parts[1] ? HOME : '#/benvenuto', parts[1] ? 'Occhi aperti' : 'Alma Space'), h('p.op-card.oa-nota', err.status === 404 ? 'Questa segnalazione non c\'è, o non è tra le tue.' : 'Non riesco a caricare la pagina. Riprova tra poco.')));
  }
}
