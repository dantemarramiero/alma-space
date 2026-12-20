// Nuovo sondaggio della settimana (canvas «Proposta · Nuovo sondaggio», approvato da Dante il 01/12/2026):
// la domanda in grande con qualche idea, risposte A–F colorate (si aggiungono fino a 6, si tolgono, si riordinano
// trascinando), la chiusura con le pillole, a destra l'anteprima com'è nella Home. Pubblicando parte l'avviso a tutti.
import { h, fill, modal, toast, toISODate, addDays } from './ui.js';
import { post } from './api.js';
import { icon } from './icons.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const COLORS = ['#FF8A26', '#2F6FA3', '#2E7D4F', '#8A3A83', '#C98A00', '#515151'];
const IDEAS = ['Che corso vi piacerebbe?', 'Che giorno per la riunione di tutti?', 'Pizza o sushi venerdì?', 'Dove facciamo la cena di Natale?'];
const MAX = 6;

// le scelte di chiusura: data calcolata da oggi
function closings() {
  const today = toISODate(new Date());
  const wd = new Date(`${today}T12:00:00`).getDay();
  const friday = addDays(today, ((5 - wd + 7) % 7) || 7);
  const fri = new Date(`${friday}T12:00:00`);
  return [
    ['3', 'Fra 3 giorni', addDays(today, 3)],
    ['ven', `Venerdì ${fri.getDate()} ${fri.toLocaleDateString('it-IT', { month: 'short' }).replace('.', '')}`, friday],
    ['7', 'Fra una settimana', addDays(today, 7)],
    ['io', 'Lo chiudo io', null],
  ];
}
const dm = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');

