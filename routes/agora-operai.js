// ALM2-160 Bacheca operai sul telefono (canvas HcDs5yDWRUeQrefcZZ3tUQ, approvato da Dante il 12/12/2026).
// - chi vede la versione operai: regola dall'organigramma + correzione a mano degli amministratori (lib/operai.js)
// - «Porta un amico»: nome, cognome, email, telefono, mestiere, cosa sa fare, CV; arriva all'HR per email
//   (decisione di Dante del 12/12) e ne resta una copia in agora_referrals. ALM2-221 (Dante 21/12): la mail parte dalla casella
//   aziendale dell'app (PORTA_AMICO_MITTENTE, se no HQSE_MITTENTE), non da quella di chi segnala: così funziona anche per
//   gli operai entrati col PIN, che non hanno Microsoft. Nome e cognome di chi segnala sono nel testo e nell'oggetto.
const { HttpError, v } = require('../lib/http');
const settings = require('../lib/settings');
const operai = require('../lib/operai');
const { graph } = require('../lib/graph');

const CV_MAX = 8 * 1024 * 1024;
const CV_TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function registerAgoraOperai(app, { db, auth, gov, isAdmin, adminEmails = [] }) {
  const mustAdmin = req => { if (!isAdmin(req)) throw new HttpError(403, 'Lo possono fare solo gli amministratori'); };

  // ALM2-221: la casella aziendale da cui parte la mail (un utente di Alma Space entrato almeno una volta con Microsoft)
  const mittente = () => String(process.env.PORTA_AMICO_MITTENTE || process.env.HQSE_MITTENTE || 'dante.marramiero@almacis.it').trim().toLowerCase();
  async function mittenteToken() {
    const from = mittente();
    const { rows: [u] } = await db.query('SELECT id FROM users WHERE lower(email) = $1', [from]);
    if (!u) throw new Error(`la casella ${from} non è un utente di Alma Space`);
    return auth.graphToken(u.id);
  }

  // a chi va «Porta un amico»: l'indirizzo scelto dagli amministratori, se no le persone con il ruolo HR, se no gli amministratori
  async function hrRecipients() {
    const set = await settings.getSetting(db, 'agora.porta_amico', null);
    if (set?.email && EMAIL_RE.test(set.email)) return [set.email];
    const hr = [...(gov?.state?.assignments || new Map())].filter(([, k]) => k === 'hr').map(([e]) => e);
    return hr.length ? hr : [...(adminEmails || [])];
  }

  // la correzione a mano: operaio sì / no / come dice l'organigramma (null)
  app.put('/api/agora/operai', async (req, res) => {
    mustAdmin(req);
    const email = v.text(req.body?.email, 'email', { required: true, max: 200 });
    const value = req.body?.operaio;
    if (![true, false, null].includes(value)) throw new HttpError(400, 'Il valore di «operaio» non è valido');
    await operai.setOverride(db, email, value, req.user.id);
    res.json({ email: email.toLowerCase(), operaio: await operai.isOperaio(db, gov, email) });
  });

  // per il tasto in Persone (solo amministratori): chi vede la bacheca operai, per regola o a mano
  app.get('/api/agora/operai', async (req, res) => {
    mustAdmin(req);
    const o = await operai.overrides(db);
    const people = {};
    for (const [email, p] of gov?.state?.people || new Map()) {
      const e = String(email).toLowerCase();
      const regola = operai.byRule(p);
      const mano = o.si.includes(e) ? true : o.no.includes(e) ? false : null;
      people[e] = { regola, mano, operaio: mano === null ? regola : mano };
    }
    for (const e of o.si) if (!people[e]) people[e] = { regola: false, mano: true, operaio: true };
    for (const e of o.no) if (!people[e]) people[e] = { regola: false, mano: false, operaio: false };
    res.json({ people });
  });

  app.get('/api/agora/porta-amico', async (req, res) => {
    const to = await hrRecipients();
    res.json({ to_label: to.length ? 'Ufficio personale' : null, configured: to.length > 0, can_admin: Boolean(isAdmin(req)) });
  });

  app.post('/api/agora/porta-amico', async (req, res) => {
    const b = req.body || {};
    const nome = v.text(b.nome, 'Nome', { required: true, max: 80 });
    const cognome = v.text(b.cognome, 'Cognome', { required: true, max: 80 });
    const email = v.text(b.email, 'Email', { required: true, max: 200 });
    if (!EMAIL_RE.test(email)) throw new HttpError(400, "L'email non sembra giusta");
    const telefono = v.text(b.telefono, 'Telefono', { max: 40 }) || null;
    const mestiere = v.text(b.mestiere, 'Che lavoro fa', { max: 80 }) || null;
    const descrizione = v.text(b.descrizione, 'Cosa sa fare', { max: 3000 }) || null;
    if (b.permesso !== true) throw new HttpError(400, 'Serve il permesso della persona a darci i suoi dati');
    if (!descrizione && !b.cv) throw new HttpError(400, 'Scrivi cosa sa fare oppure allega il CV');
    let cv = null;
    if (b.cv) {
      const mime = String(b.cv.type || '').toLowerCase();
      if (!CV_TYPES[mime]) throw new HttpError(400, 'Il CV deve essere un PDF, una foto o un file Word');
      const data = Buffer.from(String(b.cv.data || ''), 'base64');
      if (!data.length) throw new HttpError(400, 'Il CV è vuoto');
      if (data.length > CV_MAX) throw new HttpError(413, 'Il CV è troppo grande (massimo 8 MB)');
      const base = String(b.cv.name || '').replace(/[^\w.\- ]+/g, '').trim().slice(0, 80) || `CV ${cognome} ${nome}`;
      cv = { name: /\.\w{2,5}$/.test(base) ? base : `${base}.${CV_TYPES[mime]}`, mime, data };
    }
    const { rows: [ref] } = await db.query(
      `INSERT INTO agora_referrals (author_id, nome, cognome, email, telefono, mestiere, descrizione, cv_name, cv_mime, cv_data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [req.user.id, nome, cognome, email, telefono, mestiere, descrizione, cv?.name || null, cv?.mime || null, cv?.data || null]);

    const to = await hrRecipients();
    const me = req.user;
    const rows = [['Nome', `${nome} ${cognome}`], ['Email', email], ['Telefono', telefono], ['Che lavoro fa', mestiere]].filter(([, x]) => x);
    const html = `<div style="font-family:Roboto,Helvetica Neue,Arial,sans-serif;font-size:14px;line-height:1.5;color:#3F3F3F;max-width:560px">
  <p><strong>${esc(me.name || me.email)}</strong> segnala una persona da sentire per lavorare in Almacis («Porta un amico» in Alma Space).</p>
  <div style="border:1px solid #DCDCDA;border-top:4px solid #FF8A26;border-radius:10px;padding:16px;margin:16px 0">
    <table style="border-collapse:collapse;font-size:14px">
      ${rows.map(([k, x]) => `<tr><td style="color:#6B6B6B;padding:2px 16px 2px 0">${esc(k)}</td><td style="padding:2px 0">${esc(x)}</td></tr>`).join('')}
    </table>
    ${descrizione ? `<div style="margin-top:10px;white-space:pre-wrap">${esc(descrizione)}</div>` : ''}
    ${cv ? `<div style="margin-top:10px;color:#6B6B6B;font-size:13px">CV allegato: ${esc(cv.name)}</div>` : ''}
  </div>
  <p style="color:#6B6B6B;font-size:12px">${esc(me.name || me.email)} dice di aver chiesto il permesso alla persona di darci i suoi dati. Segnalazione n. ${ref.id}.</p>
</div>`;
    let emailed = false;
    if (to.length) {
      try {
        const token = await mittenteToken();
        await graph(token, 'POST', '/me/sendMail', {
          body: {
            message: {
              subject: `[Alma Space] Porta un amico: ${nome} ${cognome}${mestiere ? ` (${mestiere})` : ''}, segnalato da ${me.name || me.email}`.slice(0, 250),
              body: { contentType: 'HTML', content: html },
              toRecipients: to.map(address => ({ emailAddress: { address } })),
              replyTo: [{ emailAddress: { address: me.email, name: me.name || me.email } }], // «Rispondi» va a chi ha segnalato
              attachments: cv ? [{ '@odata.type': '#microsoft.graph.fileAttachment', name: cv.name, contentType: cv.mime, contentBytes: cv.data.toString('base64') }] : [],
            },
            saveToSentItems: true,
          },
        });
        emailed = true;
        await db.query('UPDATE agora_referrals SET emailed_to = $2, emailed_at = now() WHERE id = $1', [ref.id, to]);
      } catch (err) {
        if (err.code !== 'ms_not_configured') console.warn(`[porta un amico ${ref.id}] email non inviata: ${err.message}`);
      }
    }
    res.status(201).json({ id: ref.id, emailed });
  });
}

module.exports = { registerAgoraOperai };
