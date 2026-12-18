// Persone e organigramma da BOSS (ALM2-124, canvas approvato da Dante il 01/12/2026).
// BOSS è la fonte unica: chi lavora in Almacis, che incarico ha, in che area e a chi riporta. Alma legge l'export di
// BOSS (BSAL-1726: BOSS_PERSONALE_URL + BOSS_ORG_TOKEN) e riempie org_people, la tabella che usano i ruoli, le RDA,
// IT, la ricerca e l'organigramma. Da Microsoft restano solo l'id dell'account (Teams, condivisioni) e la foto.
// - Finché BOSS non è collegato non cambia nulla: l'organigramma resta quello di Microsoft (routes/org.js).
// - Il primo passaggio a BOSS si fa con un'anteprima (chi cambia ruolo) e una conferma; poi ogni notte da solo.
// - Se BOSS non risponde o manda meno della metà delle persone, si tiene l'ultima lettura buona e si segna l'errore.
const { HttpError } = require('./http');
const { graphAll } = require('./graph');
const { sniffImage, storeImage } = require('./media');

const { trovaBu, normBu } = require('./organigramma');
const norm = s => String(s || '').trim().toLowerCase();
const bossConfigured = () => Boolean(process.env.BOSS_PERSONALE_URL && process.env.BOSS_ORG_TOKEN);

async function fetchBoss({ url = process.env.BOSS_PERSONALE_URL, token = process.env.BOSS_ORG_TOKEN, fetchImpl = fetch } = {}) {
  if (!url || !token) throw new HttpError(409, 'BOSS non è ancora collegato: servono BOSS_PERSONALE_URL e BOSS_ORG_TOKEN', 'boss_off');
  let r;
  try {
    r = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
  } catch (err) {
    throw new HttpError(502, `BOSS non risponde (${err.message})`, 'boss_down');
  }
  if (!r.ok) throw new HttpError(502, `BOSS ha risposto ${r.status}`, 'boss_down');
  const data = await r.json();
  if (!Array.isArray(data?.personale)) throw new HttpError(502, 'BOSS ha mandato un elenco senza persone', 'boss_down');
  return data;
}

// Dall'export di BOSS alle righe di org_people (senza oid): una per persona attiva con email aziendale.
// Incarico principale = quello indicato da BOSS, altrimenti il più alto; responsabile = chi ricopre l'incarico a cui
// riporta il suo, saltando i vacanti.
function peopleFromBoss(data) {
  const lv = new Map((data.livelli || []).map(l => [String(l.id), l]));
  const bu = new Map((data.businessUnits || []).map(a => [String(a.id), a]));
  const inc = (data.incarichi || []).filter(i => i.attivo !== false);
  const incBy = new Map(inc.map(i => [String(i.id), i]));
  const people = (data.personale || []).filter(p => p.attivo !== false && p.email);
  const byId = new Map(people.map(p => [String(p.id), p]));
  const ordine = i => { const n = Number(lv.get(String(i?.livelloOrganigrammaId))?.ordine); return Number.isFinite(n) && n > 0 ? n : null; };
  const out = new Map();
  for (const p of people) {
    const email = norm(p.email);
    if (out.has(email)) continue;
    const mine = inc.filter(i => i.ricopertoDaPersonaleId != null && String(i.ricopertoDaPersonaleId) === String(p.id));
    const main = (p.incaricoPrincipaleId != null && mine.find(i => String(i.id) === String(p.incaricoPrincipaleId)))
      || [...mine].sort((a, b) => (ordine(a) ?? 99) - (ordine(b) ?? 99))[0] || null;
    let manager = null;
    let cur = main?.riportaAIncaricoId;
    const seen = new Set();
    while (cur != null && !seen.has(String(cur))) {
      seen.add(String(cur));
      const up = incBy.get(String(cur));
      if (!up) break;
      const who = up.ricopertoDaPersonaleId != null ? byId.get(String(up.ricopertoDaPersonaleId)) : null;
      if (who && norm(who.email) !== email) { manager = norm(who.email); break; }
      cur = up.riportaAIncaricoId;
    }
    out.set(email, {
      boss_id: String(p.id), email,
      name: `${p.nome || ''} ${p.cognome || ''}`.trim() || email,
      job_title: main?.nome || p.qualifica || null, qualifica: p.qualifica ? String(p.qualifica).trim() : null,
      department: (main && bu.get(String(main.businessUnitId))?.nome) || p.businessUnit || null,
      livello_ordine: ordine(main), manager_email: manager, boss_url: p.bossUrl || null, con_incarico: Boolean(main),
    });
  }
  return [...out.values()];
}

