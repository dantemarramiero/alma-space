// ALM2-210 · Cercare una persona = cercare nell'organigramma: tutte le persone, che siano entrate in Alma Space o no,
// e mai gli account tecnici (es. «admin dante»), che negli account ci sono ma nell'organigramma no.
// Chi non è mai entrato non ha ancora un id: lo si apre alla scelta (POST /api/org/persona) e si usa quello.
import { get, post } from './api.js';
import { loadUsers } from './store.js';

let cache = null;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Le persone dell'organigramma, una volta per pagina; `avatar_id` così le funzioni avatar() funzionano uguali.
export async function orgPeople(force = false) {
  if (!cache || force) {
    cache = get('/api/org', { quiet: true })
      .then(d => (d.people || []).filter(p => !p.suspended).map(p => ({ ...p, id: p.user_id || null, avatar_id: p.photo_id || null })))
      .catch(err => { cache = null; throw err; });
  }
  return cache;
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