export function openPollEditor(onDone) {
  const answers = ['', ''];
  const CLOSE = closings();
  let closeKey = 'ven';
  let customDate = '';

  const question = h('input.pe-q', { maxlength: 200, placeholder: 'Scrivi la domanda…', 'aria-label': 'La domanda' });
  const ideas = h('div.pe-ideas', h('span', 'Idee:'), IDEAS.map(t => h('button.pe-idea', { type: 'button', on: { click: () => { question.value = t; drawPreview(); question.focus(); } } }, t)));
  const list = h('div.pe-answers');
  const addBtn = h('button.pe-add', { type: 'button', on: { click: () => { answers.push(''); drawAnswers(answers.length - 1); } } });
  const closeRow = h('div.pe-close');
  const dateInput = h('input.input.pe-date', { type: 'date', min: toISODate(new Date()), 'aria-label': 'Data di chiusura',
    on: { change: () => { customDate = dateInput.value; closeKey = 'data'; drawClose(); drawPreview(); } } });
  const preview = h('div.pe-card');

  let dragFrom = null;
  function drawAnswers(focusIndex) {
    fill(list, answers.map((a, i) => {
      const input = h('input.pe-a-in', { value: a, maxlength: 120, placeholder: i < 2 ? `Risposta ${LETTERS[i]}` : `Risposta ${LETTERS[i]} (facoltativa)`, 'aria-label': `Risposta ${LETTERS[i]}`,
        on: {
          input: e => { answers[i] = e.target.value; drawPreview(); },
          keydown: e => { if (e.key === 'Enter' && answers.length < MAX && i === answers.length - 1 && input.value.trim()) { e.preventDefault(); answers.push(''); drawAnswers(answers.length - 1); } },
        } });
      const row = h('div.pe-a', { draggable: 'true',
        on: {
          dragstart: e => { dragFrom = i; row.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; },
          dragend: () => row.classList.remove('drag'),
          dragover: e => { e.preventDefault(); },
          drop: e => { e.preventDefault(); if (dragFrom === null || dragFrom === i) return; const [x] = answers.splice(dragFrom, 1); answers.splice(i, 0, x); dragFrom = null; drawAnswers(); drawPreview(); },
        } },
        h('span.pe-letter', { style: { background: COLORS[i] } }, LETTERS[i]),
        input,
        answers.length > 2 ? h('button.pe-x', { type: 'button', 'aria-label': `Togli la risposta ${LETTERS[i]}`, on: { click: () => { answers.splice(i, 1); drawAnswers(); drawPreview(); } } }, icon('x', { size: 16 })) : null,
        h('span.pe-grip', { 'aria-hidden': 'true', title: 'Trascina per riordinare' }, '⋮⋮'));
      if (i === focusIndex) setTimeout(() => input.focus(), 0);
      return row;
    }));
    addBtn.hidden = answers.length >= MAX;
    addBtn.textContent = `+ Aggiungi una risposta (fino a ${MAX})`;
  }

  function closesOn() {
    if (closeKey === 'data') return customDate || null;
    return CLOSE.find(([k]) => k === closeKey)?.[2] ?? null;
  }
  function drawClose() {
    fill(closeRow, CLOSE.map(([k, label]) => h('button.pe-pill', { type: 'button', class: k === closeKey ? 'on' : '', 'aria-pressed': String(k === closeKey),
      on: { click: () => { closeKey = k; drawClose(); drawPreview(); } } }, label)),
    h('label.pe-pill.pe-pill-date', { class: closeKey === 'data' ? 'on' : '' }, closeKey === 'data' && customDate ? `Il ${dm(customDate)}` : 'Scegli la data…', dateInput));
  }

  function drawPreview() {
    const opts = answers.map((a, i) => a.trim() || (i < 2 ? `Risposta ${LETTERS[i]}` : '')).filter(Boolean);
    const c = closesOn();
    fill(preview,
      h('div.pe-card-head', h('strong', 'Sondaggio della settimana'), c ? h('small', `chiude il ${dm(c)}`) : null),
      h('strong.pe-card-q', { class: question.value.trim() ? '' : 'empty' }, question.value.trim() || 'La tua domanda'),
      opts.map((o, i) => h('span.pe-card-opt', { class: answers[i]?.trim() ? '' : 'empty' }, o)),
      h('small.pe-card-n', '0 risposte'));
  }
  question.addEventListener('input', drawPreview);

  drawAnswers();
  drawClose();
  drawPreview();

  const publish = h('button.btn.btn-primary', { type: 'button' }, 'Pubblica il sondaggio');
  const body = h('div.pe',
    h('div.pe-head', h('span.pe-ico', icon('bar-chart-3', { size: 22 })), h('span', 'Una domanda a tutta Almacis: compare nella Home e in Alma Space sul telefono.')),
    h('div.pe-grid',
      h('div.pe-form',
        h('span.pe-label.or', 'LA DOMANDA'), question, ideas,
        h('span.pe-label', 'LE RISPOSTE'), list, addBtn,
        h('span.pe-label', 'SI CHIUDE'), closeRow),
      h('aside.pe-side',
        h('span.pe-label', 'COSÌ LO VEDONO I COLLEGHI'), preview,
        h('p.pe-note', h('b', 'i'), 'Un sondaggio alla volta: pubblicando questo, quello aperto si chiude. I voti sono anonimi per i colleghi; tu vedi solo i totali.'))));
  const m = modal({
    title: 'Nuovo sondaggio della settimana',
    wide: true,
    body,
    left: [h('span.pe-foot-note', 'Avviso a tutti quando lo pubblichi')],
    actions: [h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Annulla'), publish],
  });
  m.box.classList.add('pe-modal');
  setTimeout(() => question.focus(), 0);

  publish.addEventListener('click', async () => {
    const opts = answers.map(a => a.trim()).filter(Boolean);
    if (!question.value.trim()) { toast('Scrivi la domanda', 'err'); question.focus(); return; }
    if (opts.length < 2) { toast('Servono almeno due risposte', 'err'); return; }
    publish.disabled = true;
    try {
      await post('/api/welcome/polls', { question: question.value.trim(), options: opts, closes_on: closesOn() });
      m.close();
      toast('Sondaggio pubblicato: avviso inviato a tutti');
      onDone?.();
    } catch { publish.disabled = false; }
  });
}
