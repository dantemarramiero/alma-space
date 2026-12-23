// ALM2-160 Bacheca operai sul telefono (canvas HcDs5yDWRUeQrefcZZ3tUQ, approvato da Dante il 12/12/2026).
// Una pagina sola che si scorre, tasti grandi, una cosa per riquadro; ogni riquadro apre il dettaglio.
// Dall'alto: storie, «Racconta il cantiere», comunicazione dall'azienda, «Apri BOSS», HR Point · Idee · Mercatino ·
// Porta un amico, «Il nostro anno in breve». Niente Alma AI, biglietto da visita, CRM, compiti.
// Chi la vede: store.me.operai (organigramma + correzione degli amministratori); gli amministratori la provano
// con #/benvenuto?vista=operai (e tornano con ?vista=ufficio).
import { h, fill, avatar, loading, toast, toISODate, timeAgo, isMobile } from './ui.js';
import { get, post } from './api.js';
import { store, firstName } from './store.js';
import { icon } from './icons.js';
import { storiesBar, loadStories, addStory } from './stories.js';
import { siteStories } from './cantieri.js';
import { progressAt } from './welcome.js';
import { sheet } from './app2.js';

const ic = (name, size = 22) => icon(name, { size });
const BOSS_URL = 'https://app.bossai.build';
const VISTA = 'alma.vista';
const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

// la versione operai: per chi lo è, o per un amministratore che la sta provando
export function vistaOperai(params) {
  if (store.me?.via_pin) return true; // ALM2-221: chi è entrato col PIN vede solo la versione operai
  const asked = params?.get?.('vista');
  if (store.me?.is_admin && (asked === 'operai' || asked === 'ufficio')) {
    try { localStorage.setItem(VISTA, asked); } catch { /* niente */ }
  }
  let saved = null;
  try { saved = localStorage.getItem(VISTA); } catch { /* niente */ }
  if (store.me?.is_admin && saved) return saved === 'operai';
  return Boolean(store.me?.operai);
}
// ALM2-227: dentro una sfida «‹» torna a Sfide per gli operai sul telefono, in Alma Space per tutti gli altri
export const versoSfide = () => (isMobile() && vistaOperai() ? ['#/sfide', 'Sfide'] : ['#/benvenuto', 'Alma Space']);

const back = (href = '#/benvenuto', label = 'Alma Space') => h('a.a3-back', { href }, ic('chevron-left', 22), label);
const head = (eyebrow, ...title) => h('div.op-title', h('span.op-eyebrow', eyebrow), h('h1.a3-hello', ...title));
const isNew = iso => iso && Date.now() - new Date(iso).getTime() < 7 * 86400000;

// ── «Racconta il cantiere»: foto del cantiere, storia di 24 ore o post in bacheca (escono subito, decisione del 12/12) ──
export function openRacconta() {
  const big = (label, sub, ico, cls, run) => h('button.op-choice', { type: 'button', class: cls, on: { click: () => { close(); run(); } } },
    h('span.op-choice-ico', ic(ico, 26)), h('span.op-choice-t', h('strong', label), h('small', sub)), ic('chevron-right', 20));
  const close = sheet(h('div.op-sheet',
    h('div.a3-sheet-head', h('h2', 'Racconta il cantiere'), h('button.a3-round', { type: 'button', 'aria-label': 'Chiudi', on: { click: () => close() } }, ic('x', 20))),
    big('Foto dal cantiere', 'Va nella storia e nel diario del cantiere', 'camera', 'dark', () => { location.hash = '#/cantieri/foto'; }),
    big('Storia di 24 ore', 'La vedono i colleghi per un giorno', 'plus', 'or', () => addStory(() => rerender())),
    big('Post in bacheca', 'Foto e due parole, resta in Alma Space', 'image', 'bl', async () => {
      const { openComposer } = await import('./feed.js');
      openComposer({ photos: true, onCreated: () => { toast('Pubblicato in bacheca'); rerender(); } });
    }),
    h('p.op-note', 'Esce subito: la vedono tutti i colleghi.')), { label: 'Racconta il cantiere' });
}

