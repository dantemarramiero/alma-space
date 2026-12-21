// Cantieri sul computer, per la direzione (ALM2-217): l'elenco delle commesse lette da BOSS (BSAL-1725) e il diario di ogni cantiere
// con le foto per giorno. Sul telefono restano le pagine di cantieri.js; qui si usano le stesse API (/api/cantieri…).
import { h, fill, loading, toast, debounce, fmtDateTime, confirmDialog } from './ui.js';
import { get, post } from './api.js';
import { store } from './store.js';
import { ic, pill, pageTop, title, emptyState, seg } from './crm-v2.js';
import { mediaUrl } from './media.js';

const norm = s => String(s || '').trim().toLowerCase();
const itDay = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const ora = iso => new Date(iso).toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
const dayOnly = v => String(v || '').slice(0, 10);
const nomeMail = e => String(e || '').split('@')[0].split(/[._-]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
const soloDirezione = view => fill(view, h('div.cv-card.pad', emptyState('hard-hat', 'I cantieri sul computer li vede la direzione. Le foto e il diario si usano dal telefono.')));

export async function cantieriDesktop(view) {
  if (!store.me?.is_admin) { soloDirezione(view); return; }
  fill(view, loading());
  const d = await get('/api/cantieri?tutti=1');
  const tutti = d.cantieri;
  const aperti = tutti.filter(c => c.status === 'aperto'), chiusi = tutti.filter(c => c.status !== 'aperto');
  const ultima = tutti.map(c => c.synced_at).filter(Boolean).sort().at(-1);
  let filtro = 'aperti', cerca = '';
  const reload = () => cantieriDesktop(view);
  const leggi = h('button.btn', { type: 'button', on: { click: async () => {
    leggi.disabled = true;
    try {
      const r = await post('/api/cantieri/sincronizza', {});
      toast(r.ok ? `Letti ${r.cantieri} cantieri da BOSS` : r.reason || 'BOSS non è collegato', r.ok ? undefined : 'err');
      if (r.ok) reload();
    } catch (err) { toast(err.message || 'Lettura da BOSS non riuscita', 'err'); }
    leggi.disabled = false;
  } } }, ic('refresh', 15), 'Leggi ora da BOSS');
  const conIndirizzo = aperti.filter(c => c.address).length, conCapo = aperti.filter(c => c.chief_email).length, senzaSquadra = aperti.filter(c => !c.member_emails?.length).length;
  const top = pageTop({
    eyebrow: 'Alma Space · cantieri', heading: title('', 'Cantieri'),
    sub: 'Sono le commesse di BOSS, lette ogni ora: nome, stato e squadra si cambiano su BOSS. Aprine una per vedere il diario con le foto per giorno.',
    actions: d.can_manage ? [leggi] : [],
  });
  const stato = h('p.cv-small.cv-muted.cad-stato',
    `${aperti.length} aperti · ${chiusi.length} chiusi · ${conIndirizzo} aperti con indirizzo · ${conCapo} con capo cantiere · ${senzaSquadra} senza nessuno assegnato`,
    ultima ? ` · letti da BOSS ${fmtDateTime(ultima)}` : ' · mai letti da BOSS');
  const lista = h('div');
  const disegna = () => {
    const base = filtro === 'aperti' ? aperti : filtro === 'chiusi' ? chiusi : tutti;
    const q = norm(cerca);
    const righe = base.filter(c => !q || [c.code, c.name, c.client, c.address, c.chief_email].some(x => norm(x).includes(q)));
    if (!righe.length) { fill(lista, h('div.cv-card.pad', emptyState('hard-hat', q ? 'Nessun cantiere con questa ricerca.' : 'Nessun cantiere in questo elenco.'))); return; }
    const vai = id => { location.hash = `#/cantieri/${id}`; };
    fill(lista, h('section.cv-card', h('div.cv-tblwrap', h('table.cv-tbl',
      h('thead', h('tr', ['Commessa', 'Cantiere', 'Committente', 'Indirizzo', 'Capo cantiere', 'Squadra', 'Foto', 'Stato'].map(t => h('th', t)))),
      h('tbody', righe.map(c => h('tr.cv-click', { tabindex: '0', on: { click: () => vai(c.id), keydown: e => { if (e.key === 'Enter') vai(c.id); } } },
        h('td', c.code), h('td', h('b', c.name)), h('td', c.client || h('span.cv-muted', '—')), h('td', c.address || h('span.cv-muted', 'manca')),
        h('td', c.chief_email ? nomeMail(c.chief_email) : h('span.cv-muted', 'manca')),
        h('td', String(c.member_emails?.length || 0)), h('td', String(c.photos || 0)),
        h('td', pill(c.status === 'aperto' ? 'aperto' : 'chiuso', c.status === 'aperto' ? 'gr' : '')))))))));
  };
  const cercaIn = h('input.input.cad-cerca', { type: 'search', placeholder: 'Cerca per codice, nome, committente, indirizzo…', 'aria-label': 'Cerca' });
  cercaIn.addEventListener('input', debounce(() => { cerca = cercaIn.value; disegna(); }, 150));
  fill(view, h('div.cad', top, stato,
    h('div.cad-bar', seg([['aperti', 'Aperti', aperti.length], ['chiusi', 'Chiusi', chiusi.length], ['tutti', 'Tutti', tutti.length]], filtro, k => { filtro = k; disegna(); }, { label: 'Quali cantieri' }), cercaIn),
    lista));
  disegna();
}

export async function diarioDesktop(view, id) {
  if (!store.me?.is_admin) { soloDirezione(view); return; }
  fill(view, loading());
  const d = await get(`/api/cantieri/${id}/diario`).catch(() => null);
  if (!d) { fill(view, h('div.cv-card.pad', emptyState('hard-hat', 'Cantiere non trovato.', h('a.btn', { href: '#/cantieri' }, 'Torna ai cantieri')))); return; }
  const c = d.cantiere, st = d.stats;
  const giorni = [...d.days];
  let altri = d.more;
  const reload = () => diarioDesktop(view, id);
  const corpo = h('div.cad-giorni');
  const piu = h('div.cad-piu');
  const tutteLeFoto = () => giorni.flatMap(g => g.photos);

  function lightbox(partenza) {
    const foto = tutteLeFoto();
    let i = foto.findIndex(p => p.id === partenza);
    const img = h('img', { alt: '' });
    const cap = h('div.cad-lb-cap');
    const mostra = () => {
      const p = foto[i];
      img.src = mediaUrl(p.media_id);
      fill(cap, h('b', p.caption || 'Senza didascalia'), h('span', [p.author_name, `${itDay(dayOnly(p.day))}, ore ${ora(p.created_at)}`].filter(Boolean).join(' · ')));
    };
    const chiudi = () => { ov.remove(); };
    const vai = n => { i = (i + n + foto.length) % foto.length; mostra(); };
    const ov = h('div.cad-lb', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto del cantiere', tabindex: '-1',
      on: { click: e => { if (e.target === ov) chiudi(); }, keydown: e => { if (e.key === 'Escape') chiudi(); else if (e.key === 'ArrowRight') vai(1); else if (e.key === 'ArrowLeft') vai(-1); } } },
    h('button.cad-lb-x', { type: 'button', 'aria-label': 'Chiudi', on: { click: chiudi } }, ic('x', 20)),
    foto.length > 1 ? h('button.cad-lb-n.prev', { type: 'button', 'aria-label': 'Foto precedente', on: { click: () => vai(-1) } }, ic('chevron-left', 22)) : null,
    h('figure', img, cap),
    foto.length > 1 ? h('button.cad-lb-n.next', { type: 'button', 'aria-label': 'Foto successiva', on: { click: () => vai(1) } }, ic('chevron-right', 22)) : null);
    view.append(ov); mostra(); ov.focus();
  }
  const nascondi = async p => {
    if (!await confirmDialog('Nascondere questa foto? Sparisce da storia, bacheca e diario.', { ok: 'Nascondi', danger: true })) return;
    await post(`/api/cantieri/foto/${p.id}/nascondi`, {});
    toast('Foto nascosta'); reload();
  };
  const disegna = () => {
    fill(corpo, giorni.map(g => h('section.cad-giorno',
      h('div.cad-gt', h('b', itDay(dayOnly(g.day))), h('small', [...new Set(g.photos.map(p => p.author_name))].filter(Boolean).join(', '))),
      h('div.cad-griglia', g.photos.map(p => h('div.cad-foto',
        h('button', { type: 'button', 'aria-label': p.caption || 'Apri la foto', on: { click: () => lightbox(p.id) } },
          h('img', { src: mediaUrl(p.media_id), alt: '', loading: 'lazy' })),
        (d.can_hide_all || p.author_id === store.me.id) ? h('button.cad-hide', { type: 'button', 'aria-label': 'Nascondi la foto', on: { click: () => nascondi(p) } }, ic('x', 13)) : null,
        p.caption ? h('small', p.caption) : null))))));
    fill(piu, altri ? h('button.btn', { type: 'button', on: { click: async () => {
      const ultimo = dayOnly(giorni.at(-1)?.day);
      const r = await get(`/api/cantieri/${id}/diario?prima=${ultimo}`);
      giorni.push(...r.days); altri = r.more; disegna();
    } } }, 'Mostra i giorni precedenti') : null);
  };
  const giorniTot = st.days || 0;
  const top = pageTop({
    eyebrow: h('a', { href: '#/cantieri' }, '‹ Cantieri'), heading: title('', c.name),
    sub: [c.code ? `commessa ${c.code}` : null, c.client, c.address, c.chief_email ? `capo cantiere ${nomeMail(c.chief_email)}` : null].filter(Boolean).join(' · ') || 'Dati da completare su BOSS',
    actions: st.photos ? [h('button.btn', { type: 'button', on: { click: () => { location.href = `/api/cantieri/${id}/zip`; } } }, ic('download', 15), 'Scarica per il SAL')] : [],
  });
  const numeri = h('div.cad-num',
    h('span', h('b', String(giorniTot)), giorniTot === 1 ? 'giorno con foto' : 'giorni con foto'),
    h('span', h('b', String(st.photos)), 'foto'),
    h('span', h('b', String(st.people)), st.people === 1 ? 'persona' : 'persone'),
    h('span', pill(c.status === 'aperto' ? 'aperto' : 'chiuso', c.status === 'aperto' ? 'gr' : '')));
  fill(view, h('div.cad', top, numeri, st.photos ? [corpo, piu] : h('div.cv-card.pad', emptyState('camera', 'Ancora nessuna foto per questo cantiere. Le pubblica chi lavora in cantiere, dal telefono.'))));
  if (st.photos) disegna();
}
