// ALM2-149: le pagine del CRM che stanno dentro una voce del menu accendono quella voce
// ALM2-164: Progetti e Agenda non sono più voci: Nuovi business sta in Obiettivi, progetto, Calendario e Posta accendono la Dashboard
const CRM_VOCE = { scheda: 'aziende', progetto: 'settimana', business: 'obiettivi', prima: 'concorrenza', esiti: 'concorrenza', relazioni: 'concorrenza',
  calendario: 'settimana', posta: 'settimana', fiere: 'fiere', lead: 'aziende', clienti: 'aziende', fornitori: 'aziende', partner: 'aziende', tutte: 'aziende',
  doppioni: 'aziende', categorie: 'aziende', asa: 'impostazioni', gare: 'radar', sottosoglia: 'radar', incontro: 'aziende' };
// Avvio e navigazione (#/percorso?parametri).
import { mioBigliettoView } from './biglietti.js';
import { h, clear, avatar, loading } from './ui.js';
import { get, post, setPinMode } from './api.js';
import { store, loadUsers, loadProjects, moduleVisible } from './store.js';
import { wireOrgSelects } from './persone-cerca.js';
import { ticketsView, openTicket } from './tickets.js';
import { projectsView, projectDetail } from './projects.js';
import { ganttView } from './gantt.js';
import { calendarView } from './calendar.js';
import { driveView } from './drive.js';
import { orgView } from './org.js';
import { homeView, openPost, openComposer } from './feed.js';
import { profileView } from './profile.js';
import { notificationsView } from './notifications.js';
import { startLive, onLive } from './live.js';
import { setupMobile } from './mobile.js';
import { fillIcons } from './icons.js';
import { rdaView } from './rda.js';
import { searchView, setupSearch } from './search.js';
import { itView, oldSoftwareHash } from './software.js';
import { settimanaView, ticketsPage } from './settimana.js';
import { personeView } from './persone.js';
import { fleetView } from './fleet.js';
import { energyView } from './energy.js';
import { crmView } from './crm.js';
import { attachHelp } from './manuali.js';
import { strategyView } from './strategy.js';
import { ideasView } from './ideas.js';
import { eventiView } from './eventi.js'; // Alma Space: eventi interni (ALM2-102)
import { hrPointView } from './hr-point.js'; // Alma Space: HR Point (ALM2-128)
import { iniziativeView, solidaleView } from './agora-solidale.js'; // Alma Space: iniziative e Cantiere solidale (ALM2-127)
import { welcomeView } from './welcome.js';
import { icon } from './icons.js';
import { startPwa } from './pwa.js';
import { notifSettingsView } from './notif-settings.js';
import { renderImpostazioni } from './impostazioni.js';
import { lavoroView, inboxView, esploraView, ioView, markPlace, trackRecent, isRoot, drawBar } from './app2.js';
import { vistaOperai, operaiHome, annoPage, portaAmicoPage } from './operai.js';
import { occhiApertiPage } from './occhi-aperti.js'; // ALM2-225
import { sfidePage } from './sfide.js'; // ALM2-227
import { fotoAnnoPage, raccontaPage, bachecaOperai, consensoGate, vistaStrip } from './foto-anno.js'; // ALM2-202
import { agoraView, crmHome, contactPage as contactPage3, scanPage, mioBiglietto, compitiView } from './app3.js';
import { fotoPage, diarioPage, cantieriPage } from './cantieri.js';
import { cantieriDesktop, diarioDesktop } from './cantieri-admin.js';
import { isMobile } from './ui.js';
import { almaView, setupAlma } from './alma.js';
import { openFeedback, feedbackView } from './feedback.js';
import { postaVocePage } from './posta-voce.js';
import { firmaView } from './firma.js';
import { postaMiaView } from './posta-mia.js';
import { navTrack, navDone, navBack, navButtons } from './nav-history.js';

const viewRoot = document.getElementById('view');
let cleanup = null;
// ALM2-97: ogni cambio di pagina ha il suo numero e il suo «palco» dentro #view. Una pagina lenta (per
// esempio un A3 di Alma Strategy) che finisce di caricare dopo che si è già cambiato modulo scrive sul suo
// palco staccato e non ricopre più la pagina nuova: prima restava lì e sembrava di non poter cambiare modulo.
let routeSeq = 0;
// la pulizia di una pagina superata si fa subito, senza toccare quella della pagina corrente
const keep = (seq, fn) => {
  if (seq === routeSeq) return fn;
  try { fn?.(); } catch { /* niente */ }
  return cleanup;
};

// Cambiando pagina si chiudono le finestre aperte (es. da un post al profilo di chi ha commentato).
function closeOverlays() {
  const root = document.getElementById('overlay-root');
  for (let i = root.childElementCount; i > 0; i--) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
}

