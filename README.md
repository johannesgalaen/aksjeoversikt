# Aksjeoversikt

Lokal aksjeoversikt som leser og skriver åpne filer (`Markdown`, `CSV` og `YAML`). Krever ingen API-nøkler og leveres med eksempeldata i `demo-data/`.

![Oversikt – mørkt tema](docs/screenshots/oversikt-dark.png)

## Kom i gang

Krav: **Node.js 20+** og **Git**.

```bash
git clone https://github.com/johannesgalaen/aksjeoversikt.git
cd aksjeoversikt
npm install
npm run dev
```

Åpne `http://localhost:3000`. Gul `Demo`-indikator i toppbaren betyr at appen bruker `demo-data/`.

## Sett opp din egen portefølje

Appen velger datamappe i denne rekkefølgen:

1. `DATA_DIR` i `.env.local`
2. `./data/`
3. `./demo-data/`

### 1. Opprett privat datamappe

```bash
npm run init-portfolio
```

Dette lager en tom `./data/`-mappe fra `templates/`. `data/` er ignorert i `.gitignore` og havner aldri i dette repoet.

### 2. Legg inn kontoer og aksjer

1. Gå til **Kontoer** og legg inn investeringskontoer (`ASK`, `AF`, `IKZ`) og eventuelle sparekontoer (`BSU`, `Høyrentekonto` med rente og åpningsdato).
2. Importer beholdning eller transaksjoner fra **Nordnet CSV/TSV** (duplikatsjekk, valutakurs fra `Avkast. NOK` og manuell ticker-/fondssjekk i forhåndsvisningen), eller legg til enkeltaksjer via **+ Legg til selskap**.
3. Renter på høyrentekonto (månedlig) og BSU (1. januar) bokføres automatisk på kontoene i `./data/` — aldri i `demo-data/`.

### 3. Valgfri konfigurasjon (`.env.local`)

```bash
cp .env.example .env.local
```

Tilgjengelige variabler:

- `DATA_DIR`: pek til en ekstern datamappe (for eksempel `../aksjeoversikt-data`).
- `THESIS_BACKUP_DIR`: lokal mappe for automatisk `.md`-kopi når du lagrer en tese.
- `GEMINI_API_KEY`: valgfri nøkkel for AI-hjelp i tese-editoren og ukentlig AI-brief. Uten nøkkel fungerer alt nøkkelfritt.

### 4. Privat backup på GitHub (valgfritt)

```bash
cd data
git init && git branch -M main
git remote add origin https://github.com/<brukernavn>/aksjeoversikt-data.git
git add . && git commit -m "Start portefølje" && git push -u origin main
```

Hold datarepoet **privat**. `git pull` i app-repoet rører ikke `./data/`.

## Skjermbilder (demo-data)

| Oversikt (lyst tema) | Utbytte & snøball |
| --- | --- |
| ![Oversikt – lyst tema](docs/screenshots/oversikt-light.png) | ![Utbytte – mørkt tema](docs/screenshots/utbytte-dark.png) |

| Selskapsrom (Equinor) | Tese-editor |
| --- | --- |
| ![Selskapsrom – mørkt tema](docs/screenshots/selskap-dark.png) | ![Tese – mørkt tema](docs/screenshots/tese-dark.png) |

| Valuation & sensitivitet | Kvartalsrapporter & PDF |
| --- | --- |
| ![Valuation – mørkt tema](docs/screenshots/valuation-dark.png) | ![Kvartaler – mørkt tema](docs/screenshots/kvartaler-dark.png) |

![Kontoer – mørkt tema](docs/screenshots/kontoer-dark.png)

## Funksjoner

- **Oversikt (`/`):** Total formue med av/på-bryter for BSU & høyrente, `Faktisk TWR` vs. `Backtest`, kurs/valuta-dekomponering og kakadiagram → kakediagram per enkeltposisjon.
- **Utbytte (`/dividends`):** Netto/brutto med land-standard kildeskatt (`0 %` NO/UK, `15 %` US/SE/CA, `27 %` DK), rullerende 12-måneders graf, valgfri rentebonus, `YoC vs. Dagens yield`, utbyttesnøball med `DRIP`, automatisk deteksjon av frekvens (månedlig, kvartalsvis, halvårlig m/ ulike beløp, årlig, suspendert), deklarert kalender og skjulte estimerte projeksjoner.
- **Selskapsrom (`/companies/[ticker]`):** 5 faner (`Oversikt`, `Tese`, `Valuation`, `Kvartaler`, `Nyheter`), TradingView-kursgraf med kjøp/salg-markører og manuell overstyring av utbytte i `dividends.yaml`.
- **Tese:** Organisk Tiptap-editor over `thesis.md` med tabeller, bilder (`assets/`), 5 kjernespørsmål-sjekkliste, rå Markdown-visning og beslutningslogg.
- **Valuation:** Drivermodell (Bear/Base/Bull), enkel DCF, målpris, 5×5 sensitivitetstabell, sikkerhetsmargin, vektet CAGR per selskap og historikk (`valuation-history.yaml`).
- **Kvartaler & Kalender:** Kvartalsgrafer, lokal PDF-katalog (`quarters/files/`) og rapport-/utbyttekalender.
- **Nyheter & AI-brief:** Relevansfiltrerte nyheter, børsmeldinger og ukentlig brief (`briefs/YYYY-Www.md`) uten listikkel-støy.
- **Snarveier:** `/` eller `⌘K` (søk), `P` (personvernmodus som skjuler beløp), mørkt/lyst tema.

## Kommandoer

| Kommando | Hva den gjør |
| --- | --- |
| `npm run dev` | Starter utviklingsserver på `http://localhost:3000` |
| `npm run build` | Bygger produksjonsversjon |
| `npm run start` | Kjører produksjonsserver |
| `npm run typecheck` | TypeScript-sjekk (`tsc --noEmit`) |
| `npm run lint` | ESLint |
| `npm run test` | Vitest enhets- og integrasjonstester |
| `npm run init-portfolio` | Lager tom `./data/`-mappe fra `templates/` |

## Mappestruktur & personvern

```text
src/            Applikasjonskode (Next.js App Router, UI, grafer, datamotor, API)
scripts/        init-portfolio.ts
demo-data/      Offentlig eksempelportefølje
templates/      Tomme maler for nye porteføljer
docs/           Demoskjermbilder og automasjonsnotat
data/           (.gitignore) Privat portefølje
.env.local      (.gitignore) Lokal konfigurasjon
.cache/         (.gitignore) Lokal markedsdata-cache
.design-ref/    (.gitignore) Lokale designreferanser
```

Se [SPEC.md](SPEC.md) for teknisk spesifikasjon og [docs/EARNINGS_AUTOMATION.md](docs/EARNINGS_AUTOMATION.md) for oppsett av rapportdag-automasjon.