// Operai e chiunque non ha un incarico: niente responsabile inventato, stanno sotto la loro Business Unit.
// BOSS la manda come un solo nome (businessUnit): si usa così com'è, senza indovinare. Solo conteggi, mai nomi o email.
// BOSS le manda tutte unite da «, »: conta la BU principale (la prima riconosciuta); → { perBu: {nome BU: persone}, senzaBu,
// buNonRiconosciuta (nessuna parte combacia), sottoBu, conPiuBu (di cui con BU secondarie), conIncarico }
function riepilogoBu(rows, businessUnits = []) {
  const noti = new Map(businessUnits.filter(b => b.attiva !== false).map(b => [normBu(b.nome), b.nome]));
  const out = { perBu: {}, senzaBu: 0, buNonRiconosciuta: 0, sottoBu: 0, conPiuBu: 0, conIncarico: 0 };
  for (const r of rows) {
    if (r.con_incarico) { out.conIncarico += 1; continue; }
    if (!r.department) { out.senzaBu += 1; continue; }
    const bu = trovaBu(r.department, noti);
    if (!bu) { out.buNonRiconosciuta += 1; continue; }
    out.perBu[bu.principale] = (out.perBu[bu.principale] || 0) + 1;
    out.sottoBu += 1;
    if (bu.secondarie.length) out.conPiuBu += 1;
  }
  return out;
}

// Elenco sospetto: meno della metà delle persone di prima (con almeno 10 persone prima).
const suspicious = (n, before) => before >= 10 && n < before / 2;

// email → id dell'account Microsoft, con il token di chi aggiorna. Facoltativo: senza, restano gli id che Alma conosce.
async function graphDirectory(auth, actorId) {
  if (!auth?.msConfigured || !actorId) return null;
  try {
    const token = await auth.graphToken(actorId);
    const list = await graphAll(token, '/users?$select=id,mail,userPrincipalName,accountEnabled&$top=999', { max: 20000 });
    const map = new Map();
    for (const u of list) {
      if (u.accountEnabled === false) continue;
      for (const e of [u.mail, u.userPrincipalName]) if (e && !map.has(norm(e))) map.set(norm(e), u.id);
    }
    return map;
  } catch (err) {
    console.warn('[organigramma] elenco degli account Microsoft non letto:', err.message);
    return null;
  }
}

// Il ruolo di ognuno con le righe nuove, senza scrivere nulla (per l'anteprima).
async function previewRoles({ db, gov, rows }) {
  const roles = switchedRoles(gov.state.roles);
  const sim = gov.simulate({ roles, people: rows.map(r => ({ oid: r.email, email: r.email, job_title: r.job_title, department: r.department, manager_oid: r.manager_email, livello_ordine: r.livello_ordine })) });
  const [cur, users, asg] = await Promise.all([
    db.query('SELECT lower(email) AS email, name FROM org_people WHERE email IS NOT NULL'),
    db.query('SELECT lower(email) AS email, name FROM users WHERE last_login IS NOT NULL AND suspended_at IS NULL'),
    db.query('SELECT lower(email) AS email FROM role_assignments'),
  ]);
  const names = new Map();
  for (const r of [...cur.rows, ...users.rows]) if (r.email && !names.has(r.email)) names.set(r.email, r.name);
  for (const r of rows) names.set(r.email, r.name);
  const emails = new Set([...cur.rows.map(r => r.email), ...users.rows.map(r => r.email), ...asg.rows.map(r => r.email), ...rows.map(r => r.email)].filter(Boolean));
  const label = k => roles.find(r => r.key === k)?.label || k;
  const changes = [];
  const today = new Set([...cur.rows.map(r => r.email), ...users.rows.map(r => r.email), ...asg.rows.map(r => r.email)]);
  for (const e of emails) {
    if (gov.envAdmins.has(e)) continue;
    if (!today.has(e)) continue; // chi oggi non è nell'organigramma e non è mai entrato non ha un ruolo da cambiare: è tra i nuovi
    const before = gov.roleOf(e).key;
    const after = sim.roleOf(e).key;
    if (before !== after) changes.push({ email: e, name: names.get(e) || e, prima: label(before), dopo: label(after) });
  }
  const inBoss = new Set(rows.map(r => r.email));
  const curSet = new Set(cur.rows.map(r => r.email));
  return {
    persone: rows.length, prima: cur.rows.length,
    entrano: rows.filter(r => !curSet.has(r.email)).map(r => ({ email: r.email, name: r.name })),
    escono: cur.rows.filter(r => !inBoss.has(r.email)).map(r => ({ email: r.email, name: r.name })),
    cambiano: changes.sort((a, b) => a.name.localeCompare(b.name, 'it')),
    conResponsabile: rows.filter(r => r.manager_email).length,
    sospetto: suspicious(rows.length, cur.rows.length),
  };
}

