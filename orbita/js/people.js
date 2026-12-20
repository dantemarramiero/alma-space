// Scelta delle persone (uno o più assegnatari) tra tutte quelle dell'organigramma, anche chi non è ancora entrato.
import { h, clear, avatar, toast } from './ui.js';
import { userById } from './store.js';
import { orgPeople, matchPeople, userIdOf } from './persone-cerca.js';

export function peoplePicker({ selected = [], onChange, label = '+ Persona', noOperai = false }) { // noOperai: Radar/CRM (ALM2-214)
  let ids = [...selected];
  const root = h('div.people');
  let menu = null;

  const emit = () => { render(); onChange?.([...ids]); };

  function render() {
    clear(root);
    for (const id of ids) {
      const u = userById(id);
      if (!u) continue;
      root.append(h('span.person-chip', avatar(u), u.name,
        h('button', { type: 'button', title: `Togli ${u.name}`, on: { click: () => { ids = ids.filter(x => x !== id); emit(); } } }, '×')));
    }
    const wrap = h('span.picker', h('button.btn.btn-sm', { type: 'button', on: { click: toggle } }, label));
    root.append(wrap);
    if (menu) wrap.append(menu);
  }

  function closeMenu() {
    menu = null;
    document.removeEventListener('mousedown', outside);
    render();
  }
  const outside = e => { if (menu && !root.contains(e.target)) closeMenu(); };

  function toggle() {
    if (menu) return closeMenu();
    const input = h('input.input', { placeholder: 'Cerca persona…', autofocus: true });
    const list = h('div');
    menu = h('div.picker-menu', input, list);
    document.addEventListener('mousedown', outside);
    render();
    input.focus();
    // ALM2-126: in fondo a una finestra la lista finiva sotto il bordo e non si vedeva: la portiamo in vista
    requestAnimationFrame(() => menu?.scrollIntoView({ block: 'nearest' }));

    // ALM2-210: tutte le persone dell'organigramma, entrate o no; niente account tecnici (es. «admin dante»).
    // Chi non è mai entrato riceve l'account quando lo si sceglie (prima serviva la rubrica Microsoft).
    let people = null;
    const draw = () => {
      clear(list);
      if (!people) return list.append(h('div.picker-item.muted', 'Carico le persone…'));
      const matches = matchPeople(people, input.value, { limit: 60 });
      if (!matches.length) list.append(h('div.picker-item.muted', 'Nessuno con questo nome'));
      for (const u of matches) {
        const on = Boolean(u.id) && ids.includes(u.id);
        list.append(h('div.picker-item', {
          class: on ? 'on' : '',
          on: { click: async () => {
            let id;
            try { id = await userIdOf(u); } catch (err) { toast(err.message, 'err'); return; }
            ids = on ? ids.filter(x => x !== id) : [...ids, id];
            emit(); input.focus(); draw();
          } },
        }, avatar(u), h('div.grow', u.name, h('small', u.job_title || u.email || '')), on ? '✓' : ''));
      }
    };
    input.addEventListener('input', draw);
    draw();
    orgPeople().then(p => { people = noOperai ? p.filter(x => !x.operaio) : p; if (menu) draw(); }).catch(() => { people = []; if (menu) draw(); });
  }

  render();
  return { el: root, get value() { return [...ids]; } };
}

export function avatarsFor(userIds = [], max = 4) {
  const users = userIds.map(userById).filter(Boolean);
  const el = h('span.avatars', users.slice(0, max).map(u => avatar(u)));
  if (users.length > max) el.append(h('span.avatar', { style: { background: 'var(--ap-grey-500)' } }, `+${users.length - max}`));
  if (!users.length) el.append(h('span.muted.small', '—'));
  return el;
}
