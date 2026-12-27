# Aksjeoversikt – Spesifikasjon

- **Status:** Spesifikasjon & streng DoD (≥ 9/10) ferdigstilt – klar for Goal + Swarm
- **Dato:** 2026-12-26
- **Plassering:** Lokal prosjektmappe (`aksjeoversikt`)
- **Offentlig app-repo:** `https://github.com/johannesgalaen/aksjeoversikt`
- **Privat data-repo:** `https://github.com/johannesgalaen/aksjeoversikt-data` (lokalt i `.gitignore`-et `./data/`)

---

## 1. Visjon & Kjernekrav

En total, personlig aksjeoversikt som samler alt på ett sted:
- Kontoer, beholdning og fordeling (inkl. valgfri oversikt over BSU & høyrentekonto)
- Investeringsteser, salgsregler og kronologisk beslutningslogg
- Forventet avkastning per selskap (Bear/Base/Bull drivermodell, enkel DCF og målpris) og rangert mulighetsunivers
- Kvartalsrapporter, rapportkalender, nøkkeltall/KPI-er og tese-sjekk
- Nyheter, børsmeldinger og AI-kuraterte briefer

**Ledende prinsipper:**
- **Bærekraftig i hverdagen:** minimal manuell friksjon og høy sannsynlighet for faktisk langtidsbruk.
- **Effektiv og knirkefri:** raske oppslag, tydelig informasjonshierarki og automatisering av maskindata (kurser, valuta, vekter).
- **100 % dataeierskap:** ingen innlåsing i skjøre databaser eller lukkede tjenester — alle personlige data ligger som lesbare `Markdown`, `CSV` og `YAML`-filer.

---

## 2. Overordnet Arkitektur & Teknisk Stack *(besluttet)*

### 2.1 Repo-strategi & Personvern
- **Offentlig app-repo (`aksjeoversikt`):** all app-kode, `demo-data/` (komplett, realistisk eksempelportefølje for 30-sek hurtigstart og levende dokumentasjon), `templates/` (tomme startmaler), `.env.example` og streng `.gitignore` (`data/`, `.env.local`, lokal cache).
- **Privat data-repo (`aksjeoversikt-data`):** ekte porteføljedata lagres helt adskilt (lokalt i `.gitignore`-et `./data/` eller i egen søskenmappe som `../aksjeoversikt-data`).
- **Datakilde-oppslag i appen:** prioritert rekkefølge `DATA_DIR` (fra `.env.local`) → lokal `./data/` → `./demo-data/` (med diskret **Demo-data**-badge i UI).
- **Onboarding & oppdatering:** én `init`-kommando oppretter brukerens `data/` fra `templates/`. App-oppdateringer via `git pull` gir aldri merge-konflikter mot egne porteføljefiler. Pre-commit-sikring vurderes for å stoppe utilsiktede lekkasjer.

### 2.2 Teknisk Stack (v1)
- **Rammeverk:** Next.js (App Router + TypeScript) — én samlet kommando (`npm run dev`), direkte les/skriv til lokale `Markdown`/`CSV`/`YAML`-filer via API-ruter, og server-side henting av kurser, valuta og RSS uten CORS-problemer.
- **Styling & UI:** Tailwind CSS med design-tokens for både Mørkt (standard) og Lyst tema, sans-serif + monospace med `tabular-nums`.
- **Grafer:**
  - **Hovedgrafer (kursgraf, porteføljegraf):** SKAL bygges med **TradingView `lightweight-charts`** — høyrejustert Y-akse, aktiv smaragdgrønn pris-tag på siste verdi, hover-crosshair, kjøp/salg-markører, kun svake horisontale gridlinjer og ren oppsummeringsfottekst (`datointervall · totalendring % · CAGR %`).
  - **Kvartalsstolper & fordelingsgrafer:** SKAL bygges med ekte interaktivt grafbibliotek (`recharts` eller `lightweight-charts` histogram) med hover-verktøytips og `tabular-nums`.
  - **Forbud:** ingen statiske eller hjemmesnekrede SVG-linjegrafer i produksjonsappen.
- **AI-native arbeidsflyt:** Antigravity + Keenable leser og skriver rett i de samme `.md` / `.yaml` / `.csv`-filene som web-grensesnittet viser.

### 2.3 Markedsdata, Valuta & Nyhetskilder (100 % gratis, ingen API-nøkler i v1)
- **Aksjekurser, historikk, nøkkeltall & indekser:** Yahoo Finance (inkl. `OSEBX.OL` og `^GSPC` for sammenligning mot porteføljen).
- **Valutakurser til NOK:** Norges Bank / Yahoo FX.
- **Børsmeldinger & nyheter:** Oslo Børs / NewsWeb for norske selskaper + åpne RSS-feeder for internasjonale selskaper.
- **Lokal fil-cache (`.cache/`):** alle eksterne oppslag mellomlagres lokalt slik at appen åpner lynraskt og fungerer offline. Cache er `.gitignore`-et og alltid gjenoppbyggbar.

---

## 3. Funksjonsområder *(ferdig spesifikasjon)*

### 3.1 Kontoer, Aktivaklasser & Oppdatering
- **Aktivaklasser:**
  - Enkeltaksjer (Norge og utland) + kontanter på investeringskontoer.
  - **Sparing & kontanter (BSU / Høyrentekonto):** egen kategori med rentesats (`interest_rate_pct`). Vises i total formue, men holdes utenfor aksjevekter og aksjeavkastning (med av/på-bryter i cockpit).
- **Meglere & kontotyper fra start:** Nordnet (`ASK`, `AF`, `IKZ`) inkl. støtte for **Nordnet CSV-eksport**, pluss egne sparekontoer (BSU / Høyrente). Generisk kontostruktur gjør det enkelt å legge til flere banker/meglere senere.
- **Valuta & enheter:** `NOK` som basisvaluta på portefølje- og kontonivå, med visning i selskapets lokale valuta (`NOK`, `USD`, `EUR`, `SEK` osv.) på selskapsnivå. Primært optimalisert for **Mac/desktop**.
- **Hybrid oppdateringsflyt:**
  - Støtte for rask **«Åpningsbalanse»** (`opening_balance` med antall aksjer og GAV på dag 1).
  - Løpende transaksjoner fremover (`buy`, `sell`, `dividend`, `deposit`, `withdrawal`) via hurtigskjema i nettleseren + valgfri Nordnet CSV-import.

