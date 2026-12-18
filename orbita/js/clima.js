// ALM2-201 · «Come stai oggi?» con le faccine (canvas FRvcPgTBN35hCvA2CxUooN, approvato da Dante il 18/12/2026).
// Sul computer le faccine seguono il saluto sulla stessa riga; sul telefono stanno sotto. Dopo il clic «Grazie!» e
// «Vuoi dirci perché?» (facoltativo), poi la riga diventa «😊 Bene · Cambia». Anonimo: HR vede solo le medie.
// Emoji (Noto Color Emoji): scelta di Dante, prevale sulla regola «niente emoji» del brand.
import { h, fill, toast } from './ui.js';
import { get, put } from './api.js';
import { store, firstName } from './store.js';

export const FACES = [
  { v: 1, emoji: '😢', label: 'Male' },
  { v: 2, emoji: '😕', label: 'Così così' },
  { v: 3, emoji: '😐', label: 'Normale' },
  { v: 4, emoji: '😊', label: 'Bene' },
  { v: 5, emoji: '🤩', label: 'Benissimo' },
];
const face = v => FACES.find(f => f.v === v);

// phone: true = faccine sotto la domanda, con il nome sotto ogni faccina, e il «Grazie» nel flusso (non sopra la pagina)
export function climaFaces({ phone = false } = {}) {
  const el = h('div.clima', { class: phone ? 'clima-phone' : 'clima-desk' });
  let voto = null;
  let nota = null;
  let mode = 'ask'; // ask · thanks · done

  const pick = async v => {
    const prima = voto;
    voto = v; mode = 'thanks'; draw();
    try { const r = await put('/api/clima/oggi', { voto: v }, { quiet: true }); voto = r.voto; nota = r.nota; }
    catch { voto = prima; mode = prima ? 'done' : 'ask'; draw(); toast('Risposta non salvata, riprova', 'err'); }
  };

  const facesRow = () => h('div.clima-faces', { role: 'group', 'aria-label': 'Come stai oggi?' },
    FACES.map(f => h('button.clima-face', { type: 'button', 'aria-label': f.label, 'aria-pressed': String(voto === f.v), class: voto === f.v ? 'on' : '', on: { click: () => pick(f.v) } },
      h('span.clima-bubble', h('span.clima-emo', { 'aria-hidden': 'true' }, f.emoji)),
      h('span.clima-lbl', f.label))));

  const picked = (pop) => h('div.clima-picked',
    h('span.clima-bubble', h('span.clima-emo', { class: pop ? 'pop' : '', 'aria-hidden': 'true' }, face(voto).emoji)),
    h('span.clima-picked-t', face(voto).label),
    h('button.clima-change', { type: 'button', on: { click: () => { mode = 'ask'; draw(); } } }, 'Cambia'));

  const thanks = () => {
    const ta = h('textarea.input', { rows: 3, maxlength: 500, placeholder: 'Es. settimana piena di consegne, ma il cantiere va bene' }, nota || '');
    const close = () => { mode = 'done'; draw(); };
    const send = async () => {
      const text = ta.value.trim();
      if (text) {
        try { await put('/api/clima/oggi', { nota: text }, { quiet: true }); nota = text; toast('Grazie, l\'abbiamo girato a HR senza il tuo nome'); }
        catch { toast('Nota non inviata, riprova', 'err'); return; }
      }
      close();
    };
    setTimeout(() => ta.focus({ preventScroll: true }), 50);
    return h('section.clima-thanks', { 'aria-label': 'Grazie' },
      h('strong.clima-thanks-t', `Grazie, ${firstName(store.me)}! `, h('span.clima-emo', { 'aria-hidden': 'true' }, '🙏')),
      h('label.clima-why', h('span', 'Vuoi dirci perché? ', h('span.clima-muted', '(facoltativo, arriva a HR senza il tuo nome)')), ta),
      h('div.clima-actions',
        h('button.btn', { type: 'button', on: { click: close } }, 'Salta'),
        h('button.btn.btn-primary', { type: 'button', on: { click: send } }, 'Invia')));
  };

  function draw() {
    if (mode === 'ask') return fill(el, facesRow(), phone ? null : h('span.clima-anon', 'anonimo'));
    if (mode === 'thanks') return fill(el, picked(true), thanks());
    return fill(el, picked(false));
  }

  get('/api/clima/oggi', { quiet: true }).then(r => {
    voto = r.voto; nota = r.nota;
    mode = voto ? 'done' : 'ask';
    draw();
  }).catch(() => el.remove());
  return el;
}
