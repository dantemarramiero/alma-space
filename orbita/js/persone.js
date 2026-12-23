// Alma Agorà · Persone: chi c'è in Almacis e chi fa cosa. Vista «Colleghi» (ricorrenze della settimana, ricerca,
// schede) e vista «Organigramma» (l'albero di Microsoft e il PDF). Prima erano Organigramma e i riquadri della Home.
import { h, fill, avatar, loading, debounce, modal, toast } from './ui.js';
import { get, put } from './api.js';
import { userById, store } from './store.js';
import { icon } from './icons.js';
import { orgView } from './org.js';
import { renderOrganigramma } from './org-incarichi.js';
import { orgChartBox } from './welcome.js';
import { openChatWithEmails, openMailComposer } from './teams.js';
import { openGrazieLoading } from './grazie.js';

const lc = s => String(s || '').toLowerCase();
const inDays = d => (d === 0 ? 'oggi' : d === 1 ? 'domani' : `fra ${d} giorni`);
const itDate = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

export async function personeView(container, params) {
  const gestisce = Boolean(store.me?.is_admin || store.me?.hr); // ALM2-221: «Richieste di accesso» degli operai, amministratori e HR
  const vista = ['organigramma', 'reparti', ...(gestisce ? ['accessi'] : [])].includes(params.get('vista')) ? params.get('vista') : 'colleghi';
  const body = h('div.ps-body');
  const seg = h('div.seg', { role: 'tablist', 'aria-label': 'Vista' }, [['colleghi', 'Colleghi'], ['organigramma', 'Organigramma'], ['reparti', 'Per reparto'], ...(gestisce ? [['accessi', 'Richieste di accesso']] : [])].map(([k, l]) =>
    h('a', { href: k === 'colleghi' ? '#/persone' : `#/persone?vista=${k}`, role: 'tab', 'aria-selected': String(k === vista), class: k === vista ? 'on' : '' }, l)));
  fill(container, h('div.page-head', h('div', h('h1', 'Persone'), h('div.sub', 'Chi c\'è in Almacis, chi fa cosa, e le ricorrenze della settimana.')), seg), body);
  if (vista === 'accessi') return import('./accessi.js').then(m => m.accessiView(body));
  if (vista === 'organigramma') {
    const tree = h('div');
    const pdf = h('div.ps-pdf');
    fill(body, pdf, tree);
    get('/api/welcome/home', { quiet: true }).then(home => { if (home) fill(pdf, orgChartBox(home, () => personeView(container, params))); }).catch(() => {});
    // da BOSS (ALM2-124): le tre viste di BOSS in sola lettura, con le foto; finché non si passa a BOSS, l'albero di Microsoft
    const modello = await get('/api/org/modello', { quiet: true }).catch(() => null);
    if (modello?.fonte?.source === 'boss') return renderOrganigramma(tree, { pubblica: true, modello, vista: params.get('org') });
    return orgView(tree, params);
  }

  fill(body, loading());
  const admin = Boolean(store.me?.is_admin);
  const [org, home, bacheca] = await Promise.all([get('/api/org'), get('/api/welcome/home', { quiet: true }).catch(() => null),
    admin ? get('/api/agora/operai', { quiet: true }).catch(() => null) : null]);
  const op = bacheca?.people || {}; // ALM2-160: chi vede la bacheca operai sul telefono (solo amministratori)
  const ppl = home?.people || { arrivals: [], birthdays: [], anniversaries: [] };
  const first = (list, note) => (list.length ? [h('strong', list[0].name), h('small', note(list[0]) + (list.length > 1 ? ` · e altri ${list.length - 1}` : ''))] : [h('small.muted', 'Nessuno questa settimana')]);
  const week = h('section.ps-week',
    h('div.card.ps-tile', h('span.ps-lab', 'Nuovi arrivi'), first(ppl.arrivals, p => `arrivato il ${itDate(p.hired_on)}`)),
    h('div.card.ps-tile', h('span.ps-lab', 'Compleanni'), first(ppl.birthdays, p => inDays(p.in_days))),
    h('div.card.ps-tile', h('span.ps-lab', 'Anniversari'), first(ppl.anniversaries, p => `${p.years} anni in azienda, ${inDays(p.in_days)}`)),
    h('div.card.ps-tile.ps-grazie', h('span.ps-lab', 'Grazie a…'),
      h('strong', (home?.grazie || []).length === 1 ? '1 ringraziamento' : `${(home?.grazie || []).length} ringraziamenti`),
      h('button.ps-thank', { type: 'button', on: { click: () => openGrazieLoading(() => personeView(container, params)) } }, 'Ringrazia un collega')));

  const depts = [...new Set(org.people.map(p => p.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  const isWorker = p => lc(p.job_title).trim() === 'worker';
  const nWorker = org.people.filter(isWorker).length;
  let q = '', dept = '', kind = '', bf = '', layout = 'schede';
  const grid = h('div.ps-grid');
  const count = h('span.small.muted');
  const layoutSeg = h('div.seg', { role: 'tablist', 'aria-label': 'Come mostrarli' }, [['schede', 'Schede'], ['elenco', 'Elenco']].map(([k, l]) =>
    h('button', { type: 'button', 'data-k': k, class: k === layout ? 'on' : '', on: { click: () => {
      layout = k;
      layoutSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
      draw();
    } } }, l)));
  const tools = h('div.ps-tools',
    h('input.input.ps-search', { type: 'search', placeholder: 'Cerca per nome, ruolo, reparto o presentazione', 'aria-label': 'Cerca un collega', on: { input: debounce(e => { q = lc(e.target.value.trim()); draw(); }, 150) } }),
    h('label.ps-dept', 'Tipo', h('select.select', { 'aria-label': 'Tipo di persona', on: { change: e => { kind = e.target.value; draw(); } } },
      h('option', { value: '' }, 'Tutti'),
      h('option', { value: 'worker' }, `Worker (${nWorker})`),
      h('option', { value: 'impiegato' }, `Impiegati (${org.people.length - nWorker})`))),
    h('label.ps-dept', 'Reparto', h('select.select', { 'aria-label': 'Reparto', on: { change: e => { dept = e.target.value; draw(); } } },
      h('option', { value: '' }, 'Tutti'), depts.map(d => h('option', { value: d }, d)))),
    layoutSeg,
    bacheca ? h('label.ps-dept', 'Bacheca', h('select.select', { 'aria-label': 'Bacheca sul telefono', on: { change: e => { bf = e.target.value; draw(); } } },
      h('option', { value: '' }, 'Tutte'), h('option', { value: 'operai' }, 'Operai'), h('option', { value: 'ufficio' }, 'Ufficio'), h('option', { value: 'mano' }, 'Corrette a mano'))) : null,
    count);
  fill(body, vista === 'reparti' ? null : week, tools, grid);

  // ALM2-157: chi è entrato in Alma Space compare col suo profilo (foto e presentazione); gli altri con i dati di base
  function personAvatar(p, size) {
    const u = p.user_id ? userById(p.user_id) : null;
    return avatar(u?.avatar_id ? u : { name: p.name, email: p.email, avatar_id: p.photo_id }, size);
  }
  function managerOf(p) {
    return p.manager_oid ? org.people.find(x => x.oid === p.manager_oid) : null;
  }
  function openPerson(p) {
    const u = p.user_id ? userById(p.user_id) : null;
    const manager = managerOf(p);
    const role = p.job_title || 'Ruolo non indicato';
    const line = (label, value) => (value ? h('div.ps-info', h('span', label), h('b', value)) : null);
    const md = modal({
      title: h('span.row', personAvatar(p, 36), p.name),
      body: h('div.ps-sheet',
        h('div', h('strong', role), p.department ? ` · ${p.department}` : ''),
        p.email
          ? h('div.ps-info', h('span', 'Email'), h('a', { href: `mailto:${p.email}` }, p.email))
          : h('p.muted.small', 'BOSS non ha mandato un indirizzo email per questa persona.'),
        line('Sede', p.office),
        manager ? h('div.ps-info', h('span', 'Responsabile'), h('button', { type: 'button', on: { click: () => { md.close(); openPerson(manager); } } }, manager.name)) : null,
        p.bio ? h('p', p.bio) : null,
        p.has_profile ? null : h('p.muted.small', 'Non è ancora entrato in Alma Space: qui ci sono i dati dell\'organigramma.')),
      actions: [
        p.email ? h('button.btn', { type: 'button', on: { click: () => { md.close(); openChatWithEmails([p.email]); } } }, 'Chat') : null,
        p.email ? h('button.btn', { type: 'button', on: { click: () => { md.close(); openMailComposer({ to: [p.email] }); } } }, 'Email') : null,
        u && p.has_profile ? h('a.btn', { href: `#/u/${u.id}`, on: { click: () => md.close() } }, 'Profilo') : null,
        p.boss_url ? h('a.btn', { href: p.boss_url, target: '_blank', rel: 'noopener' }, 'Apri su BOSS') : null,
        h('button.btn.btn-primary', { type: 'button', on: { click: () => md.close() } }, 'Chiudi'),
      ].filter(Boolean),
    });
  }
  function card(p) {
    const u = p.user_id ? userById(p.user_id) : null;
    const prof = Boolean(p.has_profile);
    return h('article.card.ps-card', { tabindex: 0, role: 'button', 'aria-label': `Apri ${p.name}`, on: {
      click: e => { if (e.target.closest('button, a')) return; openPerson(p); },
      keydown: e => { if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('button, a')) { e.preventDefault(); openPerson(p); } },
    } },
      personAvatar(p, 64),
      h('strong', p.name),
      h('span.small.muted', [p.job_title, p.department].filter(Boolean).join(' · ') || ' '),
      prof ? (p.bio ? h('p.ps-bio', p.bio) : null) : h('span.ps-noprof', 'Non è ancora entrato in Alma Space'),
      bacheca && p.email ? bachecaPill(p) : null,
      h('div.row',
        p.email ? h('button.btn.btn-sm', { type: 'button', on: { click: () => openChatWithEmails([p.email]) } }, 'Chat') : null,
        u && prof ? h('a.btn.btn-sm', { href: `#/u/${u.id}` }, 'Profilo') : null));
  }
  function personTable(list, { department = true } = {}) {
    return h('div.ps-listwrap', h('table.ps-list',
      h('thead', h('tr', h('th', 'Persona'), h('th', 'Ruolo'), department ? h('th', 'Reparto') : null, h('th', 'Email'), h('th', 'Sede'))),
      h('tbody', list.map(p => h('tr', { tabindex: 0, on: {
        click: e => { if (e.target.closest('a, button')) return; openPerson(p); },
        keydown: e => { if (e.key === 'Enter') openPerson(p); },
      } },
        h('td', h('div.row', personAvatar(p, 28), h('strong', p.name))),
        h('td', p.job_title || '—'),
        department ? h('td', p.department || '—') : null,
        h('td', p.email ? h('a', { href: `mailto:${p.email}` }, p.email) : '—'),
        h('td', p.office || '—'))))));
  }

  // ALM2-160: il tasto per correggere chi è operaio — come dice l'organigramma, sempre operai, sempre ufficio
  function stato(p) {
    const e = String(p.email || '').toLowerCase();
    return op[e] || { regola: false, mano: null, operaio: false };
  }
  function bachecaPill(p) {
    const s = stato(p);
    return h('button.ps-bacheca', { type: 'button', class: s.operaio ? 'op' : '', title: 'Quale bacheca vede sul telefono',
      on: { click: () => sceltaBacheca(p) } },
      icon(s.operaio ? 'hard-hat' : 'building', { size: 14 }), s.operaio ? 'Bacheca operai' : 'Bacheca ufficio', s.mano === null ? null : h('em', ' · a mano'));
  }
  function sceltaBacheca(p) {
    const s = stato(p);
    const scelta = (value, label, sub) => h('button.ps-bscelta', { type: 'button', class: s.mano === value ? 'on' : '', 'aria-pressed': String(s.mano === value),
      on: { click: async () => {
        try {
          const r = await put('/api/agora/operai', { email: p.email, operaio: value });
          op[String(p.email).toLowerCase()] = { regola: s.regola, mano: value, operaio: r.operaio };
          md.close();
          toast(`${p.name}: ${r.operaio ? 'bacheca operai' : 'bacheca ufficio'}`);
          draw();
        } catch (err) { toast(err.message || 'Non sono riuscito a salvare', 'err'); }
      } } }, h('strong', label), h('small', sub));
    const md = modal({
      title: `Bacheca di ${p.name}`,
      body: [
        h('p.muted.small', 'Sul telefono gli operai vedono la bacheca semplice (storie, cantiere, BOSS, HR Point, Porta un amico); gli altri la bacheca di tutti.'),
        h('div.ps-bscelte',
          scelta(null, "Come dice l'organigramma", `Oggi: ${s.regola ? 'operai' : 'ufficio'}${p.job_title ? ` (${p.job_title})` : ''}`),
          scelta(true, 'Sempre bacheca operai', 'Anche se la mansione non lo dice'),
          scelta(false, 'Sempre bacheca ufficio', 'Anche se la mansione è di cantiere')),
      ],
      actions: [h('button.btn', { type: 'button', on: { click: () => md.close() } }, 'Annulla')],
    });
  }

  function draw() {
    const okB = p => !bf || (bf === 'operai' ? stato(p).operaio : bf === 'ufficio' ? !stato(p).operaio : stato(p).mano !== null);
    const okKind = p => !kind || (kind === 'worker' ? isWorker(p) : !isWorker(p));
    const rows = org.people.filter(p => okKind(p) && okB(p) && (!dept || p.department === dept) && (!q || lc(`${p.name} ${p.job_title} ${p.department} ${p.email} ${p.bio || ''}`).includes(q)));
    const withProf = rows.filter(p => p.has_profile).length;
    count.textContent = `${rows.length} ${rows.length === 1 ? 'persona' : 'persone'} · ${withProf} con profilo`;
    // «Per reparto»: un gruppo per reparto, con quante persone ha
    if (vista === 'reparti') {
      const groups = new Map();
      for (const p of rows) {
        const k = p.department || 'Senza reparto';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(p);
      }
      const names = [...groups.keys()].sort((a, b) => (a === 'Senza reparto') - (b === 'Senza reparto') || a.localeCompare(b, 'it'));
      grid.className = 'ps-groups';
      return fill(grid, names.length ? names.map(n => h('section.ps-group',
        h('h2', n, h('span.small.muted', ` · ${groups.get(n).length}`)),
        layout === 'elenco' ? personTable(groups.get(n), { department: false }) : h('div.ps-grid', groups.get(n).map(card)))) : h('div.card.empty', 'Nessuno trovato.'));
    }
    if (layout === 'elenco') {
      grid.className = 'ps-groups';
      return fill(grid, rows.length ? personTable(rows) : h('div.card.empty', 'Nessuno trovato.'));
    }
    grid.className = 'ps-grid';
    const shown = kind ? rows : rows.slice(0, 240);
    fill(grid, shown.map(card), rows.length > shown.length ? h('p.muted.small', 'Ne mostro 240: scegli Worker o Impiegati, oppure Elenco, per vedere gli altri.') : null,
    rows.length ? null : h('div.card.empty', 'Nessuno trovato.'));
  }
  draw();
}
