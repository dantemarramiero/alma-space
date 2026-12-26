// Il nome del cantiere come si legge nell'app, senza trattini bassi e codice COD di BOSS.
// Gemello di nomeCantiere in orbita/js/cantiere-scelta.js (test/foto-anno.test.js controlla che diano lo stesso risultato).
module.exports = name => {
  const raw = String(name || '').trim();
  return raw.replace(/(?:[\s_-]+|^)COD\s*(\d+)(?:\.0)?\s*$/i, '').replace(/^[.\d\s]+(?=[A-Za-z])/, '').replace(/\.0$/, '')
    .replace(/_+/g, ' ').replace(/\s{2,}/g, ' ').trim() || raw;
};