### 3.2 Legge til nytt selskap
- **«+ Legg til selskap»-knapp i toppbaren:**
  - Søk/skriv ticker → henter automatisk navn, børs, valuta, sektor og gjeldende kurs.
  - Velg status (`Portefølje` eller `Watchlist`), eventuell målvekt og Conviction.
  - Oppretter automatisk komplett mappestruktur (`company.yaml`, `thesis.md`, `valuation.yaml`, `quarters/metrics.yaml`).
- Fullt kompatibel når Antigravity/AI oppretter de samme filene direkte.

### 3.3 Tese-siden & «Teser & Dagbok»
- **Fast, ryddig mal i `thesis.md` med topp-metadata (YAML frontmatter):**
  - `conviction` (`Høy` / `Middels` / `Lav`), `target_weight_pct` (Målvekt %), `status` (`portfolio` / `watchlist`), `last_updated`.
  - **Kjernetese** (1–2 setninger).
  - **Vollgrav / konkurransefortrinn**.
  - **Katalysatorer**.
  - **Risikoer**.
  - **Salgsregler (Kill criteria)**.
  - **Kronologisk beslutningslogg**.
- **Redigering & kobling til transaksjoner:**
  - Rediger tesen direkte i nettleseren (Markdown-editor som lagrer rett til `thesis.md`).
  - Valgfritt **«Begrunnelse»**-felt ved kjøp/salg i transaksjonsskjemaet som automatisk lagres i beslutningsloggen (og vises som markør på kursgrafen).
- **Samlet oversikt:** både egen fane på hvert selskap OG egen **«Teser & Dagbok»**-side som viser Conviction, faktisk vekt vs. målvekt, når hver tese sist ble oppdatert, samt kronologisk beslutningslogg på tvers av hele porteføljen.

### 3.4 Valuation-siden & Mulighetsunivers
- **3 verdsettelsesmodeller per selskap i `valuation.yaml`** (én valgt `active_model`, de andre alltid tilgjengelige som sanity-check):
  1. **Fundamental drivermodell (Bear / Base / Bull):** omsetning/EPS/FCF, vekst %, margin %, tilbakekjøp/utvanning %, utbytte %, og sluttmultippel (`P/E`, `EV/EBIT` eller `P/FCF`) over valgt horisont (f.eks. 3–5 år).
  2. **Enkel DCF-modell:** FCF, vekstfase %, WACC / avkastningskrav %, terminalvekst % (eller exit-multippel), netto gjeld og antall aksjer → virkelig verdi per aksje, sikkerhetsmargin (%) og implisitt IRR.
  3. **Enkel målpris-modus:** direkte Bear / Base / Bull målpris, forventet utbytteyield og horisont.
- **Per-selskap fokus (bevisst valg):**
  - **Sannsynlighetsvektet CAGR** beregnes **per enkelt selskap** (f.eks. `25 % Bear / 50 % Base / 25 % Bull`) — **ikke** aggregert som portefølje-CAGR.
  - **Sikkerhetsmargin (%)** per enkelt selskap.
  - **Interaktive «Hva hvis?»-slidere** og **sensitivitetstabell** (vekst vs. sluttmultippel eller WACC vs. terminalvekst) med fargekoding.
- **Starttall & triggere:**
  - Starttall (kurs, markedsverdi, omsetning, EPS, FCF, netto gjeld) kan forhåndsutfylles automatisk fra datakilde eller AI, men lagres i `valuation.yaml` og kan **alltid overstyres manuelt**.
  - Valgfrie **«Kjøp under»** og **«Selg over»** triggerpriser.
- **Valuation-univers (samlet side):** rangert, sorterbar tabell over både `Portefølje` og `Watchlist` etter sannsynlighetsvektet CAGR, Bear/Base/Bull, sikkerhetsmargin, trigger-status, faktisk vekt vs. målvekt og Conviction.

### 3.5 Kvartalsrapporter & Rapportkalender
- **Samlet Kvartalskalender:** kommende rapportdatoer for hele universet + oversikt over nylige rapporter merket med **«Gjennomgått» / «Ikke gjennomgått»**.
- **Per selskap (`quarters/`):**
  - Kvartalstabell og KPI-grafer (omsetning, vekst %, margin %, EPS/FCF + valgfrie selskapsspesifikke KPI-er, f.eks. *Azure-vekst* eller *Oljeproduksjon*).
  - Strukturert Markdown-notat per kvartal (`2026-Q3.md`): hovedpunkter, guiding vs. faktisk, **tese-sjekk (`Styrket` / `Uendret` / `Svekket`)**, og lenke til rapport-PDF.
  - Kan fylles ut både direkte i nettleseren og av AI fra rapport-PDF/URL.

### 3.6 Nyheter, AI-brief & Oppfølging
- **Todelt Nyhetsside:**
  1. **Automatisk live feed:** Oslo Børs / NewsWeb børsmeldinger + RSS for internasjonale aksjer, med filtre for `Portefølje`, `Watchlist`, selskap, børsmelding og innsidehandel + **«Lagre til selskapsnotat»**.
  2. **AI-brief:** ren Markdown-seksjon der Antigravity + Keenable skriver støyfrie oppsummeringer rett til `briefs/`.
- **Oppfølging:** skjer **på forespørsel** kombinert med en **«Oppfølging»-widget** på forsiden (viser uleste kvartalsrapporter, aksjer nær kjøps-/salgstrigger og utdaterte teser). Valgfri ukentlig automatisk brief kan legges til i v2.

---

