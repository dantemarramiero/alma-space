// «Porta avanti» e «I miei progetti» (canvas v9 approvato da Dante il 19/11/2026):
// - la sala di lancio propone squadra, piano a fasi (con compiti, persone e date) e obiettivo, calcolati dall'opportunità
//   del Radar (scadenza o bando atteso, chi conosce l'ente, BU, ufficio gare) o dall'iniziativa di Nuovi business (gate);
// - «Lancia il progetto» crea un progetto di Alma Space (crm_kind gara/settore): i compiti diventano ticket assegnati
//   (avviso ed email), l'ente entra nel CRM ed è collegato al progetto, l'opportunità resta nel Radar con «in corso»;
// - «I miei progetti»: il portafoglio di chi li segue (miei · del mio team · tutti), la giornata e i compiti della settimana;
// - la testata della scheda del progetto (tappe, quattro numeri) e il rendiconto (obiettivo contro fatto, CSV).
const { HttpError, v } = require('../lib/http');
const { loadSettings, managerOf } = require('../lib/crm-commerciale');
const { relationsFor, pathsOf } = require('../lib/crm-relazioni');
const { addDays } = require('../lib/workdays');
const { markSent } = require('../lib/settings');
const PROC = require('../lib/crm-procedura'); // ALM2-147: numeri della riunione commerciale

