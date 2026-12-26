# Aksjeoversikt – Spesifikasjon

- **Status:** Spesifikasjon & streng DoD (≥ 9/10) ferdigstilt – klar for Goal + Swarm
- **Dato:** 2026-12-26
- **Plassering:** `/Users/johannesgalaen/Prosjekter/aksjeoversikt`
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
| 2026-12-26 | Mappeplassering: `/Users/johannesgalaen/Prosjekter/aksjeoversikt` | Kort sti uten mellomrom/æøå, utenfor skysynk (Google Drive / OneDrive), klar som workspace og repo. |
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
