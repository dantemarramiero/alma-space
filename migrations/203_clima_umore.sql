-- ALM2-201 · «Come stai oggi?» nella Home (canvas FRvcPgTBN35hCvA2CxUooN, approvato da Dante il 18/12/2026).
-- Una risposta al giorno per persona, anonima: al posto del nome c'è «chi», un'impronta HMAC di email + giorno fatta con
-- la chiave del server. Serve solo a ritrovare la risposta di oggi per cambiarla; non collega i giorni tra loro e
-- nessuna pagina o API la mostra. L'area (funzione o BU) è quella della persona nel giorno in cui risponde.
CREATE TABLE IF NOT EXISTS clima_risposte (
  id SERIAL PRIMARY KEY,
  giorno DATE NOT NULL,
  chi TEXT NOT NULL,
  voto SMALLINT NOT NULL CHECK (voto BETWEEN 1 AND 5),
  area_id INTEGER,
  area_tipo TEXT,
  nota TEXT,
  creato TIMESTAMPTZ NOT NULL DEFAULT now(),
  aggiornato TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (giorno, chi)
);
CREATE INDEX IF NOT EXISTS clima_risposte_giorno ON clima_risposte (giorno);
