// Alma Agorà v2: la Home sul computer (ALM2-123, canvas approvato da Dante il 01/12/2026).
// A sinistra Almacis: link rapidi in una riga, True North grafite con Vision · Mission · Valori, storie, la Bacheca
// divisa in «Dall'azienda» e «Dai colleghi», Forum e Documenti aziendali. A destra la mia giornata: il calendario dei
// prossimi giorni lavorativi con gli eventi aziendali, i miei ticket (Fatto / Rimanda) e il sondaggio quando è aperto.
import { h, fill, avatar, timeAgo, loading, modal, toast, toISODate, addDays } from './ui.js';
import { get, put, post, patch, del } from './api.js';
// ALM2-129 → archivio SharePoint: la pagina dell'hub Almacis mostra a ognuno i soli siti di BU e reparto a cui ha accesso
const SHAREPOINT_ARCHIVIO = 'https://almacis.sharepoint.com/sites/Almacis/SitePages/Archivio-Almacis.aspx';
import { store, userById, firstName } from './store.js';
import { icon } from './icons.js';
import { openPost, openComposer } from './feed.js';
import { openGrazie } from './grazie.js';
import { placeOf } from './settimana.js';
import { mediaUrl } from './media.js';
import { editShortcuts, newPoll, storyModal, personRow, progressAt } from './welcome.js';
import { ticketDone, ticketLater } from './app2.js';
import { storiesBar, loadStories } from './stories.js';

