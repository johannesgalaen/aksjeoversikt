# Aksjeoversikt

En personlig, lokal aksjeoversikt og analyseterminal bygget over åpne filer (`Markdown`, `CSV` og `YAML`) — 100 % dataeierskap, 0 API-nøkler påkrevd og et stramt finansterminal-grensesnitt i både mørkt og lyst tema.

Appen samler kontoer, beholdning, eksponering, investeringsteser, verdsettelsesmodeller, kvartalsrapporter og nyheter på ett sted, og fungerer sømløst sammen med både nettleser-redigering og AI-verktøy som leser og skriver de samme lokale filene.

![Oversikt – mørkt tema](docs/screenshots/oversikt-dark.png)

---

## Hurtigstart (30 sekunder)

Appen starter automatisk på den medfølgende eksempelporteføljen i `demo-data/` uten noen API-nøkler eller konfigurasjon:

```bash
git clone https://github.com/johannesgalaen/aksjeoversikt.git
cd aksjeoversikt
npm install
npm run dev
```

Åpne [http://localhost:3000](http://localhost:3000) i nettleseren. En diskret `Demo`-indikator i toppbaren viser at du kjører på `demo-data/`.

---

## Bytt til din egen portefølje

Appen velger automatisk datakilde i denne rekkefølgen:

1. `DATA_DIR` (satt i `.env.local`)
2. `./data/` (lokal, `.gitignore`-et mappe)
3. `./demo-data/` (medfølgende eksempelportefølje)

### Alternativ A – Lokal `./data/`-mappe (anbefalt)

Opprett din egen tomme porteføljestruktur fra `templates/` (rører aldri `demo-data/`):

```bash
npm run init-portfolio
```

For å sikkerhetskopiere dine egne porteføljedata i et eget **privat** GitHub-repo uten å blande dem med app-koden:

```bash
cd data && git init && git branch -M main
git remote add origin https://github.com/<brukernavn>/aksjeoversikt-data.git
git add . && git commit -m "Initial portfolio data" && git push -u origin main
```

### Alternativ B – Valgfri ekstern mappe (`DATA_DIR`)

Kopier `.env.example` til `.env.local` og pek til en ekstern datamappe:

```bash
cp .env.example .env.local
# Sett f.eks. DATA_DIR=../aksjeoversikt-data i .env.local
```

Oppdateringer av selve appen via `git pull` påvirker aldri dine egne porteføljefiler.

---

## Skjermbilder

### Selskapsrom — Oversikt & TradingView-kursgraf
![Selskapsrom – Equinor oversikt](docs/screenshots/selskap-dark.png)

### Valuation — 3 modeller, live-slidere & 5×5 sensitivitetstabell
![Valuation – drivermodell og sensitivitet](docs/screenshots/valuation-dark.png)

### Kvartalsrapporter — KPI-grafer, nøkkeltall & kvartalsnotater
![Kvartalsrapporter – nøkkeltall og grafer](docs/screenshots/kvartaler-dark.png)

### Lyst tema
![Oversikt – lyst tema](docs/screenshots/oversikt-light.png)

---

## Funksjoner

- **7 hovedsider i kompakt 64px ikon-rail:** `Oversikt`, `Selskaper`, `Valuation`, `Kalender`, `Nyheter`, `Teser` og `Kontoer`.
- **5-faners Selskapsrom (`/companies/[ticker]`):** `Oversikt`, `Tese`, `Valuation`, `Kvartaler` og `Nyheter` med TradingView `lightweight-charts` kursgraf, kjøp/salg-markører og 3-kolonners nøkkeltall-grid.
- **3 verdsettelsesmodeller per selskap:**
  - **Fundamental drivermodell (Bear / Base / Bull)** med live-slidere
  - **Enkel DCF-modell** med virkelig verdi, sikkerhetsmargin (%) og implisitt IRR
  - **Enkel målpris-modus**
  - **5×5 sensitivitetstabell**, kjøps-/salgstriggere og **sannsynlighetsvektet CAGR beregnet per enkelt selskap** (samt rangert Valuation-univers).
- **Kontoer, Nordnet CSV & BSU/Høyrente:**
  - Hybrid flyt med åpningsbalanse (`opening_balance`), hurtigskjema for handler og **Nordnet CSV-import** (ASK/AF/IKZ med norske desimaler og automatisk duplikatsjekk).
  - **Sparing & kontanter (BSU / Høyrentekonto)** med egen av/på-bryter i total formue — alltid holdt utenfor aksjevekter og aksjeavkastning.
  - Valgfritt **«Begrunnelse»**-felt ved kjøp/salg logges automatisk øverst under `## Beslutningslogg` i selskapets `thesis.md`.
- **Kvartalsrapporter & Nyheter:**
  - Kvartalskalender med `Gjennomgått` / `Ikke gjennomgått`, Recharts KPI-grafer, selskapsspesifikke KPI-er og Markdown-notater med tese-sjekk (`Styrket` / `Uendret` / `Svekket`).
  - Todelt Nyhetsside med live NewsWeb/RSS-feed (`Lagre til notat`) og egen `AI-brief`-leser.
- **Hverdagsflyt & tastatursnarveier:**
  - **Personvernmodus (`P`):** maskerer alle beløp og antall aksjer (`•••`) mens prosenter forblir synlige.
  - **Hurtigsøk (`/` eller `⌘K`):** søk på tvers av selskaper, teser, nyheter og handlinger.
  - **«+ Legg til selskap»:** automatisk oppslag av kurs, børs, valuta og sektor + oppretting av komplett mappestruktur.
  - **Mørkt (standard) & Lyst tema** uten blåskjær, med `Inter` og `tabular-nums`.
  - **Nøkkelfrie markedsdata:** Yahoo Finance, Norges Bank FX og NewsWeb/RSS bak lokal `.cache/` med offline-fallback.

---

## Kommandoer

| Kommando | Beskrivelse |
| :--- | :--- |
| `npm run dev` | Starter lokal utviklingsserver på `http://localhost:3000` |
| `npm run build` | Bygger optimalisert produksjonsversjon (Next.js App Router) |
| `npm run start` | Kjører produksjonsserveren |
| `npm run typecheck` | Streng TypeScript-sjekk (`tsc --noEmit`) |
| `npm run lint` | ESLint-sjekk av hele kodebasen |
| `npm run test` | Kjører enhets- og integrasjonstester (Vitest) |
| `npm run init-portfolio` | Initialiserer `./data/` fra `templates/` uten å berøre `demo-data/` |

---

## Mappestruktur & Personvern

```text
aksjeoversikt/
├── src/                  # Next.js App Router, UI-komponenter, grafer, datamotor & API
├── scripts/              # init-portfolio.ts
├── demo-data/            # Komplett eksempelportefølje (offentlig, brukes som standard)
├── templates/            # Tomme startmaler for npm run init-portfolio
├── docs/screenshots/     # Skjermbilder fra demo-data/
├── data/                 # (.gitignore) Din private portefølje
├── .env.local            # (.gitignore) Valgfri DATA_DIR-konfigurasjon
└── .cache/               # (.gitignore) Lokal cache for markedsdata, FX og RSS
```

Følgende stier er eksplisitt ignorert i `.gitignore` for å forhindre utilsiktet lekkasje av private porteføljedata:
`data/`, `.env.local`, `.cache/` og `.design-ref/`.

Se [SPEC.md](SPEC.md) for full arkitektur-, finans- og designspesifikasjon.
