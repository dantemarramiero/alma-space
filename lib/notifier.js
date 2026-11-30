// Notifiche dell'intranet (mi piace, commenti, risposte, menzioni, post in evidenza) e menzioni nelle note,
// inviate subito a chi è collegato.

// @nome.cognome = parte dell'email prima della chiocciola.
const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const MENTION_RE = /(^|[^\w.@])@([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)/gi;

function createNotifier({ db, live }) {
  // body e link: testo e indirizzo già pronti (notifiche del parco mezzi)
  async function notify({ userIds, actorId, kind, postId = null, commentId = null, noteId = null, ticketId = null, softwareProposalId = null, body = null, link = null }) {
    const targets = [...new Set(userIds)].filter(id => id && id !== actorId);
    for (const uid of targets) {
      await db.query('INSERT INTO notifications (user_id, actor_id, kind, post_id, comment_id, note_id, ticket_id, software_proposal_id, body, link) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [uid, actorId, kind, postId, commentId, noteId, ticketId, softwareProposalId, body, link]);
    }
    if (targets.length) live.send(targets, 'notification', { kind, post_id: postId });
    return targets;
  }

  // @nome.cognome (la parte dell'email prima della chiocciola, come la propone l'elenco dei suggerimenti) oppure,
  // scritto a mano, @Nome o @Cognome quando in Alma Space c'è una sola persona attiva con quel nome (ALM2-119).
  async function mentionedIds(text) {
    const handles = [...new Set([...String(text || '').matchAll(MENTION_RE)].map(m => m[2].toLowerCase()))];
    if (!handles.length) return [];
    const { rows } = await db.query('SELECT id, email, name, suspended_at IS NULL AS active FROM users');
    const out = new Set();
    for (const hd of handles) {
      const exact = rows.find(u => String(u.email || '').split('@')[0].toLowerCase() === hd);
      if (exact) { out.add(exact.id); continue; }
      const parts = hd.split(/[._-]+/).map(norm).filter(Boolean);
      if (!parts.length || parts.some(p => p.length < 3)) continue;
      const hits = rows.filter(u => u.active && parts.every(p => norm(u.name).split(/[^a-z]+/).includes(p)));
      if (hits.length === 1) out.add(hits[0].id);
    }
    return [...out];
  }

  return { notify, mentionedIds };
}

module.exports = { createNotifier, MENTION_RE };