// Al primo passaggio a BOSS la Direzione si riconosce dal livello dell'incarico (Vertice e Direzione), non più dalla
// qualifica «Direttore» scritta in Microsoft. Si cambia solo se la regola è ancora quella di partenza.
function switchedRoles(roles) {
  return roles.map(r => (r.key === 'direzione' && r.rule === 'job_title' && norm(r.rule_value) === 'direttore' ? { ...r, rule: 'level', rule_value: '2' } : r));
}

async function recordError(db, message) {
  await db.query(
    `INSERT INTO org_sync (id, synced_at, people, with_manager, last_error, last_error_at) VALUES (1, now(), 0, 0, $1, now())
     ON CONFLICT (id) DO UPDATE SET last_error = $1, last_error_at = now()`, [String(message).slice(0, 300)]);
}

// Legge BOSS e applica: Alma HR (persone, incarichi, aree, livelli), poi org_people. force = confermato dall'anteprima.
async function syncOrgFromBoss({ db, auth, gov, notifier = null, actorId = null, force = false, fetchImpl, applyBoss }) {
  let data;
  try {
    data = await fetchBoss(fetchImpl ? { fetchImpl } : undefined);
  } catch (err) {
    if (err.code !== 'boss_off') await recordError(db, err.message);
    throw err;
  }
  const rows = peopleFromBoss(data);
  const prev = (await db.query('SELECT source FROM org_sync WHERE id = 1')).rows[0];
  const first = prev?.source !== 'boss';
  if (first && !force) throw new HttpError(409, 'Il primo passaggio a BOSS si conferma dall\'anteprima in Impostazioni › Organigramma', 'boss_preview');
  const before = (await db.query('SELECT oid, lower(email) AS email, name, job_title, department, manager_oid, photo_id, photo_checked_at FROM org_people')).rows;
  if (!force && suspicious(rows.length, before.length)) {
    const msg = `BOSS ha mandato ${rows.length} persone invece di ${before.length}: lettura non applicata`;
    await recordError(db, msg);
    throw new HttpError(502, msg, 'boss_suspicious');
  }
  const dir = await graphDirectory(auth, actorId);
  const users = (await db.query('SELECT lower(email) AS email, oid FROM users WHERE oid IS NOT NULL')).rows;
  const known = new Map();
  for (const p of before) if (p.email && !String(p.oid).startsWith('boss:')) known.set(p.email, p.oid);
  for (const u of users) if (u.email && !known.has(u.email)) known.set(u.email, u.oid);
  const oidOf = r => dir?.get(r.email) || known.get(r.email) || `boss:${r.boss_id}`;
  const oids = new Map(rows.map(r => [r.email, oidOf(r)]));
  const photo = new Map(before.map(p => [p.email, p]));
  const prevBy = new Map(before.map(p => [p.email, p]));

  if (applyBoss) await applyBoss(db, data, { soloOrganigramma: true }); // Alma HR: incarichi, aree, livelli; le persone di HR non si toccano (routes/hr.js)
  let changes = 0;
  await db.tx(async q => {
    await q.query('DELETE FROM org_people WHERE NOT (oid = ANY($1::text[]))', [[...oids.values()]]);
    for (const r of rows) {
      const oid = oids.get(r.email);
      const manager = r.manager_email ? oids.get(r.manager_email) || null : null;
      const old = prevBy.get(r.email);
      if (!old || old.name !== r.name || old.job_title !== r.job_title || old.department !== r.department || (old.manager_oid || null) !== manager) changes += 1;
      const ph = photo.get(r.email);
      await q.query(
        `INSERT INTO org_people (oid, name, email, job_title, department, office, manager_oid, boss_id, boss_url, livello_ordine, photo_id, photo_checked_at, qualifica, synced_at)
         VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, $10, $11, $12, now())
         ON CONFLICT (oid) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, job_title = EXCLUDED.job_title, department = EXCLUDED.department,
                manager_oid = EXCLUDED.manager_oid, boss_id = EXCLUDED.boss_id, boss_url = EXCLUDED.boss_url, livello_ordine = EXCLUDED.livello_ordine, qualifica = EXCLUDED.qualifica,
                photo_id = COALESCE(org_people.photo_id, EXCLUDED.photo_id), photo_checked_at = COALESCE(org_people.photo_checked_at, EXCLUDED.photo_checked_at), synced_at = now()`,
        [oid, r.name, r.email, r.job_title, r.department, manager, r.boss_id, r.boss_url, r.livello_ordine, ph?.photo_id || null, ph?.photo_checked_at || null, r.qualifica]);
    }
    changes += before.filter(p => !oids.has(p.email)).length;
    const withManager = rows.filter(r => r.manager_email && oids.has(r.manager_email)).length;
    await q.query(
      `INSERT INTO org_sync (id, synced_at, synced_by, people, with_manager, source, last_error, last_error_at, changes) VALUES (1, now(), $1, $2, $3, 'boss', NULL, NULL, $4)
       ON CONFLICT (id) DO UPDATE SET synced_at = now(), synced_by = $1, people = $2, with_manager = $3, source = 'boss', last_error = NULL, last_error_at = NULL, changes = $4`,
      [actorId, rows.length, withManager, changes]);
    if (first) await q.query("UPDATE roles SET rule = 'level', rule_value = '2' WHERE key = 'direzione' AND rule = 'job_title' AND lower(coalesce(rule_value, '')) = 'direttore'");
  });
  // persone nuove: proposta di software per il team IT (non al primo passaggio, quando tutti sarebbero «nuovi»)
  let proposals = 0;
  if (!first) {
    const fresh = rows.filter(r => !prevBy.has(r.email)).map(r => oids.get(r.email));
    if (fresh.length) {
      const { proposeFor } = require('./software-proposals');
      proposals = await proposeFor(db, notifier, fresh, { actorId }).catch(() => 0);
    }
  }
  await gov?.reload();
  if (actorId) fetchPhotos({ db, auth, actorId }).catch(err => console.warn('[organigramma] foto', err.message));
  return { ok: true, source: 'boss', people: rows.length, with_manager: rows.filter(r => r.manager_email).length, changes, new_people: rows.filter(r => !prevBy.has(r.email)).length, proposals, first };
}

