// ALM2-202 · Operai: Bacheca, «Racconta il cantiere» con gli autori, concorso «Foto dell'anno», consenso al primo accesso,
// informativa privacy, vista operaio per gli amministratori (canvas HcDs5yDWRUeQrefcZZ3tUQ, tavole 1–17, approvato da Dante il 18/12/2026).
// Le cifre del premio non sono in evidenza per chi partecipa: stanno solo dentro «Come funziona» (tasto «i»);
// le quote per autore le vedono HR e amministratori nella pagina dell'ufficio, per caricarle su Edenred.
import { h, fill, avatar, loading, toast, modal, isMobile } from './ui.js';
import { get, post, put, del } from './api.js';
import { store, userById, firstName } from './store.js';
import { icon } from './icons.js';
import { mediaUrl, pickImages, uploadImage } from './media.js';
import { sheet } from './app2.js';
import { orgPeople, matchPeople, userIdOf } from './persone-cerca.js';

const ic = (name, size = 22) => icon(name, { size });
const VISTA = 'alma.vista';
const DANTE = 'dante.marramiero@almacis.it';
const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const back = (href = '#/benvenuto', label = 'Alma Space') => h('a.a3-back', { href }, ic('chevron-left', 22), label);
const head = (eyebrow, ...title) => h('div.op-title', h('span.op-eyebrow', eyebrow), h('h1.a3-hello', ...title));
const nomeBreve = id => { const u = userById(id); if (!u) return 'Un collega'; const p = String(u.name || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || u.email; };
const autoriTxt = ids => { const n = ids.map(nomeBreve); return n.length > 1 ? `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}` : n[0] || ''; };
const giorno = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const cuoriTxt = n => `${n} ${n === 1 ? 'cuore' : 'cuori'}`;
const thumb = (id, cls = '') => (id ? h('img.fa-thumb', { src: mediaUrl(id), alt: '', loading: 'lazy', class: cls }) : h('span.fa-thumb.empty', { class: cls }, ic('image', 20)));

let cache = null;
export const fotoAnno = (fresh = false) => { if (fresh || !cache) cache = get('/api/foto-anno', { quiet: true }).catch(() => { cache = null; return null; }); return cache; };

// ── «i»: regolamento e premi (tavola 13) ──────────────────────────────────────────────────────────
export function openInfo(d) {
  const anno = d?.anno || 2027;
  const p = (...c) => h('p.fa-rule', ...c);
  const date = (k, v) => h('span.fa-date', h('small', k), h('strong', v));
  let close = () => {};
  const content = [
    h('span.op-k', 'LE REGOLE'),
    p('Partecipano e votano ', h('strong', 'tutti'), ': cantiere e ufficio.'),
    p('Sono in gara le foto pubblicate come ', h('strong', 'post in bacheca'), ' con un cantiere. Le storie no.'),
    p('Chi pubblica scrive ', h('strong', 'chi ha fatto la foto'), ' con lui. Si può correggere fino al 15/12.'),
    p(h('strong', 'Un cuore a testa'), ' per foto. Sulle foto tue non puoi metterlo.'),
    p('Vince la foto con ', h('strong', 'più cuori'), ' alle 23:59 del 15 dicembre.'),
    h('span.op-k', 'LE DATE'),
    h('div.fa-dates', date('Si parte', '1 gennaio'), date('Cuori chiusi', '15 dicembre'), date('Premiazione alla festa', '23 dicembre')),
    h('span.op-k', 'I PREMI'),
    p(h('strong', "Foto dell'anno: "), `${d?.premio || 500} euro, divisi in parti uguali tra gli autori (per esempio 2 autori, ${(d?.premio || 500) / 2} euro a testa). Se più foto finiscono pari, il premio si divide tra tutte. Arriva sulla tua piattaforma Edenred.`),
    p(h('strong', 'Medaglia del cantiere: '), 'quando un cantiere finisce, la sua foto con più cuori prende la medaglia. Se sono pari, la prendono tutte.'),
    h('span.op-k', 'QUANDO UNA FOTO È ESCLUSA'),
    p("Se mostra lavoro non in sicurezza, persone che non vogliono comparire o cose che non c'entrano col cantiere. La escludono HQSE o HR e ti arriva un avviso con il motivo."),
    h('button.op-btn.ac', { type: 'button', on: { click: () => close() } }, 'Ho capito')];
  if (!isMobile()) { close = modal({ title: `Foto dell'anno ${anno}: come funziona`, body: h('div.fa-info.desk', content) }).close; return; }
  close = sheet(h('div.op-sheet.fa-info',
    h('div.a3-sheet-head', h('div.op-title', h('span.op-eyebrow', `FOTO DELL'ANNO ${anno}`), h('h2', 'Come ', h('strong', 'funziona'))),
      h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))), content), { label: 'Come funziona la Foto dell\'anno', tall: true });
}
const infoBtn = d => h('button.fa-i', { type: 'button', 'aria-label': 'Come funziona: regole e premi', on: { click: () => openInfo(d) } }, ic('info', 22));

// ── riquadro nella home degli operai (tavola 1) ───────────────────────────────────────────────────
export function bannerFotoAnno(d) {
  if (!d) return null;
  const mia = (d.mie || [])[0];
  const sub = d.fase === 'presto' ? `Si parte il 1° gennaio ${d.anno}: fotografa i tuoi cantieri`
    : d.fase === 'chiuso' ? 'I cuori sono chiusi: guarda chi ha vinto'
      : mia ? `Sei ${mia.posizione}° con ${cuoriTxt(mia.cuori)} · si chiude il 15/12`
        : d.foto?.length ? `In testa con ${cuoriTxt(d.foto[0].cuori)} · si chiude il 15/12` : 'Pubblica una foto del cantiere · si chiude il 15/12';
  return h('a.op-card.fa-banner', { href: '#/foto-anno' },
    h('span.fa-banner-ico', ic('trophy', 24)),
    h('span.op-tile-t', h('strong', d.fase === 'chiuso' ? "Ecco la foto dell'anno" : "La foto dell'anno"), h('small', sub)),
    ic('chevron-right', 20));
}

