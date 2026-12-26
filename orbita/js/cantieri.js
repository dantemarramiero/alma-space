// Il cantiere più vicino al telefono e la riga «Foto dal cantiere» (app 3.0). I cantieri sono le commesse di BOSS (BSAL-1725).
// ALM2-229 (Dante 24/12/2026): elenco, diario e foto veloce non ci sono più; le foto per cantiere stanno in foto-cantieri.js.
import { h } from './ui.js';
import { get } from './api.js';
import { icon } from './icons.js';
import { nomeCantiere } from './cantiere-scelta.js';

const ic = (name, size = 20) => icon(name, { size });

// posizione del telefono (senza bloccare: 4 secondi al massimo, poi si va avanti senza)
export function where() {
  return new Promise(ok => {
    if (!navigator.geolocation) { ok(null); return; }
    const t = setTimeout(() => ok(null), 4000);
    navigator.geolocation.getCurrentPosition(p => { clearTimeout(t); ok({ lat: p.coords.latitude, lng: p.coords.longitude }); },
      () => { clearTimeout(t); ok(null); }, { enableHighAccuracy: true, maximumAge: 120000, timeout: 4000 });
  });
}
export async function nearbySites(pos) {
  const q = pos ? `?lat=${pos.lat.toFixed(6)}&lng=${pos.lng.toFixed(6)}` : '';
  return get(`/api/cantieri${q}`, { quiet: true }).catch(() => ({ cantieri: [], here: null }));
}

// ═══ C1 · il pulsante grande in Agorà ══════════════════════════════════════════════════════════════════════
// ALM2-207 (Dante 20/12): per gli impiegati è una riga bianca più in basso e apre «Racconta il cantiere» (bacheca, autori, gara)
export function fotoButton() {
  const sub = h('small', 'Scegli il cantiere e scatta');
  const btn = h('a.a3-cfoto.lite', { href: '#/racconta', hidden: true },
    h('span.a3-cfoto-ico', ic('camera', 22)), h('span.a3-cfoto-t', h('strong', 'Foto dal cantiere'), sub), h('span', { 'aria-hidden': 'true' }, '›'));
  (async () => {
    const first = await nearbySites(null);
    if (!first.cantieri.length) return; // nessun cantiere ancora: il pulsante non serve
    btn.hidden = false;
    const pos = await where();
    if (!pos) return;
    const d = await nearbySites(pos);
    const here = d.cantieri.find(c => c.id === d.here);
    if (here) { sub.textContent = `Sei al cantiere ${nomeCantiere(here).title}`; btn.href = `#/racconta?cantiere=${encodeURIComponent(here.id)}`; }
  })();
  return btn;
}