// Foto del profilo Microsoft per chi è nell'organigramma e non ha già una foto in Alma (ALM2-124: «foto di tutti»).
// Al massimo max per giro; chi non ha foto si richiede dopo una settimana.
async function fetchPhotos({ db, auth, actorId, max = 80, fetchImpl = fetch }) {
  if (!auth?.msConfigured || !actorId) return 0;
  const { rows } = await db.query(
    `SELECT o.oid FROM org_people o
      WHERE o.oid NOT LIKE 'boss:%' AND o.photo_id IS NULL
        AND (o.photo_checked_at IS NULL OR o.photo_checked_at < now() - interval '7 days')
        AND NOT EXISTS (SELECT 1 FROM users u WHERE (u.oid = o.oid OR lower(u.email) = lower(o.email)) AND u.avatar_id IS NOT NULL)
      ORDER BY o.photo_checked_at NULLS FIRST LIMIT $1`, [max]);
  if (!rows.length) return 0;
  const token = await auth.graphToken(actorId);
  let n = 0;
  for (const { oid } of rows) {
    try {
      const res = await fetchImpl(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(oid)}/photos/240x240/$value`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const data = Buffer.from(await res.arrayBuffer());
        if (sniffImage(data)) {
          const m = await storeImage(db, { ownerId: null, data, width: 240, height: 240 });
          await db.query('UPDATE org_people SET photo_id = $1, photo_checked_at = now() WHERE oid = $2', [m.id, oid]);
          n += 1;
          continue;
        }
      }
    } catch { /* la foto non è indispensabile */ }
    await db.query('UPDATE org_people SET photo_checked_at = now() WHERE oid = $1', [oid]);
  }
  return n;
}

async function previewFromBoss({ db, gov, fetchImpl }) {
  const data = await fetchBoss(fetchImpl ? { fetchImpl } : undefined);
  const rows = peopleFromBoss(data);
  return { ...(await previewRoles({ db, gov, rows })), incarichi: (data.incarichi || []).filter(i => i.attivo !== false).length, bu: riepilogoBu(rows, data.businessUnits) };
}

module.exports = { bossConfigured, fetchBoss, peopleFromBoss, riepilogoBu, suspicious, switchedRoles, syncOrgFromBoss, previewFromBoss, fetchPhotos, recordError };