const MESI = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const GIORNI = ['DOM', 'LUN', 'MAR', 'MER', 'GIO', 'VEN', 'SAB'];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const excerpt = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n).trimEnd()}…` : t; };
const itDate = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const inDays = d => (d === 0 ? 'oggi' : d === 1 ? 'domani' : `fra ${d} giorni`);
const hhmm = s => String(s || '').slice(11, 16);
const firstLine = s => String(s || '').split('\n').find(x => x.trim()) || '';
const dayLabel = iso => { const d = new Date(`${iso}T12:00:00`); return `${GIORNI[d.getDay()].toLowerCase()} ${d.getDate()} ${MESI[d.getMonth()].toLowerCase()}`; };

function greeting() {
  const hr = new Date().getHours();
  return hr < 13 ? 'Buongiorno' : hr < 18 ? 'Buon pomeriggio' : 'Buonasera';
}
// i prossimi n giorni lavorativi a partire da oggi (oggi compreso, anche se è sabato o domenica)
function workdays(n) {
  const out = [];
  let d = toISODate(new Date());
  out.push(d);
  while (out.length < n) {
    d = addDays(d, 1);
    const wd = new Date(`${d}T12:00:00`).getDay();
    if (wd !== 0 && wd !== 6) out.push(d);
  }
  return out;
}

// ── Vision · Mission · Valori: la scrivono gli amministratori ──
function editCultura(c, onSaved) {
  const area = (label, value, rows) => h('label.field', h('span', label), h('textarea.input', { rows, maxlength: 4000 }, value || ''));
  const vision = area('Vision', c.vision, 3), mission = area('Mission', c.mission, 4), valori = area('Valori', c.valori, 5);
  const m = modal({
    title: 'Vision, Mission e Valori',
    wide: true,
    body: [h('p.muted.small', 'Li vedono tutti nella Home, nella scheda del True North.'), vision, mission, valori],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        const r = await put('/api/agora/cultura', { vision: vision.querySelector('textarea').value, mission: mission.querySelector('textarea').value, valori: valori.querySelector('textarea').value });
        m.close(); toast('Salvato'); onSaved(r);
      } } }, 'Salva')],
  });
}

// ── documenti aziendali: aggiungi, modifica, carica il PDF, togli (amministratori) ──
function editDoc(doc, category, onSaved) {
  const title = h('input.input', { maxlength: 200, value: doc?.title || '', placeholder: 'Es. Sistema di Gestione Integrato' });
  const owner = h('input.input', { maxlength: 120, value: doc?.owner || '', placeholder: 'Es. Qualità, oppure chi lo cura' });
  const url = h('input.input', { type: 'url', value: doc?.url || '', placeholder: 'https://… (SharePoint, OneDrive, sito)' });
  const cat = h('select.select', ['manuali', 'certificazioni'].map(k => h('option', { value: k, selected: k === (doc?.category || category) }, k === 'manuali' ? 'Manuali' : 'Certificazioni e politiche')));
  const file = h('input', { type: 'file', accept: 'application/pdf' });
  const m = modal({
    title: doc ? 'Modifica documento' : 'Nuovo documento aziendale',
    body: [h('label.field', h('span', 'Titolo'), title), h('label.field', h('span', 'Sezione'), cat), h('label.field', h('span', 'Chi lo cura'), owner),
      h('label.field', h('span', 'Collegamento'), url), h('label.field', h('span', doc?.has_file ? `PDF (ora: ${doc.file_name}) · scegline un altro per sostituirlo` : 'Oppure carica il PDF'), file),
      h('p.muted.small', 'Serve il collegamento oppure il PDF. Lo vedono tutti in «Documenti aziendali».')],
    left: doc ? [h('button.btn.btn-ghost.btn-danger.btn-sm', { type: 'button', on: { click: async () => { await del(`/api/agora/docs/${doc.id}`); m.close(); toast('Documento tolto'); onSaved(); } } }, 'Togli')] : [],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: async () => {
        const f = file.files[0];
        if (!title.value.trim()) { toast('Scrivi il titolo', 'err'); return; }
        if (!url.value.trim() && !f && !doc?.has_file) { toast('Metti il collegamento o carica il PDF', 'err'); return; }
        const payload = { title: title.value.trim(), owner: owner.value.trim(), url: url.value.trim(), category: cat.value };
        const saved = doc ? await patch(`/api/agora/docs/${doc.id}`, payload) : await post('/api/agora/docs', payload);
        if (f) {
          const res = await fetch(`/api/agora/docs/${saved.id}/file?name=${encodeURIComponent(f.name)}`, { method: 'PUT', headers: { 'X-Alma': '1', 'Content-Type': 'application/pdf' }, body: f });
          if (!res.ok) { toast((await res.json().catch(() => ({}))).error || 'PDF non caricato', 'err'); return; }
        }
        m.close(); toast('Documento salvato'); onSaved();
      } } }, 'Salva')],
  });
}
const docHref = d => (d.has_file ? `/api/agora/docs/${d.id}/file` : d.url);

export async function agoraHomeView(view) {
  fill(view, loading());
  const year = new Date().getFullYear();
  const [d, home, ag, hk, evs] = await Promise.all([
    get('/api/welcome'), get('/api/welcome/home'), get('/api/agora/home'),
    get(`/api/strategy?year=${year}`, { quiet: true }).catch(() => null),
    get('/api/eventi', { quiet: true }).catch(() => null),
  ]);
  const reload = () => agoraHomeView(view);
  const today = home.today;
  const dateLabel = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
  const isAdmin = Boolean(ag.can_admin);

  // ── Alma HR fase 4: «Il mio inserimento» in cima finché il piano è aperto ──
  const onbCard = store.me?.onboarding ? await (await import('./hr-onb.js')).homeCard().catch(() => null) : null;

  // ── link rapidi in una riga ──
  const links = h('nav.ag-links', { 'aria-label': 'Link rapidi' });
  const editLinks = () => editShortcuts(d.shortcuts, list => { d.shortcuts = list; drawLinks(); });
  const drawLinks = () => fill(links,
    d.shortcuts.filter(s => s.url).map(s => {
      const external = /^https?:/i.test(s.url);
      return h('a.ag-chip', { href: s.url, ...(external ? { target: '_blank', rel: 'noopener' } : {}) }, s.label, external ? h('span.ag-out', { 'aria-hidden': 'true' }, '↗') : null);
    }),
    // ALM2-128 (tavola H1): HR Point e, al posto della bacheca per area (ALM2-129), l'archivio SharePoint della persona
    h('a.ag-chip.hp-chip', { href: '#/hr-point' }, icon('calendar', { size: 14 }), 'HR Point · prendi un appuntamento'),
    h('a.ag-chip.hp-chip', { href: SHAREPOINT_ARCHIVIO, target: '_blank', rel: 'noopener', title: 'I siti SharePoint della tua BU e del tuo reparto' }, icon('folder', { size: 14 }), 'Il mio archivio · SharePoint', h('span.ag-out', { 'aria-hidden': 'true' }, '↗')),
    d.can_edit ? h('button.ag-chip.ghost', { type: 'button', on: { click: editLinks } }, icon('pencil', { size: 14 }), 'Modifica') : null);
  drawLinks();

  // ── True North grafite con Vision · Mission · Valori ──
  let cultura = ag.cultura;
  const tn = h('section.ag-tn');
  const TABS = [['tn', 'True North'], ['vision', 'Vision'], ['mission', 'Mission'], ['valori', 'Valori']];
  let tab = 'tn';
  const st = (hk?.projects || []).map(p => progressAt(p, today));
  const okN = st.filter(x => x.ok).length;
  const avg = st.length ? Math.round(st.reduce((s, x) => s + x.act, 0) / st.length) : 0;
  const rv = home.review;
  const drawTn = () => {
    const text = tab === 'tn' ? (hk?.true_north ? `“${hk.true_north}”` : 'Il True North non è ancora scritto.') : (cultura[tab] || (isAdmin ? 'Ancora da scrivere: usa «Modifica».' : 'Ancora da scrivere.'));
    fill(tn,
      h('div.ag-tn-top',
        h('div.ag-tn-tabs', { role: 'tablist' }, TABS.map(([k, l]) => h('button.ag-tn-tab', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), class: k === tab ? 'on' : '', on: { click: () => { tab = k; drawTn(); } } }, l))),
        h('span.ag-tn-k', `HOSHIN KANRI ${hk?.year || year}`),
        isAdmin && tab !== 'tn' ? h('button.ag-tn-edit', { type: 'button', on: { click: () => editCultura(cultura, c => { cultura = c; drawTn(); }) } }, 'Modifica') : null),
      h('div.ag-tn-body',
        h('div.ag-tn-text', { class: tab === 'tn' ? '' : 'plain' }, text,
          tab === 'tn' && hk?.pillars?.length ? h('div.ag-tn-pillars', hk.pillars.map(p => h('span', { style: { '--pc': p.color || '#FF8A26' } }, p.name))) : null),
        h('div.ag-tn-nums',
          h('a', { href: '#/strategy/a3' }, h('small', 'A3 in linea'), h('strong.ok', `${okN} su ${st.length}`)),
          h('a', { href: '#/strategy/hoshin' }, h('small', 'Avanzamento'), h('strong', `${avg}%`)),
          rv?.people ? h('a', { href: '#/strategy/obiettivi' }, h('small', `Revisione Q${rv.quarter}`), h('strong.or', itDate(rv.deadline).slice(0, 5))) : null)));
  };
  drawTn();

  // ── storie: quelle di 24 ore dei colleghi (con «mi piace» e risposte) e quelle in evidenza ──
  const ppl = home.people;
  const story = (label, inner, { ring = 'var(--orange)', badge, onClick } = {}) =>
    h('button.wl-story', { type: 'button', on: { click: onClick } },
      h('span.wl-ring', { style: { '--rc': ring } }, inner, badge ? h('span.wl-badge', String(badge)) : null),
      h('span.wl-story-l', label));
  const face = p => h('span.wl-face', avatar(userById(p.id) || p, 58));
  const iconIn = (name, bg, fg) => h('span.wl-in', { style: { background: bg, color: fg } }, icon(name, { size: 26 }));
  const peopleStory = (label, list, ico, note) => story(label,
    list.length ? face(list[0]) : iconIn(ico, 'var(--rf-soft, #F1EFEB)', 'var(--muted)'),
    { ring: list.length ? 'var(--orange)' : '#E0DDD8', badge: list.length > 1 ? list.length : null, onClick: () => storyModal(label, list.map(p => personRow(p, note(p)))) });
  const pillars = hk?.pillars || [];
  const people = storiesBar({});
  const storiesRow = h('nav.card.wl-stories.ag-stories', { 'aria-label': 'Storie e persone' },
    h('div.ag-people-stories', people.el),
    peopleStory('Nuovi arrivi', ppl.arrivals, 'sprout', p => `Arrivato il ${itDate(p.hired_on)}${p.job_title ? ` · ${p.job_title}` : ''}`),
    peopleStory('Compleanni', ppl.birthdays, 'cake', p => `Compie gli anni ${inDays(p.in_days)}`),
    story('Grazie a…', iconIn('heart', '#E7F5EC', '#1F6A41'), { ring: '#2E8B57', badge: home.grazie.length || null,
      onClick: () => storyModal('Grazie a…', home.grazie.map(g => h('button.wl-person', { type: 'button', on: { click: () => openPost(g.id) } }, avatar(userById(g.author_id) || { name: '?' }, 40),
        h('span', h('strong', `${userById(g.author_id)?.name || 'Un collega'} → ${userById(g.thanked_id)?.name || 'un collega'}`), h('small', g.body.replace(/^Grazie a @\S+:\s*/, ''))))),
      h('button.btn.btn-sm', { type: 'button', on: { click: () => openGrazie(pillars, reload) } }, icon('heart', { size: 14 }), 'Ringrazia un collega')) }),
    story('Novità A3', iconIn('target', '#FBF1BF', '#6E5C00'), { ring: '#E3BE00', badge: home.a3.length || null,
      onClick: () => storyModal('Novità dagli A3 · ultime due settimane', home.a3.map(t => h('a.wl-person', { href: `#/strategy/a3/${t.project_id}` },
        h('span.wl-a3dot', { style: { background: t.color || '#E3BE00' } }), h('span', h('strong', `Chiusa «${t.activity}»`), h('small', `${t.project} · ${t.function_name || ''} · ${itDate(t.closed_date)}`))))) }),
    story('Idee', iconIn('lightbulb', '#F3E6F2', '#8A3A83'), { ring: '#BF62B6', badge: home.ideas.month || null, onClick: () => { location.hash = '#/idee'; } }));
  loadStories().then(() => people.refresh()).catch(() => {});

  // ── la Bacheca: dall'azienda e dai colleghi ──
  const aziendaRow = (p, i) => h('button.ag-com', { type: 'button', on: { click: () => openPost(p.id) } },
    h('span.ag-com-meta', i === 0 && Date.now() - new Date(p.pinned_at || p.created_at) < 7 * 86400000 ? h('span.ag-new', 'NUOVA') : null,
      h('small', [p.pinned_at ? 'In evidenza' : null, userById(p.author_id)?.name || 'Almacis', timeAgo(p.created_at)].filter(Boolean).join(' · '))),
    h('strong', p.title || excerpt(firstLine(p.body), 110)),
    h('small.muted', `${plural(p.likes || 0, 'mi piace', 'mi piace')} · ${plural(p.comments || 0, 'commento', 'commenti')}`));
  const COVER = { grazie: 'gr', mercatino: 'mk', cantiere: 'or' };
  const colleague = p => {
    const author = userById(p.author_id);
    const text = p.kind === 'grazie' ? String(p.body || '').replace(/^Grazie a @\S+:\s*/, '') : (p.title ? `${p.title}${p.body ? ` · ${p.body}` : ''}` : p.body);
    return h('article.ag-post',
      p.media_id
        ? h('button.ag-post-img', { type: 'button', on: { click: () => openPost(p.id) }, 'aria-label': 'Apri il post' }, h('img', { src: mediaUrl(p.media_id), alt: '', loading: 'lazy' }),
          p.media_count > 1 ? h('span.ag-count', `1 / ${p.media_count}`) : null)
        // post senza foto: il testo diventa la copertina, su un fondo tenue che cambia col tipo di post
        : h('button.ag-post-cover', { type: 'button', class: COVER[p.kind] || 'bl', on: { click: () => openPost(p.id) } },
          h('span.ag-quote', { 'aria-hidden': 'true' }, '“'), h('span.ag-cover-t', excerpt(text, 260)), h('span.ag-more', 'Continua a leggere →')),
      h('div.ag-post-b',
        h('span.ag-who', avatar(author || { name: '?' }, 24), h('strong', p.kind === 'grazie' ? `${author?.name || 'Un collega'} → ${userById(p.thanked_id)?.name || 'un collega'}` : author?.name || 'Un collega'), h('small', timeAgo(p.created_at))),
        p.media_id && text ? h('span.ag-post-t', excerpt(text, 120)) : null,
        h('small.muted', `${p.liked ? '♥' : '♡'} ${p.likes || 0} · ${plural(p.comments || 0, 'commento', 'commenti')}`)));
  };
  const bacheca = h('section.ag-card.ag-bacheca',
    h('div.ag-card-head', h('h2', 'Bacheca'), h('span.ag-head-r',
      h('button.ag-btn-soft', { type: 'button', on: { click: () => openComposer({ onCreated: reload }) } }, '+ Scrivi un post'),
      h('a', { href: '#/' }, 'Vai alla Bacheca →'))),
    h('div.ag-bacheca-grid',
      h('div.ag-azienda',
        h('div.ag-azienda-head', h('span.ag-kicker.or', "DALL'AZIENDA"), h('small', plural(ag.azienda_count, 'comunicazione', 'comunicazioni'))),
        ag.azienda.length ? ag.azienda.map(aziendaRow)
          : h('p.muted.small', isAdmin ? 'Nessuna comunicazione: scrivine una dalla Bacheca (tipo «Comunicazione aziendale»).' : 'Nessuna comunicazione per ora.'),
        isAdmin ? h('button.link-btn.small', { type: 'button', on: { click: () => openComposer({ kind: 'comunicazione', onCreated: reload }) } }, '+ Nuova comunicazione') : null,
        h('a.ag-all', { href: '#/?filtro=comunicazioni' }, 'Tutte le comunicazioni →')),
      h('div.ag-colleghi',
        h('span.ag-kicker.bl', 'DAI COLLEGHI'),
        // con pochi post il posto vuoto invita a scrivere (non resta un buco)
        h('div.ag-colleghi-grid', ag.colleghi.map(colleague), ag.colleghi.length < 4 ? h('button.ag-post-new', { type: 'button', on: { click: () => openComposer({ onCreated: reload }) } },
          icon('image', { size: 26 }), h('strong', 'Condividi qualcosa con i colleghi'), h('span', 'Una foto dal cantiere, una novità, un grazie')) : null))));

  // ── forum + documenti aziendali ──
  const forum = h('section.ag-card',
    h('div.ag-card-head', h('h2', 'Forum'), h('span.ag-head-r',
      h('button.link-btn.small', { type: 'button', on: { click: () => openComposer({ kind: 'forum', onCreated: reload }) } }, '+ Discussione'),
      h('a', { href: '#/?filtro=forum' }, 'Apri →'))),
    ag.forum.length ? ag.forum.map(f => h('button.ag-row', { type: 'button', on: { click: () => openPost(f.id) } },
      h('strong', f.title || excerpt(firstLine(f.body), 80)), h('small', `${userById(f.author_id)?.name || 'Un collega'} · ${plural(f.replies, 'risposta', 'risposte')}`)))
      : h('p.muted.small', 'Nessuna discussione: aprine una tu.'));
  let docCat = 'manuali';
  const docsList = h('div');
  const drawDocs = () => {
    const list = ag.docs.filter(x => x.category === docCat);
    fill(docsList, list.length ? list.map(x => h('div.ag-doc',
      docHref(x) ? h('a', { href: docHref(x), target: '_blank', rel: 'noopener' }, x.title) : h('span', x.title),
      h('small', x.owner || (x.has_file ? 'PDF' : '')),
      isAdmin ? h('button.ag-doc-edit', { type: 'button', 'aria-label': `Modifica ${x.title}`, on: { click: () => editDoc(x, docCat, reload) } }, icon('pencil', { size: 14 })) : null))
      : h('p.muted.small', isAdmin ? 'Nessun documento: aggiungilo con «+ Documento».' : 'Nessun documento per ora.'));
    for (const b of docTabs.children) b.classList.toggle('on', b.dataset.k === docCat);
  };
  const docTabs = h('div.ag-tabs', [['manuali', 'Manuali'], ['certificazioni', 'Certificazioni e politiche']].map(([k, l]) =>
    h('button.ag-tab', { type: 'button', 'data-k': k, on: { click: () => { docCat = k; drawDocs(); } } }, l)));
  const docs = h('section.ag-card',
    h('div.ag-card-head', h('h2', 'Documenti aziendali'), isAdmin ? h('button.link-btn.small', { type: 'button', on: { click: () => editDoc(null, docCat, reload) } }, '+ Documento') : null),
    docTabs, docsList);
  drawDocs();

  // ── colonna destra: calendario ──
  const days = workdays(6);
  let calDay = days[0];
  const calStrip = h('div.ag-days');
  const calList = h('div.ag-agenda', h('p.muted.small', 'Carico il calendario…'));
  let calEvents = null, calError = false;
  const companyEvents = (evs?.upcoming || []);
  const drawCal = () => {
    fill(calStrip, days.map(dd => {
      const dt = new Date(`${dd}T12:00:00`);
      const has = (calEvents || []).some(e => String(e.start).slice(0, 10) === dd) || companyEvents.some(e => e.starts_on === dd);
      return h('button.ag-day', { type: 'button', class: dd === calDay ? 'on' : '', 'aria-pressed': String(dd === calDay), on: { click: () => { calDay = dd; drawCal(); } } },
        h('small', GIORNI[dt.getDay()]), h('strong', String(dt.getDate())), h('i', { class: has ? 'dot' : '' }));
    }));
    if (!calEvents) return;
    const now = new Date();
    const list = calEvents.filter(e => String(e.start).slice(0, 10) === calDay && !e.allDay).sort((a, b) => String(a.start).localeCompare(String(b.start)));
    const nextId = calDay === days[0] ? list.find(e => new Date(e.end || e.start) > now)?.id : null;
    fill(calList, list.length ? list.map(e => h('div.ag-meet', { class: e.id === nextId ? 'next' : '' },
      h('strong.ag-meet-h', hhmm(e.start)),
      h('span.ag-meet-t', h('strong', { title: e.title || '' }, e.title || 'Incontro'), h('small', [placeOf(e.location), e.onlineUrl ? 'Teams' : null].filter(Boolean).join(' · ') || ' ')),
      e.onlineUrl ? h('a.ag-enter', { href: e.onlineUrl, target: '_blank', rel: 'noopener' }, 'Entra') : null))
      : h('p.muted.small', calError ? 'Calendario Outlook non raggiungibile.' : calDay === days[0] ? 'Nessun incontro oggi.' : `Nessun incontro ${dayLabel(calDay)}.`));
  };
  drawCal();
  get(`/api/calendar?start=${days[0]}T00:00:00&end=${days[days.length - 1]}T23:59:59`, { quiet: true })
    .then(cal => { calEvents = cal?.events || []; calError = Boolean(cal?.outlookError); drawCal(); })
    .catch(() => { calEvents = []; calError = true; drawCal(); });
  const evBox = h('div.ag-events');
  if (companyEvents.length) {
    const { rsvpButtons } = await import('./eventi.js');
    const drawEv = e => h('div.ag-event',
      h('a.ag-event-day', { href: `#/eventi/${e.id}` }, h('strong', String(Number(e.starts_on.slice(8, 10)))), h('small', MESI[Number(e.starts_on.slice(5, 7)) - 1])),
      h('a.ag-event-t', { href: `#/eventi/${e.id}` }, h('strong', e.title), h('small', [e.starts_time, e.place].filter(Boolean).join(' · '))),
      e.rsvp_open ? h('span.ag-event-rsvp', rsvpButtons(e, ne => { Object.assign(e, ne); fill(evBox, h('span.ag-kicker', 'EVENTI AZIENDALI'), companyEvents.slice(0, 2).map(drawEv)); }, { compact: true })) : null);
    fill(evBox, h('span.ag-kicker', 'EVENTI AZIENDALI'), companyEvents.slice(0, 2).map(drawEv));
  }
  const calendar = h('section.ag-card.ag-top-blue',
    h('div.ag-card-head', h('h2', 'Il mio calendario'), h('a', { href: '#/settimana' }, 'Apri →')),
    calStrip, calList, companyEvents.length ? evBox : null);

  // ── ALM2-128: il mio prossimo appuntamento HR (solo se c'è) ──
  const hrNext = h('div');
  get('/api/hr-point', { quiet: true }).then(r => { if (r?.mine?.[0]) import('./hr-point.js').then(m => fill(hrNext, m.nextHrCard(r.mine[0]))); }).catch(() => {});

  // ── colonna destra: i miei ticket ──
  const ticketsBox = h('div', loading());
  const ticketsCard = h('section.ag-card.ag-top-orange',
    h('div.ag-card-head', h('h2', 'I miei ticket'), h('a', { href: '#/tickets' }, `Tutti (${home.my.open}) →`)), ticketsBox);
  const drawTickets = async () => {
    const all = (await get('/api/tickets?assignee=me&status=open', { quiet: true }).catch(() => []))
      .filter(t => !t.rda_state || t.rda_state === 'accepted');
    const due = t => String(t.due_date || '').slice(0, 10);
    const late = all.filter(t => due(t) && due(t) < today).sort((a, b) => due(a).localeCompare(due(b)));
    const now = all.filter(t => due(t) === today);
    const week = all.filter(t => due(t) > today && due(t) <= addDays(today, 7)).length;
    const after = () => drawTickets();
    const row = (t, red) => h('div.ag-tk', { class: red ? 'late' : '' },
      h('button.ag-tk-t', { type: 'button', on: { click: async () => (await import('./tickets.js')).openTicket(t.id, { onSaved: after }) } },
        h('strong', t.title), h('small', [t.project_name || store.projects?.find(p => p.id === t.project_id)?.name, red ? `scaduto ${dayLabel(due(t))}` : null].filter(Boolean).join(' · ') || ' ')),
      h('button.ag-mini.ok', { type: 'button', on: { click: () => ticketDone(t, after) } }, 'Fatto'),
      h('button.ag-mini', { type: 'button', on: { click: () => ticketLater(t, after) } }, 'Rimanda'));
    fill(ticketsBox,
      late.length ? [h('span.ag-kicker.red', `IN RITARDO · ${late.length}`), late.slice(0, 4).map(t => row(t, true))] : null,
      now.length ? [h('span.ag-kicker', `OGGI · ${now.length}`), now.slice(0, 4).map(t => row(t, false))] : null,
      !late.length && !now.length ? h('p.muted.small', 'Niente in scadenza oggi. Bel lavoro.') : null,
      h('div.ag-tk-foot',
        h('a', { href: '#/settimana' }, 'Prossimi 7 giorni ', h('strong', String(week))),
        h('a', { href: '#/rda' }, 'Supporto ', h('strong', String(home.my.approvals.rda || 0))),
        h('a', { href: '#/it/strumenti' }, 'IT in corso ', h('strong', itWaiting))));
  };
  const itWaiting = h('span', '…');
  get('/api/it/mine', { quiet: true }).then(it => { itWaiting.textContent = String((it?.requests || []).filter(r => r.status === 'da_rispondere').length + (it?.tickets || []).filter(t => ['nuovo', 'in_corso', 'linear'].includes(t.status)).length); }).catch(() => { itWaiting.textContent = '–'; });
  drawTickets();

  // ── sondaggio: solo quando è aperto (gli amministratori ne aprono uno da qui) ──
  let pollBox = null;
  if (home.poll?.open) {
    pollBox = h('section.ag-card');
    const drawPoll = poll => {
      const voted = poll && poll.my_vote !== null;
      fill(pollBox,
        h('div.ag-card-head', h('h2', 'Sondaggio della settimana'), poll.closes_on ? h('small.muted', `chiude il ${itDate(poll.closes_on).slice(0, 5)}`) : null),
        h('strong.wl-poll-q', poll.question),
        poll.options.map((o, i) => {
          const pct = poll.total ? Math.round(poll.counts[i] * 100 / poll.total) : 0;
          return h('button.wl-opt', { type: 'button', disabled: !poll.open, class: poll.my_vote === i ? 'on' : '', 'aria-pressed': String(poll.my_vote === i),
            on: { click: async () => drawPoll(await post(`/api/welcome/polls/${poll.id}/vote`, { choice: i })) } },
          voted ? h('span.wl-opt-bar', { style: { width: `${pct}%` } }) : null, h('span.wl-opt-t', o), voted ? h('span.wl-opt-n', `${pct}%`) : null);
        }),
        h('span.small.muted', plural(poll.total, 'risposta', 'risposte')),
        home.can_admin ? h('button.link-btn.small', { type: 'button', on: { click: async () => { await post(`/api/welcome/polls/${poll.id}/close`); reload(); } } }, 'Chiudi il sondaggio') : null);
    };
    drawPoll(home.poll);
  } else if (home.can_admin) {
    pollBox = h('button.ag-poll-new', { type: 'button', on: { click: () => newPoll(reload) } }, icon('plus', { size: 14 }), 'Nuovo sondaggio della settimana');
  }

  // il saluto sta sopra le due colonne: il calendario parte alla stessa altezza dei link rapidi (Dante, 01/12)
  fill(view, h('div.ag-home',
    h('div.ag-hello', h('span.ag-eyebrow', dateLabel), h('h1', `${greeting()}, `, h('strong', firstName(store.me)))),
    h('div.ag-main',
      onbCard, links, tn, storiesRow, bacheca,
      h('div.ag-two', forum, docs)),
    h('aside.ag-side', { 'aria-label': 'La mia giornata' }, calendar, hrNext, ticketsCard, pollBox)));
}
