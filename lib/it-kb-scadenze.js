// Alma IT · avvisi delle scadenze (licenze, contratti, certificati, garanzie) al team IT a 60 e a 30 giorni.
// Una volta sola per soglia (send_log «it:<codice>:<campo>:<data>:<soglia>»), di giorno; la stessa scadenza compare
// anche in «La mia settimana» del team IT nel giorno in cui cade.
const { markSent } = require('./settings');
const { itUserIds } = require('./software-proposals');
const { capAlerts } = require('./it-ai-cruscotto');

const SOGLIE = [30, 60]; // dalla più vicina: a 20 giorni si manda «30», non anche «60» se non era mai partito

function createItScadenze({ db, notifier }) {
  async function tick({ now = new Date() } = {}) {
    const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hour12: false }));
    if (hour < 7 || hour > 19) return 0;
    let sent = await capAlerts(db, notifier).catch(() => 0); // ALM2-132: AI oltre l'80% e il 100% del tetto del mese
    if (!require('./moduli').isOn('it')) return sent; // ALM2-171: Alma IT spento = niente avvisi delle scadenze
    const { rows } = await db.query('SELECT * FROM it_scadenze WHERE giorni BETWEEN 0 AND $1 ORDER BY scadenza', [Math.max(...SOGLIE)]);
    if (!rows.length) return sent;
    const userIds = await itUserIds(db);
    if (!userIds.length) return sent;
    for (const s of rows) {
      const soglia = SOGLIE.find(x => s.giorni <= x);
      const day = String(s.scadenza).slice(0, 10);
      if (!(await markSent(db, `it:${s.codice}:${s.campo}:${day}:${soglia}`))) continue;
      const when = day.split('-').reverse().join('/');
      await notifier?.notify({ userIds, actorId: null, kind: 'it',
        body: `${s.cosa}: scade il ${when} (${s.giorni === 0 ? 'oggi' : s.giorni === 1 ? 'domani' : `tra ${s.giorni} giorni`})`,
        link: `/it/scheda/${s.codice}` }).catch(() => {});
      sent++;
    }
    return sent;
  }
  return { tick, start: (ms = 60 * 60 * 1000) => setInterval(() => tick().catch(err => console.warn('[it] avvisi scadenze', err.message)), ms).unref() };
}

module.exports = { createItScadenze };
