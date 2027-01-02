// ALM2-234: la Postazione del Gruppo legge da qui i ticket aperti di una persona. Sola lettura: qui si fanno solo SELECT.
//   GET /api/postazione/ticket   Authorization: Bearer <POSTAZIONE_CHIAVE> · X-Persona-Email: <email della persona>
// Chi chiama è un altro software, non una persona entrata: va registrato prima del login. Senza POSTAZIONE_CHIAVE
// risponde 503; risponde solo per le email in POSTAZIONE_EMAIL (vuoto = nessuno).
const crypto = require('crypto');
const { HttpError } = require('../lib/http');
const { rateLimit } = require('../lib/security');
const moduli = require('../lib/moduli');

const impronta = s => crypto.createHash('sha256').update(String(s)).digest();
const iso = d => new Date(d).toISOString();

function registerPostazione(app, { db, gov, access, softwareAccess, baseUrl, chiave, emails = [] }) {
  const controlla = (req, _res, next) => {
    if (!chiave) return next(new HttpError(503, 'POSTAZIONE_CHIAVE non impostata'));
    const data = (req.get('Authorization') || '').replace(/^Bearer /, '');
    if (!crypto.timingSafeEqual(impronta(data), impronta(chiave))) return next(new HttpError(401, 'Chiave non valida'));
    next();
  };

  // Stessa risposta per email non in elenco, sconosciuta o di una persona disattivata: non si rivela quale dei tre casi è.
  async function personaDi(req) {
    const email = (req.get('X-Persona-Email') || '').trim().toLowerCase();
    if (!email) throw new HttpError(400, 'Manca l\'email della persona (intestazione X-Persona-Email)');
    const { rows: [u] } = emails.includes(email)
      ? await db.query('SELECT id, email FROM users WHERE lower(email) = $1 AND suspended_at IS NULL', [email]) : { rows: [] };
    if (!u) throw new HttpError(403, 'Persona non abilitata');
    return u;
  }

  async function ticketDi(come) {
    if (!moduli.visible('project', gov.isAdmin(come))) return [];
    const { rows } = await db.query(
      `SELECT t.id, t.title, t.status, t.priority, t.due_date, t.description, p.name AS project_name, ua.name AS assigned_by_name,
              COALESCE((SELECT json_agg(json_build_object('autore', c.name, 'testo', c.body, 'data', c.created_at) ORDER BY c.created_at, c.id)
                          FROM (SELECT tc.id, tc.body, tc.created_at, uc.name FROM ticket_comments tc LEFT JOIN users uc ON uc.id = tc.user_id
                                 WHERE tc.ticket_id = t.id ORDER BY tc.created_at DESC, tc.id DESC LIMIT 2) c), '[]') AS comments
         FROM tickets t
         JOIN ticket_assignees a ON a.ticket_id = t.id AND a.user_id = $1
         LEFT JOIN users ua ON ua.id = a.assigned_by
         LEFT JOIN projects p ON p.id = t.project_id
        WHERE t.status IN ('todo', 'doing', 'review')
          AND (t.rda_state IS NULL OR t.rda_state = 'accepted')
          AND ${access.ticketFilter(come, 't', '$1')}
        ORDER BY t.due_date NULLS LAST, t.id`, [come.user.id]);
    return rows.map(t => ({
      id: `ticket-${t.id}`,
      tipo: 'ticket',
      numero: `#${t.id}`,
      titolo: t.title,
      progetto: t.project_name || null,
      stato: t.status,
      priorita: t.priority,
      scadenza: t.due_date || null,
      assegnato_da: t.assigned_by_name || null,
      descrizione: t.description,
      commenti: t.comments.map(c => ({ autore: c.autore || null, testo: c.testo, data: iso(c.data) })),
      link: `${baseUrl}/app#/tickets/${t.id}`,
    }));
  }

  // I ticket IT non hanno progetto, scadenza, commenti né chi li ha assegnati: chi li gestisce se li prende.
  async function ticketItDi(come) {
    if (!moduli.visible('it', gov.isAdmin(come)) || !(await softwareAccess.canUse(come))) return [];
    const { rows } = await db.query(
      `SELECT id, title, body, status, priority FROM it_tickets
        WHERE handled_by = $1 AND status NOT IN ('chiuso', 'annullato', 'linear') ORDER BY id`, [come.user.id]);
    return rows.map(t => ({
      id: `it-${t.id}`,
      tipo: 'it',
      numero: `#${t.id}`,
      titolo: t.title,
      progetto: null,
      stato: t.status,
      priorita: t.priority,
      scadenza: null,
      assegnato_da: null,
      descrizione: t.body,
      commenti: [],
      link: `${baseUrl}/app#/it/ticket`,
    }));
  }

  const limite = rateLimit({ windowMs: 60 * 1000, max: 120, key: req => req.ip });
  app.get('/api/postazione/ticket', limite, controlla, async (req, res) => {
    const user = await personaDi(req);
    // come se la richiesta l'avesse fatta la persona: valgono le sue regole di accesso e la sua privacy
    const come = { user, privacy: gov.levelsFor(user.email), method: 'GET' };
    const [ticket, it] = await Promise.all([ticketDi(come), ticketItDi(come)]);
    res.set('Cache-Control', 'no-store').json({ gestionale: 'alma-space', letto_il: iso(Date.now()), ticket: [...ticket, ...it] });
  });
}

module.exports = { registerPostazione };
