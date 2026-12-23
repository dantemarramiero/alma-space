// ALM2-221: «Richieste di accesso» (canvas operai, tavola 32). Amministratori e HR confermano gli operai che entrano col PIN:
// guardano chi ha in mano il telefono e toccano «È lui». In sala alla presentazione, o il primo giorno di un operaio nuovo.
// Qui anche il QR da mostrare, «Aggiorna da BOSS» e «Azzera PIN» (PIN dimenticato, bloccato o telefono cambiato).
import { h, fill, loading, toast, confirmDialog } from './ui.js';
import { get, post } from './api.js';
import { icon } from './icons.js';

const ic = (name, size = 18) => icon(name, { size });
const initials = name => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const ora = iso => new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const giorno = iso => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? ora(iso) : d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' }) + ` ${ora(iso)}`; };

let timer = null;
export async function accessiView(body) {
  clearInterval(timer);
  fill(body, loading());
  let data;
  try { data = await get('/api/accessi'); } catch (e) { return fill(body, h('p.muted', e.message)); }
  const wrap = h('div.ac-page');
  fill(body, wrap);
  let qrOpen = false, pinQ = '';
  const reload = async () => {
    if (!wrap.isConnected) return clearInterval(timer);
    data = await get('/api/accessi', { quiet: true }).catch(() => data);
    if (wrap.contains(document.activeElement) && document.activeElement.matches('input')) return; // mentre si scrive nella ricerca
    draw();
  };
  const act = async (fn, okMsg) => {
    try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); } catch { /* l'errore lo mostra api.js */ }
    await reload();
  };

  const draw = () => {
    const doppie = new Map();
    for (const r of data.richieste.filter(x => x.doppia)) doppie.set(r.email, [...(doppie.get(r.email) || []), r]);
    const singole = data.richieste.filter(r => !r.doppia);
    const row = r => h('div.ac-req',
      h('div.ac-who', h('span.ac-av', initials(r.name)), h('span.ac-t', h('strong', r.name), r.sub ? h('small', r.sub) : null, h('small', `${r.device || 'Telefono'} · ${giorno(r.created_at)}`))),
      h('div.ac-btns',
        h('button.btn.btn-primary.ac-ok', { type: 'button', on: { click: () => act(() => post(`/api/accessi/${r.id}/conferma`), `${r.name} può entrare`) } }, ic('check'), 'È lui'),
        h('button.btn.ac-no', { type: 'button', on: { click: () => act(() => post(`/api/accessi/${r.id}/rifiuta`), 'Richiesta rifiutata') } }, ic('x'), 'Rifiuta')));
    const doppia = ([, list]) => h('div.card.ac-dup',
      h('div.ac-dup-t', ic('alert-triangle', 20), h('span', h('strong', `${list.length} richieste per ${list[0].name}.`), ' Bloccate finché non scegli quale telefono è il suo.')),
      h('div.ac-dup-b', ...list.map(r => h('button.btn', { type: 'button', on: { click: () => act(() => post(`/api/accessi/${r.id}/conferma`, { scelta: true }), `${r.name} può entrare da ${r.device}`) } },
        `${r.device || 'Telefono'} · ${ora(r.created_at)}`))),
      h('button.ac-link', { type: 'button', on: { click: () => act(() => Promise.all(list.map(r => post(`/api/accessi/${r.id}/rifiuta`))), 'Richieste rifiutate') } }, 'Non è nessuno dei due: rifiuta tutte'));

    const qr = h('div.card.ac-qr',
      h('button.ac-qr-head', { type: 'button', 'aria-expanded': String(qrOpen), on: { click: () => { qrOpen = !qrOpen; draw(); } } },
        h('span.ac-ic', ic('qr-code', 20)), h('span.ac-t', h('strong', 'Il QR per entrare'), h('small', 'Da mostrare in sala o all\'operaio nuovo')), ic(qrOpen ? 'chevron-up' : 'chevron-down')),
      qrOpen ? h('div.ac-qr-body',
        h('div.ac-qr-img', { 'aria-label': 'QR per entrare in Alma Space', role: 'img' }),
        h('code.ac-url', data.qr.url),
        h('button.ac-link', { type: 'button', on: { click: async () => {
          if (!(await confirmDialog('Il QR di adesso smette di funzionare, anche quello sulla slide. Continuare?', { ok: 'Nuovo QR', danger: true }))) return;
          act(() => post('/api/accessi/codice'), 'QR nuovo pronto');
        } } }, 'Fai un QR nuovo (il vecchio non funziona più)')) : null);
    if (qrOpen) {
      // l'SVG arriva dal server (libreria qrcode) e contiene solo rettangoli e percorsi
      const tpl = document.createElement('template');
      tpl.innerHTML = data.qr.svg;
      const svg = tpl.content.querySelector('svg');
      if (svg) { svg.removeAttribute('width'); svg.removeAttribute('height'); qr.querySelector('.ac-qr-img').append(svg); }
    }

    const conPin = data.con_pin.filter(u => !pinQ || u.name.toLowerCase().includes(pinQ.toLowerCase()));
    const pinBox = h('div.card.ac-pin',
      h('div.ac-sec', 'PIN DEGLI OPERAI'),
      h('input.input', { type: 'search', placeholder: 'Cerca chi ha il PIN', value: pinQ, 'aria-label': 'Cerca chi ha il PIN', on: { input: e => { pinQ = e.target.value; const p = e.target.selectionStart; draw(); const i = wrap.querySelector('.ac-pin input'); i.focus(); i.setSelectionRange(p, p); } } }),
      conPin.length ? h('div.ac-pin-list', ...conPin.slice(0, 30).map(u => h('div.ac-pin-row',
        h('span.ac-t', h('strong', u.name), h('small', u.bloccato ? 'PIN bloccato dopo 5 tentativi' : u.telefoni ? (u.telefoni === 1 ? 'Collegato da 1 telefono' : `Collegato da ${u.telefoni} telefoni`) : 'Nessun telefono collegato')),
        h('button.btn', { type: 'button', on: { click: async () => {
          if (!(await confirmDialog(`Azzerare il PIN di ${u.name}? Il suo telefono si scollega: rifà «Chi sei?» e lo confermi di nuovo.`, { ok: 'Azzera PIN', danger: true }))) return;
          act(() => post(`/api/accessi/pin/${u.id}/azzera`), 'PIN azzerato');
        } } }, 'Azzera PIN')))) : h('small.muted', data.con_pin.length ? 'Nessuno con questo nome' : 'Ancora nessun operaio entrato col PIN'));

    const guida = h('details.card.ac-guida',
      h('summary', h('strong', 'Operaio nuovo: come si fa')),
      h('ol',
        h('li', 'L\'HR lo inserisce in BOSS con l\'email aziendale: senza, non compare in Alma Space.'),
        h('li', 'Alma Space rilegge BOSS ogni notte. Per non aspettare: «Aggiorna da BOSS» qui sotto.'),
        h('li', 'Il primo giorno mostragli il QR qui sopra: lo inquadra, mette l\'app sulla Home, cerca il suo cognome e sceglie il PIN.'),
        h('li', 'Tocca «È lui» solo dopo averlo visto con il telefono in mano.')),
      h('p.small.muted', 'Non si trova in «Chi sei?»: manca in BOSS, non ha l\'email aziendale, l\'organigramma non si è aggiornato o non risulta operaio (Persone › Colleghi › Bacheca). PIN dimenticato o telefono cambiato: «Azzera PIN».'),
      h('button.btn', { type: 'button', on: { click: () => act(() => post('/api/org/sync', {}), r => r?.ok === false ? (r.reason || 'Aggiornamento non riuscito') : 'Organigramma aggiornato da BOSS') } }, ic('refresh-cw'), 'Aggiorna da BOSS'));

    fill(wrap,
      h('div.ac-head', h('span.ac-eb', 'SOLO ADMIN E HR'), h('h2.ac-h', 'Richieste di ', h('strong', 'accesso')), h('p.muted', 'Guarda chi ha in mano il telefono e conferma.')),
      h('div.ac-nums',
        h('div.card.ac-num', h('strong', String(data.attesa)), h('span', 'IN ATTESA')),
        h('div.card.ac-num', h('strong', String(data.entrati_oggi)), h('span', 'ENTRATI OGGI'))),
      ...[...doppie].map(doppia),
      singole.length ? h('div.card.ac-list', ...singole.map(row)) : h('p.muted.ac-empty', data.richieste.length ? '' : 'Nessuna richiesta in attesa. Si aggiorna da sola.'),
      singole.length > 1 ? h('button.btn.ac-all', { type: 'button', on: { click: () => act(() => post('/api/accessi/conferma-tutti'), r => `Confermati ${r.confermate}${r.saltate ? `, ${r.saltate} da guardare` : ''}`) } },
        `Conferma tutti quelli in sala (${singole.length})`) : null,
      singole.length > 1 ? h('small.muted.ac-note', '«Tutti» salta le richieste doppie.') : null,
      qr, guida, pinBox);
  };
  draw();
  timer = setInterval(reload, 5000);
}
