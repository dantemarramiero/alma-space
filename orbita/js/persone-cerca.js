// ALM2-210 · Cercare una persona = cercare nell'organigramma: tutte le persone, che siano entrate in Alma Space o no,
// e mai gli account tecnici (es. «admin dante»), che negli account ci sono ma nell'organigramma no.
// Chi non è mai entrato non ha ancora un id: lo si apre alla scelta (POST /api/org/persona) e si usa quello.
// ALM2-212 · Lo stesso per le tendine dei moduli: peoplePairs() dà le scelte, e chi non ha l'account vale «org:<oid>»
// finché non lo si sceglie (il cambio lo converte qui sotto, prima che lo veda la pagina).
import { get, post } from './api.js';
import { store, loadUsers } from './store.js';
import { h, toast } from './ui.js';

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Le persone dell'organigramma (caricate con gli account in loadUsers); `avatar_id` così avatar() funziona uguale.
export async function orgPeople(force = false) {
  if (!store.people || force) await loadUsers();
  if (!store.people) throw new Error('Elenco delle persone non disponibile');
  return store.people;
}

// Filtro per nome o email; `skip` = id già scelti o da togliere (io).
export function matchPeople(people, q, { skip = new Set(), limit = 30 } = {}) {
  const t = norm(q.trim());
  return people.filter(p => !(p.id && skip.has(p.id)) && (!t || norm(p.name).includes(t) || norm(p.email).includes(t))).slice(0, limit);
}

// L'id utente della persona scelta: quello che ha, oppure un account aperto adesso dall'organigramma.
export async function userIdOf(p) {
  if (p.id) return p.id;
  const { id } = await post('/api/org/persona', { oid: p.oid });
  p.id = p.user_id = id;
  await loadUsers().catch(() => {}); // così nomi e foto della persona si vedono subito nel resto della pagina
  return id;
}

// Scelte per una tendina: [valore, nome, { hidden }]. Le persone dell'organigramma (chi non è mai entrato vale «org:<oid>»);
// gli account fuori dall'organigramma (o non più attivi) arrivano «hidden»: le tendine li mostrano solo se sono già il valore
// salvato, così un responsabile di prima non sparisce né si perde salvando. `accounts`: solo chi ha già l'account (filtri).
// `noOperai` (ALM2-214, tendine del CRM): gli operai restano solo come valore già salvato.
export function peoplePairs({ accounts = false, exclude = [], noOperai = false } = {}) {
  const skip = new Set(exclude.map(String));
  const org = store.people;
  if (!org?.length) { // organigramma non ancora letto: come prima, gli account attivi
    return store.users.filter(u => !skip.has(String(u.id))).map(u => [u.id, u.name, { hidden: u.active === false || Boolean(u.suspended_at) }]);
  }
  const inOrg = new Set(org.filter(p => p.id).map(p => p.id));
  const pairs = org.filter(p => (p.id || (!accounts && p.email)) && !skip.has(String(p.id)))
    .map(p => [p.id || `org:${p.oid}`, p.name, { hidden: noOperai && Boolean(p.operaio) }]);
  for (const u of store.users) if (!inOrg.has(u.id) && !skip.has(String(u.id))) pairs.push([u.id, u.name, { hidden: true }]);
  return pairs;
}

// Le stesse scelte già pronte come <option>, per le tendine scritte a mano.
export const keepPair = (value, pairs) => pairs.filter(([k, , o]) => !o?.hidden || String(k) === String(value ?? ''));

// Una volta sola per la pagina: quando una tendina passa a «org:<oid>» apro l'account, metto l'id al posto del valore e
// solo allora faccio arrivare il cambio alla pagina (che così riceve sempre un id vero).
let wired = false;
export function wireOrgSelects() {
  if (wired) return;
  wired = true;
  document.addEventListener('focusin', e => { if (e.target instanceof HTMLSelectElement) e.target.dataset.prima = e.target.value; }, true);
  document.addEventListener('input', e => { if (e.target instanceof HTMLSelectElement && e.target.value.startsWith('org:')) e.stopImmediatePropagation(); }, true);
  document.addEventListener('change', async e => {
    const sel = e.target;
    if (!(sel instanceof HTMLSelectElement) || !sel.value.startsWith('org:')) return;
    e.stopImmediatePropagation();
    const opt = sel.selectedOptions[0];
    const oid = sel.value.slice(4);
    sel.disabled = true;
    try {
      const p = store.people?.find(x => x.oid === oid) || { oid };
      const id = await userIdOf(p);
      for (const o of document.querySelectorAll(`option[value="org:${CSS.escape(oid)}"]`)) o.value = String(id);
      sel.value = String(id);
      if (opt && sel.value !== String(id)) { opt.value = String(id); sel.value = String(id); }
    } catch (err) {
      toast(err.message || 'Non sono riuscito ad aggiungere questa persona', 'err');
      sel.value = sel.dataset.prima ?? '';
      return;
    } finally { sel.disabled = false; }
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);
}

// <option> per le tendine scritte a mano: stesse regole di peoplePairs; il valore salvato resta sempre tra le scelte.
export const peopleOptions = (value, opts) => // opts come peoplePairs
  keepPair(value, peoplePairs(opts)).map(([k, label]) => h('option', { value: String(k), selected: String(k) === String(value ?? '') }, label));

// Gli account che sono persone dell'organigramma (per filtri e schede che servono solo a chi è già entrato).
export function peopleAccounts({ noOperai = false } = {}) {
  if (!store.people?.length) return store.users.filter(u => u.active !== false && !u.suspended_at);
  const ids = new Set(store.people.filter(p => p.id && !(noOperai && p.operaio)).map(p => p.id));
  return store.users.filter(u => ids.has(u.id));
}

// Nomi per i suggerimenti (datalist) dei campi in cui si scrive il nome della persona.
export const peopleNames = () => [...new Set((store.people?.length ? store.people : store.users.filter(u => u.active !== false)).map(p => p.name).filter(Boolean))];

// Persone dell'organigramma per gli elenchi del CRM (colleghi da invitare, destinatari): senza operai (ALM2-214).
export const crmPeople = () => (store.people?.length ? store.people.filter(p => !p.operaio) : store.users);
