// ALM2-227 · «Sfide» nell'app operai (canvas HcDs5yDWRUeQrefcZZ3tUQ, tavola 34, approvata da Dante il 23/12/2026).
// Le tre sfide in una pagina: La foto dell'anno, Occhi aperti, Laboratorio delle idee. La riga apre la sfida, il tasto
// fa subito la cosa giusta. Niente importi dei premi qui: stanno nel tasto «i» di ogni sfida.
import { h, fill, loading } from './ui.js';
import { moduleVisible } from './store.js';
import { icon } from './icons.js';
import { fotoAnno, testoFotoAnno, openInfo } from './foto-anno.js';

const ic = (name, size) => icon(name, { size });

function sfida({ href, ico, titolo, sub, tasto }) {
  return h('section.op-card.sf-card',
    h('a.sf-top', { href }, h('span.op-ico.or', ic(ico, 26)), h('span.op-tile-t', h('strong', titolo), h('small', sub)), ic('chevron-right', 20)),
    tasto);
}
const vai = (href, label) => h('a.op-btn', { href }, label);

// prima del 1° gennaio si spiega, durante l'anno si pubblica, a cuori chiusi si guarda chi ha vinto
function tastoFoto(d) {
  if (!d) return null;
  if (d.fase === 'presto') return h('button.op-btn', { type: 'button', on: { click: () => openInfo(d) } }, 'Come funziona');
  return d.fase === 'chiuso' ? vai('#/foto-anno?vista=concorso', 'Guarda chi ha vinto') : vai('#/racconta', 'Pubblica una foto');
}

export async function sfidePage(view) {
  fill(view, loading());
  const d = await fotoAnno(true);
  const foto = testoFotoAnno(d);
  fill(view, h('div.a3-page.op-page',
    h('div.op-title', h('span.op-eyebrow', 'PER TUTTI, CANTIERE E UFFICIO'), h('h1.a3-hello', 'Le nostre ', h('strong', 'sfide'))),
    sfida({ href: '#/foto-anno?vista=concorso', ico: 'camera', titolo: foto.titolo, sub: foto.sub, tasto: tastoFoto(d) }),
    // Occhi aperti segue il suo interruttore in Impostazioni › Moduli
    moduleVisible('occhi') ? sfida({ href: '#/occhi-aperti', ico: 'eye', titolo: 'Occhi aperti', sub: 'Segnala un pericolo, fai una proposta', tasto: vai('#/occhi-aperti/segnala', 'Segnala') }) : null,
    sfida({ href: '#/idee', ico: 'lightbulb', titolo: 'Laboratorio delle idee', sub: 'La tua idea per lavorare meglio', tasto: vai('#/idee?new=1', "Proponi un'idea") })));
}
