// Dati condivisi tra le viste: utente collegato, persone, progetti.
import { get } from './api.js';

export const store = { me: null, users: [], people: null, projects: [], areas: [] };
// ALM2-171: il modulo c'è per me? («off» = spento per tutti, «adm» = solo amministratori)
export const moduleVisible = key => { const s = store.me?.moduli?.[key] || 'on'; return s === 'on' || (s === 'adm' && Boolean(store.me?.is_admin)); };

// ALM2-212: insieme agli account anche le persone dell'organigramma (store.people), per le tendine dei moduli.
export async function loadUsers() {
  const [users, org] = await Promise.all([get('/api/users'), get('/api/org', { quiet: true })
    // ALM2-232: chi per la privacy non legge l'organigramma ha comunque tutti i nomi, anche di chi non è mai entrato
    .catch(() => get('/api/org/scelta', { quiet: true })).catch(() => null)]);
  store.users = users;
  if (org) store.people = (org.people || []).filter(p => !p.suspended).map(p => ({ ...p, id: p.user_id || null, avatar_id: p.photo_id || null }));
  else if (!store.people?.some(p => p.oid)) {
    // ALM2-228: chi per la privacy non legge l'organigramma sceglie comunque tra i colleghi con l'account (niente account
    // tecnici né sospesi). Prima l'elenco restava vuoto e non si poteva taggare nessuno.
    const colleghi = users.filter(u => u.in_org);
    store.people = colleghi.length ? colleghi : users.filter(u => u.active !== false);
  }
  return store.users;
}

export async function loadProjects() {
  if (store.me?.via_pin) return (store.projects = []); // ALM2-221: la versione operai non ha progetti
  store.projects = await get('/api/projects?all=1');
  return store.projects;
}

// Macro aree: gruppi di progetti (vedi routes/areas.js).
export async function loadAreas() {
  store.areas = await get('/api/areas');
  return store.areas;
}

export const userById = id => store.users.find(u => u.id === id);
export const userByHandle = handle => store.users.find(u => u.handle === String(handle).toLowerCase());
// Nome di battesimo («Ciao Dante», non «Ciao Marramiero»: da Microsoft il nome è «Cognome Nome», l'email nome.cognome@…).
// Stessa logica di lib/nome.js (givenName) sul server.
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
export function givenName(name, email) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return String(email || '').split('@')[0];
  const parts = String(email || '').split('@')[0].split(/[._-]+/).map(fold).filter(Boolean);
  if (parts.length >= 2 && words.length >= 2) {
    const [first, ...rest] = parts;
    if (first.length > 1) {
      const hit = words.find(w => fold(w) === first);
      if (hit) return hit;
    }
    const surnameWords = words.filter(w => rest.includes(fold(w)));
    if (surnameWords.length) {
      const others = words.filter(w => !surnameWords.includes(w));
      if (others.length) return others.find(w => !first || fold(w).startsWith(first)) || others[0];
    }
  }
  return words[0];
}
export const firstName = u => givenName(u?.name, u?.email || (u?.id ? userById(u.id)?.email : ''));
export const projectById = id => store.projects.find(p => p.id === id);
export const areaById = id => store.areas.find(a => a.id === id);
export const activeProjects = () => store.projects.filter(p => p.status !== 'archived');