// ── pagina del concorso: telefono (tavole 10–11) o ufficio (tavola 12) ────────────────────────────
export async function fotoAnnoPage(view) {
  fill(view, loading());
  const d = await fotoAnno(true);
  if (!d) { fill(view, h('div.a3-page.op-page', back(), h('p.op-note', 'Non riesco a caricare il concorso. Riprova tra poco.'))); return; }
  if (!isMobile()) return ufficioPage(view, d);
  if (d.fase === 'chiuso') return vincitoriPage(view, d);
  const classRow = p => h('a.fa-row', { href: `#/p/${p.id}` },
    h('span.fa-pos', { class: p.posizione === 1 ? 'first' : '' }, String(p.posizione)),
    thumb(p.media_id),
    h('span.fa-row-t', h('strong', p.titolo), h('small', `${p.cantiere} · ${autoriTxt(p.autori)}`)),
    h('span.fa-hearts', ic('heart', 16), String(p.cuori)));
  const list = h('div.fa-list');
  let tutte = false;
  const drawList = () => fill(list, d.foto.length ? (tutte ? d.foto : d.foto.slice(0, 3)).map(classRow)
    : h('p.op-note', d.fase === 'presto' ? 'La classifica parte il 1° gennaio.' : 'Ancora nessuna foto in gara: pubblica la prima!'));
  drawList();
  const mie = (d.mie || []).map(p => h('div.fa-mine',
    h('a', { href: `#/p/${p.id}` }, thumb(p.media_id, 'big')),
    h('strong', p.titolo),
    h('small', `${p.posizione}° · ${cuoriTxt(p.cuori)}`),
    p.pubblicata_da === store.me.id && d.fase === 'aperto'
      ? h('button.fa-link', { type: 'button', on: { click: () => editAutori(p, () => fotoAnnoPage(view)) } }, 'Autori ›') : null));
  const escluse = (d.mie_escluse || []).map(p => h('p.op-note', `«${p.titolo}» non è in gara: ${p.motivo}`));
  const date = (k, v, on) => h('span.fa-date', { class: on ? 'on' : '' }, h('strong', k), h('small', v));
  fill(view, h('div.a3-page.op-page.fa-page',
    back(),
    h('div.op-row', head(`CONCORSO ${d.anno}`, 'La foto ', h('strong', "dell'anno")), infoBtn(d)),
    h('div.fa-hero',
      h('strong', 'Vince la foto con più cuori'),
      h('span', 'Fotografa i tuoi cantieri: i colleghi scelgono la più bella.'),
      h('small', 'Premiazione il 23 dicembre alla festa di Natale.')),
    h('div.op-card.fa-box',
      h('span.op-k', 'LE DATE'),
      h('div.fa-dates', date('Fino al 15/12', 'scatta e metti cuori', d.fase === 'aperto'), date('15/12', 'i cuori si chiudono'), date('23/12', 'premiazione')),
      h('p.op-note', d.fase === 'presto' ? `Si parte il 1° gennaio ${d.anno}: mancano ${d.giorni} giorni.` : `Mancano ${d.giorni} giorni alla chiusura dei cuori.`)),
    h('div.op-card.fa-box',
      h('span.op-k', 'COME SI PARTECIPA'),
      h('ol.fa-steps',
        h('li', h('strong', 'Fotografa il cantiere'), ' e pubblicala come post in bacheca.'),
        h('li', h('strong', "Scrivi chi l'ha fatta"), ' con te: se vince, il premio è di tutti gli autori.'),
        h('li', h('strong', 'I colleghi mettono il cuore'), ': vince la foto che ne ha di più.')),
      h('p.op-note', 'Un cuore a testa per foto. Sulle foto tue non puoi metterlo.')),
    h('a.op-btn.ac', { href: '#/racconta' }, ic('camera', 20), 'Scatta una foto'),
    h('div.op-card.fa-box',
      h('div.op-row', h('span.op-k', 'LA CLASSIFICA DI OGGI'),
        d.foto.length > 3 ? h('button.fa-link', { type: 'button', on: { click: e => { tutte = !tutte; e.currentTarget.textContent = tutte ? 'Le prime 3 ›' : 'Tutte ›'; drawList(); } } }, 'Tutte ›') : null),
      list),
    mie.length || escluse.length ? h('div.op-card.fa-box', h('span.op-k', 'LE TUE FOTO IN GARA'), mie.length ? h('div.fa-mines', mie) : null, escluse) : null,
    h('div.op-card.fa-box.fa-medal',
      h('span.fa-medal-ico', ic('badge-check', 22)),
      h('span.op-tile-t', h('strong', 'Medaglia del cantiere'), h('small', 'Quando un cantiere finisce, la sua foto con più cuori prende la medaglia.'))),
  ));
}

function vincitoriPage(view, d) {
  const win = d.foto.filter(p => p.in_testa);
  const medaglie = (d.medaglie || []).filter(m => m.medaglia);
  fill(view, h('div.a3-page.op-page.fa-page',
    back(),
    h('div.op-row', head('DAL 16 DICEMBRE', 'Ecco la foto ', h('strong', "dell'anno")), infoBtn(d)),
    h('p.fa-lock', ic('lock', 16), 'I cuori sono chiusi dal 15/12: la classifica non cambia più.'),
    win.length ? win.map(p => h('div.op-card.fa-win',
      h('a.fa-win-img', { href: `#/p/${p.id}` }, p.media_id ? h('img', { src: mediaUrl(p.media_id), alt: p.titolo }) : null,
        h('span.fa-win-tag', `Foto dell'anno ${d.anno}`)),
      h('div.fa-win-b',
        h('div.op-row', h('strong.fa-win-t', p.titolo), h('span.fa-hearts', ic('heart', 16), String(p.cuori))),
        h('small', p.cantiere),
        h('span.op-k', 'GLI AUTORI'),
        h('div.fa-authors', p.autori.map(id => h('span.fa-author', avatar(userById(id) || { id, name: nomeBreve(id) }, 36), h('span', nomeBreve(id)))))))) 
      : h('p.op-note', 'Quest\'anno nessuna foto ha preso cuori.'),
    h('p.fa-party', 'Premiazione ', h('strong', giorno(d.premiazione)), ' alla festa di Natale.'),
    medaglie.length ? h('div.op-card.fa-box',
      h('span.op-k', `MEDAGLIE DEI CANTIERI ${d.anno}`),
      medaglie.map(m => h('div.fa-med-row', h('span.fa-medal-ico', ic('badge-check', 18)),
        h('span.op-tile-t', h('strong', m.cantiere), h('small', m.foto.map(f => `«${f.titolo}» · ${autoriTxt(f.autori)}`).join(' · ') + ` · ${cuoriTxt(m.cuori)}`))))) : null,
    h('p.op-note', `Dal 1° gennaio si riparte da zero: le foto nuove sono in gara per il ${d.anno + 1}.`)));
}

