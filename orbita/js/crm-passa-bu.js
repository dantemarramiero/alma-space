// ALM2-189 (canvas approvato da Dante il 14/12/2026): nella scheda del progetto del CRM
//  · «Passa a un'altra BU» (tavola D): stesso progetto, cambiano BU e responsabile; chi lo seguiva resta in squadra.
//  · «Proponi il piano»: il piano non nasce più da solo; Alma propone fasi e compiti solo su richiesta, diventano compiti quelli spuntati.
import { h, fill, toast, loading } from './ui.js';
import { get, post } from './api.js';
import { ic, cvModal } from './crm-v2.js';
import { buColor } from './crm-radar.js';

const fld = (label, control, hint) => h('label.cv-fld', h('span', label), control, hint ? h('span.cv-hint', hint) : null);
const day = d => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }) : '');

export async function passaBuDialog(project, onDone) {
  const r = await get(`/api/crm/progetti/${project.id}/bu`);
  if (!r.can_move) return toast('Lo spostano il responsabile del progetto, quello della BU o la direzione', 'err');
  const fromLabel = r.options.find(o => o.key === r.bu)?.label || 'nessuna BU';
  const others = r.options.filter(o => o.key !== r.bu);
  let pick = null;
  const owner = h('select.select', { 'aria-label': 'Nuovo responsabile del progetto' });
  const keep = h('input', { type: 'checkbox', checked: true });
  const note = h('textarea.input', { rows: 3, maxlength: 1000, placeholder: 'Es. È soprattutto gestione e manutenzione: la segue meglio Facility.' });
  const effects = h('ul.pb-eff');
  const okBtn = h('button.btn.btn-primary', { type: 'button', disabled: true }, 'Passa');
  const pills = h('div.pb-bus', others.map(o => h('button.pb-bu', { type: 'button', 'data-k': o.key, style: { '--bu': buColor(o.key) },
    on: { click: () => { pick = o; draw(); } } }, h('i'), o.label)));
  const draw = () => {
    for (const b of pills.children) b.classList.toggle('on', b.dataset.k === pick?.key);
    okBtn.disabled = !pick;
    fill(okBtn, pick ? `Passa a ${pick.label}` : 'Passa');
    if (!pick) { fill(effects, h('li.cv-muted', 'Scegli la BU che lo riceve.')); return; }
    const prev = owner.value;
    fill(owner, r.users.map(u => h('option', { value: u.id }, u.id === pick.manager_id ? `${u.name} · responsabile BU ${pick.label}` : u.name)));
    owner.value = String(prev && owner.dataset.touched ? prev : pick.manager_id || r.owner_id);
    const same = owner.value === String(r.owner_id);
    if (keepRow) keepRow.hidden = same;
    const who = same ? '' : r.users.find(u => String(u.id) === owner.value)?.name || '';
    fill(effects,
      h('li', `Il progetto conta per ${pick.label}: vista «del mio team» e riunione commerciale del mese`),
      who ? h('li', `${who} riceve l'avviso nella campanella e il progetto tra i suoi`) : h('li', `Il responsabile resta ${r.owner_name}`),
      h('li', `Nella cronologia: «passato da ${fromLabel} a ${pick.label}», con il perché`),
      h('li', `Il segnale nel Radar passa a ${pick.label}; le aziende collegate aggiungono ${pick.label} tra le loro BU`));
  };
  owner.addEventListener('change', () => { owner.dataset.touched = '1'; draw(); });
  const keepRow = r.owner_name ? h('label.pb-keep', keep, h('span', h('b', `${r.owner_name} resta in squadra`), h('span.cv-hint', 'Lo seguiva finora: tiene i suoi compiti e può passarli dopo.'))) : null;
  const m = cvModal({
    size: 'sm',
    title: h('div', h('div.cv-subh.cv-clamp', project.name), h('h2', 'Passa a un\'altra BU')),
    body: h('div.en-form.pb-form',
      h('p.cv-small.cv-muted', { style: { margin: 0 } }, 'Il progetto resta lo stesso: compiti, email, incontri, note e cronologia non cambiano.'),
      h('div.cv-fld', h('span', ['Oggi è di ', h('b', fromLabel), '. Passa a:']), pills),
      fld('Nuovo responsabile del progetto', owner),
      keepRow,
      fld('Perché passa (va nella cronologia)', note),
      h('div.pb-box', h('div.cv-lbl', 'Cosa succede'), effects)),
    left: [h('span.cv-hint', 'Lo spostano il responsabile del progetto, quello della BU o la direzione.')],
    actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), okBtn],
  });
  okBtn.addEventListener('click', async () => {
    if (!pick) return;
    okBtn.disabled = true;
    try {
      await post(`/api/crm/progetti/${project.id}/bu`, { bu: pick.key, owner_id: Number(owner.value), keep_old: keep.checked, note: note.value });
      m.close();
      toast(`Passato a ${pick.label}`);
      onDone?.();
    } catch { okBtn.disabled = false; }
  });
  draw();
}

// Riquadro tratteggiato in Compiti quando il progetto è nato dal Radar e non ha ancora un piano
export function planOffer(projectId, onDone) {
  return h('div.pb-plan', h('span.pb-plan-ic', ic('list-checks', 16)),
    h('p', 'Il piano non c\'è: aggiungi i compiti a mano, oppure fattelo proporre da Alma (fasi e date dalla scadenza della gara).'),
    h('button.btn', { type: 'button', on: { click: () => proposePlan(projectId, onDone) } }, ic('sparkles', 15), 'Proponi il piano'));
}

async function proposePlan(projectId, onDone) {
  const body = h('div', loading());
  const okBtn = h('button.btn.btn-primary', { type: 'button', disabled: true }, 'Aggiungi i compiti');
  const m = cvModal({ title: h('div', h('h2', 'Il piano proposto da Alma'), h('div.cv-subh', 'Togli la spunta a quello che non serve: il resto diventa compiti del progetto.')),
    body, actions: [h('button.btn.btn-ghost', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), okBtn] });
  const r = await get(`/api/crm/progetti/${projectId}/piano-proposto`).catch(() => null);
  if (!r) { m.close(); return; }
  const nameOf = id => r.users.find(u => u.id === id)?.name || '';
  const rows = [];
  fill(body, h('div.pb-phases', r.phases.map(ph => h('section.pb-phase', h('div.cv-lbl', ph.title),
    ph.tasks.map(t => { const cb = h('input', { type: 'checkbox', checked: true }); rows.push([ph, t, cb]);
      return h('label.pb-task', cb, h('span.pb-task-t', t.title), h('span.cv-small.cv-muted', [nameOf(t.owner_id), day(t.due_date)].filter(Boolean).join(' · '))); })))));
  okBtn.disabled = !rows.length;
  okBtn.addEventListener('click', async () => {
    const phases = r.phases.map(ph => ({ title: ph.title, tasks: rows.filter(([p, , cb]) => p === ph && cb.checked).map(([, t]) => t) })).filter(p => p.tasks.length);
    if (!phases.length) return toast('Spunta almeno un compito', 'err');
    okBtn.disabled = true;
    try {
      const out = await post(`/api/crm/progetti/${projectId}/piano`, { phases });
      m.close();
      toast(`${out.created} ${out.created === 1 ? 'compito aggiunto' : 'compiti aggiunti'}`);
      onDone?.();
    } catch { okBtn.disabled = false; }
  });
}
