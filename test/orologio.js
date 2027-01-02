// L'orologio dei test: «oggi» diventa il giorno indicato, per tutto il processo (app, test e PGlite, che legge l'ora da qui).
// Serve ai test costruiti su date vere (il file HR del 2026, una persona assunta il 2/11/2026…): senza, scadono col calendario.
// Il tempo continua a scorrere, cambia solo il punto di partenza. Va chiamato prima di caricare il server.
// I test che non dipendono da date scritte restano sul giorno vero: è così che si vedono gli errori di cambio d'anno.
function oggiE(iso) {
  const Vera = globalThis.Date;
  const scarto = new Vera(iso).getTime() - Vera.now();
  if (Number.isNaN(scarto)) throw new Error(`Data non valida: ${iso}`);
  class Date extends Vera {
    constructor(...args) { if (args.length) super(...args); else super(Vera.now() + scarto); }
    static now() { return Vera.now() + scarto; }
    static [Symbol.hasInstance](x) { return x instanceof Vera; }
  }
  globalThis.Date = Date;
}

module.exports = { oggiE };