// ── correggere gli autori di una foto (fino al 15/12) ─────────────────────────────────────────────
function editAutori(p, done) {
  const scelti = new Set(p.autori.filter(id => id !== p.pubblicata_da));
  const box = h('div');
  const draw = () => fill(box, autoriChips(p.pubblicata_da, scelti, draw));
  draw();
  const close = sheet(h('div.op-sheet',
    h('div.a3-sheet-head', h('h2', "Chi ha fatto la foto"), h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))),
    box,
    h('button.op-btn.ac', { type: 'button', on: { click: async () => {
      try { await put(`/api/foto-anno/${p.id}/autori`, { user_ids: [...scelti] }); close(); toast('Autori aggiornati'); done?.(); } catch (err) { toast(err.message, 'err'); }
    } } }, 'Salva')), { label: 'Autori della foto' });
}

// chip degli autori: «Io» fisso, i colleghi si tolgono con un tocco, «Aggiungi un collega» apre la ricerca
// (ALM2-207: anche nel «Nuovo post» del computer)
export function autoriChips(meId, scelti, redraw) {
  return h('div.op-chips',
    h('span.op-chip.on', `Io · ${nomeBreve(meId)}`),
    [...scelti].map(id => h('button.op-chip.on', { type: 'button', 'aria-label': `Togli ${nomeBreve(id)}`, on: { click: () => { scelti.delete(id); redraw(); } } }, nomeBreve(id), ic('x', 14))),
    h('button.op-chip.add', { type: 'button', on: { click: () => cercaCollega(meId, scelti, redraw) } }, ic('plus', 16), 'Aggiungi un collega'));
}

function cercaCollega(meId, scelti, redraw) {
  const inp = h('input.op-inp', { type: 'search', placeholder: 'Scrivi il nome', autocomplete: 'off', 'aria-label': 'Cerca un collega' });
  const out = h('div.fa-people');
  // ALM2-210: tutte le persone dell'organigramma (anche chi non è mai entrato), niente account tecnici
  let people = null;
  const draw = () => {
    if (!people) return fill(out, loading());
    const list = matchPeople(people, inp.value, { skip: new Set([meId, ...scelti]) });
    fill(out, list.length ? list.map(u => h('button.fa-person', { type: 'button', on: { click: async e => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { scelti.add(await userIdOf(u)); close(); redraw(); } catch (err) { btn.disabled = false; toast(err.message || 'Non sono riuscito ad aggiungerlo', 'err'); }
    } } },
      avatar(u, 36), h('span.op-tile-t', h('strong', u.name), h('small', [u.job_title, u.department].filter(Boolean).join(' · '))))) : h('p.op-note', 'Nessun collega con questo nome.'));
  };
  inp.addEventListener('input', draw);
  draw();
  orgPeople().then(p => { people = p; draw(); }).catch(() => fill(out, h('p.op-note', 'Elenco delle persone non disponibile, riprova.')));
  const close = sheet(h('div.op-sheet',
    h('div.a3-sheet-head', h('h2', 'Aggiungi un collega'), h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))),
    inp, out), { label: 'Aggiungi un collega', tall: true });
  setTimeout(() => inp.focus(), 50);
}