// ── freccia «Indietro» ──────────────────────────────────────────────────────
// Ricorda le pagine dell'app visitate in questa scheda: la freccia torna alla precedente, e se si è appena
// entrati porta alla Home (non al login di Microsoft o al sito da cui si è arrivati). In Home non compare.
const BACK_KEY = 'alma.backStack';
const readStack = () => { try { return JSON.parse(sessionStorage.getItem(BACK_KEY)) || []; } catch { return []; } };
const saveStack = s => { try { sessionStorage.setItem(BACK_KEY, JSON.stringify(s.slice(-50))); } catch { /* niente */ } };
function trackBack(section) {
  // i tab del progetto cambiano l'indirizzo senza nuova pagina: contano come la stessa pagina
  const here = (location.hash || '#/').replace(/^(#\/projects\/\d+)\/.*$/, '$1');
  const stack = readStack();
  if (stack[stack.length - 2] === here) stack.pop(); // si è tornati indietro
  else if (stack[stack.length - 1] !== here) stack.push(here);
  saveStack(stack);
  // nella scheda di un progetto il percorso «‹ Progetti» in alto fa già da indietro; in Alma Energy bastano i tab
  document.getElementById('backbar').hidden = isRoot(section) || section === 'home' || section === 'benvenuto' || section === 'energy' || section === 'strategy' || section === 'crm' || section === 'impianti' || section === 'procurement' || section === 'hqse' || section === 'hr' || section === 'alma' || /^#\/projects\/\d+/.test(here);
}

// ── barra laterale a icone: «Tieni aperta» la fissa, e la scelta resta per le volte dopo ──
const RAIL_KEY = 'alma.railPinned';
function setupRail() {
  const btn = document.getElementById('rail-pin');
  let pinned = false;
  try { pinned = localStorage.getItem(RAIL_KEY) === '1'; } catch { /* niente */ }
  const apply = () => {
    document.body.classList.toggle('rail-pinned', pinned);
    btn.setAttribute('aria-pressed', String(pinned));
    btn.lastChild.textContent = pinned ? 'Richiudi la barra' : 'Tieni aperta';
  };
  apply();
  btn.addEventListener('click', () => {
    pinned = !pinned;
    try { localStorage.setItem(RAIL_KEY, pinned ? '1' : '0'); } catch { /* niente */ }
    apply();
  });
  // menu più lungo della barra (schermi bassi): sfumatura in fondo finché ci sono voci più giù (22/11/2026)
  const more = (showActive = false) => {
    for (const nav of document.querySelectorAll('.sidebar > .nav')) {
      if (nav.hidden) continue;
      // la pagina aperta resta sempre in vista, anche quando il menu scorre
      const act = showActive && nav.querySelector('a.active');
      if (act) {
        const a = act.getBoundingClientRect(), n = nav.getBoundingClientRect();
        const top = a.top - n.top + nav.scrollTop;
        if (nav.scrollHeight > nav.clientHeight + 2 && (top < nav.scrollTop || top + act.offsetHeight > nav.scrollTop + nav.clientHeight - 28)) nav.scrollTop = top - nav.clientHeight / 2;
        // barra in alto (tablet): il menu scorre di lato
        const left = a.left - n.left + nav.scrollLeft;
        if (nav.scrollWidth > nav.clientWidth + 2 && (left < nav.scrollLeft || left + act.offsetWidth > nav.scrollLeft + nav.clientWidth)) nav.scrollLeft = left - (nav.clientWidth - act.offsetWidth) / 2;
      }
      nav.classList.toggle('more-below', nav.scrollTop + nav.clientHeight < nav.scrollHeight - 4);
    }
  };
  for (const nav of document.querySelectorAll('.sidebar > .nav')) nav.addEventListener('scroll', () => more(), { passive: true });
  addEventListener('resize', () => more(true));
  addEventListener('hashchange', () => setTimeout(() => more(true), 80));
  new MutationObserver(() => more()).observe(document.querySelector('.sidebar'), { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  setTimeout(() => more(true), 400);
}
// ── selettore del modulo nella barra laterale, come in MyWinery ──
// Alma Agorà è la intranet (feed, chat, persone), Alma Project il planner (ticket, progetti, calendario, mezzi),
// Alma Strategy (Hoshin Kanri e performance management), Alma Energy solo per chi ce l'ha. Ogni modulo ha il
// suo menu laterale e ricorda l'ultima pagina aperta: tornandoci si riparte da lì. Il selettore lo vedono tutti.
const vedeOcchi = () => Boolean(store.me?.occhi) && moduleVisible('occhi'); // ALM2-225
const MODULES = [
  { key: 'planet', label: 'Alma Space', icon: 'house', home: '#/benvenuto', can: () => true },
  { key: 'project', label: 'Progetti', icon: 'folder-kanban', home: '#/settimana', can: () => true },
  { key: 'strategy', label: 'Strategia', icon: 'target', home: '#/strategy/hoshin', can: () => true },
  // Alma IT: «I miei strumenti» per tutti, censimento e richieste per il team IT
  { key: 'it', label: 'IT', icon: 'monitor', home: '#/it/strumenti', can: () => true },
  { key: 'energy', label: 'Energy', icon: 'zap', home: '#/energy/panoramica', can: () => Boolean(store.me.energy) },
  // Alma CRM: la direzione e chi è assegnato a un'ASA (canvas del 12/11/2026)
  { key: 'crm', label: 'CRM', icon: 'contact', home: '#/crm/settimana', can: () => Boolean(store.me.crm) },
  // Alma Impianti (ALM2-73): la BU Impianti sopra il CRM comune; chi vede il CRM vede anche questo
  { key: 'impianti', label: 'Impianti', icon: 'factory', home: '#/impianti/home', can: () => Boolean(store.me.crm) },
  // Alma Procurement (ALM2-81): capitolato merci, fornitori, Chiedi ad Alma, richieste di quotazione; sopra il CRM comune
  { key: 'procurement', label: 'Acquisti', icon: 'package', home: '#/procurement/home', can: () => Boolean(store.me.procurement) },
  // HQSE (ALM2-98): qualifica di fornitori e subappaltatori al posto di Vittoria; per ora solo Dante
  // ALM2-225: chi riceve Occhi aperti ma non fa la qualifica dei fornitori vede il modulo con la sola voce «Occhi aperti»
  { key: 'hqse', label: 'HQSE', icon: 'shield-check', get home() { return store.me?.hqse ? '#/hqse/fornitori' : '#/hqse/occhi'; }, can: () => Boolean(store.me.hqse || vedeOcchi()) },
  // Alma HR: griglia salary grade, mansionario e il mio percorso per tutti; persone, RAL e pannello solo al team HR
  { key: 'hr', label: 'HR', icon: 'id-card', home: '#/hr/percorso', can: () => Boolean(store.me?.hr_on) }, // acceso da Impostazioni › Moduli (ALM2-171)
];
// sezioni del planner: vanno in Alma Project. La ricerca resta nel modulo in cui si è.
const PROJECT_SECTIONS = new Set(['settimana', 'mine', 'tickets', 'rda', 'mezzi', 'projects', 'gantt', 'calendar']); // OneDrive è in Alma Space
let lastModule = 'planet';
const ENERGY_CRM = new Set(['scheda', 'contatti', 'lead', 'clienti', 'fornitori', 'partner', 'tutte', 'progetto', 'posta', 'doppioni']);
const moduleOf = section => (section === 'search' ? lastModule
  : PROJECT_SECTIONS.has(section) ? 'project'
  : section === 'energy' || section === 'strategy' || section === 'it' || section === 'crm' || section === 'hr' || section === 'impianti' || section === 'procurement' || section === 'hqse' ? section : 'planet');
const MOD_KEY = 'alma.modulePages';
const readPages = () => { try { return JSON.parse(sessionStorage.getItem(MOD_KEY)) || {}; } catch { return {}; } };
const writePages = pages => { try { sessionStorage.setItem(MOD_KEY, JSON.stringify(pages)); } catch { /* niente */ } };
const sectionOfHash = hash => (hash || '').replace(/^#\/?/, '').split(/[/?]/)[0] || 'home';
// pagina da riaprire tornando su un modulo: solo se appartiene ancora a quel modulo (link spostati altrove, 13/12)
// pagine che rimandano a un altro modulo (ALM2-164: CRM › Progetti in Alma Project; ALM2-179: Mansionario e Competenze in Alma HR)
const MOVED_PAGE = /^#\/(crm\/progetti|strategy\/(mansionario|competenze))(\/|\?|$)/;
const pageFor = (pages, key) => (pages[key] && !MOVED_PAGE.test(pages[key]) && moduleOf(sectionOfHash(pages[key])) === key ? pages[key] : null);
// clic sul selettore dei moduli: il rimando «CRM dentro Energy/Impianti» non deve scattare
let moduleSwitch = false;
// ALM2-171: Impostazioni › Moduli. «off» = spento per tutti (anche amministratori), «adm» = solo amministratori
const modState = key => store.me?.moduli?.[key] || 'on';
const availableModules = () => MODULES.filter(m => m.can() && moduleVisible(m.key));

// Pagina di un modulo spento (canvas ALM2-171, tavola B): link vecchi, preferiti, notifiche
function moduleOffView(view, mod) {
  view.replaceChildren(h('div.mod-off',
    h('div.mod-off-ico', icon('power', { size: 26 })),
    h('h1.mod-off-t', `${mod.label} è `, h('b', 'spento')),
    h('p.mod-off-p', 'L\'amministrazione l\'ha spento per ora. Se ti serve, chiedi a chi gestisce Alma Space.'),
    h('div.mod-off-actions',
      h('a.btn.btn-primary', { href: '#/benvenuto' }, 'Torna alla Home'),
      store.me?.is_admin ? h('a.btn', { href: '#/impostazioni/moduli' }, 'Riaccendi in Impostazioni') : null)));
}

function setModuleMenu(open) {
  const menu = document.getElementById('ws-menu');
  menu.hidden = !open;
  document.getElementById('ws-trigger').setAttribute('aria-expanded', String(open));
  document.getElementById('ws-switch').classList.toggle('is-on', open);
}

function drawModule(section) {
  const current = moduleOf(section);
  lastModule = current;
  const pages = readPages(); // la pagina si ricorda a fine route(), solo se si è aperta davvero (niente rimandi)
  const mods = availableModules();
  const mod = MODULES.find(m => m.key === current);
  // menu laterale del modulo
  for (const nav of document.querySelectorAll('.sidebar [data-ws]')) nav.hidden = nav.dataset.ws !== current;
  for (const el of document.querySelectorAll('[data-occhi]')) el.hidden = !vedeOcchi(); // ALM2-225
  document.getElementById('nav-occhi').hidden = !moduleVisible('occhi'); // tavola 11: per tutti, quando il modulo è acceso
  for (const el of document.querySelectorAll('[data-qualifica]')) el.hidden = !store.me?.hqse;
  document.dispatchEvent(new CustomEvent('module-changed', { detail: { key: current, label: mod.label, modules: mods } })); // barre del telefono
  const sw = document.getElementById('ws-switch');
  sw.hidden = mods.length < 2;
  if (sw.hidden) return;
  document.getElementById('ws-name').textContent = mod.label;
  document.getElementById('ws-badge').replaceChildren(icon(mod.icon, { size: 18 }));
  document.getElementById('ws-menu').replaceChildren(...mods.map(m => {
    const a = document.createElement('a');
    a.href = m.key === current ? m.home : (pageFor(pages, m.key) || m.home);
    a.setAttribute('role', 'menuitem');
    a.className = m.key === current ? 'active' : '';
    const badge = document.createElement('span');
    badge.className = 'ws-badge';
    badge.append(icon(m.icon, { size: 16 }));
    const check = document.createElement('span');
    check.className = 'ws-check';
    check.append(icon('check', { size: 16 }));
    a.append(badge, m.label, ...(modState(m.key) === 'adm' ? [h('span.ws-adm', 'solo admin')] : []), check);
    a.addEventListener('click', () => { moduleSwitch = true; setModuleMenu(false); });
    return a;
  }));
}

function setupModules() {
  const trigger = document.getElementById('ws-trigger');
  trigger.addEventListener('click', e => {
    e.stopPropagation();
    setModuleMenu(document.getElementById('ws-menu').hidden);
  });
  document.addEventListener('click', e => { if (!e.target.closest('#ws-switch')) setModuleMenu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setModuleMenu(false); });
}
// freccia del telefono e vecchia «← Indietro»: stessa logica delle frecce in alto (nav-history.js)
const goBack = () => navBack();
// le frecce Indietro/Avanti a sinistra del percorso, nella barra in alto del computer
function setupNavButtons() {
  const crumb = document.getElementById('tb-crumb');
  if (!crumb || crumb.parentElement.classList.contains('tb-left')) return;
  const left = h('div.tb-left', navButtons(key => MODULES.find(m => m.key === key)));
  crumb.replaceWith(left);
  left.append(crumb);
}

// ultima pagina di ogni modulo (per il selettore): si scrive solo se la pagina è rimasta nel modulo; se ha rimandato
// altrove (location.replace verso un altro modulo o un'altra pagina) si cancella, così il selettore non ci riporta lì
function rememberPage(mod, hash) {
  const pages = readPages();
  const now = location.hash || '#/';
  if (moduleOf(sectionOfHash(now)) === mod) pages[mod] = now; // anche la scheda interna scelta con replaceState
  else if (pages[mod] === hash) delete pages[mod];
  else return;
  writePages(pages);
}

async function route() {
  const [path, query = ''] = location.hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const parts = path.split('/').filter(Boolean);
  const section = parts[0] || 'home';
  const startHash = location.hash || '#/';
  const fromSwitch = moduleSwitch;
  moduleSwitch = false;
  // ALM2-89: da Alma Energy le schede e gli elenchi del CRM si aprono dentro Energy (stesse pagine, area fissa);
  // «?centrale=1» apre il CRM generale
  // ALM2-92: lo stesso per Alma Impianti
  if (section === 'crm' && !fromSwitch && lastModule === 'impianti' && ENERGY_CRM.has(parts[1]) && !params.has('centrale')) {
    const to = parts[1] === 'posta' ? ['impianti', 'posta', ...parts.slice(2)] : ['impianti', 'crm', ...parts.slice(1)];
    location.replace(`#/${to.join('/')}${query ? `?${query}` : ''}`);
    return;
  }
  if (section === 'crm' && !fromSwitch && lastModule === 'energy' && ENERGY_CRM.has(parts[1]) && !params.has('centrale')) {
    const to = parts[1] === 'posta' ? ['energy', 'posta', ...parts.slice(2)] : ['energy', 'crm', ...parts.slice(1)];
    location.replace(`#/${to.join('/')}${query ? `?${query}` : ''}`);
    return;
  }

  const seq = ++routeSeq;
  closeOverlays();
  // in Alma Energy la voce attiva è la sezione (energy-ppa, energy-aziende…)
  const navKey = section === 'u' && Number(parts[1]) === store.me.id ? 'me' : section === 'p' ? 'home'
    : section === 'energy' ? (parts[1] === 'crm' ? `energy-crm-${parts[2] === 'partner' ? 'partner' : parts[2] || 'lead'}` : `energy-${parts[1] || 'panoramica'}`)
    : section === 'crm' ? `crm-${CRM_VOCE[parts[1]] ?? (parts[1] === 'lancio' ? (parts[2] === 'i' ? 'obiettivi' : 'radar') : parts[1] || 'settimana')}`
    : section === 'impianti' ? (parts[1] === 'crm' ? `impianti-crm-${parts[2] || 'lead'}` : parts[1] === 'nuovi-lead' ? 'impianti-crm-lead' : parts[1] === 'dare-avere' ? 'impianti-progettisti' : `impianti-${parts[1] || 'home'}`)
    : section === 'procurement' ? `procurement-${parts[1] || 'home'}`
    : section === 'hqse' ? `hqse-${parts[1] === 'fornitore' ? 'fornitori' : parts[1] || 'fornitori'}`
    : section === 'strategy' ? `strategy-${parts[1] === 'matrix' || parts[1] === 'dashboard' || !parts[1] ? 'hoshin' : ['a3', 'gestione'].includes(parts[1]) ? 'contenuti' : parts[1] === 'team' ? 'obiettivi' : parts[1]}`
    : section === 'hr' ? `hr-${parts[1] === 'persona' ? 'persone' : parts[1] === 'ruolo' ? 'mansionario' : parts[1] === 'candidato' ? 'richieste' : ['incontro', 'fineprova', 'onboarding'].includes(parts[1]) ? (store.me?.hr ? 'onboarding' : 'onboarding-mie') : ['valutazione', 'semestre'].includes(parts[1]) ? 'valutazioni' : parts[1] === 'esito' ? 'percorso' : parts[1] || 'percorso'}`
    : section === 'org' ? 'persone' : section === 'mine' ? 'tickets'
    : section === 'it' ? `it-${parts[1] === 'software' || parts[1] === 'fornitore' ? 'fornitori' : parts[1] === 'scheda' ? 'conoscenza' : (parts[1] || 'strumenti').split('?')[0]}` : section;
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === navKey));
  document.body.classList.toggle('on-direct', section === 'direct');
  // larghezza della pagina (layout.css): «sezione/pagina», le pagine larghe (Gantt, calendari, posta, mappe) non hanno tetto
  document.body.dataset.page = `${[section, ...parts.slice(1, 3)].join('/')}/`;
  const modLabel = MODULES.find(m => m.key === moduleOf(section))?.label || 'Alma Space';
  document.title = section === 'direct' ? `Chat · ${modLabel}` : modLabel;
  trackBack(section);
  navTrack(location.hash || '#/', MODULES.find(m => m.key === moduleOf(section)) || MODULES[0]);
  drawModule(section);
  markPlace(section); // telefono: posto acceso nella barra in basso
  vistaStrip(); // ALM2-202: un amministratore che guarda l'app come un operaio ha la striscia «Torna ufficio»
  cleanup?.();
  cleanup = null;
  const view = document.createElement('div');
  view.className = 'view-stage';
  view.append(loading());
  viewRoot.replaceChildren(view);
  // ALM2-171: un modulo spento (o solo per gli amministratori) non apre le sue pagine
  const modNow = MODULES.find(m => m.key === moduleOf(section));
  if (section !== 'search' && modNow && !moduleVisible(modNow.key)) {
    for (const nav of document.querySelectorAll('.sidebar [data-ws]')) nav.hidden = nav.dataset.ws !== 'planet'; // niente menu di un modulo spento
    moduleOffView(view, modNow);
    return;
  }

  switch (section) {
    case 'home':
      // sul telefono Agorà e Bacheca sono una pagina sola (ALM2-123): i filtri passano ad Agorà, gli argomenti restano qui
      if (isMobile() && !params.get('tag')) { location.replace(`#/benvenuto${params.get('filtro') ? `?filtro=${params.get('filtro') === 'news' ? 'comunicazioni' : params.get('filtro')}` : ''}`); return; }
      cleanup = keep(seq, homeView(view, params));
      break;
    case 'almacis': // pagina «Almacis» del telefono (ALM2-123): cultura, documenti, link
      await (await import('./agora-almacis.js')).almacisView(view);
      break;
    case 'p':
      // ALM2-209: per gli operai il post si apre sopra la loro Bacheca, non sopra quella dell'ufficio
      if (isMobile() && document.body.classList.contains('op-vista')) { markPlace(section); await bachecaOperai(view, new URLSearchParams()); }
      else cleanup = keep(seq, homeView(view, new URLSearchParams()));
      openPost(Number(parts[1]));
      break;
    case 'u':
      await profileView(view, Number(parts[1]));
      break;
    case 'direct': {
      // Chat = chat di Microsoft Teams (public/js/teams.js, a cura della sessione Teams).
      const teams = await import('./teams.js').catch(() => null);
      if (teams) cleanup = keep(seq, (await teams.teamsView(view, params)) || null);
      else {
        clear(view).append(h('div.card.empty',
          h('p', 'Qui arriveranno le chat di Microsoft Teams.'),
          h('a.btn.btn-primary', { href: 'https://teams.microsoft.com/', target: '_blank', rel: 'noopener' }, 'Apri Teams')));
      }
      break;
    }
    case 'rda':
      rdaView(view);
      break;
    case 'notifications':
      cleanup = keep(seq, notificationsView(view));
      break;
    case 'notifiche': // Profilo → Notifiche: campanella, telefono, email
      await notifSettingsView(view);
      break;
    case 'mine': // pagina unica dei Ticket: «I miei» è la vista di partenza
      location.replace('#/tickets');
      return;
    case 'tickets':
      ticketsPage(view, params);
      if (parts[1]) openTicket(Number(parts[1]), {});
      break;
    case 'settimana':
      await settimanaView(view, params);
      break;
    case 'persone':
      await personeView(view, params);
      break;
    case 'projects':
      if (parts[1]) await projectDetail(view, Number(parts[1]));
      else await projectsView(view);
      break;
    case 'gantt':
      await ganttView(view, params);
      break;
    case 'calendar': {
      const c = calendarView(view, params);
      cleanup = keep(seq, c.destroy);
      break;
    }
    case 'drive':
      driveView(view);
      break;
    case 'search':
      searchView(view, params);
      break;
    case 'benvenuto': // sul telefono la Home è Alma Space (app 3.0, 20/11): la bacheca con la riga «Oggi»
      if (isMobile()) {
        // ALM2-160: gli operai hanno la loro Agorà; i filtri (comunicazioni, mercatino…) e «tutta la Bacheca» restano quelli di tutti
        const operai = vistaOperai(params);
        await drawBar();
        markPlace(section);
        if (operai && !params.get('filtro') && params.get('tutto') !== '1') await operaiHome(view);
        else cleanup = keep(seq, agoraView(view, params));
      } else await welcomeView(view);
      break;
    case 'foto-anno': // ALM2-202: concorso «Foto dell'anno» (telefono: concorso e vincitori; computer: vista dell'ufficio)
      await fotoAnnoPage(view);
      break;
    case 'sfide': // ALM2-227: le tre sfide, nella barra degli operai
      if (!isMobile() || !vistaOperai()) { location.replace('#/benvenuto'); return; }
      await sfidePage(view);
      break;
    case 'occhi-aperti': // ALM2-225: segnalazioni e proposte su sicurezza e ambiente
      await occhiApertiPage(view, parts);
      break;
    case 'racconta': // ALM2-202: «Racconta il cantiere» con cantiere e autori della foto
      if (!isMobile()) { location.replace('#/'); return; }
      await raccontaPage(view, params);
      break;
    case 'bacheca': // ALM2-202: la Bacheca degli operai (al posto di Mezzi nella barra in basso)
      if (!isMobile()) { location.replace('#/'); return; }
      await bachecaOperai(view, params);
      break;
    case 'porta-amico': // ALM2-160: segnala una persona all'ufficio personale
      await portaAmicoPage(view);
      break;
    case 'il-nostro-anno': // ALM2-160: i numeri dell'anno per tutti
      await annoPage(view);
      break;
    case 'cantieri': // storie dai cantieri (app 3.0): foto, diario, elenco (cantieri = commesse BOSS, BSAL-1725)
      if (!isMobile()) { // computer: elenco e diario per la direzione (ALM2-217); la foto si scatta dal telefono
        if (store.me?.is_admin && parts[1] !== 'foto') { if (Number(parts[1])) await diarioDesktop(view, Number(parts[1])); else await cantieriDesktop(view); }
        else clear(view).append(h('div.card.empty', h('p', 'Le foto e il diario dei cantieri per ora si usano dal telefono.')));
        break;
      }
      if (parts[1] === 'foto') cleanup = keep(seq, (await fotoPage(view)) || null);
      else if (Number(parts[1])) cleanup = keep(seq, (await diarioPage(view, Number(parts[1]), params)) || null);
      else await cantieriPage(view);
      break;
    case 'compiti': // telefono: ticket, passi del CRM e RDA in una lista sola
      if (isMobile()) await compitiView(view, params); else location.replace('#/settimana');
      break;
    // i cinque posti dell'app sul telefono; sul computer portano alla pagina che c'era già
    case 'lavoro':
      if (isMobile()) await lavoroView(view, params); else location.replace('#/settimana');
      break;
    case 'inbox':
      if (isMobile()) await inboxView(view); else location.replace('#/notifications');
      break;
    case 'esplora':
      if (isMobile()) esploraView(view); else location.replace('#/benvenuto');
      break;
    case 'io':
      if (isMobile()) await ioView(view); else location.replace(`#/u/${store.me.id}`);
      break;
    case 'idee':
      await ideasView(view, parts, params);
      break;
    case 'hr-point': // appuntamenti con l'HR (ALM2-128)
      await hrPointView(view, parts);
      break;
    case 'eventi': // eventi interni con adesioni, promemoria e foto (ALM2-102); iniziative solidali (ALM2-127)
      if (parts[1] === 'iniziative' || parts[1] === 'concluse') await iniziativeView(view, { closed: parts[1] === 'concluse' });
      else await eventiView(view, parts);
      break;
    case 'solidale': // Mercatino solidale (ALM2-127, ex Cantiere solidale: unito al Mercatino il 20/12)
      await solidaleView(view, params);
      break;
    case 'org': // l'organigramma è una vista di Persone
      location.replace('#/persone?vista=organigramma');
      return;
    case 'it':
      await itView(view, parts);
      break;
    case 'software': // indirizzi di prima del modulo IT
      location.replace(oldSoftwareHash(parts));
      return;
    case 'mezzi':
      await fleetView(view, parts);
      break;
    case 'energy':
      await energyView(view, parts);
      break;
    case 'hr': {
      if (!store.me?.hr_on) { location.replace('#/home'); break; } // HR nascosto a tutti per ora
      const { hrView } = await import('./hr.js');
      await hrView(view, parts, params);
      break;
    }
    case 'strategy':
      await strategyView(view, parts);
      break;
    case 'crm':
      // telefono (app 3.0): CRM essenziale, scheda del contatto e scansione dei biglietti; il resto come sul computer
      if (isMobile() && !parts[1]) await crmHome(view, params);
      else if (isMobile() && parts[1] === 'persona' && Number(parts[2])) await contactPage3(view, Number(parts[2]));
      else if (isMobile() && parts[1] === 'scansiona') cleanup = keep(seq, (await scanPage(view, params)) || null);
      else if (parts[1] === 'persona') location.replace(`#/crm/contatti/${Number(parts[2]) || ''}`); // link del telefono aperto dal computer
      else if (parts[1] === 'scansiona') location.replace('#/crm/contatti/biglietti');
      else if (parts[1] === 'segnale') { // ALM2-94: link da Teams, email e avvisi; ?decidi=tieni|scarta = la scelta già fatta
        const id = Number(parts[2]) || 0;
        const decideOpt = params.get('decidi');
        location.replace('#/crm/radar');
        if (id) setTimeout(async () => (await import('./crm-radar.js')).openSignal(id, null, store.crmData || null, [], { decide: decideOpt }), 400);
      }
      else await crmView(view, parts);
      attachHelp(view); // «Come si usa»: il manuale della pagina (ALM2-72)
      break;
    case 'hqse': { // HQSE · Qualifica fornitori (ALM2-98)
      const { hqseView } = await import('./hqse.js');
      await hqseView(view, parts);
      break;
    }
    case 'procurement': { // Acquisti (ALM2-81)
      const { procurementView } = await import('./procurement.js');
      await procurementView(view, parts);
      break;
    }
    case 'impianti': { // Impianti (ALM2-73): Da fare, Radar per settore, Fondi, Progettisti
      const { impiantiView } = await import('./impianti.js');
      await impiantiView(view, parts);
      attachHelp(view); // «Come si usa»: il manuale 17 · Impianti
      break;
    }
    case 'posta-voce': // Posta in macchina (ALM2-57): solo Dante, a voce con Alma
      cleanup = keep(seq, (await postaVocePage(view)) || null);
      break;
    case 'firma': // La mia firma nelle email (ALM2-64)
      await firmaView(view);
      break;
    case 'posta-mia': // La mia posta nel CRM: condivisione e risposte nuove (ALM2-67)
      await postaMiaView(view);
      break;
    case 'biglietto': // il mio biglietto da visita con QR (canvas CRM v10; sul telefono la versione dell'app 3.0)
      if (isMobile() && !params.get('modifica')) cleanup = keep(seq, (await mioBiglietto(view)) || null);
      else await mioBigliettoView(view);
      break;
    case 'impostazioni': // Impostazioni uniche (amministratori; Costi AI anche per chi ha «Costi AI: Tutto»)
      await renderImpostazioni(view, parts);
      break;
    case 'feedback': // «I miei feedback»: esito dei feedback su Alma Space (ALM2-56)
      cleanup = keep(seq, (await feedbackView(view, parts)) || null); // #/feedback/12 apre la scheda (ALM2-144)
      break;
    case 'alma': // Alma, l'assistente: chat e (amministratori) impostazioni
      cleanup = keep(seq, (await almaView(view, parts, params)) || null);
      break;
    default:
      clear(view).append(h('div.card.empty', 'Pagina non trovata.'));
  }
  if (section !== 'search') rememberPage(moduleOf(section), startHash); // la ricerca non è la pagina di un modulo
  if (seq !== routeSeq) return; // nel frattempo si è andati altrove
  viewRoot.focus({ preventScroll: true });
  trackRecent();
  // titolo della pagina per la cronologia: la voce del menu se la pagina è proprio quella (niente «Buongiorno, …»),
  // altrimenti il titolo della pagina (il nome del progetto, dell'A3, dell'azienda…)
  navDone('');
  setTimeout(() => {
    if (seq !== routeSeq) return;
    const a = document.querySelector('.sidebar .nav:not([hidden]) a.active');
    const menuLabel = a ? [...a.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : '';
    const sameAsMenu = a && (a.getAttribute('href') || '').split('?')[0] === (location.hash || '#/').split('?')[0];
    const t = (sameAsMenu && menuLabel) || viewRoot.querySelector('h1')?.textContent?.trim() || menuLabel || '';
    navDone(t.replace(/\s+/g, ' '));
  }, 700);
}

// ── contatori nel menu ──────────────────────────────────────────────────────
let badgeTimer = null;
function refreshBadges() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(async () => {
    const [b, teams] = await Promise.all([
      get('/api/badges', { quiet: true }).catch(() => null),
      get('/api/teams/unread', { quiet: true }).catch(() => null), // chat di Teams non lette, quando c'è
    ]);
    if (!b) return;
    b.direct = teams?.chats || 0;
    for (const [key, n] of Object.entries(b)) {
      for (const el of document.querySelectorAll(`[data-badge="${key}"]`)) {
        el.hidden = !n;
        el.textContent = n > 99 ? '99+' : String(n);
      }
    }
  }, 150);
}

function drawMe() {
  const me = document.getElementById('me'); // in barra laterale non c'è più (profilo in alto, Dante 22/11)
  if (me) clear(me).append(avatar(store.me, 30), h('div', { style: { minWidth: 0 } }, h('div.me-name', store.me.name), h('div.me-mail', store.me.email)));
  for (const a of document.querySelectorAll('[data-nav="me"]')) a.href = `#/u/${store.me.id}`;
}

// ALM2-222: il browser può riaprire la pagina di un deploy vecchio senza chiederla al server (scheda ripresa dalla
// memoria, app sul telefono), mentre il JavaScript arriva nuovo: alla pagina mancano elementi che il codice cerca e
// l'avvio si fermava a metà (schermata vuota). Se la versione della pagina non è quella pubblicata si ricarica,
// una volta sola per versione, così un imprevisto non la fa ricaricare all'infinito.
function paginaVecchia(build) {
  const pagina = (new URL(import.meta.url).pathname.match(/^\/b\/([\w-]+)\//) || [])[1];
  if (!build || !pagina || pagina === build) return false;
  const chiave = `alma-ricarica-${build}`;
  try {
    if (sessionStorage.getItem(chiave)) return false;
    sessionStorage.setItem(chiave, '1');
  } catch { return false; }
  location.reload();
  return true;
}
// voci accese o spente a seconda della persona: se in una pagina vecchia mancano, si saltano senza fermare l'avvio
const mostra = (id, si) => { const el = document.getElementById(id); if (el) el.hidden = !si; };

async function start() {
  fillIcons(); // icone Lucide del menu laterale (data-icon in app.html)
  setupRail();
  setupModules();
  store.me = await get('/api/me');
  if (paginaVecchia(store.me.build)) return; // ALM2-222: pagina di un deploy vecchio, si ricarica da sola
  setPinMode(store.me.via_pin); // ALM2-221
  if (!store.me.consenso) await consensoGate(); // ALM2-202: termini e informativa privacy al primo accesso, per tutti
  await Promise.all([loadUsers(), loadProjects()]);
  wireOrgSelects(); // ALM2-212: le tendine delle persone accettano anche chi non è mai entrato
  drawMe();
  setupMobile();
  setupSearch(); setupNavButtons(); // casella di ricerca nella barra laterale, lente sul telefono, «/» e Ctrl+K
  setupAlma(); // tasto «Alma» in basso a destra: l'assistente da ogni pagina
  document.addEventListener('me-changed', drawMe);
  document.addEventListener('badges-changed', refreshBadges); // es. richiesta di un mezzo appena approvata
  document.getElementById('logout')?.addEventListener('click', async () => {
    await post('/auth/logout');
    location.href = '/';
  });
  document.getElementById('nav-feedback')?.addEventListener('click', () => openFeedback()); // feedback su Alma Space
  document.getElementById('create')?.addEventListener('click', () => openComposer({
    onCreated: () => { if (location.hash.replace(/^#\/?/, '') === '') route(); else location.hash = '#/'; },
  }));

  startLive();
  startPwa(); // app sul telefono: service worker per le notifiche, avviso «Aggiungi alla schermata Home» su iPhone
  for (const ev of ['notification', 'badges', 'message', 'read', 'rda']) onLive(ev, refreshBadges);
  // censimento software: amministratori e team IT (il server lo rifiuta comunque agli altri)
  // Alma IT: le voci del team IT solo per amministratori e team IT (il server lo rifiuta comunque agli altri)
  for (const el of document.querySelectorAll('[data-it-team]')) el.hidden = !store.me.software;
  mostra('nav-pm-skills', store.me.is_admin || store.me.hr); // ALM2-143/179: catalogo delle competenze (in HR), amministratori e team HR
  mostra('nav-cantieri', store.me.is_admin); // ALM2-217: elenco e diario dei cantieri sul computer, per gli amministratori
  mostra('nav-crm-settings', store.me.is_admin); // e le impostazioni del lavoro commerciale
  // «Proposte dal radar» non è più nel menu (19/11): l'ufficio gare lavora nel Radar, la pagina resta su #/crm/gare; // coda dell'ufficio gare (chi è dell'ufficio la trova in La mia settimana)
  mostra('nav-crm-admin-label', store.me.is_admin);
  for (const el of document.querySelectorAll('.nav-hr-team')) el.hidden = !store.me.hr; // HR: solo il team HR
  for (const el of document.querySelectorAll('.nav-hr-qhse')) el.hidden = !(store.me.hr || store.me.qhse); // formazione: HR e QHSE
  for (const el of document.querySelectorAll('.nav-onb')) el.hidden = !store.me.onboarding; // il mio inserimento
  for (const el of document.querySelectorAll('.nav-hr-dir')) el.hidden = !['hr', 'direzione', 'cfo'].includes(store.me.ruolo_hr); // revisione: HR, Direzione, CFO
  for (const el of document.querySelectorAll('.nav-hr-dirhr')) el.hidden = !['hr', 'direzione'].includes(store.me.ruolo_hr); // avanzamento del ciclo: HR e Direzione
  for (const el of document.querySelectorAll('.nav-onb-team')) el.hidden = store.me.hr || !store.me.onb_team; // responsabili e buddy con qualcuno in inserimento
  mostra('nav-settings', true); // Impostazioni uniche: tutti (chi non è amministratore vede i Manuali d'uso, ALM2-72)
  refreshBadges();

  document.getElementById('back')?.addEventListener('click', goBack);
  window.addEventListener('hashchange', route);
  // aprendo l'app senza un indirizzo preciso si parte dalla pagina di benvenuto (la bacheca resta su #/)
  if (!location.hash || location.hash === '#') history.replaceState(null, '', '#/benvenuto');
  route();
}

start();