## 4. Designsystem & Anti-AI-slop-regler *(besluttet – låst til referanse)*

**Visuell fasit:** [fiscal-ai-reference.jpg](.design-ref/fiscal-ai-reference.jpg) *(lokal, `.gitignore`-et referansefil – alle UI- og QA-agenter SKAL sammenligne skjermbilder direkte mot denne).*

### 4.1 Fargepalett (null blåskjær!)

| Rolle | Mørkt tema *(standard)* | Lyst tema |
| :--- | :--- | :--- |
| Canvas (hovedbakgrunn) | `#111215` | `#F4F5F7` |
| Ikon-rail & toppbar | `#141519` | `#FFFFFF` |
| Kort / paneler | `#1B1D22` | `#FFFFFF` |
| Kontroller / inputs / inaktive faner | `#23262C` | `#ECEEF2` |
| Aktiv fane / valgt knapp | `#2E323A` | `#E1E5EC` |
| Hårlinjekanter (`1px solid`) | `#2A2D34` | `#E0E3E9` |
| Tabellskiller (`1px`) | `#22252B` | `#EBEEF2` |
| Primærtekst | `#F3F4F6` | `#111318` |
| Sekundærtekst / etiketter | `#9CA3AF` | `#5A6270` |
| Dempet metadata | `#6B7280` | `#7A8291` |
| **Primæraksent (smaragdgrønn)** | **`#1EB974`** *(hover/linje `#22C57E`)* | **`#15995E`** |
| Negativ endring | `#E55353` | `#D13B3B` |
| Sparsom advarsel | `#D99B26` | `#B7791F` |

### 4.2 Typografi & Talljustering
- **Font:** `Inter` lastet via `next/font/google` (skarp, nøytral grotesk sans-serif slik som `fiscal.ai`).
- **Alle tall, kurser, beløp, vekter og datoer:** `font-variant-numeric: tabular-nums lining-nums` på samme `Inter`-font — **ikke** overforbruk monospace overalt.
- **Monospace:** kun på små tastatursnarveier (`/`, `⌘K`, `P`) og filstier.
- **Størrelser & tetthet:** sidetittel `18–20px` semibold, korttittel `14–15px` semibold, tabell-/nøkkeltall `12.5–13px` med kompakt radhøyde `22–26px`, ikon-rail-etiketter `10.5–11px`.

### 4.3 Layout, Ikon-rail & Komponentstruktur
- **Venstre ikon-rail (fast `64px` bredde):** vertikal rad med `lucide-react` strek-ikoner (`18px`, `strokeWidth={1.6}`) og kort 1-ords etikett under hver ikonknapp (`Oversikt`, `Selskaper`, `Valuation`, `Kalender`, `Nyheter`, `Teser`, `Kontoer`). **Ikke** bred 240px tekstmeny!
- **Toppbar (`52px` høyde):**
  - Venstre: kontekstuell tittel (i Selskapsrommet: selskapsikon, navn, ticker, inline live kurs + grønn/rød endringspille).
  - Midt/høyre: globalt søkefelt med `/`- og `⌘K`-snarvei, kompakte ikonknapper for Personvern (`P`), Tema-bryter (`Mørk`/`Lys`), diskret `Demo`-indikator når `demo-data/` brukes, og én smaragdgrønn **`+ Legg til selskap`**-knapp.
- **Horisontal pille-fanerad (i Selskapsrommet):** rett under toppbaren, `6px` border-radius, matte mørke faner (`#23262C` inaktiv / `#2E323A` aktiv): `Oversikt`, `Tese`, `Valuation`, `Kvartaler`, `Nyheter`.
- **3-kolonners nøkkeltall-grid (à la *Company Statistics*):** venstrejustert dempet etikett og høyrejustert hvit `tabular-nums`-verdi per rad (`Profil` | `Verdsettelse` | `Vekst & Avkastning`), uten kort-inni-kort.
- **Selskapsrommets Oversikt:** stram 2-kolonners splitt med `Company Overview` + 3-kolonners statistikk til venstre, og stort **`lightweight-charts`**-grafpanel til høyre.
- **Grafpanel:** grønn ticker-chip (`OSE:EQNR ×`), segmentert tidsvelger (`1M 3M 6M YTD 1Å 3Å 5Å MAKS` med grønn aktiv knapp), inline pris + endring over grafen, høyre Y-akse med aktiv smaragdgrønn pris-tag, svake horisontale gridlinjer, og ren oppsummeringsfottekst (`datointervall · totalendring % · CAGR %`).
- **Forside (3-soners cockpit):**
  1. **KPI-stripe:** Total formue *(m/ BSU & høyrente-bryter)*, Aksjeverdi, Daglig endring %, Total avkastning, Kontanter.
  2. **Analyse-rad:** Stor **`lightweight-charts`** porteføljegraf m/ indeks-sammenligning (`OSEBX` / `S&P 500`) + Eksponeringskort (`Sektor` / `Valuta` / `Geografi` / `Konto`) & kompakt `Oppfølging`-liste.
  3. **Beholdningstabell:** full, sorterbar tabell med ticker, antall, kurs, verdi, vekt %, GAV, urealisert %, sannsynlighetsvektet CAGR (selskapsnivå), sikkerhetsmargin og Conviction.

### 4.4 Eksplisitt «Anti-AI-slop»-forbudsliste *(automatisk stryk i QA)*
- ❌ **Ingen blåtonet dark-mode** (`bg-slate-900`, `bg-slate-950`, `#0b0e14`, `#121722`) og **ingen elektrisk blå** (`#3b82f6`, `#4c8dff`) som primæraksent.
- ❌ **Ingen gradienter, neon-glød, glassmorphism**, overdrevne `rounded-2xl`-kort eller emojier i grensesnittet.
- ❌ **Ingen kort-inni-kort-nesting** (bruk whitespace og `1px` hårlinjeskillere `#22252B` i stedet) og **ingen «badge-suppe»** (maks 1–2 dempede statusindikatorer per rad).
- ❌ **Ingen statiske / hjemmesnekrede SVG-linjegrafer** og ingen ujusterte tall uten `tabular-nums lining-nums`.
- ❌ **Ingen døde/ikke-fungerende knapper**, placeholders uten funksjon eller «kommer snart»-stubs i v1-sidene.