// ── «Racconta il cantiere» con gli autori (tavola 2) ──────────────────────────────────────────────
export async function raccontaPage(view, params) {
  fill(view, loading());
  const [cl, d] = await Promise.all([get('/api/cantieri', { quiet: true }).catch(() => ({ cantieri: [] })), fotoAnno()]);
  const cantieri = cl.cantieri || [];
  // ALM2-207: dalla home arriva il cantiere dove sei (GPS); altrimenti lo cerco qui sotto, senza aspettarlo
  const asked = params?.get?.('cantiere');
  const fromLink = cantieri.some(c => String(c.id) === asked) ? cantieri.find(c => String(c.id) === asked).id : null;
  const st = { cantiere: fromLink || cl.here || cantieri.find(c => c.mine)?.id || null, photos: [], tutti: false, busy: false, scelto: Boolean(fromLink) };
  const autori = new Set();

  const photoBox = h('div.fa-photo');
  const drawPhotos = () => {
    const first = st.photos[0];
    fill(photoBox, first
      // l'anteprima arriva dal server: le regole di sicurezza del sito non mostrano le immagini «blob:»
      ? h('div.fa-photo-in', first.id ? h('img', { src: mediaUrl(first.id), alt: '' }) : h('div.fa-photo-wait'), first.uploading ? h('span.spinner') : null,
        st.photos.length > 1 ? h('span.fa-photo-n', `+${st.photos.length - 1}`) : null,
        h('button.a3-round.fa-photo-x', { type: 'button', 'aria-label': 'Togli le foto', on: { click: () => { st.photos = []; drawPhotos(); } } }, ic('x', 18)))
      : h('button.fa-photo-pick', { type: 'button', on: { click: pick } }, h('span.fa-photo-ico', ic('camera', 30)), h('strong', 'Scatta una foto'), h('small', 'oppure scegli dalla galleria')));
    drawGara();
    pub.disabled = st.photos.some(p => p.uploading);
  };
  async function pick() {
    const files = await pickImages({ multiple: true });
    for (const file of [...files].slice(0, 10 - st.photos.length)) {
      const p = { uploading: true };
      st.photos.push(p);
      uploadImage(file).then(m => { p.id = m.id; p.uploading = false; drawPhotos(); })
        .catch(err => { st.photos.splice(st.photos.indexOf(p), 1); drawPhotos(); toast(err.message || 'Foto non caricata', 'err'); });
    }
    drawPhotos();
  }

  const cantChips = h('div.op-chips');
  const drawCant = () => {
    const show = st.tutti ? cantieri : cantieri.slice(0, 4);
    if (st.cantiere && !show.some(c => c.id === st.cantiere)) show.push(cantieri.find(c => c.id === st.cantiere));
    fill(cantChips,
      show.filter(Boolean).map(c => h('button.op-chip', { type: 'button', class: c.id === st.cantiere ? 'on' : '', 'aria-pressed': String(c.id === st.cantiere),
        on: { click: () => { st.cantiere = c.id; st.scelto = true; drawCant(); drawGara(); } } }, c.name)),
      !st.tutti && cantieri.length > 4 ? h('button.op-chip.add', { type: 'button', on: { click: () => { st.tutti = true; drawCant(); } } }, `Altri ${cantieri.length - 4}`) : null,
      h('button.op-chip', { type: 'button', class: st.cantiere ? '' : 'on', 'aria-pressed': String(!st.cantiere), on: { click: () => { st.cantiere = null; st.scelto = true; drawCant(); drawGara(); } } }, 'Nessuno'));
  };
  const autBox = h('div');
  const drawAut = () => fill(autBox, autoriChips(store.me.id, autori, drawAut));

  const gara = h('div.fa-gara');
  function drawGara() {
    const ok = st.photos.length && st.cantiere && d?.fase !== 'chiuso';
    gara.hidden = !ok;
    fill(gara, ic('trophy', 18), h('span', d?.fase === 'presto' ? `In gara per la Foto dell'anno dal 1° gennaio ${d.anno}` : "In gara per la Foto dell'anno"),
      h('button.fa-link', { type: 'button', on: { click: () => openInfo(d) } }, 'Come funziona ›'));
  }

  const text = h('textarea.op-inp.op-area', { id: 'rc-testo', rows: 3, maxLength: 5000, placeholder: 'Getto del solaio finito. Bravi tutti!' });
  const { voiceButton } = await import('./app3.js');
  const mic = voiceButton({ label: '', onText: t => { text.value = text.value ? `${text.value} ${t}` : t; } });
  mic?.classList.add('op-mic');
  mic?.setAttribute('aria-label', 'Detta a voce');

  const pub = h('button.op-btn.ac', { type: 'button' }, 'Pubblica');
  pub.addEventListener('click', async () => {
    if (st.busy) return;
    if (!st.photos.length && !text.value.trim()) { toast('Scatta una foto o scrivi due parole', 'err'); return; }
    st.busy = true; pub.disabled = true; pub.textContent = 'Pubblico…';
    try {
      const np = await post('/api/posts', { body: text.value.trim(), media_ids: st.photos.map(p => p.id).filter(Boolean), cantiere_id: st.cantiere, autori: st.photos.length ? [...autori] : [] });
      fotoAnno(true);
      pubblicataPage(view, np, cantieri, d); // ALM2-208: dice subito se la foto è in gara (tavola 20 B)
    } catch (err) {
      toast(err.message || 'Non sono riuscito a pubblicare', 'err');
      st.busy = false; pub.disabled = false; pub.textContent = 'Pubblica';
    }
  });

  const storia = () => import('./stories.js').then(m => m.addStory(() => { location.hash = '#/benvenuto'; }));
  drawCant(); drawAut(); drawPhotos();
  if (!st.scelto && cantieri.length) (async () => { // ALM2-207: il cantiere dove sei, se il telefono lo dice
    const { where, nearbySites } = await import('./cantieri.js');
    const pos = await where();
    if (!pos || st.scelto || !view.contains(gara)) return;
    const near = await nearbySites(pos);
    if (near.here && !st.scelto && cantieri.some(c => c.id === near.here)) { st.cantiere = near.here; drawCant(); drawGara(); }
  })();
  // ALM2-207: gli impiegati hanno anche lo scatto veloce per il solo diario del cantiere (gli operai no: per loro non cambia nulla)
  const { vistaOperai } = await import('./operai.js');
  const diario = vistaOperai(params) ? null : h('a.fa-diario', { href: '#/cantieri/foto' }, ic('book-open', 16), 'Solo nel diario del cantiere, veloce ›');
  fill(view, h('div.a3-page.op-page.op-form.fa-page',
    back(),
    head('NUOVO', 'Racconta il ', h('strong', 'cantiere')),
    h('div.fa-seg', { role: 'radiogroup', 'aria-label': 'Cosa pubblichi' },
      h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', on: { click: storia } }, 'Storia · 24 ore'),
      h('button.on', { type: 'button', role: 'radio', 'aria-checked': 'true' }, 'Post in bacheca')),
    photoBox,
    h('div.op-fld', h('span.op-lbl', 'Quale cantiere'), cantieri.length ? cantChips : h('p.op-note', 'Nessun cantiere aperto in Alma Space.')),
    h('div.op-fld', h('span.op-lbl', 'Chi ha fatto la foto'), autBox),
    gara,
    h('div.op-fld', h('label', { for: 'rc-testo' }, 'Due parole (se vuoi)'), h('div.op-with-mic', text, mic)),
    h('p.op-note', 'Esce subito in bacheca: la vedono tutti i colleghi. Le storie spariscono dopo 24 ore e non sono in gara.'),
    pub,
    diario));
}

