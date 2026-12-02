// Atera (RMM del team IT): i computer con l'agente, in SOLA LETTURA, per legarli alle persone in Alma IT.
// Chiave API di Atera in ATERA_API_KEY (la mette Dante su Railway; Alma Space non la mostra mai).
// API v3: GET https://app.atera.com/api/v3/agents?page=N&itemsInPage=50, intestazione X-API-KEY.
// I campi letti sono quelli degli «agents» di Atera; quelli che mancano restano vuoti.

const BASE = 'https://app.atera.com/api/v3';

const configured = () => Boolean(process.env.ATERA_API_KEY);

async function fetchAgents({ doFetch = fetch, key = process.env.ATERA_API_KEY, maxPages = 40 } = {}) {
  if (!key) throw new Error('Atera non è collegato: manca la chiave API (ATERA_API_KEY)');
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await doFetch(`${BASE}/agents?page=${page}&itemsInPage=50`, { headers: { 'X-API-KEY': key, Accept: 'application/json' } });
    if (res.status === 401 || res.status === 403) throw new Error('Atera rifiuta la chiave API: controllala nelle impostazioni di Atera');
    if (!res.ok) throw new Error(`Atera non risponde (HTTP ${res.status})`);
    const data = await res.json();
    const items = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
    out.push(...items);
    if (!items.length || page >= (Number(data.totalPages) || 1)) break;
  }
  return out;
}

// Un agente di Atera come riga di it_dispositivi.
function agentToDevice(a) {
  const pick = (...keys) => { for (const k of keys) if (a[k] !== undefined && a[k] !== null && String(a[k]).trim() !== '') return String(a[k]).trim(); return ''; };
  const users = pick('CurrentLoggedUsers', 'LastLoggedUser', 'LoggedUser');
  const osType = pick('OSType').toLowerCase();
  const tipo = /server/.test(osType) ? 'server' : /laptop|notebook/.test(pick('VendorBrandModel', 'ProductName').toLowerCase()) ? 'portatile' : 'computer';
  return {
    external_id: pick('AgentID', 'DeviceGuid', 'MachineName'),
    nome: pick('MachineName', 'AgentName', 'SystemName'),
    tipo,
    sistema: pick('OS', 'OSVersion', 'OSType'),
    numero_serie: pick('VendorSerialNumber', 'WindowsSerialNumber'),
    ultimo_utente: users.split(/[,;]/)[0].trim(),
    ultimo_contatto: pick('LastSeen', 'Modified') || null,
    modello: pick('VendorBrandModel', 'ProductName'),
  };
}

module.exports = { configured, fetchAgents, agentToDevice };