// ── la home ──
export async function operaiHome(view) {
  fill(view, loading());
  const year = new Date().getFullYear();
  const [ag, wl, hk, home] = await Promise.all([
    get('/api/agora/home', { quiet: true }).catch(() => null),
    get('/api/welcome', { quiet: true }).catch(() => null),
    get(`/api/strategy?year=${year}`, { quiet: true }).catch(() => null),
    get('/api/welcome/home', { quiet: true }).catch(() => null),
  ]);
  const date = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();

  const top = h('header.a3-head',
    h('div.a3-head-t', h('span.op-eyebrow', date), h('h1.a3-hello', 'Ciao, ', h('strong', firstName(store.me)), '!')),
    h('div.a3-head-r', h('a.a3-me', { href: '#/io', 'aria-label': 'Io: profilo e impostazioni' }, avatar(store.me, 44))));

  const stories = storiesBar({});
  loadStories().then(() => { stories.refresh(); siteStories(stories.el); }).catch(() => {});

  const racconta = h('a.op-racconta', { href: '#/racconta' }, // ALM2-202: la pagina con cantiere e autori (tavola 2)
    h('span.op-racconta-ico', ic('camera', 24)),
    h('span.op-racconta-t', h('strong', 'Racconta il cantiere'), h('small', 'Una foto, una storia o un post')));

  // dall'azienda: l'ultima comunicazione (o post in evidenza)
  const com = (ag?.azienda || [])[0];
  const fresh = (ag?.azienda || []).filter(p => isNew(p.created_at)).length;
  const comCard = h('a.op-card.op-com', { href: '#/bacheca?f=comunicazioni' }, // ALM2-209: la bacheca degli operai, non l'Agorà dell'ufficio
    h('span.op-com-bar'),
    h('span.op-com-in',
      h('span.op-row', h('span.op-k.or', "DALL'AZIENDA"), fresh ? h('span.op-tag.or', fresh === 1 ? '1 nuova' : `${fresh} nuove`) : null),
      com ? h('strong.op-com-t', com.title || String(com.body || '').split('\n')[0].slice(0, 120)) : h('strong.op-com-t', 'Nessuna comunicazione per ora'),
      com && com.title && com.body ? h('span.op-com-s', String(com.body).slice(0, 140)) : com ? h('span.op-com-s', timeAgo(com.created_at)) : null,
      h('span.op-more', 'Tutte le comunicazioni ›')));

  // BOSS: la scorciatoia degli amministratori se c'è, altrimenti l'indirizzo di BOSS
  const bossUrl = (wl?.shortcuts || []).find(s => /boss/i.test(`${s.label} ${s.url}`) && !/presenze|cantiere/i.test(s.label))?.url || BOSS_URL;
  const boss = h('a.op-card.op-boss', { href: bossUrl, target: '_blank', rel: 'noopener' },
    h('span.op-boss-ico', ic('briefcase', 26)),
    h('span.op-tile-t', h('strong', 'Apri BOSS'), h('small', 'Rapportino, ore e presenze')),
    ic('external', 22));

  const tile = (href, cls, ico, title, sub, badge) => h('a.op-card.op-tile', { href },
    h('span.op-ico', { class: cls }, ic(ico, 22)),
    h('span.op-tile-t', h('strong', title), h('small', sub)),
    badge ? h('span.op-tag.op-tile-badge', { class: cls }, badge) : null);
  const grid = h('div.op-grid',
    tile('#/hr-point', 'bl', 'calendar', 'HR Point', 'Prendi un appuntamento'),
    tile('#/cantieri', 'gy', 'hard-hat', 'Cantieri', 'Foto e diario'), // ALM2-209: le Idee stanno in Sfide, nella barra in basso
    tile('#/solidale', 'gr', 'gift', 'Mercatino solidale', 'Compra, vendi, regala'),
    tile('#/porta-amico', 'or', 'handshake', 'Porta un amico', 'Segnala chi lavora bene'));

  // ALM2-227 (Dante 23/12): Foto dell'anno e Occhi aperti stanno in «Sfide», non più qui
  // ALM2-205 (Dante 20/12): sul telefono niente «Come stai oggi?» con le faccine, anche nella vista operai
  fill(view, h('div.a3-page.op-page', top, stories.el, racconta, comCard, boss, grid, annoCard(hk, home)));
}

// numeri dell'anno dagli A3 dell'Hoshin Kanri (gli stessi della Home del computer)
function anno(hk) {
  const today = toISODate(new Date());
  const st = (hk?.projects || []).map(p => ({ p, ...progressAt(p, today) }));
  const okN = st.filter(x => x.ok).length;
  const avg = st.length ? Math.round(st.reduce((s, x) => s + x.act, 0) / st.length) : 0;
  const kpiPillar = new Map((hk?.kpis || []).map(k => [k.id, k.pillar_id]));
  const pillars = (hk?.pillars || []).map(pl => {
    const mine = st.filter(x => (x.p.kpi_ids || []).some(id => kpiPillar.get(id) === pl.id));
    return { name: pl.name, color: pl.color || '#FF8A26', pct: mine.length ? Math.round(mine.reduce((s, x) => s + x.act, 0) / mine.length) : null };
  });
  return { year: hk?.year || new Date().getFullYear(), n: st.length, okN, avg, pillars };
}

