#!/usr/bin/env node
// Import del censimento IT (Alma_IT_Censimento_v1.xlsx) nelle tabelle di Alma IT (ALM2-131).
// Idempotente: aggiorna per codice (INT01, FOR06, APP12…), crea le schede che mancano, salta le righe senza codice.
// Ogni foglio va nella sua tabella; «Credenziali» ha una nota sopra l'intestazione (intestazione alla riga 2);
// «Leggimi» e «Scadenze» non si importano (le scadenze sono la vista it_scadenze). Le colonne che non sono campi
// finiscono nelle note della scheda; una colonna che sembra una password non entra mai.
//
//   node scripts/it-import.js seed/Alma_IT_Censimento_v1.xlsx            (DATABASE_URL = database di destinazione)
//   node scripts/it-import.js seed/Alma_IT_Censimento_v1.xlsx --prova    (dice cosa farebbe, senza scrivere)
const fs = require('fs');
const path = require('path');
const { createDb, migrate } = require('../lib/db');
const { readXlsx } = require('../lib/xlsx');
const { sheetsToRows, createItKb, TABLES } = require('../lib/it-kb');

async function importFile(db, file, { userId = null, dryRun = false } = {}) {
  const rows = sheetsToRows(readXlsx(fs.readFileSync(file)));
  const kb = createItKb({ db });
  const out = {};
  for (const [key, list] of Object.entries(rows)) {
    if (dryRun) { out[TABLES[key].label] = { righe: list.length, con_codice: list.filter(r => r.codice).length }; continue; }
    out[TABLES[key].label] = await kb.importRows(key, list, userId, `Import ${path.basename(file)}`);
  }
  return out;
}

if (require.main === module) {
  (async () => {
    const file = process.argv[2];
    if (!file || !fs.existsSync(file)) { console.error('Uso: node scripts/it-import.js <file.xlsx> [--prova]'); process.exit(2); }
    const db = await createDb({ url: process.env.DATABASE_URL });
    await migrate(db);
    const res = await importFile(db, file, { dryRun: process.argv.includes('--prova') });
    console.table(res);
    process.exit(0);
  })().catch(e => { console.error(e.message); process.exit(1); });
}

module.exports = { importFile };
