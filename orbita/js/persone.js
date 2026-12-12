// Alma Agorà · Persone: chi c'è in Almacis e chi fa cosa. Vista «Colleghi» (ricorrenze della settimana, ricerca,
// schede) e vista «Organigramma» (l'albero di Microsoft e il PDF). Prima erano Organigramma e i riquadri della Home.
import { h, fill, avatar, loading, debounce, modal, toast } from './ui.js';
import { get, put } from './api.js';
import { userById, store } from './store.js';
import { icon } from './icons.js';
import { orgView } from './org.js';
import { renderOrganigramma } from './org-incarichi.js';
import { orgChartBox } from './welcome.js';
import { openChatWithEmails } from './teams.js';
import { openGrazieLoading } from './grazie.js';

const lc = s => String(s || '').toLowerCase();
const inDays = d => (d === 0 ? 'oggi' : d === 1 ? 'domani' : `fra ${d} giorni`);
const itDate = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

export async function personeView(container, params) {
  const vista = ['organigramma', 'reparti'].includes(params.get('vista')) ? params.get('vista') : 'colleghi';
  const body = h('div.ps-body');
  const seg = h('div.seg', { role: 'tablist', 'aria-label': 'Vista' }, [['colleghi', 'Colleghi'], ['organigramma', 'Organigramma'], ['reparti', 'Per reparto']].map(([k, l]) =>
    h('a', { href: k === 'colleghi' ? '#/persone' : `#/persone?vista=${k}`, role: 'tab', 'aria-selected': String(k === vista), class: k === vista ? 'on' : '' }, l)));
  fill(container, h('div.page-head', h('div', h('h1', 'Persone'), h('div.sub', 'Chi c\'è in Almacis, chi fa cosa, e le ricorrenze della settimana.')), seg), body);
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
  let q = '', dept = '', bf = '';
  const grid = h('div.ps-grid');
  const count = h('span.small.muted');
  const tools = h('div.ps-tools',
    h('input.input.ps-search', { type: 'search', placeholder: 'Cerca per nome, ruolo, reparto o presentazione', 'aria-label': 'Cerca un collega', on: { input: debounce(e => { q = lc(e.target.value.trim()); draw(); }, 150) } }),
    h('label.ps-dept', 'Reparto', h('select.select', { 'aria-label': 'Reparto', on: { change: e => { dept = e.target.value; draw(); } } },
      h('option', { value: '' }, 'Tutti'), depts.map(d => h('option', { value: d }, d)))),
    bacheca ? h('label.ps-dept', 'Bacheca', h('select.select', { 'aria-label': 'Bacheca sul telefono', on: { change: e => { bf = e.target.value; draw(); } } },
      h('option', { value: '' }, 'Tutte'), h('option', { value: 'operai' }, 'Operai'), h('option', { value: 'ufficio' }, 'Ufficio'), h('option', { value: 'mano' }, 'Corrette a mano'))) : null,
    count);
  fill(body, vista === 'reparti' ? null : week, tools, grid);
  draw();

  // ALM2-157: chi è entrato in Alma Space compare col suo profilo (foto e presentazione); gli altri con i dati di base
  function card(p) {
    const u = p.user_id ? userById(p.user_id) : null;
    const prof = Boolean(p.has_profile);
    return h('article.card.ps-card',
      avatar(u?.avatar_id ? u : { name: p.name, email: p.email, avatar_id: p.photo_id }, 64),
      h('strong', p.name),
      h('span.small.muted', [p.job_title, p.department].filter(Boolean).join(' · ') || ' '),
      prof ? (p.bio ? h('p.ps-bio', p.bio) : null) : h('span.ps-noprof', 'Non è ancora entrato in Alma Space'),
      bacheca && p.email ? bachecaPill(p) : null,
      h('div.row',
        p.email ? h('button.btn.btn-sm', { type: 'button', on: { click: () => openChatWithEmails([p.email]) } }, 'Chat') : null,
        u && prof ? h('a.btn.btn-sm', { href: `#/u/${u.id}` }, 'Profilo') : null));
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
    const rows = org.people.filter(p => okB(p) && (!dept || p.department === dept) && (!q || lc(`${p.name} ${p.job_title} ${p.department} ${p.email} ${p.bio || ''}`).includes(q)));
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
        h('div.ps-grid', groups.get(n).map(card)))) : h('div.card.empty', 'Nessuno trovato.'));
    }
    grid.className = 'ps-grid';
    fill(grid, rows.slice(0, 240).map(card), rows.length > 240 ? h('p.muted.small', 'Ne mostro 240: affina la ricerca per vedere gli altri.') : null,
    rows.length ? null : h('div.card.empty', 'Nessuno trovato.'));
  }
}