// ── subito dopo «Pubblica» (ALM2-208, tavola 20 B): in gara sì o no; senza cantiere lo si sceglie con un tocco ──
const autoriConTu = ids => autoriTxt([...ids].sort((a, b) => (b === store.me.id) - (a === store.me.id))).replace(nomeBreve(store.me.id), 'tu');
function pubblicataPage(view, p, cantieri, d) {
  const foto = p.kind === 'post' && (p.media || []).length > 0;
  let esito = null;
  const altri = (p.autori || []).filter(u => u !== p.author_id);
  if (p.in_gara) {
    esito = h('div.op-card.fa-done-gara', h('span.op-ico.or', ic('trophy', 22)),
      h('span', h('strong', "È in gara per la Foto dell'anno"),
        h('small', `Cantiere ${p.cantiere_name || ''}.${altri.length ? ` Autori: ${autoriConTu([p.author_id, ...altri])}.` : ''}`)));
  } else if (foto && !p.cantiere_id && d?.fase !== 'chiuso') {
    const scegli = () => {
      let close = () => {};
      const pick = c => async () => {
        try { close(); pubblicataPage(view, await put(`/api/posts/${p.id}/cantiere`, { cantiere_id: c.id }), cantieri, d); }
        catch (err) { toast(err.message, 'err'); }
      };
      close = sheet(h('div.op-sheet',
        h('div.a3-sheet-head', h('h2', 'Quale cantiere'), h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))),
        cantieri.length
          ? h('div.op-chips', cantieri.map(c => h('button.op-chip', { type: 'button', on: { click: pick(c) } }, c.name)))
          : h('p.op-note', 'Non ci sono ancora cantieri aperti in Alma Space: arrivano da BOSS.')), { label: 'Quale cantiere' });
    };
    esito = [
      h('div.op-card.fa-done-no', h('p', d?.fase === 'presto' ? `Questa foto non è in gara: manca il cantiere. La gara parte il 1° gennaio ${d.anno}.` : 'Questa foto non è in gara: manca il cantiere.'),
        h('button.op-btn.dk', { type: 'button', on: { click: scegli } }, ic('map-pin', 20), 'Scegli il cantiere'))];
  } else if (foto && p.cantiere_id && d?.fase === 'presto') {
    esito = h('div.op-card.fa-done-no', h('p', `La Foto dell'anno parte il 1° gennaio ${d.anno}: le foto pubblicate da quel giorno sono in gara.`));
  }
  fill(view, h('div.a3-page.op-page.fa-page.fa-done',
    h('div.fa-done-head', h('span.fa-done-ok', ic('check', 36)), h('h1', 'Pubblicata in bacheca'), h('p', 'La vedono tutti i colleghi.')),
    esito,
    h('a.op-btn', { href: '#/bacheca' }, 'Torna alla bacheca')));
}

// ── la Bacheca degli operai (tavola 9) ────────────────────────────────────────────────────────────
// ALM2-208: «Foto dell'anno» = solo le foto in gara (tavola 20)
const FILTRI = [['', 'Tutto'], ['gara', "Foto dell'anno", 'trophy'], ['comunicazioni', "Dall'azienda"], ['cantieri', 'Dai cantieri'], ['forum', 'Domande'], ['mercatino', 'Mercatino solidale']];
export async function bachecaOperai(view, params) {
  // il Mercatino è il Mercatino solidale (Dante 20/12): #/solidale
  if (params?.get('f') === 'mercatino') { location.replace('#/solidale'); return; }
  const filtro = FILTRI.some(([k]) => k !== 'mercatino' && k === params?.get('f')) ? params.get('f') : '';
  const { postCard, openComposer } = await import('./feed.js');
  const done = () => { toast('Pubblicato in bacheca'); rerender(); };
  const scrivi = (opts = {}) => openComposer({ ...opts, onCreated: done });
  const { voiceButton } = await import('./app3.js');
  const mic = voiceButton({ label: '', onText: t => scrivi({ text: t }) });
  mic?.classList.add('op-mic');
  mic?.setAttribute('aria-label', 'Detta a voce');
  const list = h('div.fa-feed', loading());
  const more = h('button.op-btn', { type: 'button', hidden: true }, 'Altri post');
  let next = null;
  const load = async () => {
    const q = new URLSearchParams();
    if (filtro) q.set('filter', filtro);
    if (next) q.set('before', next);
    const r = await get(`/api/feed?${q}`);
    if (!next) list.replaceChildren();
    const posts = [...(r.pinned || []), ...(r.posts || [])];
    if (!posts.length && !next) {
      const d = filtro === 'gara' ? await fotoAnno() : null;
      list.append(h('p.op-note', filtro !== 'gara' ? 'Ancora niente qui.'
        : d?.fase === 'presto' ? `La Foto dell'anno parte il 1° gennaio ${d.anno}: da quel giorno qui trovi le foto in gara.`
          : d?.fase === 'chiuso' ? `I cuori sono chiusi. Dal 1° gennaio le foto nuove sono in gara per il ${d.anno + 1}.`
          : 'Ancora nessuna foto in gara: pubblicane una con il cantiere.'));
    }
    for (const p of posts) list.append(postCard(p, { onDelete: rerender }));
    next = r.next;
    more.hidden = !next;
  };
  more.addEventListener('click', () => load().catch(err => toast(err.message, 'err')));
  const tile = (ico, label, cls, fn) => h('button.fa-tile', { type: 'button', class: cls, on: { click: fn } }, h('span.op-ico', { class: cls }, ic(ico, 22)), h('strong', label));
  fill(view, h('div.a3-page.op-page.fa-page',
    h('header.a3-head', head('DI TUTTI NOI', 'La ', h('strong', 'bacheca')), h('div.a3-head-r', h('a.a3-me', { href: '#/io', 'aria-label': 'Io' }, avatar(store.me, 44)))),
    h('div.op-card.fa-compose',
      h('div.fa-compose-row', avatar(store.me, 40),
        h('button.fa-compose-in', { type: 'button', on: { click: () => scrivi() } }, 'Scrivi qualcosa ai colleghi…'), mic),
      h('div.fa-tiles',
        tile('camera', 'Foto', 'or', () => { location.hash = '#/racconta'; }),
        tile('message', 'Domanda', 'bl', () => scrivi({ kind: 'forum' })),
        tile('gift', 'Vendo o regalo', 'gr', () => { location.hash = '#/solidale?nuovo=1'; })),
      h('p.op-note', 'Esce subito: la vedono tutti i colleghi, operai e ufficio.')),
    h('div.op-chips.fa-filters', FILTRI.map(([k, l, ico]) => h('a.op-chip', { href: k === 'mercatino' ? '#/solidale' : k ? `#/bacheca?f=${k}` : '#/bacheca', class: k === filtro ? 'on' : '', 'aria-current': k === filtro ? 'true' : null }, ico ? ic(ico, 16) : null, l))),
    list, more));
  await load().catch(err => fill(list, h('p.op-note', err.message)));
}