---

## 5. Streng Definition of Done (DoD – Krav ≥ 9/10)

Prosjektet er **ikke ferdig** før alle fire kvalitetsportene under er bestått og dokumentert:

### Port 1 – Teknisk feilfrihet *(0-feil-krav)*
- [ ] `npm run typecheck` passerer med **0 feil** (streng TypeScript, ingen `@ts-ignore` eller `any` i kjernelogikk/API).
- [ ] `npm run lint` passerer med **0 feil**.
- [ ] `npm run build` passerer med **0 feil** (ren produksjonsbygging).
- [ ] `npm run test` (Vitest) er **100 % grønn** og dekker:
  - GAV, beholdning, realisert/urealisert og **BSU/høyrente-skille** (av/på-bryter).
  - NOK-valutakonvertering (`USD`/`EUR`/`SEK`/`DKK` → `NOK`).
  - Alle **3 Valuation-modeller** (Driver Bear/Base/Bull, Enkel DCF, Målpris) + **sannsynlighetsvektet CAGR per selskap** + sikkerhetsmargin (%) + 5×5 sensitivitetstabell.
  - **Nordnet CSV-parser** (ASK/AF/IKZ, norske desimaler/tusenskilletegn, duplikatsjekk).
  - Filsystem-oppslag (`DATA_DIR` → `./data/` → `./demo-data/`) + Zod-validering + round-trip les/skriv for `company.yaml`, `thesis.md`, `valuation.yaml`, `quarters/` og `transactions.csv`.

### Port 2 – Kjørende nettleser- & E2E-verifisering *(0-feil-krav i ekte Chrome)*
- [ ] Alle **7 hovedsider** og alle **5 faner i Selskapsrommet** lastet og testet på `localhost:3000` med **0 konsollfeil, 0 hydration-feil og 0 404/500-nettverksfeil**.
- [ ] Lokal cache / offline-fallback verifisert (appen åpner og beregner alt uten feil selv om eksternt API feiler/blokkeres).
- [ ] Full E2E-gjennomgang verifisert i nettleseren (og testdata ryddet opp etterpå):
  - `+ Legg til selskap` (auto-oppslag + oppretting av filer)
  - `Registrer handel` (inkl. valgfritt `Begrunnelse`-felt → auto-logget i `thesis.md` + markør på graf)
  - Nordnet CSV-import (forhåndsvisning, duplikatkontroll, import)
  - Direkte redigering og lagring av `thesis.md`, `valuation.yaml` (slidere + modellbytte) og kvartalsrapport (*Marker lest*)
  - `Cmd+K` / `/` hurtigsøk
  - **Personvernmodus (`P`)** (verifisert at alle beløp og antall aksjer maskeres, `%` forblir synlige)
  - **BSU & høyrente-bryter** (verifisert at total formue endrer seg mens aksjevekter forblir uendret)
  - **Mørkt / Lyst tema-bytte** (uten uleselig kontrast eller flimring)

### Port 3 – Visuell QA mot `.design-ref/fiscal-ai-reference.jpg` *(krav ≥ 9,0/10)*
Desktop-skjermbilder (`1440×900`) tas av alle 7 hovedsider og alle 5 faner (mørkt **og** lyst tema) og vurderes side-om-side mot `.design-ref/fiscal-ai-reference.jpg` av en egen QA-kritiker på 6 faste akser (`1–10`):
1. **Palett & kontrast** (matt kullgrå uten blåskjær, smaragdgrønn aksent, ryddig lyst tema)
2. **Layout & tetthet** (`64px` ikon-rail, `52px` toppbar, matte fanepiller, 3-kolonners nøkkeltall-grid)
3. **Typografi & talljustering** (`Inter` + `tabular-nums lining-nums`, konsistent hierarki, kompakt radhøyde)
4. **Grafer & interaktivitet** (TradingView `lightweight-charts`, høyre Y-akse m/ grønn pris-tag, hover-crosshair, fottekst)
5. **Null AI-slop** (ingen brudd på forbudslisten i Seksjon 4.4)
6. **Helhetsinntrykk** (ser ut som et profesjonelt, håndlaget finansprodukt)

- **Hard terskel:** **Ingen enkeltakse < 8/10 og samlet gjennomsnitt ≥ 9,0/10.** Hvis noen side faller under terskelen, SKAL avvikene utbedres og nye skjermbilder verifiseres på nytt før ferdigstilling.

### Port 4 – Personvern, Sikkerhet & GitHub-klarhet
- [ ] Appen kjører 100 % uten API-nøkler med `demo-data/` rett etter kloning.
- [ ] `npm run init-portfolio` oppretter ny brukerportefølje fra `templates/` uten å berøre `demo-data/`.
- [ ] `git check-ignore -v data .env.local .cache .design-ref` bekrefter at alle private/lokale mapper er ignorert av det offentlige repoet.
- [ ] [README.md](README.md) er oppdatert med hurtigstart (30 sek), oppskrift på privat data-repo og skarpe skjermbilder tatt fra den ferdige appen med `demo-data/`.

---

## 6. Filstruktur & Datamodell

Alle porteføljedata følger samme skjema i `demo-data/`, `data/` og `templates/`:

```text
<data-root>/                        # DATA_DIR → ./data/ → ./demo-data/
├── accounts.yaml                   # Investeringskontoer (ASK/AF/IKZ) + BSU/Høyrente
├── transactions.csv                # opening_balance, buy, sell, dividend, deposit, withdrawal
├── briefs/
│   └── 2026-12-20-ukentlig-brief.md
└── companies/
    └── <TICKER>/                   # f.eks. EQNR.OL/, MSFT/, KOG.OL/, EVO.ST/
        ├── company.yaml            # Stamdata, børs, valuta, sektor, land, status, neste rapportdato
        ├── thesis.md               # Frontmatter (conviction, target_weight_pct) + strukturert tese & logg
        ├── valuation.yaml          # active_model + driver/dcf/target_price + triggere + sannsynligheter
        └── quarters/
            ├── metrics.yaml        # Kvartalstall + selskapsspesifikke KPI-er + gjennomgått-status
            └── 2026-Q3.md          # Kvartalsnotat (hovedpunkter, guiding, tese-sjekk, PDF-lenke)
```

---

## 7. Avgrensning: v1 vs. v2

**Inkludert i v1:**
- Todelt repo-oppsett (`demo-data/`, `templates/`, `.env.example`, `init`-kommando)
- Alle 7 hovedsider + 5-faners Selskapsrom + Mørkt/Lyst tema + `Cmd+K` + Privacy Mode (`P`)
- `accounts.yaml` (Nordnet ASK/AF/IKZ + BSU/Høyrente) og `transactions.csv` (åpningsbalanse, skjema + Nordnet CSV-import)
- «+ Legg til selskap»-flyt med auto-oppslag
- `thesis.md`-redigering i nettleser + auto-logg fra kjøp/salg-begrunnelse
- 3 verdsettelsesmodeller per selskap (Driver Bear/Base/Bull, Enkel DCF, Målpris) + sannsynlighetsvektet CAGR per selskap + sikkerhetsmargin + slidere + sensitivitetstabell + rangert univers
- Kvartalskalender, KPI-tabeller/grafer, kvartalsnotater og tese-sjekk
- Live RSS/NewsWeb-feed + AI-brief-leser + Oppfølging-widget
- Nøkkelfri gratis datakilde-integrasjon med lokal fil-cache

**Utsatt til v2 (mulige utvidelser):**
- Mobil-/iPad-optimalisert fjernadgang (Tailscale / PWA / synk)
- Valgfri planlagt ukentlig AI-brief via automatisk bakgrunnsjobb / varsler
- Import av CSV fra flere meglere (DNB, IBKR, Saxo o.l.)
- Valgfritt gratis API med nøkkel (Finnhub / FMP) for dypere regnskapshistorikk
- Flere aktivaklasser (indeksfond, ETF-er, obligasjoner) dersom behovet oppstår

---

## 8. Grill-me-sjekkliste

- [x] **Runde 1:** Kontoer, beholdning, BSU/høyrente, Nordnet, valuta, desktop & «+ Legg til selskap»
- [x] **Runde 2:** Tese-siden, direkte redigering, beslutningslogg & samlet «Teser & Dagbok»
- [x] **Runde 3:** Valuation-siden (Driver Bear/Base/Bull + enkel DCF + målpris), vektet CAGR per selskap, sikkerhetsmargin, sensitivitet & univers
- [x] **Runde 4:** Kvartalsrapporter, rapportkalender, todelt Nyhetsside (live feed + AI-brief) & Oppfølging
- [x] **Runde 5:** Design (Mørk standard + Lys), 7-siders sidemeny, 5-faners Selskapsrom & 3-soners cockpit
- [x] **Runde 6:** Teknisk stack (Next.js + TS + Tailwind), nøkkelfrie gratis datakilder, `demo-data/` + prototype-plan

---

## 9. Beslutningslogg