const todayRome = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const STEPS = {
  gara: ['Seguo', 'Contatto fatto', 'Gara uscita', 'Offerta', 'Esito'],
  settore: ['G1 · Idea', 'G2 · Mercato e clienti', 'G3 · Cosa ci manca', 'G4 · Piano d\'ingresso', 'Go / No-go'],
  trattativa: ['Seguo', 'Primo incontro', 'Sopralluogo e richiesta', 'Offerta', 'Esito'], // progetto nato da una email (ALM2-55)
};
const PHASE_OF_INITIATIVE = { esplorazione: 0, analisi: 1, piano: 2, ingresso: 3, consolidamento: 4, abbandonata: 0 };
const iso = d => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : null);
const later = (a, b) => (a > b ? a : b);
const num = (x, { min = 0, max = 1e12 } = {}) => { const n = Number(x); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0; };
const csvCell = x => { const s = String(x ?? ''); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function registerCrmProgetti(app, { db, alerts, notifier, posta }) {
  async function people() {
    const { rows } = await db.query('SELECT id, name, email FROM users');
    return rows;
  }
  const nameOf = (users, id) => users.find(u => u.id === id)?.name || '';

  // ── proposta della sala di lancio ─────────────────────────────────────────────────────────────
  async function signalProposal(req, id, users, settings, opts = {}) {
    const { rows: [g] } = await db.query(
      `SELECT g.*, s.name AS subject_name, a.label AS bu_label FROM crm_signals g LEFT JOIN crm_subjects s ON s.id = g.subject_id
         LEFT JOIN crm_asa a ON a.key = g.bu WHERE g.id = $1`, [id]);
    if (!g) throw new HttpError(404, 'Opportunità non trovata');
    if (g.project_id && !opts.ignoreProject) return { already: g.project_id };
    const today = todayRome();
    const me = req.user.id;
    const buManager = managerOf(settings.profiles[g.bu], users)?.id || null;
    const gare = (settings.radar.gare_users || []).filter(uid => users.some(u => u.id === uid && u.active !== false));
    const rel = g.subject_id ? (await relationsFor(db, [g.subject_id], settings.relazioni))[g.subject_id] : null;
    const paths = pathsOf(rel);
    const warm = paths.find(p => p.us);
    const owner = warm?.us?.id === me || !warm ? me : me; // il responsabile è chi lancia; chi conosce l'ente entra in squadra
    const team = [];
    const add = (uid, role, why, on = true) => { if (uid && !team.some(t => t.user_id === uid)) team.push({ user_id: uid, name: nameOf(users, uid), role, why, on }); };
    add(owner, 'responsabile', warm?.us?.id === owner ? `conosce ${warm.contact}${warm.job ? ` (${warm.job})` : ''}` : 'porta avanti l\'opportunità');
    for (const p of paths.filter(x => x.us)) add(p.us.id, 'strada calda', `conosce ${p.contact}${p.job ? ` (${p.job})` : ''}`);
    add(buManager, g.bu_label || 'BU', `responsabile della BU ${g.bu_label || ''}`.trim());
    for (const uid of gare.slice(0, 2)) add(uid, 'ufficio gare', 'requisiti, documenti e offerta');
    // date del piano: dalla scadenza della gara se c'è, se no dal bando atteso, se no a 2–3 mesi
    const deadline = iso(g.deadline);
    const expected = iso(g.expected_on);
    const bando = deadline ? addDays(deadline, -25) : expected || addDays(today, 60);
    const clamp = d => later(d, addDays(today, 1));
    const contactWho = warm?.us?.id || owner;
    const gareWho = gare[0] || owner;
    const techWho = buManager || owner;
    const entity = g.subject_name || g.entity || 'l\'ente';
    const phases = [
      { title: 'Agganciare l\'ente', tasks: [
        { title: warm ? `Chiamare ${warm.contact}` : `Trovare il referente in ${entity}`, owner_id: contactWho, due_date: clamp(addDays(today, 3)) },
        { title: 'Mandare referenze di lavori simili', owner_id: owner, due_date: clamp(addDays(today, 7)) }] },
      { title: 'Prepararsi alla gara', tasks: [
        { title: g.soa?.length ? `Verificare i requisiti SOA ${g.soa.join(', ')}` : 'Verificare requisiti e qualifiche', owner_id: gareWho, due_date: clamp(addDays(today, 14)) },
        { title: 'Sopralluogo', owner_id: techWho, due_date: clamp(addDays(today, 18)) },
        { title: 'Stima costi e margine', owner_id: techWho, due_date: clamp(later(addDays(today, 25), addDays(bando, -5))) }] },
      { title: 'Offerta', tasks: [
        { title: 'Documenti amministrativi', owner_id: gareWho, due_date: clamp(deadline ? addDays(deadline, -7) : addDays(bando, 10)) },
        { title: 'Offerta tecnica ed economica', owner_id: techWho, due_date: clamp(deadline ? addDays(deadline, -3) : addDays(bando, 25)) }] },
      { title: 'Esito', tasks: [
        { title: 'Registrare l\'esito e le lezioni', owner_id: owner, due_date: clamp(addDays(deadline || addDays(bando, 30), 30)) }] },
    ];
    const value = g.amount != null ? Number(g.amount) : 0;
    const probability = Math.max(10, Math.min(70, Math.round((g.score || 0) * 0.45)));
    if (g.source === 'email') return emailProposal(g, { today, owner, team, add, paths, warm, buManager, gare, value });
    return {
      kind: 'gara', source: { type: 'signal', id: g.id }, name: g.title, entity, subject_id: g.subject_id, bu: g.bu, bu_label: g.bu_label || '',
      stage: g.stage, deadline, expected_on: expected, amount: value || null, score: g.score, score_parts: g.score_parts || {}, why: g.why || '',
      warm: rel?.level || '', warm_paths: paths.slice(0, 3).map(p => ({ us: p.us?.name || '', contact: p.contact, job: p.job || '', level: p.level })),
      url: g.url || '', soa: g.soa || [], cig: g.cig || '', region: g.region || '', place: g.place || '',
      owner_id: owner, team, phases, steps: STEPS.gara,
      goal: { value, probability, margin: 12, hours: value >= 5e6 ? 240 : value >= 1e6 ? 160 : 80 },
    };
  }

  // Progetto nato da una email (ALM2-55, tavola C): squadra anche dai colleghi in copia, tappe della trattativa privata,
  // date prese dalla email (scadenza delle offerte, prossimo passo).
  async function emailProposal(g, { today, owner, team, add, paths, warm, buManager, gare, value }) {
    const c = g.concept || {};
    const th = posta ? await posta.threadOfSignal(g.id) : null;
    const knows = uid => paths.find(p => p.us?.id === uid);
    for (const uid of th?.colleague_ids || []) {
      const k = knows(uid);
      add(uid, k ? 'strada calda' : 'in copia', k ? `in copia nella email, conosce ${k.contact}` : 'in copia nella email');
    }
    const kind = c.tipo === 'gara' ? 'gara' : 'trattativa';
    const deadline = iso(g.deadline);
    const clamp = d => later(d, addDays(today, 1));
    const cc = th?.colleague_ids || [];
    const contactWho = cc.find(uid => knows(uid)) || warm?.us?.id || cc[0] || owner;
    const gareWho = gare[0] || owner;
    const techWho = buManager || owner;
    const offer = deadline || addDays(today, 60);
    const entity = g.subject_name || g.entity || 'il cliente';
    const base = {
      kind, source: { type: 'signal', id: g.id, email: true, mail_owner_id: th?.owner_id || null, mail_mode: th?.new_mode || 'approva' }, name: g.title, entity, subject_id: g.subject_id, bu: g.bu, bu_label: g.bu_label || '',
      stage: g.stage, deadline, expected_on: null, amount: value || null, score: g.score, score_parts: {}, why: g.why || '',
      warm: '', warm_paths: paths.slice(0, 3).map(p => ({ us: p.us?.name || '', contact: p.contact, job: p.job || '', level: p.level })),
      url: '', soa: [], cig: '', region: g.region || '', place: g.place || '', concept: c,
      mail: { subject: th?.subject || g.title },
      owner_id: owner, team, steps: STEPS[kind],
      goal: { value, probability: 25, margin: 10, hours: value >= 5e6 ? 120 : value >= 1e6 ? 80 : 40 },
    };
    if (kind === 'trattativa') {
      return { ...base, phases: [
        { title: 'Primo incontro', tasks: [
          { title: /sopralluog/i.test(c.prossimo_passo || '') ? `Sopralluogo con ${entity}` : /incontr|vederci|riunion|call|appuntament/i.test(c.prossimo_passo || '') || !c.prossimo_passo ? `Primo incontro con ${entity}` : c.prossimo_passo.replace(/\?\s*$/, '').slice(0, 180), owner_id: contactWho, due_date: clamp(addDays(today, 5)) },
          ...(!c.committente ? [{ title: 'Capire chi è il committente', owner_id: owner, due_date: clamp(addDays(today, 5)) }] : []),
          { title: 'Mandare referenze di lavori simili', owner_id: owner, due_date: clamp(addDays(today, 7)) }] },
        { title: 'Sopralluogo e richiesta', tasks: [
          { title: 'Leggere il computo e chiedere i documenti', owner_id: techWho, due_date: clamp(later(addDays(today, 18), addDays(offer, -45))) }] },
        { title: 'Offerta', tasks: [
          { title: 'Prezzi, fornitori e offerta', owner_id: gareWho, due_date: clamp(addDays(offer, -7)) }] },
        { title: 'Esito', tasks: [
          { title: `Consegna entro ${offer.split('-').reverse().join('/')}, poi esito e motivo`, owner_id: owner, due_date: clamp(addDays(offer, 30)) }] },
      ] };
    }
    // gara da una email: il piano della gara, con le date dalla scadenza
    return { ...base, phases: [
      { title: 'Agganciare l\'ente', tasks: [{ title: warm ? `Chiamare ${warm.contact}` : `Trovare il referente in ${entity}`, owner_id: contactWho, due_date: clamp(addDays(today, 3)) }] },
      { title: 'Prepararsi alla gara', tasks: [{ title: 'Verificare requisiti e qualifiche', owner_id: gareWho, due_date: clamp(addDays(today, 14)) }, { title: 'Sopralluogo', owner_id: techWho, due_date: clamp(addDays(today, 18)) }] },
      { title: 'Offerta', tasks: [{ title: 'Offerta tecnica ed economica', owner_id: techWho, due_date: clamp(addDays(offer, -3)) }] },
      { title: 'Esito', tasks: [{ title: 'Registrare l\'esito e le lezioni', owner_id: owner, due_date: clamp(addDays(offer, 30)) }] }] };
  }

  async function initiativeProposal(req, id, users) {
    const { rows: [i] } = await db.query('SELECT i.*, a.label AS asa_label FROM crm_initiatives i LEFT JOIN crm_asa a ON a.key = i.asa WHERE i.id = $1', [id]);
    if (!i) throw new HttpError(404, 'Iniziativa non trovata');
    // dal 24/11 (ALM2-79) l'iniziativa ha il progetto da subito: «già portata avanti» = lanciata
    if (i.project_id && i.launched_at) return { already: i.project_id };
    const today = todayRome();
    const owner = i.owner_id || req.user.id;
    const [{ rows: gates }, { rows: tasks }, { rows: targets }] = await Promise.all([
      db.query('SELECT n, question, due_date, decision FROM crm_initiative_gates WHERE initiative_id = $1 ORDER BY n', [id]),
      // i passi che sono già compiti del progetto non si ripropongono (sarebbero doppioni)
      db.query('SELECT title, owner_id, due_date, phase FROM crm_initiative_tasks WHERE initiative_id = $1 AND done_at IS NULL AND ticket_id IS NULL ORDER BY sort, id', [id]),
      db.query('SELECT count(*)::int AS n FROM crm_initiative_targets WHERE initiative_id = $1', [id]).catch(() => ({ rows: [{ n: 0 }] })),
    ]);
    const at = PHASE_OF_INITIATIVE[i.phase] ?? 0;
    const team = [];
    const add = (uid, role, why, on = true) => { if (uid && !team.some(t => t.user_id === uid)) team.push({ user_id: uid, name: nameOf(users, uid), role, why, on }); };
    add(owner, 'responsabile', 'responsabile dell\'iniziativa');
    add(i.sponsor_id, 'sponsor', 'decide ai gate per la direzione');
    for (const t of tasks) add(t.owner_id, 'squadra', 'ha compiti nell\'iniziativa');
    const phaseKeys = ['esplorazione', 'analisi', 'piano', 'ingresso', 'consolidamento'];
    const phases = [1, 2, 3, 4].map(n => {
      const gate = gates.find(x => x.n === n);
      const due = iso(gate?.due_date) || addDays(today, 30 * n);
      const own = tasks.filter(t => t.phase === phaseKeys[n - 1]).map(t => ({ title: t.title, owner_id: t.owner_id || owner, due_date: later(iso(t.due_date) || addDays(due, -7), addDays(today, 1)) }));
      return { title: `G${n} · ${STEPS.settore[n].split(' · ')[1] || ''}`.replace(/ · $/, ''), skip: n - 1 < at,
        tasks: [...own, { title: `Dossier del gate G${n} per la direzione`, owner_id: owner, due_date: later(due, addDays(today, 1)) }] };
    }).filter(p => !p.skip).map(({ skip, ...p }) => p);
    const budget = Number(i.budget_eur) || 0;
    return {
      kind: 'settore', source: { type: 'initiative', id: i.id }, name: i.name, entity: i.asa_label || 'Nuovo settore', subject_id: null, bu: i.asa || '', bu_label: i.asa_label || '',
      description: i.description || '', targets: targets[0]?.n || 0, phase: i.phase, started_on: iso(i.started_on), spent: Number(i.spent_eur) || 0,
      next_gate: gates.find(x => x.n > at && !x.decision) ? { n: gates.find(x => x.n > at && !x.decision).n, due_date: iso(gates.find(x => x.n > at && !x.decision).due_date) } : null,
      owner_id: owner, team, phases, steps: STEPS.settore, step: Math.min(at, 4),
      goal: { value: 0, probability: 0, margin: 0, hours: 80, budget },
    };
  }

  app.get('/api/crm/lancio/proposta', async (req, res) => {
    const [users, settings] = await Promise.all([people(), loadSettings(db)]);
    const out = req.query.signal ? await signalProposal(req, v.int(req.query.signal, 'opportunità', { min: 1 }), users, settings)
      : req.query.initiative ? await initiativeProposal(req, v.int(req.query.initiative, 'iniziativa', { min: 1 }), users)
        : null;
    if (!out) throw new HttpError(400, 'Serve un\'opportunità o un\'iniziativa');
    res.json({ ...out, users: users.filter(u => u.active !== false).map(u => ({ id: u.id, name: u.name })) });
  });

  // ── «Lancia il progetto» ───────────────────────────────────────────────────────────────────────
  async function launch(req, b) {
    const users = await people();
    const known = new Set(users.map(u => u.id));
    const signalId = b.signal_id ? v.int(b.signal_id, 'opportunità', { min: 1 }) : null;
    const initiativeId = b.initiative_id ? v.int(b.initiative_id, 'iniziativa', { min: 1 }) : null;
    if (!signalId === !initiativeId) throw new HttpError(400, 'Serve un\'opportunità o un\'iniziativa');
    const ownerId = known.has(Number(b.owner_id)) ? Number(b.owner_id) : req.user.id;
    const memberIds = [...new Set((Array.isArray(b.member_ids) ? b.member_ids : []).map(Number).filter(id => known.has(id) && id !== ownerId))];
    const today = todayRome();
    const phases = (Array.isArray(b.phases) ? b.phases : []).slice(0, 8).map(p => ({
      title: String(p?.title || '').trim().slice(0, 120),
      tasks: (Array.isArray(p?.tasks) ? p.tasks : []).slice(0, 30).map(t => ({
        title: String(t?.title || '').replace(/\s+/g, ' ').trim().slice(0, 200),
        owner_id: known.has(Number(t?.owner_id)) ? Number(t.owner_id) : ownerId,
        due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(t?.due_date || '')) ? String(t.due_date) : null,
      })).filter(t => t.title),
    })).filter(p => p.title || p.tasks.length);
    const g = b.goal || {};
    const goal = { value: num(g.value), probability: num(g.probability, { max: 100 }), margin: num(g.margin, { max: 100 }), hours: num(g.hours, { max: 100000 }), budget: num(g.budget) };
    const result = await db.tx(async q => {
      let src, kind, name, color, desc, subjectId = null, step = 0;
      if (signalId) {
        const { rows: [s] } = await q.query('SELECT * FROM crm_signals WHERE id = $1 FOR UPDATE', [signalId]);
        if (!s) throw new HttpError(404, 'Opportunità non trovata');
        if (s.project_id) throw new HttpError(409, 'Questa opportunità è già stata portata avanti');
        src = s; kind = (s.source === 'email' || s.source === 'agenda') && (s.concept || {}).tipo !== 'gara' ? 'trattativa' : 'gara'; color = kind === 'trattativa' ? '#E0731A' : '#FF8A26'; // agenda: ALM2-164
        name = String(b.name || s.title).trim().slice(0, 200);
        desc = [s.entity, s.summary || s.why].filter(Boolean).join(' · ').slice(0, 2000);
        subjectId = s.subject_id;
        // l'ente entra nel CRM se non c'è (come lead della BU dell'opportunità)
        if (!subjectId && s.entity) {
          const { rows: [dup] } = await q.query('SELECT id FROM crm_subjects WHERE merged_into IS NULL AND lower(name) = lower($1) LIMIT 1', [s.entity.trim()]);
          if (dup) subjectId = dup.id;
          else {
            const { rows: [n] } = await q.query(
              `INSERT INTO crm_subjects (name, roles, asa, owner_id, lead_why, origin, created_by, created_quick)
               VALUES ($1, '{lead}', $2, $3, $4, 'Radar', $5, true) RETURNING id, lead_stage`,
              [s.entity.trim().slice(0, 200), s.bu ? [s.bu] : [], ownerId, `Dal Radar: ${s.title}`.slice(0, 1000), req.user.id]);
            await q.query('INSERT INTO crm_stage_history (subject_id, from_stage, to_stage, note, user_id) VALUES ($1, NULL, $2, $3, $4)', [n.id, n.lead_stage, 'portata avanti dal Radar', req.user.id]);
            subjectId = n.id;
          }
          await q.query('UPDATE crm_signals SET subject_id = $2 WHERE id = $1', [s.id, subjectId]);
        }
        step = 0;
      } else {
        const { rows: [i] } = await q.query('SELECT * FROM crm_initiatives WHERE id = $1 FOR UPDATE', [initiativeId]);
        if (!i) throw new HttpError(404, 'Iniziativa non trovata');
        if (i.project_id && i.launched_at) throw new HttpError(409, 'Questa iniziativa è già stata portata avanti');
        src = i; kind = 'settore'; color = '#3A3835';
        name = String(b.name || i.name).trim().slice(0, 200);
        desc = String(i.description || '').slice(0, 2000);
        step = Math.min(PHASE_OF_INITIATIVE[i.phase] ?? 0, 4);
      }
      const allDue = phases.flatMap(p => p.tasks.map(t => t.due_date)).filter(Boolean).sort();
      const endDate = allDue.length ? later(allDue[allDue.length - 1], today) : null;
      let pid;
      if (initiativeId && src.project_id) {
        // l'iniziativa ha già il suo progetto (ALM2-79): «Porta avanti» lo fa crescere, compiti ed email restano
        pid = src.project_id;
        await q.query(`UPDATE projects SET name = $2, owner_id = $3, crm_kind = 'settore', crm_goal = $4, crm_step = $5, status = 'active',
                         end_date = CASE WHEN $6::date IS NULL THEN end_date WHEN end_date IS NULL OR end_date < $6::date THEN $6::date ELSE end_date END, updated_at = now() WHERE id = $1`,
          [pid, name, ownerId, JSON.stringify(goal), step, endDate]);
        if (src.owner_id && src.owner_id !== ownerId) await q.query('INSERT INTO project_members (project_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [pid, src.owner_id, req.user.id]);
        await q.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [pid, ownerId]); // il responsabile non è anche membro
      } else {
        const { rows: [p] } = await q.query(
          `INSERT INTO projects (name, description, color, status, start_date, end_date, owner_id, crm_kind, crm_goal, crm_step)
           VALUES ($1, $2, $3, 'active', $4, $5, $6, $7, $8, $9) RETURNING id`,
          [name, desc, color, today, endDate, ownerId, kind, JSON.stringify(goal), step]);
        pid = p.id;
      }
      const add = async uid => q.query('INSERT INTO project_members (project_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [pid, uid, req.user.id]);
      if (ownerId !== req.user.id) await add(req.user.id);
      for (const uid of memberIds) await add(uid);
      // ALM2-85: il piano non diventa più ticket da solo; chi ha un compito nel piano entra nella squadra
      for (const ph of phases) for (const t of ph.tasks) if (t.owner_id !== ownerId) await add(t.owner_id);
      if (subjectId) await q.query("INSERT INTO crm_project_links (project_id, subject_id, linked_by, role) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [pid, subjectId, req.user.id, signalId ? (kind === 'trattativa' ? 'cliente' : 'ente') : '']);
      if (signalId) {
        await q.query(`INSERT INTO crm_project_links (project_id, subject_id, contact_id, role, linked_by)
                       SELECT $1, subject_id, contact_id, role, $3 FROM crm_signal_links WHERE signal_id = $2 ON CONFLICT DO NOTHING`, [pid, signalId, req.user.id]);
      }
      if (signalId) {
        await q.query(`UPDATE crm_signals SET project_id = $2, status = CASE WHEN status IN ('nuovo', 'interessa') THEN 'interessa' ELSE status END,
                         decided_by = COALESCE(decided_by, $3), decided_at = COALESCE(decided_at, now()) WHERE id = $1`, [signalId, pid, req.user.id]);
      } else {
        await q.query('UPDATE crm_initiatives SET project_id = $2, launched_at = now(), updated_at = now() WHERE id = $1', [initiativeId, pid]);
      }
      return { project_id: pid, kind, subject_id: subjectId, source: src.id };
    });
    // progetto nato da una email: la conversazione entra nel progetto (ALM2-55)
    if (signalId && posta) result.mail = await posta.afterLaunch(signalId, result.project_id, req.user.id).catch(err => ({ copied: 0, error: err.message }));
    return result;
  }
  app.post('/api/crm/lancio', async (req, res) => { res.status(201).json(await launch(req, req.body || {})); });

  // ── ALM2-189 (canvas approvato da Dante il 14/12/2026): «Mi interessa» = progetto, nessun altro passo ─────────────
  // Il progetto nasce con la squadra proposta da Alma, il valore del segnale (probabilità vuota) e un solo compito:
  // il «primo passo pronto» del Radar. Niente piano automatico: lo propone Alma solo con «Proponi il piano».
  async function firstTask(pid, { move, fallback, ownerId, userId }) {
    const verb = { telefonata: 'Chiama', incontro: 'Incontra' }[move?.channel] || 'Scrivi a';
    const title = move?.contact ? `${verb} ${move.contact}${move.job ? ` (${move.job})` : ''}` : fallback?.title || '';
    if (!title.trim()) return null;
    const who = Number(move?.owner_id) || Number(fallback?.owner_id) || ownerId;
    const due = (/^\d{4}-\d{2}-\d{2}$/.test(String(move?.due_date || '')) ? String(move.due_date) : null) || fallback?.due_date || addDays(todayRome(), 3);
    const draft = move?.body ? `${move.subject ? `Oggetto: ${move.subject}\n\n` : ''}${move.body}` : '';
    const desc = `Primo passo dal Radar.${draft ? `\n\nBozza pronta:\n${draft}` : ''}`.slice(0, 5000);
    const { rows: [{ pos }] } = await db.query('SELECT COALESCE(MAX(position), 0) AS pos FROM tickets');
    const { rows: [tk] } = await db.query(`INSERT INTO tickets (project_id, title, description, status, due_date, position, created_by)
                                          VALUES ($1, $2, $3, 'todo', $4, $5, $6) RETURNING id`, [pid, title.replace(/\s+/g, ' ').trim().slice(0, 200), desc, due, Number(pos) + 1, userId]);
    await db.query('INSERT INTO ticket_assignees (ticket_id, user_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [tk.id, who, userId]);
    if (who !== ownerId) await db.query('INSERT INTO project_members (project_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [pid, who, userId]);
    return { id: tk.id, assignee_id: who };
  }
  async function launchFromSignal(req, signalId, { move = null, why = 'Ha detto «Mi interessa» nel Radar' } = {}) {
    const [users, settings] = await Promise.all([people(), loadSettings(db)]);
    const r = await signalProposal(req, signalId, users, settings);
    if (r.already) return { project_id: r.already, already: true };
    const ownerId = req.user.id;
    const memberIds = r.team.filter(t => t.on && t.user_id !== ownerId).map(t => t.user_id);
    const out = await launch(req, { signal_id: signalId, owner_id: ownerId, member_ids: memberIds, phases: [], name: r.name, goal: { ...r.goal, probability: 0 } });
    const task = await firstTask(out.project_id, { move, fallback: r.phases?.[0]?.tasks?.[0] || null, ownerId, userId: req.user.id });
    await db.query(`INSERT INTO notes (project_id, kind, title, body, author_id) VALUES ($1, 'decisione', '', $2, $3)`,
      [out.project_id, `${why}: progetto creato${task ? ', con il primo passo come compito' : ''}.`, req.user.id]);
    if (task && notifier && task.assignee_id !== req.user.id) {
      await notifier.notify({ userIds: [task.assignee_id], actorId: req.user.id, kind: 'crm', body: `ti ha dato il primo passo di «${String(r.name).slice(0, 140)}»`, link: `/crm/progetto/${out.project_id}` }).catch(() => {});
    }
    return { ...out, first_task_id: task?.id || null };
  }
  // una volta sola (ALM2-189): i segnali già in «Interessa» senza progetto diventano progetti, responsabile chi aveva deciso
  async function convertOld() {
    if (!(await markSent(db, 'alm2-189:interessa-in-progetti'))) return { skipped: true };
    const { rows } = await db.query(`SELECT g.id, g.decided_by, g.bu, g.first_move FROM crm_signals g
      WHERE g.status = 'interessa' AND g.project_id IS NULL AND NOT g.to_gare ORDER BY g.id`);
    const [users, settings] = await Promise.all([people(), loadSettings(db)]);
    const out = { converted: 0, failed: [] };
    for (const g of rows) {
      const ownerId = users.some(u => u.id === g.decided_by) ? g.decided_by : managerOf(settings.profiles[g.bu], users)?.id;
      if (!ownerId) { out.failed.push({ id: g.id, error: 'nessun responsabile' }); continue; }
      try { await launchFromSignal({ user: { id: ownerId } }, g.id, { move: g.first_move || null }); out.converted++; } catch (err) { out.failed.push({ id: g.id, error: err.message }); }
    }
    if (rows.length) console.log(`[crm] ALM2-189: ${out.converted} segnali in «Interessa» diventati progetti${out.failed.length ? `, ${out.failed.length} no` : ''}`);
    return out;
  }
  // ALM2-195: niente più sala di lancio. Un'iniziativa di Nuovi business parte con le sue fasi (i gate), senza altre domande.
  async function launchInitiative(req, id) {
    const users = await people();
    const r = await initiativeProposal(req, id, users);
    if (r.already) return { project_id: r.already, already: true };
    return launch(req, { initiative_id: id, owner_id: r.owner_id, member_ids: r.team.filter(t => t.on && t.user_id !== r.owner_id).map(t => t.user_id), phases: r.phases, name: r.name, goal: r.goal });
  }
  // POST /api/crm/lancio/subito { signal_id | initiative_id }: crea il progetto e basta (chi apriva la sala di lancio arriva qui)
  app.post('/api/crm/lancio/subito', async (req, res) => {
    const b = req.body || {};
    if (b.signal_id) return res.json(await launchFromSignal(req, v.int(b.signal_id, 'opportunità', { min: 1 }), { why: 'Portata avanti' }));
    if (b.initiative_id) return res.json(await launchInitiative(req, v.int(b.initiative_id, 'iniziativa', { min: 1 })));
    throw new HttpError(400, 'Serve un\'opportunità o un\'iniziativa');
  });
  app.locals.crmLaunch = { fromSignal: launchFromSignal, convertOld };
  if (!process.env.NODE_TEST_CONTEXT) setTimeout(() => convertOld().catch(err => console.warn('[crm] ALM2-189 conversione', err.message)), 15000).unref?.();

  // «Proponi il piano» (ALM2-189): solo su richiesta. Alma propone fasi e compiti dal segnale; diventano compiti quelli scelti.
  async function projectSignal(id) {
    const { rows: [g] } = await db.query('SELECT id FROM crm_signals WHERE project_id = $1 ORDER BY id LIMIT 1', [id]);
    if (!g) throw new HttpError(400, 'Il piano si propone solo per i progetti nati dal Radar');
    return g.id;
  }
  app.get('/api/crm/progetti/:id/piano-proposto', async (req, res) => {
    const id = v.int(req.params.id, 'progetto', { min: 1 });
    await crmProject(req, id);
    const [users, settings] = await Promise.all([people(), loadSettings(db)]);
    const r = await signalProposal(req, await projectSignal(id), users, settings, { ignoreProject: true });
    // i compiti che il progetto ha già (es. il primo passo) non si ripropongono
    const { rows: have } = await db.query('SELECT lower(title) AS t FROM tickets WHERE project_id = $1', [id]);
    const had = new Set(have.map(x => x.t));
    const phases = (r.phases || []).map(ph => ({ ...ph, tasks: ph.tasks.filter(t => !had.has(String(t.title).toLowerCase())) })).filter(ph => ph.tasks.length);
    res.json({ phases, users: users.filter(u => u.active !== false).map(u => ({ id: u.id, name: u.name })) });
  });
  app.post('/api/crm/progetti/:id/piano', async (req, res) => {
    const id = v.int(req.params.id, 'progetto', { min: 1 });
    await crmProject(req, id);
    const { rows: [p] } = await db.query('SELECT owner_id FROM projects WHERE id = $1', [id]);
    const { rows: [m] } = await db.query('SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2', [id, req.user.id]);
    if (!req.crm?.admin && p.owner_id !== req.user.id && !m) throw new HttpError(403, 'Il piano lo aggiunge chi lavora al progetto');
    const users = await people();
    const known = new Set(users.map(u => u.id));
    const phases = (Array.isArray(req.body?.phases) ? req.body.phases : []).slice(0, 8);
    let n = 0;
    await db.tx(async q => {
      for (const [pi, ph] of phases.entries()) {
        for (const t of (Array.isArray(ph?.tasks) ? ph.tasks : []).slice(0, 30)) {
          const title = String(t?.title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
          if (!title) continue;
          const who = known.has(Number(t.owner_id)) ? Number(t.owner_id) : p.owner_id;
          const due = /^\d{4}-\d{2}-\d{2}$/.test(String(t.due_date || '')) ? String(t.due_date) : null;
          const { rows: [{ pos }] } = await q.query('SELECT COALESCE(MAX(position), 0) AS pos FROM tickets');
          const { rows: [tk] } = await q.query(`INSERT INTO tickets (project_id, title, description, status, due_date, position, created_by, crm_phase)
            VALUES ($1, $2, $3, 'todo', $4, $5, $6, $7) RETURNING id`, [id, title, String(ph.title || '').slice(0, 120) ? `Fase: ${String(ph.title).slice(0, 120)}` : '', due, Number(pos) + 1, req.user.id, pi]);
          await q.query('INSERT INTO ticket_assignees (ticket_id, user_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [tk.id, who, req.user.id]);
          if (who !== p.owner_id) await q.query('INSERT INTO project_members (project_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, who, req.user.id]);
          n++;
        }
      }
      if (!n) throw new HttpError(400, 'Scegli almeno un compito');
    });
    res.status(201).json({ created: n });
  });

  // «Passa a un'altra BU» (ALM2-189, tavola D): stesso progetto, cambiano BU e responsabile; chi lo seguiva resta in squadra
  app.get('/api/crm/progetti/:id/bu', async (req, res) => {
    const id = v.int(req.params.id, 'progetto', { min: 1 });
    await crmProject(req, id);
    const [settings, users, { rows: asa }] = await Promise.all([loadSettings(db), people(), db.query('SELECT key, label FROM crm_asa ORDER BY sort, label')]);
    const { rows: [p] } = await db.query(`SELECT p.owner_id, ${PROJECT_BU} AS bu FROM projects p WHERE p.id = $1`, [id]);
    res.json({ bu: p.bu, owner_id: p.owner_id, owner_name: nameOf(users, p.owner_id),
      can_move: p.owner_id === req.user.id || await canDecide(req, p.bu, settings, users),
      options: asa.filter(a => settings.profiles[a.key]).map(a => { const m = managerOf(settings.profiles[a.key], users); return { key: a.key, label: a.label, manager_id: m?.id || null, manager_name: m?.name || '' }; }),
      users: users.filter(u => u.active !== false).map(u => ({ id: u.id, name: u.name })) });
  });
  app.post('/api/crm/progetti/:id/bu', async (req, res) => {
    const id = v.int(req.params.id, 'progetto', { min: 1 });
    await crmProject(req, id);
    const b = req.body || {};
    const [settings, users] = await Promise.all([loadSettings(db), people()]);
    const { rows: [p] } = await db.query(`SELECT p.name, p.owner_id, ${PROJECT_BU} AS bu FROM projects p WHERE p.id = $1`, [id]);
    if (p.owner_id !== req.user.id && !(await canDecide(req, p.bu, settings, users))) throw new HttpError(403, 'La sposta il responsabile del progetto, quello della BU o la direzione');
    const bu = String(b.bu || '');
    const { rows: [asa] } = await db.query('SELECT key, label FROM crm_asa WHERE key = $1', [bu]);
    if (!asa) throw new HttpError(400, 'Scegli la BU');
    if (bu === p.bu) throw new HttpError(409, 'Il progetto è già di questa BU');
    const known = new Set(users.map(u => u.id));
    const ownerId = known.has(Number(b.owner_id)) ? Number(b.owner_id) : managerOf(settings.profiles[bu], users)?.id || p.owner_id;
    const keepOld = b.keep_old !== false;
    const note = String(b.note || '').trim().slice(0, 1000);
    const { rows: [from] } = await db.query('SELECT label FROM crm_asa WHERE key = $1', [p.bu || '']);
    const fromLabel = from?.label || p.bu || 'nessuna BU';
    await db.tx(async q => {
      await q.query('UPDATE crm_signals SET bu = $2 WHERE project_id = $1', [id, bu]);
      await q.query('UPDATE crm_initiatives SET asa = $2 WHERE project_id = $1', [id, bu]);
      await q.query('UPDATE projects SET owner_id = $2, updated_at = now() WHERE id = $1', [id, ownerId]);
      await q.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [id, ownerId]); // il responsabile non è anche membro
      if (p.owner_id !== ownerId && keepOld) await q.query('INSERT INTO project_members (project_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, p.owner_id, req.user.id]);
      // le aziende collegate aggiungono la BU nuova tra le loro (le altre restano)
      await q.query(`UPDATE crm_subjects s SET asa = array_append(s.asa, $2) FROM crm_project_links l
                      WHERE l.project_id = $1 AND l.subject_id = s.id AND NOT ($2 = ANY(s.asa))`, [id, bu]);
      const who = users.find(u => u.id === req.user.id)?.name || '';
      await q.query(`INSERT INTO notes (project_id, kind, title, body, author_id) VALUES ($1, 'decisione', $2, $3, $4)`,
        [id, `Passato da ${fromLabel} a ${asa.label}`, `Passato da ${fromLabel} a ${asa.label}${who ? ` da ${who}` : ''}. Responsabile: ${nameOf(users, ownerId)}.${note ? `\nPerché: ${note}` : ''}`, req.user.id]);
    });
    if (notifier && ownerId !== req.user.id) {
      await notifier.notify({ userIds: [ownerId], actorId: req.user.id, kind: 'crm', body: `ti ha passato «${String(p.name).slice(0, 140)}» (da ${fromLabel} a ${asa.label})`, link: `/crm/progetto/${id}` }).catch(() => {});
    }
    res.json({ ok: true, bu, bu_label: asa.label, owner_id: ownerId });
  });

  // ── dati di un progetto del CRM (testata della scheda, carte di «I miei progetti», rendiconto) ─────────
  async function summaries(projectIds, users) {
    if (!projectIds.length) return [];
    const today = todayRome();
    const [{ rows: ps }, { rows: tk }, { rows: mem }, { rows: sigs }, { rows: inits }, { rows: meet }] = await Promise.all([
      db.query('SELECT id, name, owner_id, status, crm_kind, crm_goal, crm_step, start_date, end_date, created_at FROM projects WHERE id = ANY($1::int[])', [projectIds]),
      db.query(`SELECT t.id, t.project_id, t.title, t.status, t.due_date, t.crm_phase, t.hours_actual, t.hours_estimated, t.updated_at,
                       COALESCE(array_agg(a.user_id) FILTER (WHERE a.user_id IS NOT NULL), '{}') AS assignee_ids
                  FROM tickets t LEFT JOIN ticket_assignees a ON a.ticket_id = t.id WHERE t.project_id = ANY($1::int[]) GROUP BY t.id`, [projectIds]),
      db.query('SELECT project_id, user_id FROM project_members WHERE project_id = ANY($1::int[])', [projectIds]),
      db.query(`SELECT g.id, g.project_id, g.title, g.entity, g.bu, g.amount, g.deadline, g.expected_on, g.stage, g.score, g.source, s.name AS subject_name, a.label AS bu_label
                  FROM crm_signals g LEFT JOIN crm_subjects s ON s.id = g.subject_id LEFT JOIN crm_asa a ON a.key = g.bu WHERE g.project_id = ANY($1::int[])`, [projectIds]),
      db.query(`SELECT i.id, i.project_id, i.name, i.asa, i.phase, i.budget_eur, i.spent_eur, i.launched_at, a.label AS asa_label,
                       (SELECT json_build_object('n', gg.n, 'due_date', gg.due_date) FROM crm_initiative_gates gg WHERE gg.initiative_id = i.id AND gg.decision = '' AND gg.n > 0 ORDER BY gg.n LIMIT 1) AS next_gate
                  FROM crm_initiatives i LEFT JOIN crm_asa a ON a.key = i.asa WHERE i.project_id = ANY($1::int[])`, [projectIds]),
      db.query("SELECT project_id, count(*)::int AS n, min(start_at) FILTER (WHERE start_at >= (now() AT TIME ZONE 'Europe/Rome')) AS next_at FROM project_meetings WHERE project_id = ANY($1::int[]) GROUP BY project_id", [projectIds]).catch(() => ({ rows: [] })),
    ]);
    return ps.map(p => {
      const tasks = tk.filter(t => t.project_id === p.id);
      const open = tasks.filter(t => t.status !== 'done');
      const late = open.filter(t => t.due_date && iso(t.due_date) < today);
      const next = open.filter(t => t.due_date).sort((a, b) => iso(a.due_date).localeCompare(iso(b.due_date)))[0] || open[0] || null;
      const sig = sigs.find(s => s.project_id === p.id);
      const ini = inits.find(i => i.project_id === p.id);
      const goal = p.crm_goal || {};
      const hours = tasks.reduce((s, t) => s + (Number(t.hours_actual) || 0), 0);
      const team = [p.owner_id, ...mem.filter(m => m.project_id === p.id).map(m => m.user_id)].filter((x, i, a) => x && a.indexOf(x) === i);
      const m = meet.find(x => x.project_id === p.id);
      return {
        id: p.id, name: p.name, kind: p.crm_kind, status: p.status, owner_id: p.owner_id, owner_name: nameOf(users, p.owner_id),
        step: p.crm_step, steps: STEPS[p.crm_kind] || STEPS.gara, goal,
        weighted: Math.round((Number(goal.value) || 0) * (Number(goal.probability) || 0) / 100),
        tasks_total: tasks.length, tasks_done: tasks.length - open.length, tasks_late: late.length,
        pct: tasks.length ? Math.round(100 * (tasks.length - open.length) / tasks.length) : 0,
        hours: Math.round(hours * 10) / 10,
        next: next ? { id: next.id, title: next.title, due_date: iso(next.due_date), who: nameOf(users, next.assignee_ids[0]), late: Boolean(next.due_date && iso(next.due_date) < today) } : null,
        team: team.map(id => ({ id, name: nameOf(users, id) })),
        meetings: m?.n || 0, next_meeting: m?.next_at || null,
        source: sig ? { type: 'signal', id: sig.id, email: sig.source === 'email', entity: sig.subject_name || sig.entity || '', bu: sig.bu, bu_label: sig.bu_label || '', amount: sig.amount != null ? Number(sig.amount) : null,
          deadline: iso(sig.deadline), expected_on: iso(sig.expected_on), stage: sig.stage, score: sig.score }
          : ini ? { type: 'initiative', id: ini.id, entity: ini.asa_label || '', bu: ini.asa || '', bu_label: ini.asa_label || '', budget: Number(ini.budget_eur) || 0,
            spent: Number(ini.spent_eur) || 0, phase: ini.phase, launched: Boolean(ini.launched_at), next_gate: ini.next_gate ? { n: ini.next_gate.n, due_date: iso(ini.next_gate.due_date) } : null }
            : null,
      };
    });
  }

  async function myBus(userId) {
    const [settings, users] = await Promise.all([loadSettings(db), people()]);
    return Object.entries(settings.profiles).filter(([, p]) => managerOf(p, users)?.id === userId).map(([k]) => k);
  }

  // ALM2-159: i miei progetti del CRM (stessa scelta di «Miei») con il riassunto, per la Dashboard commerciale
  async function mine(userId) {
    const { rows } = await db.query(`SELECT p.id FROM projects p WHERE p.crm_kind <> '' AND p.status <> 'archived'
      AND NOT EXISTS (SELECT 1 FROM crm_initiatives ni WHERE ni.project_id = p.id AND ni.launched_at IS NULL)
      AND (p.owner_id = $1 OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $1))`, [userId]);
    return summaries(rows.map(r => r.id), await people());
  }
  // ALM2-162: tutti i progetti del CRM dell'azienda, per la vista della direzione
  async function all() {
    const { rows } = await db.query(`SELECT p.id FROM projects p WHERE p.crm_kind <> '' AND p.status <> 'archived'
      AND NOT EXISTS (SELECT 1 FROM crm_initiatives ni WHERE ni.project_id = p.id AND ni.launched_at IS NULL)`);
    return summaries(rows.map(r => r.id), await people());
  }
  app.locals.crmProgetti = { mine, all };

  app.get('/api/crm/progetti', async (req, res) => {
    const vista = ['miei', 'team', 'tutti'].includes(req.query.vista) ? req.query.vista : 'miei';
    const me = req.user.id;
    const users = await people();
    let ids;
    if (vista === 'miei') {
      ({ rows: ids } = await db.query(`SELECT p.id FROM projects p WHERE p.crm_kind <> '' AND p.status <> 'archived'
        AND NOT EXISTS (SELECT 1 FROM crm_initiatives ni WHERE ni.project_id = p.id AND ni.launched_at IS NULL)
        AND (p.owner_id = $1 OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $1))`, [me]));
    } else if (vista === 'team') {
      const bus = await myBus(me);
      ({ rows: ids } = await db.query(`SELECT p.id FROM projects p WHERE p.crm_kind <> '' AND p.status <> 'archived'
        AND NOT EXISTS (SELECT 1 FROM crm_initiatives ni WHERE ni.project_id = p.id AND ni.launched_at IS NULL) AND (
          EXISTS (SELECT 1 FROM crm_signals g WHERE g.project_id = p.id AND g.bu = ANY($1::text[]))
          OR EXISTS (SELECT 1 FROM crm_initiatives i WHERE i.project_id = p.id AND i.asa = ANY($1::text[]))
          OR p.owner_id = $2 OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $2))`, [bus, me]));
    } else {
      ({ rows: ids } = await db.query(`SELECT p.id FROM projects p WHERE p.crm_kind <> '' AND p.status <> 'archived'
        AND NOT EXISTS (SELECT 1 FROM crm_initiatives ni WHERE ni.project_id = p.id AND ni.launched_at IS NULL)`));
    }
    // can_manage (ALM2-90): il menu «⋯» delle card (Modifica / Elimina) solo per il responsabile e la direzione
    const list = (await summaries(ids.map(r => r.id), users)).map(p => ({ ...p, can_manage: Boolean(req.crm.admin || p.owner_id === me) }));
    const today = todayRome();
    const weekEnd = addDays(today, 7);
    // i miei compiti dei progetti del CRM: in ritardo, oggi e questa settimana
    const { rows: mine } = await db.query(
      `SELECT t.id, t.title, t.due_date, t.status, p.id AS project_id, p.name AS project_name
         FROM tickets t JOIN ticket_assignees a ON a.ticket_id = t.id AND a.user_id = $1 JOIN projects p ON p.id = t.project_id AND p.crm_kind <> ''
        WHERE t.status <> 'done' AND (t.due_date IS NULL OR t.due_date <= $2) ORDER BY t.due_date NULLS LAST, t.id LIMIT 40`, [me, weekEnd]);
    const { rows: meetings } = await db.query(
      `SELECT m.id, m.subject, m.start_at, m.end_at, m.location, p.id AS project_id, p.name AS project_name
         FROM project_meetings m JOIN projects p ON p.id = m.project_id AND p.crm_kind <> ''
        WHERE m.start_at::date = $1::date
          AND (p.owner_id = $2 OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $2))
        ORDER BY m.start_at`, [today, me]).catch(() => ({ rows: [] }));
    res.json({
      vista, projects: list,
      tasks: mine.map(t => ({ ...t, due_date: iso(t.due_date), late: Boolean(t.due_date && iso(t.due_date) < today), today: iso(t.due_date) === today })),
      meetings,
    });
  });

  // ── Riunione commerciale del mese (ALM2-147, canvas approvato 09/12/2026, tavola B) ───────────────────────────
  // Ogni BU mostra i progetti (pre-opportunità) che porta avanti: quattro numeri contro il mese prima, i progetti con
  // cosa è successo nel mese e il prossimo passo, e «Da decidere in questa riunione» (fermi da 30 giorni o senza passo).
  // La vedono tutti; continuare, cambiare responsabile o chiudere spetta alla direzione e al responsabile della BU.
  const PROJECT_BU = `COALESCE((SELECT g.bu FROM crm_signals g WHERE g.project_id = p.id LIMIT 1), (SELECT i.asa FROM crm_initiatives i WHERE i.project_id = p.id LIMIT 1), '')`;
  async function canDecide(req, bu, settings, users) {
    if (req.crm.admin) return true;
    return Boolean(bu && managerOf(settings.profiles[bu], users)?.id === req.user.id);
  }
  app.get('/api/crm/riunione', async (req, res) => {
    const today = todayRome();
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.month || '')) ? String(req.query.month) : today.slice(0, 7);
    if (month > today.slice(0, 7)) throw new HttpError(400, 'Il mese non è ancora arrivato');
    const [settings, users, { rows: labels }] = await Promise.all([loadSettings(db), people(), db.query('SELECT key, label FROM crm_asa')]);
    const labelOf = k => labels.find(a => a.key === k)?.label || k || 'Senza BU';
    const { rows: all } = await db.query(`SELECT p.id, ${PROJECT_BU} AS bu FROM projects p WHERE p.crm_kind <> '' AND p.status <> 'archived'
      AND NOT EXISTS (SELECT 1 FROM crm_initiatives ni WHERE ni.project_id = p.id AND ni.launched_at IS NULL)`);
    const bu = req.query.bu && Object.keys(settings.profiles).includes(String(req.query.bu)) ? String(req.query.bu) : '';
    const counts = {};
    for (const r of all) if (r.bu) counts[r.bu] = (counts[r.bu] || 0) + 1;
    const ids = all.filter(r => !bu || r.bu === bu).map(r => r.id);
    const buOf = Object.fromEntries(all.map(r => [r.id, r.bu]));
    const { from, to, prev } = PROC.monthRange(month);
    const list = await summaries(ids, users);
    // cosa è successo nel mese e l'ultimo movimento di ogni progetto
    const [{ rows: act }, { rows: last }] = ids.length ? await Promise.all([
      db.query(`SELECT p.id,
          (SELECT count(*)::int FROM project_meetings m WHERE m.project_id = p.id AND m.start_at >= $2::date AND m.start_at < $3::date) AS meetings,
          (SELECT count(*)::int FROM project_emails e WHERE e.project_id = p.id AND e.sent_at >= $2::date AND e.sent_at < $3::date) AS emails,
          (SELECT count(*)::int FROM notes n WHERE n.project_id = p.id AND n.deleted_at IS NULL AND n.note_date >= $2::date AND n.note_date < $3::date) AS notes,
          (SELECT count(*)::int FROM tickets t WHERE t.project_id = p.id AND t.status = 'done' AND t.updated_at >= $2::date AND t.updated_at < $3::date) AS done,
          (SELECT count(*)::int FROM tickets t WHERE t.project_id = p.id AND t.created_at >= $2::date AND t.created_at < $3::date) AS added
        FROM projects p WHERE p.id = ANY($1::int[])`, [ids, from, to]),
      db.query(`SELECT p.id, GREATEST(p.created_at,
          (SELECT max(t.updated_at) FROM tickets t WHERE t.project_id = p.id),
          (SELECT max(n.created_at) FROM notes n WHERE n.project_id = p.id AND n.deleted_at IS NULL),
          (SELECT max(m.start_at) FROM project_meetings m WHERE m.project_id = p.id AND m.start_at <= now()),
          (SELECT max(e.sent_at) FROM project_emails e WHERE e.project_id = p.id)) AS at
        FROM projects p WHERE p.id = ANY($1::int[])`, [ids]),
    ]) : [{ rows: [] }, { rows: [] }];
    const projects = await Promise.all(list.map(async p => {
      const a = act.find(x => x.id === p.id) || {};
      const at = last.find(x => x.id === p.id)?.at;
      const idle = at ? Math.floor((Date.now() - new Date(at).getTime()) / 864e5) : null;
      const b = buOf[p.id] || '';
      return { ...p, bu: b, bu_label: labelOf(b), month: { meetings: a.meetings || 0, emails: a.emails || 0, notes: a.notes || 0, done: a.done || 0, added: a.added || 0 },
        idle_days: idle, no_next: !(p.next && p.next.due_date), can_decide: await canDecide(req, b, settings, users) || p.owner_id === req.user.id };
    }));
    projects.sort((x, y) => (Number(x.no_next) - Number(y.no_next)) || (Number(y.goal?.value || 0) - Number(x.goal?.value || 0)));
    // i quattro numeri contro il mese prima (le BU di chi guarda: tutte o quella scelta)
    const days = PROC.decideDays(settings);
    const scopeBus = bu ? [bu] : Object.keys(settings.profiles);
    const [cur, before] = await Promise.all([PROC.monthKpis(db, scopeBus, month, days), PROC.monthKpis(db, scopeBus, prev, days)]);
    const noNext = projects.filter(p => p.no_next).length;
    if (month === today.slice(0, 7)) {
      await db.query(`INSERT INTO crm_riunione_snap (month, bu, no_next) VALUES ($1, $2, $3)
        ON CONFLICT (month, bu) DO UPDATE SET no_next = EXCLUDED.no_next, seen_at = now()`, [month, bu, noNext]);
    }
    const snap = async m => (await db.query('SELECT no_next FROM crm_riunione_snap WHERE month = $1 AND bu = $2', [m, bu])).rows[0]?.no_next ?? null;
    const noNextShown = month === today.slice(0, 7) ? noNext : await snap(month);
    res.json({
      month, prev, current: month === today.slice(0, 7), bu, bu_label: bu ? labelOf(bu) : '', days,
      bus: Object.entries(counts).map(([k, n]) => ({ bu: k, label: labelOf(k), projects: n })).sort((a, b) => b.projects - a.projects || a.label.localeCompare(b.label)),
      total_projects: all.filter(r => r.bu).length,
      kpis: {
        late: { n: cur.late, prev: before.late },
        expired: { n: cur.expired, prev: before.expired },
        taken: { n: cur.taken, prev: before.taken },
        no_next: { n: noNextShown, prev: await snap(prev) },
      },
      projects,
      decide: projects.filter(p => p.no_next || (p.idle_days != null && p.idle_days > 30)),
      portfolio: req.app.locals.crmObiettivi ? await req.app.locals.crmObiettivi.portfolio(bu) : null, // ALM2-148 (tavola D)
      remove_reasons: req.app.locals.crmObiettivi?.REMOVE_REASONS,
    });
  });

  // alla riunione: chiudere un progetto come «rimandato» o «perso» (resta archiviato col perché)
  app.post('/api/crm/progetti/:id/chiudi', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    await crmProject(req, id);
    const b = req.body || {};
    if (!['rimandato', 'perso'].includes(b.outcome)) throw new HttpError(400, 'Scegli rimandato o perso');
    const [settings, users] = await Promise.all([loadSettings(db), people()]);
    const { rows: [p] } = await db.query(`SELECT p.owner_id, ${PROJECT_BU} AS bu FROM projects p WHERE p.id = $1`, [id]);
    if (p.owner_id !== req.user.id && !(await canDecide(req, p.bu, settings, users))) throw new HttpError(403, 'Chiude il responsabile del progetto, quello della BU o la direzione');
    await db.query(`UPDATE projects SET crm_closed = $2, crm_closed_at = now(), crm_closed_note = $3, status = 'archived', updated_at = now() WHERE id = $1`,
      [id, b.outcome, String(b.note || '').trim().slice(0, 1000)]);
    res.json({ ok: true });
  });

  // alla riunione: cambiare il responsabile del progetto (direzione e responsabile della BU); chi lo seguiva resta in squadra
  app.post('/api/crm/progetti/:id/responsabile', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    await crmProject(req, id);
    const ownerId = v.int((req.body || {}).owner_id, 'responsabile', { min: 1 });
    const [settings, users] = await Promise.all([loadSettings(db), people()]);
    if (!users.some(u => u.id === ownerId)) throw new HttpError(400, 'Persona non trovata');
    const { rows: [p] } = await db.query(`SELECT p.owner_id, p.name, ${PROJECT_BU} AS bu FROM projects p WHERE p.id = $1`, [id]);
    if (!(await canDecide(req, p.bu, settings, users))) throw new HttpError(403, 'Cambia il responsabile quello della BU o la direzione');
    if (p.owner_id === ownerId) return res.json({ ok: true });
    await db.tx(async q => {
      await q.query('UPDATE projects SET owner_id = $2, updated_at = now() WHERE id = $1', [id, ownerId]);
      await q.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [id, ownerId]);
      if (p.owner_id) await q.query('INSERT INTO project_members (project_id, user_id) SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2)', [id, p.owner_id]);
    });
    if (notifier && ownerId !== req.user.id) {
      await Promise.resolve(notifier.notify({ userIds: [ownerId], actorId: req.user.id, kind: 'crm', body: `ti ha affidato il progetto «${p.name}»`, link: `/crm/progetto/${id}` })).catch(() => {});
    }
    res.json({ ok: true });
  });

  async function crmProject(req, id) {
    const { rows: [p] } = await db.query('SELECT id, crm_kind FROM projects WHERE id = $1', [id]);
    if (!p || !p.crm_kind) throw new HttpError(404, 'Non è un progetto del CRM');
    return p;
  }
  app.get('/api/crm/progetti/:id', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    await crmProject(req, id);
    const users = await people();
    const [s] = await summaries([id], users);
    const { rows: links } = await db.query(
      `SELECT l.subject_id, l.contact_id, s.name AS subject_name, s.roles, trim(concat_ws(' ', c.first_name, c.last_name)) AS contact_name
         FROM crm_project_links l LEFT JOIN crm_subjects s ON s.id = l.subject_id LEFT JOIN crm_contacts c ON c.id = l.contact_id
        WHERE l.project_id = $1 ORDER BY l.created_at`, [id]);
    res.json({ ...s, links });
  });

  // tappa raggiunta (Seguo → … → Esito; G1 → … → Go/No-go) e obiettivo: chi gestisce il progetto
  app.patch('/api/crm/progetti/:id', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    await crmProject(req, id);
    const { rows: [p] } = await db.query(
      'SELECT owner_id, crm_goal, EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = $1 AND m.user_id = $2) AS member FROM projects WHERE id = $1', [id, req.user.id]);
    if (!req.crm.admin && p.owner_id !== req.user.id && !p.member) throw new HttpError(403, 'Solo chi è nel progetto può cambiarlo');
    const b = req.body || {};
    if (b.step !== undefined) await db.query('UPDATE projects SET crm_step = $2, updated_at = now() WHERE id = $1', [id, v.int(b.step, 'tappa', { min: 0, max: 4 })]);
    if (b.goal && typeof b.goal === 'object') {
      const g = { ...(p.crm_goal || {}) };
      for (const k of ['value', 'probability', 'margin', 'hours', 'budget']) if (b.goal[k] !== undefined) g[k] = num(b.goal[k], { max: ['probability', 'margin'].includes(k) ? 100 : 1e12 });
      await db.query('UPDATE projects SET crm_goal = $2, updated_at = now() WHERE id = $1', [id, JSON.stringify(g)]);
    }
    const [s] = await summaries([id], await people());
    res.json(s);
  });

  // Elimina il progetto del CRM (ALM2-90): responsabile e direzione. Se nasce da un Nuovo business se ne va anche
  // l'iniziativa (altrimenti alla riapertura se ne creerebbe un altro); una gara resta nel Radar, i compiti senza progetto.
  app.delete('/api/crm/progetti/:id', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    await crmProject(req, id);
    const { rows: [p] } = await db.query('SELECT owner_id FROM projects WHERE id = $1', [id]);
    if (!req.crm.admin && p.owner_id !== req.user.id) throw new HttpError(403, 'Solo il responsabile del progetto o la direzione lo eliminano');
    const initiative = await db.tx(async q => {
      const { rowCount } = await q.query('DELETE FROM crm_initiatives WHERE project_id = $1', [id]);
      await q.query('DELETE FROM projects WHERE id = $1', [id]);
      return rowCount > 0;
    });
    res.json({ ok: true, initiative });
  });

  // rendiconto: obiettivo contro fatto, compiti per fase e ore per persona (anche in CSV)
  app.get('/api/crm/progetti/:id/rendiconto', async (req, res) => {
    const id = v.int(req.params.id, 'id', { min: 1 });
    await crmProject(req, id);
    const users = await people();
    const [s] = await summaries([id], users);
    const { rows: tasks } = await db.query(
      `SELECT t.id, t.title, t.status, t.due_date, t.crm_phase, t.hours_actual, t.updated_at, t.description,
              COALESCE(array_agg(a.user_id) FILTER (WHERE a.user_id IS NOT NULL), '{}') AS assignee_ids
         FROM tickets t LEFT JOIN ticket_assignees a ON a.ticket_id = t.id WHERE t.project_id = $1 GROUP BY t.id ORDER BY t.crm_phase NULLS LAST, t.due_date NULLS LAST, t.id`, [id]);
    const [{ rows: [{ notes }] }, { rows: [{ meetings }] }] = await Promise.all([
      db.query('SELECT count(*)::int AS notes FROM notes WHERE project_id = $1', [id]).catch(() => ({ rows: [{ notes: 0 }] })),
      db.query('SELECT count(*)::int AS meetings FROM project_meetings WHERE project_id = $1', [id]).catch(() => ({ rows: [{ meetings: 0 }] })),
    ]);
    const byPerson = {};
    for (const t of tasks) for (const uid of t.assignee_ids) {
      const r = byPerson[uid] || (byPerson[uid] = { id: uid, name: nameOf(users, uid), tasks: 0, done: 0, hours: 0 });
      r.tasks += 1; if (t.status === 'done') r.done += 1; r.hours += (Number(t.hours_actual) || 0) / t.assignee_ids.length;
    }
    const rows = tasks.map(t => ({ id: t.id, title: t.title, status: t.status, phase: t.crm_phase, due_date: iso(t.due_date), hours: Number(t.hours_actual) || 0,
      who: t.assignee_ids.map(uid => nameOf(users, uid)).filter(Boolean).join(', '), done_at: t.status === 'done' ? iso(t.updated_at) : null }));
    if (req.query.formato === 'csv') {
      const head = ['Fase', 'Compito', 'Chi', 'Scadenza', 'Stato', 'Fatto il', 'Ore'];
      const STATO = { todo: 'Da fare', doing: 'In corso', review: 'In revisione', done: 'Fatto' };
      const lines = [
        [`Rendiconto · ${s.name}`], [`Obiettivo: valore ${s.goal.value || 0} € · probabilità ${s.goal.probability || 0}% · ore ${s.goal.hours || 0}`],
        [`Fatto: ${s.tasks_done} compiti su ${s.tasks_total} · ${s.hours} ore · ${meetings} incontri · ${notes} note`], [],
        head, ...rows.map(r => [r.phase || '', r.title, r.who, r.due_date || '', STATO[r.status] || r.status, r.done_at || '', String(r.hours).replace('.', ',')])];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="rendiconto-progetto-${id}.csv"`);
      return res.send(`﻿${lines.map(l => l.map(csvCell).join(';')).join('\r\n')}\r\n`);
    }
    res.json({ project: s, tasks: rows, people: Object.values(byPerson).map(p => ({ ...p, hours: Math.round(p.hours * 10) / 10 })), notes, meetings });
  });
}

module.exports = { registerCrmProgetti, STEPS };