// ── vista dell'ufficio sul computer (tavola 12) ───────────────────────────────────────────────────
function ufficioPage(view, d) {
  const euro = n => (n == null ? '–' : `${n.toLocaleString('it-IT', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`);
  const step = (k, v, on) => h('div.fa-cal-step', { class: on ? 'on' : '' }, h('span.fa-cal-dot'), h('strong', k), h('small', v));
  const kpi = (k, n, s) => h('div.card.fa-kpi', h('span.fa-kpi-k', k), h('strong', String(n)), h('small', s));
  const anno = d.anno;
  const escludi = p => async () => {
    const motivi = ['Lavoro non in sicurezza', 'Persone che non vogliono comparire', "Non c'entra col cantiere"];
    let scelto = motivi[0];
    const altro = h('input.input', { placeholder: 'Altro motivo (facoltativo)', maxLength: 300 });
    const radios = h('div.fa-motivi', motivi.map((m, i) => h('label', h('input', { type: 'radio', name: 'fa-motivo', checked: i === 0, on: { change: () => { scelto = m; } } }), m)));
    const m = modal({ title: `Escludi «${p.titolo}»`, body: h('div.fa-modal', h('p', 'La foto resta in bacheca ma non conta più. Agli autori arriva un avviso con il motivo.'), radios, altro),
      actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
        h('button.btn.btn-danger', { type: 'button', on: { click: async () => {
          try { await post(`/api/foto-anno/${p.id}/escludi`, { motivo: altro.value.trim() || scelto }); m.close(); toast('Foto esclusa'); fotoAnnoPage(view); } catch (err) { toast(err.message, 'err'); }
        } } }, 'Escludi')] });
  };
  const riammetti = p => async () => { try { await del(`/api/foto-anno/${p.id}/escludi`); toast('Foto riammessa'); fotoAnnoPage(view); } catch (err) { toast(err.message, 'err'); } };
  const row = p => h('tr', { class: p.esclusa ? 'out' : '' },
    h('td.num', p.esclusa ? '–' : String(p.posizione)),
    h('td', h('a.fa-cell', { href: `#/p/${p.id}` }, thumb(p.media_id), h('span', h('strong', p.titolo), h('small', p.esclusa ? `Esclusa: ${p.esclusa.motivo}` : p.cantiere)))),
    h('td', autoriTxt(p.autori)),
    h('td.num', String(p.cuori)),
    d.puo_premi ? h('td.num', p.esclusa ? '–' : euro(p.a_testa)) : null,
    d.puo_escludere ? h('td.act', h('button.btn.btn-sm', { type: 'button', on: { click: p.esclusa ? riammetti(p) : escludi(p) } }, p.esclusa ? 'Riammetti' : 'Escludi')) : null);
  const rules = [['Chi partecipa.', 'Tutti, operai e impiegati: pubblicano foto e mettono cuori.'],
    ['Cosa è in gara.', 'I post in bacheca con una foto e un cantiere, pubblicati dal 1/1 al 15/12. Le storie (24 ore) no.'],
    ['Autori.', 'Chi pubblica, più i colleghi che indica. Chi pubblica può correggerli fino al 15/12.'],
    ['Cuori.', 'Uno a testa per foto, da tutti i colleghi. Gli autori non votano la propria foto.'],
    ['Vince', `la foto con più cuori alle 23:59 del 15/12. I ${d.premio} € si dividono in parti uguali tra gli autori. In caso di parità si dividono tra le foto pari, poi tra i loro autori.`],
    ['Medaglia del cantiere.', 'Alla chiusura della commessa in BOSS, la foto con più cuori di quel cantiere. Solo riconoscimento.'],
    ['Esclusioni.', "HQSE o HR possono escludere una foto (sicurezza, privacy, fuori tema). L'autore riceve un avviso con il motivo."]];
  const aperti = d.fase === 'presto' ? `Si parte il 1° gennaio ${anno} · tra ${d.giorni} giorni` : d.fase === 'aperto' ? `Cuori aperti · chiudono tra ${d.giorni} giorni` : 'Cuori chiusi · classifica finale';
  fill(view, h('div.page.fa-office',
    h('div.fa-office-head',
      h('div', h('span.eyebrow', 'ALMA SPACE · CONCORSO'), h('h1', 'La foto ', h('strong', `dell'anno ${anno}`)),
        h('p.muted', `${d.premio} € alla foto di cantiere con più cuori. Medaglia alla foto più votata di ogni cantiere chiuso.`)),
      h('div.fa-office-btns',
        h('button.btn', { type: 'button', on: { click: () => openInfo(d) } }, ic('book-open', 16), 'Regolamento'),
        d.puo_premi ? h('a.btn.btn-primary', { href: `/api/foto-anno/edenred.csv?anno=${anno}`, download: '' }, ic('download', 16), 'Esporta per Edenred') : null)),
    h('div.card.fa-cal',
      h('div.op-row', h('span.fa-kpi-k', 'CALENDARIO'), h('span.pill', aperti)),
      h('div.fa-cal-steps',
        step('1 gennaio', 'si apre: valgono le foto pubblicate da qui', d.fase !== 'presto'),
        step('15 dicembre, 23:59', 'cuori bloccati, classifica finale', d.fase === 'chiuso'),
        step('23 dicembre', 'premiazione alla festa di Natale'),
        step('Edenred', "l'HR carica le quote agli autori"))),
    h('div.fa-kpis',
      kpi('FOTO IN GARA', d.numeri.foto, 'post con foto e cantiere'),
      kpi('CUORI DATI', d.numeri.cuori, 'uno a testa per foto'),
      kpi('AUTORI', d.numeri.autori, 'persone con almeno una foto'),
      kpi('MEDAGLIE', d.numeri.medaglie, 'cantieri chiusi in BOSS')),
    h('div.card.fa-tablecard',
      h('h2', "Classifica foto dell'anno"),
      d.foto.length || d.escluse.length ? h('table.fa-table',
        h('thead', h('tr', h('th.num', '#'), h('th', 'Foto'), h('th', 'Autori'), h('th.num', 'Cuori'), d.puo_premi ? h('th.num', 'A testa') : null, d.puo_escludere ? h('th') : null)),
        h('tbody', d.foto.map(row), d.escluse.map(row)))
        : h('p.muted', d.fase === 'presto' ? `La classifica parte il 1° gennaio ${anno}.` : 'Ancora nessuna foto in gara.'),
      d.puo_premi ? h('p.muted.small', `«A testa» = ${d.premio} € diviso tra le foto prime a pari merito, poi per il numero di autori.${d.fase === 'chiuso' ? '' : ' Classifica provvisoria.'}`) : null),
    h('div.card.fa-tablecard',
      h('h2', 'Medaglie dei cantieri'),
      d.medaglie.length ? h('table.fa-table',
        h('thead', h('tr', h('th', 'Cantiere'), h('th', 'Stato in BOSS'), h('th', 'Foto con più cuori'), h('th.num', 'Cuori'))),
        h('tbody', d.medaglie.map(m => h('tr',
          h('td', h('strong', m.cantiere)),
          h('td', h('span.pill', { class: m.medaglia ? 'ok' : '' }, m.chiuso ? (m.medaglia ? 'Chiuso · medaglia' : 'Chiuso') : 'In corso')),
          h('td', m.foto.map(f => `${f.titolo} · ${autoriTxt(f.autori)}`).join(' / '), m.chiuso ? null : h('small.muted', ' · in testa')),
          h('td.num', String(m.cuori))))))
        : h('p.muted', 'Ancora nessun cantiere con foto in gara.'),
      h('p.muted.small', 'La medaglia scatta da sola quando la commessa si chiude in BOSS.')),
    h('div.card.fa-rules', h('h2', 'Le regole, in chiaro'), h('dl', rules.map(([k, v]) => h('div', h('dt', k), h('dd', v)))))));
}