| Dato | Beslutning | Begrunnelse |
| :--- | :--- | :--- |
| 2026-12-26 | Mappeplassering: lokal `aksjeoversikt`-mappe | Kort sti uten mellomrom/æøå, utenfor skysynk (Google Drive / OneDrive), klar som workspace og repo. |
| 2026-12-26 | Arkitektur: Lokal web-app over filstruktur (Markdown + CSV/YAML) | Kombinerer raskt og pent grensesnitt med 100 % dataeierskap, lang levetid og sømløst AI-samarbeid. |
| 2026-12-26 | Designretning: Sterk inspirasjon fra fiscal.ai (Mørk standard + Lys) | Moderne, presis finansterminal-estetikk med høy lesbarhet, `tabular-nums`, interaktive grafer og dempede animasjoner. |
| 2026-12-26 | Todelt repo-strategi: offentlig app-repo med `demo-data/` + `templates/` og separat privat data-repo (`DATA_DIR` → `./data/` → `./demo-data/`) | Trygg fremvisning uten risiko for datalekkasje, enkel 30-sek onboarding og konfliktfri oppdatering via `git pull`. |
| 2026-12-26 | Sparing & kontanter (BSU / Høyrente) som egen kategori m/ bryter | Viser total formue uten å forvrenge aksjevekter og aksjeavkastning. |
| 2026-12-26 | Hybrid oppdateringsflyt + Nordnet (ASK/AF/IKZ) CSV-støtte | Lav terskel på dag 1 (åpningsbalanse) kombinert med ryddig transaksjonshistorikk fremover. |
| 2026-12-26 | Basisvaluta NOK + lokal selskapsvaluta, primært Mac/desktop | Presis oversikt for norsk investor med internasjonale aksjer og full terminal-tetthet. |
| 2026-12-26 | Tese-side m/ fast Markdown-mal, UI-redigering & auto-logg fra handler | Holder tesene konsistente over tid og fanger begrunnelsen bak hvert kjøp/salg. |
| 2026-12-26 | Valuation: Driver Bear/Base/Bull + enkel DCF + målpris; vektet CAGR **per selskap** (ikke portefølje) | Fleksibel selskapsanalyse med sikkerhetsmargin og sensitivitet uten falsk presisjon på samlet portefølje-CAGR. |
| 2026-12-26 | Kvartalskalender + KPI-grafer + todelt Nyhetsside (live NewsWeb/RSS + AI-brief) | Skiller støyfri AI-analyse fra raske live-oppdateringer og systematiserer rapportoppfølging. |
| 2026-12-26 | Stack: Next.js (TS) + Tailwind + gratis nøkkelfrie datakilder m/ lokal fil-cache | Én kommando (`npm run dev`), enkel filtilgang, ingen CORS eller API-nøkkel-friksjon i v1. |
| 2026-12-26 | Prototype før produksjonskoding | Sikrer full visuell og funksjonell godkjenning av alle sider og filformat før Next.js-bygging starter. |
| 2026-12-26 | Streng `fiscal.ai`-designspesifikasjon + anti-AI-slop + DoD (≥ 9/10) | Prototypen ble for «AI-generert» (blå slate-palett, bred meny, SVG-grafer). Låser matt kullgrå (`#111215`/`#1B1D22`), smaragdgrønn (`#1EB974`), `64px` ikon-rail, `Inter` `tabular-nums`, TradingView `lightweight-charts`, lokal `.design-ref/fiscal-ai-reference.jpg` og 4 strenge kvalitetsporter for Goal + Swarm. |
| 2026-12-26 | v1.1-utvidelser vedtatt (Punkt #1–#6 inkl. Utbytte Grill-me) | Live autocomplete (`CSU` → `CSU.TO`) + `CAD`/`CHF`/`AUD`/`JPY`, BSU/høyrente TWR m/ strenge føringsregler, komplett Utbytte-modul (`/dividends` + 5–10 års snøball + kildeskatt Netto/Brutto + 1-klikks kalender), organisk Tiptap blokk-editor m/ `⌘V`-bilder + live reload + opt-in AI-skuff, lokal kvartalsrapport PDF-katalog + `/schedule`-agent, og `valuation-history.yaml` antakelseslogg. |

---

## 10. Versjon 1.1 – Planlagte utvidelser *(besluttet 2026-12-26)*

Alle v1.1-utvidelsene følger samme `fiscal.ai`-designsystem (`SPEC.md` Seksjon 4), 4-ports DoD (≥ 9,0/10) og personvern-/dataeierskapsprinsipper (100 % nøkkelfritt med `demo-data/`).

1. **Smart live-autocomplete ved «+ Legg til selskap»:**
   - Lettvekts `GET /api/companies/search?q=...` (Yahoo Finance Search, cachet i `.cache/`, nøkkelfritt) med smart hovedbørs-rangering (`OSE`/`.OL`, `STO`/`.ST`, `CPH`/`.CO`, `TSX`/`.TO`, `NASDAQ`, `NYSE`, `XETRA` foran OTC/PNK) og `alreadyExists`-indikator.
   - Live typeahead-dropdown (200 ms debounce) i `AddCompanyModal` som godtar både navn og ticker (`CSU` → `CSU.TO Constellation Software Inc.`), piltast-/Enter-navigering, 1-klikks autofyll, og utvidet valutastøtte (`CAD`, `CHF`, `AUD`, `JPY`) i modal og Norges Bank FX.
2. **Løpende avkastning inkl. BSU & høyrente (TWR + strenge føringsregler):**
   - `Inkl. BSU & høyrente`-bryteren på `/` styrer Total formue, Total avkastning (kr & %), Daglig endring og Porteføljegrafen (sammenlignbar mot ren aksjeportefølje og `OSEBX`/`S&P 500`), mens aksjevekter og målvekt forblir rene aksjevekter.
   - Tidsvektet avkastning (TWR) slik at innskudd/uttak aldri teller som avkastning; automatisk daglig påløpt rente fra `rate_history` (`0–20 %`, obligatorisk unik `effective_date`); `interest`-avstemming uten dobbelttelling.
   - Strenge Zod- og UI-regler: ingen vilkårlig overskriving av sparesaldo uten hendelse (`opening_balance`, `deposit`, `withdrawal`, `interest`), sperre mot negativ saldo, myk BSU-grenseadvarsel, dedikerte knapper på `/accounts` (`+ Innskudd / Uttak`, `Endre rente`, `Avstem rente`), og helsesjekk i `Oppfølging`.
3. **Komplett Utbytte-modul (`/dividends`):**
   - Egen hovedside **`Utbytte`** (`/dividends`) i `64px` ikon-rail (8 kompakte etiketter) + kompakt utbytte-seksjon i Selskapsrommet + utbyttefilter i `/calendar`.
   - 3-soners Utbytte-cockpit: KPI-stripe (Projisert årsutbytte + snitt/mnd, Mottatt YTD, LTM, Totalt siden start, Yield on Cost vs. direkteavkastning), månedlig utbyttegraf (mottatt + forventet), fordeling per selskap/sektor, **5–10 års «Utbyttesnøball»-fremskrivning** (forventet vekst % + valgfri DRIP), og sorterbar utbytteaksje-tabell (YoC, yield, 3/5-års utbytte-CAGR, payout ratio EPS/FCF, neste ex-dato/utbetaling).
   - Automatisk kildeskatt-standard per land (`0 %` NO, `15 %` US/SE/CA, `27 %` DK — overstyrbar i `dividends.yaml`/transaksjon) + `Netto / Brutto`-bryter (Netto NOK standard).
   - Automatisk deteksjon av utbytteøkninger (`+%`), kutt (`-%`) og ekstraordinære utbytter (skilt fra ordinært i projisert årsutbytte) med varsler i `Oppfølging`.
   - Utbyttekalender (Ex-dato + Utbetalingsdato + aksjer + beregnet beløp) med 1-klikks **`Bekreft mottatt`** (forhåndsutfyller `dividend`-transaksjon inkl. kildeskatt & FX → `transactions.csv`, duplikatsikret mot Nordnet CSV) og manuell overstyring per selskap.
4. **Organisk Tiptap blokk-editor & AI-samarbeid over `thesis.md`:**
   - Fast struktur for `Conviction`, `Målvekt %`, `Status`, `Kjernetese`, `Salgsregler (Kill criteria)` og `Beslutningslogg` (`+ Ny loggføring` + auto-logg fra handler).
   - Fri, organisk Tiptap blokk-editor for resten av tesen (overskrifter, tekst, lister, redigerbare **tabeller**, callouts/sitat, `/` hurtigmeny, bilder) med **`⌘V`/dra-og-slipp** til privat `<data-root>/companies/<TICKER>/assets/` (trygg API-servering m/ path-safety) og diskret `Vis rå Markdown`-bryter.
   - **Live reload fra disk** (mtime/hash-sjekk) så endringer Antigravity gjør vises umiddelbart.
   - **Valgfri opt-in «Flett inn med AI»-skuff:** kun synlig når `GEMINI_API_KEY` er satt lokalt; viser alltid forhåndsvisning/diff som brukeren må godkjenne før `thesis.md` oppdateres.
5. **Kvartalsrapporter – lokal PDF-katalog («Se PDF») & rapportdag-agent:**
   - `<data-root>/companies/<TICKER>/quarters/files/` katalogisert i `metrics.yaml` (`documents[]`: `report`, `presentation`, `transcript`, `webcast`).
   - Trygg API-rute (`GET`/`POST`, path-safety, `Content-Disposition: inline`), 1-klikks **`Se PDF` / `Presentasjon` / `Transcript`** som virker offline, og **`Last opp / dra-og-slipp PDF`** per kvartal.
   - Dokumentert Antigravity-automasjon (`/schedule`-guide i `docs/EARNINGS_AUTOMATION.md`) som sjekker `next_earnings_date`, henter offentlige PDF-er (NewsWeb, SEC EDGAR, `ir_url`, frie transcripts/webcast) og lager førsteutkast merket `reviewed: false`.
   - `*.pdf` legges i `data/.gitignore` (beholder `source_url` i `metrics.yaml`) i `init-portfolio.ts`.
6. **Valuation-historikk & Antakelseslogg (`valuation-history.yaml`):**
   - Lagring av modell åpner lite kommentarfelt (+ valgfritt kryss for å logge sammendrag i `thesis.md`).
   - Lagrer kronologiske snapshots i `valuation-history.yaml` (`date`, `comment`, `price_at_save`, alle input-felt og beregnede utfall).
   - Viser **«Sist vurdert»-stripe**, **live endrings-diff** mot forrige snapshot mens sliderne justeres, og **Antakelseshistorikk-tabell** med sammenlign-/gjenopprett-handling.

---

## 11. Versjon 1.2 – Kvalitetsfikser, Indeksfond & Løpende FX-motor *(ferdig i v1.2)*

Basert på ekte brukertesting av v1.1 mot Nordnet Beholdning-eksport (detaljert i lokal `.design-ref/FEEDBACK.md`, punkt `#7`–`#16`):

1. **Nordnet ISIN/Market-oppslag (`STO`-bug) & redigerbar forhåndsvisning:** Eksakt/ordgrense-matching slik at `"New York Stock Exchange"` aldri mappes til `.ST`, prioritering av US/USD-hovedbørs, redigerbar ticker før import, og auto-deteksjon av `ETF`/`MUTUALFUND`.
2. **Eksakt kjøps-FX fra `Avkast. NOK` & løpende NOK-valutamotor:** Ved Beholdning-import beregnes `FX_kjøp = (Verdi NOK − Avkast. NOK) / (Antall × GAV)`. Daglig FX-endring (`Norges Bank` / Yahoo FX) tas inn i daglig endring NOK, urealisert gevinst dekomponeres i lokal kurs vs. valutaeffekt, NOK YoC bruker eksakt NOK-kostbase, og historiske FX-serier caches for TWR.
3. **Null falsk fallback-graf & konsistente `3Å` / `5Å` / `MAKS`-grafer:** Fjern stille syntetisk fallback når data mangler (vis ærlig feiltilstand m/ *Endre ticker*), bruk én felles daglig (`1d`) 5-årsserie så `1M`–`5Å` matcher 100 % på overlappende datoer, fiks `MAX` til ekte full historikk, og beskytt periodeskift med `AbortController`.
4. **Ingen falske CAGR-tall eller triggere før lagret valuation:** `is_evaluated: false` (og `buy_below`/`sell_above: null`) på nye selskaper til brukeren lagrer en valuation med kommentar (`–` / `Ikke vurdert` frem til da).
5. **Slette selskap & Endre ticker:** `DELETE /api/companies/[ticker]` (m/ valg for å slette transaksjoner) og `PATCH /api/companies/[ticker]` (flytter mappe, oppdaterer `transactions.csv`, henter ekte live-data).
6. **`Utbyttefordeling`-graf ved mange aksjer:** Dynamisk høyde per rad, rene 1-linjes etiketter uten overlapping, fullt navn i tooltip og valgfri «Topp 10 + Øvrige».
7. **Full sporing av Indeksfond / ETF (`asset_type: 'index_fund'`) + stort Donut-kakediagram:** Egen `index_fund`-støtte med live Yahoo/ISIN-kurs + FX (og valgfri manuell NAV-kurs), holdt utenfor tese-/valuation-varsler. Stort interaktivt Donut-diagram over total beholdning på `/` med 4 avkryssingsbokser: `Aksjer`, `Indeksfond`, `BSU`, `Høyrentekonto`.
8. **Ærlig TWR fra startdato vs. Backtest + stille `thesis/meta`:** Dag-for-dag transaksjons-replay + historiske FX-kurser som standard (`Faktisk TWR (fra startdato)`), tydelig adskilt fra `Backtest (dagens beholdning)`. Bytt `thesis/meta`-polling til `window.focus` + `visibilitychange` + manuell knapp.
9. **Fjern `Målvekt %` / `Vekt vs. Mål`:** Fjern visning og inntasting av målvekter fra UI-et og behold kun faktisk `Vekt %` (`target_weight_pct` forblir valgfritt/bakoverkompatibelt i Zod).
10. **Automatisk utbytteregistrering på utbetalingsdato (`pay_date <= today`):** Utbytter der aksjene var eid på ex-dato føres automatisk som `Utbetalt` på `pay_date` i KPI-er, mottatt YTD/LTM og månedsgraf (ingen manuell bekreftelsesknapp nødvendig, ingen dobbelttelling mot `transactions.csv`).

**Kvalitetsport (v1.2):** Alle punkter verifiseres med 5 harde porter — `typecheck`/`lint`/`vitest`/`build` 0 feil, demo-data Chrome E2E, full stresstest-E2E i isolert temp-mappe (`/tmp/aksjeoversikt-qa-v12`, inkl. DOM-kollisjonstest på 11+ utbytteaksjer og matematisk grafkonsistens), visuell QA `1440×900` mørk + lys, og personvernsjekk (`./data/` urørt).

---

## 12. Versjon 1.3 – Kontostyring, `GBp`/CSV-opprenskning, Slett transaksjoner & Enkeltposisjon-Donut *(ferdig i v1.3)*

1. **Opprette/slette kontoer direkte i UI (`POST /api/accounts`, `PATCH`/`DELETE /api/accounts/[id]`):** `+ Legg til BSU / Høyrentekonto` og `+ Ny investeringskonto` på `/accounts` med automatisk `rate_history` og `opening_balance` (100 % avstemt fra første sekund).
2. **`GBp`/`GBX` 100×-fiks, `BATS.L`/`BTI`-isolasjon & idempotent Nordnet-import:** Case-sensitiv sub-enhet-normalisering (`GBp`/`GBX` ÷ 100 → `GBP`, `ILA`, `ZAc`) på tvers av quotes/historikk/utbytte/lookup; streng ISIN+valuta før navneprefiks; erstatning (aldri dobling) av eksisterende `opening_balance`; `kurs` matcher aldri `valutakurs`; avkryssingsboks per rad, redigerbart antall og ticker, og sanity-sjekk mot Nordnets `Verdi NOK`.
3. **Slette transaksjoner (`DELETE /api/transactions/[id]` & batch `DELETE /api/transactions`):** Slett enkeltvis eller flere samtidig på `/accounts`, med automatisk rekalkulering av sparekontosaldo.
4. **Fjern `Conviction` fra UI:** Alle selskaper i universet antas å ha høy conviction (`conviction` beholdes valgfritt i Zod for bakoverkompatibilitet).
5. **Enkeltposisjon-Donut på `Oversikt`:** `Porteføljefordeling`-kakediagrammet viser hver enkelt aksje og hvert enkelt indeksfond (samt BSU og Høyrentekonto) som sitt eget kakestykke under de 4 kategori-avkryssingsboksene.
6. **Fungerende `Neste 12 mnd`-utbyttegraf & tydelig `YoC vs. Nå`:** Rullerende 12-måneders månedsgraf som standard (projisert fra selskapenes faktiske utbyttemåneder/frekvens) pluss `Kalenderår`-bryter, samt tydelig `YoC` vs. nåværende yield i prosentpoeng (`pp`).
7. **Versjonsmerke `v1.3` & 6-stegs menneske-stresstest:** `IconRail` og `package.json` oppdateres til `v1.3`, og verifiseres fra tom portefølje, skitten CSV (`GBp` + `BATS.L`/`BTI` + re-import), transaksjonssletting, desember-utbytte rimelighetssjekk, enkeltposisjon-donut og full UI-gjennomgang i ekte Chrome.

---

## 13. Versjon 1.4 – Utbyttepresisjon, Automatiske renter, Ukentlig AI-brief & E-postautomasjon *(ferdig i v1.4)*

1. **Riktig utbyttefrekvens, ujevne utbetalinger & deklarert kalender:** Median antall ordinære utbetalinger per fulle kalenderår (aldri rullerende 365 dager); sum av siste `cadence` ordinære utbetalinger (Bouvet `3,00 + 0,70`, Novo Nordisk `7,95 + 3,75`); sesong-riktige projeksjoner; YoY + rullerende årsutbytte for endringsvarsler; hovedkalender viser kun deklarerte/utbetalte (`isDeclared: true`) med utvidbar `Vis projeksjoner (N)`.
2. **Automatisk rentebokføring & rentebonus på `/dividends`:** Høyrentekonto bokfører månedlig effektiv rente automatisk som `interest`-transaksjon; BSU bokfører årlig rente `1. januar` (idempotent, kun på ikke-demo data). Bonus-bryter `Inkl. renteinntekter (BSU & høyrente)` på `/dividends` legger renter inn som egen serie uten å påvirke aksje-YoC eller aksjefordeling.
3. **Ukentlig høysignal AI-brief (`briefs/YYYY-Www.md`) + valgfri e-postautomasjon:** Streng anti-slop-filtrering, `POST /api/news/generate-brief`, `Generer ukens AI-brief`-knapp på `/news`, samt støtte for planlagt ukentlig utsendelse til brukerens e-post.
4. **Hard Watchlist-invariant:** Aksjer med `shares > 0` vises aldri på Watchlist og oppgraderes automatisk til `portfolio`.
5. **Smart `Alphabet A` → `GOOGL`-oppslag & live preview-oppdatering:** Avviser feiltreff som avviker > 50 % fra Nordnets `siste kurs`, stripper aksjeklassebokstaver (samtidig som nordiske `-B.`/`-A.` bevares: `NOVO-B.CO`), og oppdaterer `Avvik > 5 %` / `Fond`-merket live når ticker redigeres.
6. **5 obligatoriske norske tese-spørsmål & `THESIS_BACKUP_DIR`-speiling:** Innebygd mal og live `X / 5`-sjekkliste med minimumskrav ved lagring (`Lagre utkast likevel` som sekundærvalg), pluss valgfri automatisk speiling av teser som `<TICKER>_<Navn>.md` til lokal synkronisert mappe (f.eks. Google Disk).

---

*(Lagt til i beslutningsloggen 2026-12-26: Indeksfond spores fullt ut — Alternativ B — med løpende FX-oppdatering mot NOK; ingen falske fallback-grafer eller default valuation-tall før brukeren selv har lagret en vurdering.)*
