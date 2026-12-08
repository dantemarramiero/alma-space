// ALM2-143 · Alma Strategy › Competenze: il catalogo unico di hard e soft skill (tavola 3 del canvas «Tendine negli
// obiettivi», approvato da Dante l'08/12/2026). Lo curano amministratori e team HR; ruoli e obiettivi scelgono solo da qui.
// Rinomina cambia la parola ovunque (ruoli, obiettivi, valutazioni, Excel); Unisci toglie un doppione; Archivia la
// toglie dalle scelte ma la lascia dove è già usata; Elimina solo se nessuno la usa.
import { h, fill, toast, confirmDialog, modal, loading } from './ui.js';
import { get, post, patch, del } from './api.js';
import { icon } from './icons.js';
import { forgetCatalog } from './pm-pick.js';

const TABS = [['hard', 'Hard skill'], ['soft', 'Soft skill'], ['archived', 'Archiviate']];
let tab = 'hard';

export async function competenzePage(container) {
  fill(container, loading());
  const d = await get('/api/pm/skills');
  const head = right => h('div.page-head.hk-head', h('div', h('div.hk-eyebrow', 'Alma Strategy · Performance management'), h('h1', 'Competenze'),
    h('p.muted.pk-lead', 'Il catalogo unico di hard e soft skill: ruoli e obiettivi scelgono solo da qui.')), right || null);
  if (!d.can_manage) {
    return fill(container, head(), h('div.card.empty', 'Il catalogo delle competenze lo curano il team HR e gli amministratori. Le competenze si scelgono nella tua scheda e nei tuoi obiettivi.'));
  }
  let q = '', adding = false, editId = null;
  const reload = async () => { forgetCatalog(); d.skills = (await get('/api/pm/skills')).skills; draw(); };
  const body = h('div');
  fill(container, head(h('button.btn.btn-primary', { type: 'button', on: { click: () => { adding = true; if (tab === 'archived') tab = 'hard'; draw(); } } }, icon('plus', { size: 16 }), 'Nuova competenza')), body);

  const used = s => [s.roles ? `${s.roles} ${s.roles === 1 ? 'ruolo' : 'ruoli'}` : null, s.objectives ? `${s.objectives} ${s.objectives === 1 ? 'obiettivo' : 'obiettivi'}` : null].filter(Boolean).join(' · ') || 'non usata';
  const act = (label, fn, cls = '') => h(`button.pk-act${cls}`, { type: 'button', on: { click: fn } }, label);

  function merge(s) {
    const others = d.skills.filter(x => x.kind === s.kind && x.id !== s.id && !x.archived_at);
    const sel = h('select.input', { 'aria-label': 'Competenza che resta' }, others.map(x => h('option', { value: x.id }, x.name)));
    const m = modal({ title: `Unisci «${s.name}»`, body: h('div.pm-form',
      h('p.muted', 'Chi ha questa competenza (ruoli, obiettivi, valutazioni) avrà quella che scegli qui; questa sparisce dal catalogo.'),
      h('label.field', h('span', 'Resta'), sel)),
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', disabled: !others.length, on: { click: async () => {
        await post(`/api/pm/skills/${s.id}/merge`, { into: Number(sel.value) }); m.close(); toast('Competenze unite'); reload();
      } } }, 'Unisci')] });
  }

  function editRow(s, cols) {
    const name = h('input.hk-in', { value: s?.name || '', placeholder: 'Nome della competenza', 'aria-label': 'Nome', autofocus: true });
    const desc = h('input.hk-in', { value: s?.description || '', placeholder: 'Cosa vuol dire, in una riga (facoltativa)', 'aria-label': 'Descrizione' });
    const saveIt = async () => {
      if (!name.value.trim()) return name.focus();
      if (s) {
        if (name.value.trim() !== s.name && (s.roles || s.objectives)
          && !await confirmDialog(`Rinominare «${s.name}» in «${name.value.trim()}»? La parola cambia in ${used(s)}, nelle valutazioni e nell’Excel.`, { ok: 'Rinomina' })) return;
        await patch(`/api/pm/skills/${s.id}`, { name: name.value, description: desc.value }); editId = null; toast('Salvata');
      } else {
        await post('/api/pm/skills', { kind: tab, name: name.value, description: desc.value }); adding = false; toast('Aggiunta al catalogo');
      }
      reload();
    };
    for (const i of [name, desc]) i.addEventListener('keydown', e => { if (e.key === 'Enter') saveIt(); if (e.key === 'Escape') { adding = false; editId = null; draw(); } });
    requestAnimationFrame(() => name.focus());
    return h('tr.pk-editrow', h('td', { colspan: cols }, h('div.pk-editline', name, desc,
      h('button.btn', { type: 'button', on: { click: () => { adding = false; editId = null; draw(); } } }, 'Annulla'),
      h('button.btn.btn-primary', { type: 'button', on: { click: saveIt } }, s ? 'Salva' : 'Aggiungi'))));
  }

  function draw() {
    const count = k => d.skills.filter(s => (k === 'archived' ? s.archived_at : !s.archived_at && s.kind === k)).length;
    const list = d.skills.filter(s => (tab === 'archived' ? s.archived_at : !s.archived_at && s.kind === tab))
      .filter(s => !q || `${s.name} ${s.description}`.toLowerCase().includes(q.toLowerCase()));
    const search = h('label.pk-filter', icon('search', { size: 15 }), h('input', { type: 'search', value: q, placeholder: 'Cerca una competenza', 'aria-label': 'Cerca una competenza',
      on: { input: e => { q = e.target.value; const pos = e.target.selectionStart; draw(); const n = body.querySelector('.pk-filter input'); n.focus(); n.setSelectionRange(pos, pos); } } }));
    fill(body,
      h('div.row.wrap.pk-tabs', TABS.map(([k, l]) => h('button.hk-chip', { type: 'button', class: tab === k ? 'on' : '', 'aria-pressed': String(tab === k), on: { click: () => { tab = k; adding = false; editId = null; draw(); } } }, `${l} · ${count(k)}`)), search),
      h('div.pk-layout',
        h('div.hk-gcard.pk-table', h('table.hk-grid',
          h('thead', h('tr', ['Competenza', 'Descrizione', 'Usata in', ''].map(t => h('th', t)))),
          h('tbody',
            adding && tab !== 'archived' ? editRow(null, 4) : null,
            list.map(s => (editId === s.id ? editRow(s, 4) : h('tr',
              h('td', h('strong.pk-name', s.name), tab === 'archived' ? h('small.muted', s.kind === 'hard' ? 'hard skill' : 'soft skill') : null),
              h('td.muted', s.description || '—'),
              h('td', { class: s.roles || s.objectives ? '' : 'muted' }, used(s)),
              h('td.pk-acts', s.archived_at
                ? [act('Riprendi', async () => { await patch(`/api/pm/skills/${s.id}`, { archived: false }); toast('Di nuovo tra le scelte'); reload(); }),
                  !(s.roles || s.objectives) ? act('Elimina', async () => { if (await confirmDialog(`Eliminare «${s.name}» dal catalogo?`, { ok: 'Elimina', danger: true })) { await del(`/api/pm/skills/${s.id}`); reload(); } }, '.pk-danger') : null]
                : [act('Rinomina', () => { editId = s.id; adding = false; draw(); }), act('Unisci', () => merge(s)),
                  act('Archivia', async () => { await patch(`/api/pm/skills/${s.id}`, { archived: true }); toast(s.roles || s.objectives ? 'Archiviata: resta dove è già usata' : 'Archiviata'); reload(); }),
                  !(s.roles || s.objectives) ? act('Elimina', async () => { if (await confirmDialog(`Eliminare «${s.name}» dal catalogo?`, { ok: 'Elimina', danger: true })) { await del(`/api/pm/skills/${s.id}`); reload(); } }, '.pk-danger') : null])))),
            !list.length && !adding ? h('tr', h('td.muted', { colspan: 4 }, q ? 'Nessuna competenza con queste parole.' : tab === 'archived' ? 'Nessuna competenza archiviata.' : 'Il catalogo è vuoto: aggiungi la prima con «Nuova competenza».')) : null))),
        h('aside.pk-side',
          h('section.hk-card', h('div.hk-eyebrow', 'Da dove parte'),
            h('p', h('b', '8 soft skill'), ' del file HR (prima erano fisse nel codice) e ', h('b', 'le hard skill'), ' già scritte nei ruoli del mansionario, senza doppioni.')),
          h('section.hk-card', h('div.hk-eyebrow', 'Cosa fanno le azioni'),
            h('p', h('b', 'Rinomina'), ' cambia la parola ovunque: ruoli, obiettivi, schede e valutazioni di Alma HR, Excel.'),
            h('p', h('b', 'Unisci'), ' due doppioni in una: chi aveva l’una o l’altra ha quella che resta.'),
            h('p', h('b', 'Archivia'), ': non si sceglie più, ma resta dove è già usata. Elimina solo se non la usa nessuno.')))));
  }
  draw();
}