// ── primo accesso: termini e privacy, per tutti (tavole 14, 15, 17) ───────────────────────────────
const INFORMATIVA = [
  ['1. Chi tratta i tuoi dati', "Il titolare è ALMA – C.I.S. S.r.l. a socio unico (Almacis), sede legale in Via G. Carducci 83, 65122 Pescara, sede operativa al Dama Business Centre, Via Padre U. Frasca, Chieti Scalo. P. IVA 01181370683, PEC almacis@pec.it. Per qualsiasi domanda puoi scrivere all'azienda o al Responsabile della protezione dei dati (DPO) nominato da Almacis, agli stessi recapiti."],
  ['2. Quali dati usiamo', "Nome, cognome, email aziendale, ruolo e reparto (da Microsoft e dall'organigramma), la foto del profilo, quello che pubblichi (post, storie, commenti, cuori) e le foto in cui compari."],
  ['3. Perché li usiamo', "Per farti usare l'app e comunicare con i colleghi, per la bacheca e le comunicazioni aziendali, per il concorso «Foto dell'anno», per la sicurezza dell'app. La base è il rapporto di lavoro e l'interesse legittimo dell'azienda a comunicare con i suoi dipendenti."],
  ['4. Foto e immagine', "Le foto in cui compari possono essere pubblicate in Alma Space, visibili solo ai colleghi. Con la spunta al primo accesso accetti anche che possano uscire sui canali di Almacis (sito, LinkedIn, Instagram, Facebook). Puoi ritirare questo consenso quando vuoi scrivendo ad almacis@pec.it o all'HR: da quel momento le foto nuove con te non escono più fuori dall'azienda e, se lo chiedi, togliamo quelle già pubblicate dove possibile."],
  ['5. Chi li vede', "I colleghi che usano Alma Space; HR, HQSE e gli amministratori dell'app per gestirla; i fornitori tecnici che la fanno funzionare (Microsoft per l'accesso e la posta, Railway per il server), nominati responsabili del trattamento. Con i social, le foto diventano pubbliche."],
  ['6. Per quanto tempo', "Finché lavori in Almacis. Dopo l'uscita il profilo viene chiuso; post e foto restano per il tempo indicato dall'HR, poi vengono cancellati o resi anonimi. Le storie spariscono dopo 24 ore."],
  ['7. I tuoi diritti', 'Puoi chiedere di vedere, correggere o cancellare i tuoi dati, limitarne l\'uso, opporti, riceverne una copia e ritirare il consenso, scrivendo ad almacis@pec.it o al DPO. Puoi anche fare reclamo al Garante per la protezione dei dati personali (garanteprivacy.it).'],
  ['8. Termini d\'uso', "Alma Space è l'app interna di Almacis: si usa per lavoro e con rispetto per i colleghi. Non pubblicare dati riservati dei clienti, foto di persone che non vogliono comparire o lavoro non in sicurezza. HR, HQSE e gli amministratori possono togliere i contenuti che non rispettano queste regole."],
];

// l'informativa si chiude con la X in alto o con «Ho letto, torna indietro» sempre in basso
export function openInformativa({ onRead } = {}) {
  let closed = false;
  const root = document.getElementById('overlay-root') || document.body;
  const finish = () => { if (closed) return; closed = true; wrap.remove(); document.removeEventListener('keydown', onKey); onRead?.(); };
  const onKey = e => { if (e.key === 'Escape') finish(); };
  const wrap = h('div.cs-doc-wrap', { on: { click: e => { if (e.target === wrap) finish(); } } },
    h('div.cs-doc', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Informativa privacy' },
      h('div.cs-doc-head', h('strong', 'Informativa privacy'),
        h('button.cs-x', { type: 'button', 'aria-label': 'Chiudi e torna', on: { click: finish } }, ic('x', 22))),
      h('div.cs-doc-body',
        h('p', "Questa informativa spiega come Almacis usa i tuoi dati quando usi Alma Space, l'app interna dell'azienda (art. 13 del Regolamento UE 2016/679, «GDPR»)."),
        INFORMATIVA.map(([t, x]) => [h('h3', t), h('p', x)]),
        h('small', 'Versione 1 · 18 dicembre 2026')),
      h('div.cs-doc-foot', h('button.cs-btn.dark', { type: 'button', on: { click: finish } }, ic('chevron-left', 20), 'Ho letto, torna indietro'))));
  document.addEventListener('keydown', onKey);
  root.append(wrap);
  wrap.querySelector('.cs-x').focus();
}