function annoCard(hk, home) {
  const a = anno(hk);
  const rv = home?.review;
  const num = (big, small, cls = '') => h('span.op-num', h('strong', { class: cls }, ...big), h('small', small));
  return h('a.op-card.op-anno', { href: '#/il-nostro-anno' },
    h('span.op-row', h('span.op-k', `IL NOSTRO ${a.year} IN BREVE`), h('span.op-more', 'Vedi ›')),
    a.n ? h('span.op-nums',
      num([`${a.avg}%`], 'obiettivi avanzati', 'ok'),
      num([`${a.okN}`, h('em', ` su ${a.n}`)], 'A3 in linea'),
      rv?.deadline ? num([String(rv.deadline).slice(8, 10) + '/' + String(rv.deadline).slice(5, 7)], `revisione Q${rv.quarter}`) : null)
      : h('span.op-com-s', "I numeri dell'anno arrivano quando la direzione carica gli A3."));
}

export async function annoPage(view) {
  fill(view, loading());
  const year = new Date().getFullYear();
  const [hk, home] = await Promise.all([
    get(`/api/strategy?year=${year}`, { quiet: true }).catch(() => null),
    get('/api/welcome/home', { quiet: true }).catch(() => null),
  ]);
  const a = anno(hk);
  const rv = home?.review;
  const num = (big, small, cls = '') => h('span.op-num.big', h('strong', { class: cls }, ...big), h('small', small));
  fill(view, h('div.a3-page.op-page',
    back(),
    head(`HOSHIN KANRI ${a.year}`, 'Il nostro ', h('strong', String(a.year))),
    hk?.true_north ? h('p.op-tn', `“${hk.true_north}”`) : null,
    h('div.op-card.op-nums2',
      num([`${a.avg}%`], 'obiettivi avanzati', 'ok'),
      num([`${a.okN}`, h('em', ` su ${a.n}`)], 'A3 in linea')),
    a.pillars.length ? h('div.op-card.op-pillars',
      h('span.op-k', 'I PILASTRI'),
      a.pillars.map(p => h('div.op-pillar',
        h('span.op-row', h('span.op-pillar-n', p.name), h('span.op-pillar-v', p.pct === null ? '—' : `${p.pct}%`)),
        h('span.op-track', h('span.op-fill', { style: { width: `${Math.max(0, Math.min(100, p.pct || 0))}%`, background: p.color } }))))) : null,
    rv?.deadline ? h('p.op-note', `Prossimo aggiornamento: ${new Date(`${String(rv.deadline).slice(0, 10)}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}`) : null));
}

// ── «Porta un amico»: arriva all'HR per email (decisione di Dante del 12/12) ──
const MESTIERI = ['Operaio', 'Elettricista', 'Autista', 'Capo cantiere', 'Altro'];
const fileToBase64 = file => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(new Error('Non riesco a leggere il file'));
  r.readAsDataURL(file);
});

export async function portaAmicoPage(view) {
  fill(view, loading());
  const info = await get('/api/agora/porta-amico', { quiet: true }).catch(() => ({ configured: true }));
  const st = { mestiere: 'Operaio', cv: null, busy: false };
  const field = (id, label, input) => h('div.op-fld', h('label', { for: id }, label), input);
  const inp = (id, attrs = {}) => h('input.op-inp', { id, autocomplete: 'off', ...attrs });
  const nome = inp('pa-nome', { autocomplete: 'off', autocapitalize: 'words' });
  const cognome = inp('pa-cognome', { autocapitalize: 'words' });
  const email = inp('pa-email', { type: 'email', inputmode: 'email', placeholder: 'nome@esempio.it' });
  const tel = inp('pa-tel', { type: 'tel', inputmode: 'tel' });
  const desc = h('textarea.op-inp.op-area', { id: 'pa-desc', rows: 3, placeholder: 'Carpentiere, 10 anni di esperienza' });
  const chips = h('div.op-chips', { id: 'pa-mest' });
  const drawChips = () => fill(chips, MESTIERI.map(m => h('button.op-chip', { type: 'button', class: m === st.mestiere ? 'on' : '', 'aria-pressed': String(m === st.mestiere),
    on: { click: () => { st.mestiere = m; drawChips(); } } }, m)));
  drawChips();
  const { voiceButton } = await import('./app3.js');
  const mic = voiceButton({ label: '', onText: t => { desc.value = desc.value ? `${desc.value} ${t}` : t; } });
  mic?.classList.add('op-mic');
  mic?.setAttribute('aria-label', 'Detta a voce');

  const cvName = h('span.op-cv-name');
  const pick = (accept, capture) => {
    const f = h('input', { type: 'file', accept, ...(capture ? { capture: 'environment' } : {}), hidden: true, on: { change: () => {
      const file = f.files?.[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) { toast('Il CV è troppo grande (massimo 8 MB)', 'err'); return; }
      st.cv = file;
      cvName.textContent = `Allegato: ${file.name}`;
      f.remove();
    } } });
    document.body.append(f);
    f.click();
  };
  const permesso = h('input', { type: 'checkbox', id: 'pa-ok' });
  const send = h('button.op-btn.ac', { type: 'button' }, "Invia all'HR");
  send.addEventListener('click', async () => {
    if (st.busy) return;
    if (!nome.value.trim() || !cognome.value.trim()) { toast('Scrivi nome e cognome', 'err'); return; }
    if (!email.value.trim()) { toast("Scrivi l'email", 'err'); return; }
    if (!desc.value.trim() && !st.cv) { toast('Scrivi cosa sa fare oppure allega il CV', 'err'); return; }
    if (!permesso.checked) { toast('Prima chiedi il permesso alla persona', 'err'); return; }
    st.busy = true; send.disabled = true; send.textContent = 'Invio…';
    try {
      const cv = st.cv ? { name: st.cv.name, type: st.cv.type || 'application/octet-stream', data: await fileToBase64(st.cv) } : null;
      const r = await post('/api/agora/porta-amico', { nome: nome.value, cognome: cognome.value, email: email.value, telefono: tel.value,
        mestiere: st.mestiere, descrizione: desc.value, permesso: true, cv });
      fill(view, h('div.a3-page.op-page',
        back(),
        h('div.op-card.op-done',
          h('span.op-done-ico', ic('check', 30)),
          h('strong', 'Grazie!'),
          h('span', r.emailed ? `L'ufficio personale ha ricevuto i dati di ${nome.value.trim()}. Se entra in Almacis te lo diciamo.`
            : `Abbiamo salvato i dati di ${nome.value.trim()}, ma l'email all'ufficio personale non è partita: diglielo tu a voce.`)),
        h('a.op-btn', { href: '#/benvenuto' }, 'Torna in Alma Space')));
    } catch (err) {
      toast(err.message || 'Non sono riuscito a inviare', 'err');
      st.busy = false; send.disabled = false; send.textContent = "Invia all'HR";
    }
  });

  fill(view, h('div.a3-page.op-page.op-form',
    back(),
    head('PORTA UN AMICO', 'Conosci chi ', h('strong', 'lavora bene'), '?'),
    h('p.op-lead', "Mandaci i suoi dati: arrivano per email all'ufficio personale, che lo chiama. Se entra in Almacis te lo diciamo."),
    info.configured === false ? h('p.op-note', "Manca l'indirizzo dell'ufficio personale: la segnalazione resta salvata in Alma Space.") : null,
    h('div.op-two', field('pa-nome', 'Nome', nome), field('pa-cognome', 'Cognome', cognome)),
    field('pa-email', 'Email', email),
    field('pa-tel', 'Telefono (se lo hai)', tel),
    field('pa-mest', 'Che lavoro fa', chips),
    field('pa-desc', 'Cosa sa fare', h('div.op-with-mic', desc, mic)),
    h('div.op-fld', h('span.op-lbl', 'Curriculum'),
      h('div.op-two',
        h('button.op-btn', { type: 'button', on: { click: () => pick('image/*', true) } }, ic('camera', 20), 'Foto del CV'),
        h('button.op-btn', { type: 'button', on: { click: () => pick('application/pdf,image/*,.doc,.docx') } }, ic('file-text', 20), 'File')),
      cvName),
    h('label.op-check', { for: 'pa-ok' }, permesso, h('span', 'Gli ho chiesto il permesso di darvi i suoi dati')),
    send));
}

