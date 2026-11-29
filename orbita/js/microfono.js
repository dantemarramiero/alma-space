// Il microfono di Alma Space, uno per tutta l'app (ALM2-113, canvas battezzato da Dante il 29/11/2026).
// Sull'iPhone (app aggiunta alla schermata Home) ogni nuova richiesta del microfono fa comparire «Consenti?».
// Qui si chiede una volta e lo stesso microfono serve a dettatura in chat, dettatura dell'app, voce di Alma e
// posta in macchina. Finito l'uso si spegne dopo 5 minuti senza dettare (sparisce il pallino arancione);
// se nel frattempo serve di nuovo, è già pronto e non chiede niente.
const IDLE_MS = 5 * 60 * 1000;
const CONSTRAINTS = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
let stream = null;
let users = 0;
let timer = null;
let pending = null;

const live = s => Boolean(s && s.getAudioTracks().some(t => t.readyState === 'live'));
function turnOff() {
  clearTimeout(timer); timer = null;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
}

// Il microfono pronto (lo chiede solo se non c'è già). Lancia un errore se il permesso è negato.
export async function getMic() {
  clearTimeout(timer); timer = null;
  if (!live(stream)) {
    stream = null;
    pending = pending || navigator.mediaDevices.getUserMedia({ audio: CONSTRAINTS }).finally(() => { pending = null; });
    const s = await pending;
    if (!stream) stream = s; // due richieste insieme: resta uno solo
    if (s !== stream) s.getTracks().forEach(t => t.stop());
    stream.getAudioTracks().forEach(t => t.addEventListener('ended', () => { if (stream && !live(stream)) stream = null; }, { once: true }));
  }
  stream.getAudioTracks().forEach(t => { t.enabled = true; }); // la voce di Alma lo spegne mentre parla
  users += 1;
  return stream;
}

// Chi ha finito lo restituisce: quando non lo usa più nessuno, si spegne dopo 5 minuti.
export function releaseMic() {
  users = Math.max(0, users - 1);
  if (users || !stream) return;
  stream.getAudioTracks().forEach(t => { t.enabled = true; });
  clearTimeout(timer);
  timer = setTimeout(turnOff, IDLE_MS);
}

// Uscendo dall'app (pagina chiusa) si spegne subito.
window.addEventListener('pagehide', () => { users = 0; turnOff(); });