// schermata a tutto schermo prima di entrare: si risolve quando la persona ha messo la spunta e premuto «Entra»
// prova = true: solo per rivederla (Io › «Rivedi il primo accesso»): «Entra» chiude senza salvare nulla
export function consensoGate({ prova = false } = {}) {
  return new Promise(resolve => {
    let letta = false;
    // la spunta non è «disabled»: un campo disabilitato non riceve il tocco, invece toccarla prima di aver letto apre l'informativa
    const tick = h('input.cs-locked', { type: 'checkbox', id: 'cs-tick', 'aria-disabled': 'true' });
    const hint = h('button.cs-hint', { type: 'button' }, ic('lock', 14), "Apri prima l'informativa: poi potrai spuntare.");
    const entra = h('button.cs-btn', { type: 'button', disabled: true }, 'Entra');
    const foot = h('span.cs-foot', "Apri l'informativa, chiudila, metti la spunta: «Entra» si accende.");
    const apri = e => { e.preventDefault(); openInformativa({ onRead: () => {
      letta = true; tick.classList.remove('cs-locked'); tick.removeAttribute('aria-disabled'); hint.hidden = true; foot.textContent = '«Entra» si accende quando metti la spunta.'; tick.focus();
    } }); };
    hint.addEventListener('click', apri);
    tick.addEventListener('click', e => { if (!letta) apri(e); }); // anche dal testo della spunta (il label passa il tocco alla casella)
    tick.addEventListener('change', () => { entra.disabled = !(letta && tick.checked); entra.classList.toggle('dark', !entra.disabled); });
    entra.addEventListener('click', async () => {
      entra.disabled = true;
      try { if (!prova) await post('/api/consenso', { accetto: true }); gate.remove(); resolve(); } catch (err) { toast(err.message, 'err'); entra.disabled = false; }
    });
    const riga = (ico, k, v) => h('div.cs-row', h('span.cs-row-ico', ic(ico, 20)), h('span', h('strong', k), v));
    const gate = h('div.cs-gate', h('div.cs-box',
      h('div.cs-top', h('span.cs-eyebrow', 'PRIMO ACCESSO'), h('h1', 'Benvenuto in ', h('strong', 'Alma Space')),
        h('p', "L'app di tutti noi di Almacis, dal cantiere all'ufficio.")),
      h('div.cs-card', riga('layout-dashboard', 'La bacheca', ': notizie dall\'azienda e dai colleghi'), riga('hard-hat', 'I cantieri', ': foto e storie della squadra'), riga('calendar', 'HR Point', ' e tutto quello che ti serve')),
      h('div.cs-bottom',
        h('label.cs-check', { for: 'cs-tick' }, tick, h('span', 'Ho letto e accetto i ', h('a', { href: '#', on: { click: apri } }, "termini d'uso"), " e l'",
          h('a.strong', { href: '#', on: { click: apri } }, 'informativa privacy'), ", compreso l'uso della mia immagine nelle foto pubblicate in Alma Space e sui canali social di Almacis.")),
        hint, entra, foot)));
    document.body.append(gate);
  });
}

// ── amministratori: vedere l'app come un operaio (tavola 16) ──────────────────────────────────────
const vistaSalvata = () => { try { return localStorage.getItem(VISTA); } catch { return null; } };
export function setVista(v) {
  try { localStorage.setItem(VISTA, v); } catch { /* niente */ }
  import('./app2.js').then(m => m.drawBar()).then(() => { vistaStrip(); rerender(); });
}
export function vistaCard() {
  if (!store.me?.is_admin) return null;
  const now = vistaSalvata() === 'operai' ? 'operai' : 'ufficio';
  const opt = (k, l) => h('button', { type: 'button', role: 'radio', class: now === k ? 'on' : '', 'aria-checked': String(now === k), on: { click: () => setVista(k) } }, l);
  return h('div.a2-card.fa-vista',
    h('div.op-row', h('span.op-k.or', 'SOLO PER GLI ADMIN'), h('small.a2-muted', 'non lo vede nessun altro')),
    h('strong', "Vedi l'app come"),
    h('div.fa-seg', { role: 'radiogroup', 'aria-label': "Vedi l'app come" }, opt('ufficio', 'Ufficio'), opt('operai', 'Operaio')),
    h('small.a2-muted', 'Vedi menu, pagine e home esattamente come un operaio. I tuoi permessi da admin restano: cambia solo quello che vedi.'),
    // solo Dante (18/12): rivedere la schermata del primo accesso senza toccare il consenso già dato
    store.me.email?.toLowerCase() === DANTE ? [
      h('button.btn.fa-rivedi', { type: 'button', on: { click: () => consensoGate({ prova: true }) } }, ic('rotate-ccw', 18), h('span.grow', 'Rivedi il primo accesso'), h('span.fa-tag', 'solo Dante')),
      h('small.a2-muted', "Riapre la schermata con spunta e informativa. Il consenso che hai già dato resta com'è.")] : null);
}
// la striscia in cima a ogni pagina finché un amministratore guarda l'app come un operaio
export function vistaStrip() {
  const on = Boolean(store.me?.is_admin) && vistaSalvata() === 'operai';
  let el = document.getElementById('vista-strip');
  document.body.classList.toggle('vista-strip-on', on);
  if (!on) { el?.remove(); return; }
  if (el) return;
  el = h('div#vista-strip', { role: 'status' }, ic('monitor', 16), h('span', "Stai vedendo l'app come un ", h('strong', 'operaio')),
    h('button', { type: 'button', on: { click: () => setVista('ufficio') } }, 'Torna ufficio'));
  document.body.prepend(el);
}
export const nomeAutori = autoriTxt;
export { firstName };