// ── barra in basso degli operai: Alma Space · Sfide · + · Bacheca · Io (ALM2-227: Sfide al posto di Idee, 23/12) ──
export function drawBarOperai() {
  const bar = document.getElementById('m-tabs');
  if (!bar || bar.dataset.v3 === 'operai') return;
  delete bar.dataset.v3;
  bar.dataset.v3 = 'operai';
  bar.setAttribute('aria-label', 'Alma Space');
  const tab = (href, key, ico, label) => h('a.m-tab', { href, 'data-place': key, on: { click: e => {
    if (location.hash === href) { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); rerender(); }
  } } }, h('span.m-tab-ico', icon(ico, { size: 23 })), h('span', label));
  bar.style.setProperty('--n', '5');
  bar.replaceChildren(
    tab('#/benvenuto', 'agora', 'users', 'Alma Space'),
    tab('#/sfide', 'sfide', 'trophy', 'Sfide'), // ALM2-227: Foto dell'anno, Occhi aperti e Laboratorio delle idee
    h('a.m-tab.m-plus2', { href: '#/racconta', 'aria-label': 'Racconta il cantiere' }, h('span', icon('plus', { size: 26 }))),
    tab('#/bacheca', 'bacheca', 'layout-dashboard', 'Bacheca'),
    tab('#/io', 'io', 'user', 'Io'));
}
