# Aksjeoversikt

**Status:** Under utforming – se [SPEC.md](SPEC.md) for komplett spesifikasjon og designretning.

En personlig aksjeoversikt bygget som en lokal web-app over åpne filer (`Markdown`, `CSV` og `YAML`), med et rent og presist finansterminal-grensesnitt inspirert av fiscal.ai.

Målet er å samle kontoer, beholdning, fordeling, investeringsteser, forventet avkastning og nyheter på ett sted – med 100 % dataeierskap og minimal manuell friksjon.

## Personvern & dataskille

For å kunne vise frem og dele applikasjonen offentlig uten å lekke private tall, er kode og personlige porteføljedata helt adskilt:

- **Egne data** lagres lokalt i `.gitignore`-et `data/` (som kan være et eget privat GitHub-repo) eller i en valgfri ekstern mappe pekt til via `DATA_DIR` i `.env.local`.
- **Demo-data** (`demo-data/`) brukes som standard når ingen privat datamappe er konfigurert, slik at hvem som helst kan teste appen rett ut av boksen.
- **Oppdateringer** av appen via `git pull` påvirker aldri dine egne filer.
