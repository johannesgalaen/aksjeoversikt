# AGENTS.md – Retningslinjer for Aksjeoversikt

Dette dokumentet lastes automatisk av Antigravity for både koordinator og arbeidere i dette prosjektet.

## 1. Prosjekt & Sannhetskilder
- **Hovedspesifikasjon:** `SPEC.md` er den autoritative kilden for arkitektur, funksjoner, designsystem og streng Definition of Done (DoD ≥ 9/10).
- **Eksempeldata & maler:** `demo-data/`, `templates/` og `.env.example`.
- **Visuell fasit (lokal, `.gitignore`-et):** `.design-ref/fiscal-ai-reference.jpg` (dersom filen finnes lokalt).
- **Ferdig `/goal /swarm`-startprompt (lokal, `.gitignore`-et):** `.design-ref/SWARM_PROMPT.md`.

## 2. Personvern & Git-regler
- **Aldri** les unødvendig i, modifiser, commit eller lekk innhold fra `data/`, `.env.local`, `.cache/` eller `.design-ref/`.
- Appen skal alltid fungere 100 % med `demo-data/` uten API-nøkler.
- **Aldri** push til GitHub uten eksplisitt godkjenning fra brukeren.

## 3. Designsystem & Anti-AI-slop (se `SPEC.md` Seksjon 4)
- **Palett (null blåskjær):**
  - Mørkt tema *(standard)*: canvas `#111215`, ikon-rail/toppbar `#141519`, kort `#1B1D22`, kontroller/inaktive faner `#23262C`, aktiv fane `#2E323A`, `1px` hårlinjekanter `#2A2D34`, tabellskiller `#22252B`, tekst `#F3F4F6` / `#9CA3AF` / `#6B7280`, **smaragdgrønn primæraksent `#1EB974`** (`#22C57E` linje/hover), negativ `#E55353`, sparsom advarsel `#D99B26`.
  - Lyst tema: `#F4F5F7` canvas, `#FFFFFF` kort, `#ECEEF2` kontroller, `#E0E3E9` kanter, `#111318`/`#5A6270` tekst, smaragdgrønn `#15995E`.
- **Typografi:** `Inter` (`next/font/google`) med `font-variant-numeric: tabular-nums lining-nums` på alle tall og tabeller. Monospace kun på små tastatursnarveier (`/`, `⌘K`, `P`) og filstier.
- **Struktur:** fast `64px` venstre ikon-rail (`lucide-react` strek-ikoner + kort 1-ords etikett), `52px` toppbar, matte fanepiller (`6px` radius), 3-kolonners nøkkeltall-grid uten kort-i-kort.
- **Grafer:** TradingView `lightweight-charts` for hovedgrafer (høyrejustert Y-akse, smaragdgrønn pris-tag, hover-crosshair, kjøp/salg-markører, ren oppsummeringsfottekst) og ekte interaktivt grafbibliotek (`recharts` / histogram) for kvartalsstolper.
- **Forbudt (automatisk stryk i QA):** blåtonet dark-mode (`bg-slate-900/950`, `#0b0e14`, `#121722`), elektrisk blå aksent (`#3b82f6`, `#4c8dff`), gradienter, neon-glød, glassmorphism, `rounded-2xl`-overbruk, emojier i UI, kort-inni-kort, badge-suppe, hjemmesnekrede SVG-linjegrafer og døde knapper.

## 4. Kjerneinvarianter for produktet
- **Datakilde-oppslag:** `DATA_DIR` (fra `.env.local`) → `./data/` → `./demo-data/` (med diskret Demo-indikator i UI).
- **Vektet CAGR beregnes per enkelt selskap** — aldri som aggregert portefølje-CAGR.
- **BSU & Høyrentekonto:** egen kategori «Sparing & kontanter» med av/på-bryter i total formue, holdt utenfor aksjevekter og aksjeavkastning.
- **Valuation:** alle 3 modeller per selskap (**Fundamental drivermodell Bear/Base/Bull**, **Enkel DCF**, **Målpris**) + **5×5 sensitivitetstabell** + **sikkerhetsmargin (%)** + rangert Valuation-univers.
- **Hverdagsflyt:** Nordnet CSV-import (ASK/AF/IKZ m/ duplikatsjekk), hybrid åpningsbalanse + transaksjoner, valgfritt «Begrunnelse»-felt som auto-logges i `thesis.md`, og nøkkelfrie markedsdata bak lokal `.cache/` med offline-fallback.

## 5. Swarm-, modell- og verktøyguidelines
Når brukeren kjører `/swarm`:
- **Anbefalt modelloppsett:**
  - Koordinator (selve samtalen): **`Orchestrator (Neon)`**
  - **Designsystem & App-shell:** **`Gemini 4 Neon (High)`** *(for maks visuell presisjon mot `fiscal.ai`)*
  - **QA & Design-kritiker:** **`Gemini 4 Neon (High)`** *(for skarp visuell kritikk av skjermbilder)*
  - **Datamotor, API & Finansmatte:** **`Orchestrator (Neon)`**
  - **Sider & Interaktivitet:** **`Orchestrator (Neon)`**
- **Kvotefallback & automatisk pause/gjenopptakelse:**
  - Dersom Gemini-kvoten (5t eller ukentlig) går tom midt i en oppgave, skal koordinatoren **umiddelbart bytte modell** (`swarm{action:"model", ...}` — aldri `kill` og re-`add`, så hele konteksten bevares) i følgende rekkefølge med tilsvarende kvalitetsnivå (DoD ≥ 9,0/10):
    1. **Claude først:** **`Claude Opus 5.5 (High)`** på *Designsystem & App-shell* og *QA & Design-kritiker*, og **`Claude Sonnet 5.5 (High)`** (evt. `Claude Opus 5.5 (High)` dersom kompleksiteten krever det) på *Datamotor*, *Sider* og *Koordinator*.
    2. **Deretter GPT** *(dersom en GPT-modell på tilsvarende kvalitetsnivå er tilgjengelig i `swarm{action:"models"}`)*.
  - **Kvalitetsgaranti & timer ved uttømt kvote:** Ikke nedgrader til svake modeller som kompromitterer UI- eller kodekvalitet (≥ 9,0/10). Dersom ingen tilgjengelig modell med tilstrekkelig kvalitet har kvote igjen, skal koordinatoren lese `quota_resets` fra `swarm{action:"models"}`, sette en engangs-timer med `schedule` (`DurationSeconds` til rett etter nullstillingstidspunktet), og automatisk gjenoppta arbeidet og bytte tilbake når ny kvote er tilgjengelig.
- **Isolasjon & brief-krav:** Hver arbeider starter med blank historikk. Koordinatoren SKAL skrive konkrete verktøykrav direkte i hver brief, og gi parallelle kode-arbeidere `workspace: "share"`.
- **Verktøy per rolle:**
  - *Designsystem & App-shell:* `browser`-subagent / **Chrome DevTools** mot offentlige sider på `https://fiscal.ai` + `.design-ref/fiscal-ai-reference.jpg`, samt **Context7** og **Vercel**-skills.
  - *Datamotor, API & Finansmatte:* **Context7** for `yahoo-finance2`, Next.js Route Handlers, Zod og Vitest.
  - *Sider & Interaktivitet:* **Context7** og **Vercel**-skills + stikkprøver på `localhost:3000`.
  - *QA & Design-kritiker:* obligatorisk **Chrome DevTools**-plugin og/eller `browser`-subagent mot `localhost:3000` (aldri kun `curl` eller `npm run build`!) for 0 konsoll-/hydration-/API-feil, E2E-flyter og `1440×900`-skjermbilder (mørk + lys) mot `.design-ref/fiscal-ai-reference.jpg`.

## 6. Streng 4-ports Definition of Done (DoD ≥ 9,0/10)
1. **Port 1 – Teknisk:** 0 feil i `npm run typecheck`, `npm run lint`, `npm run test` (Vitest 100 % grønn) og `npm run build`.
2. **Port 2 – Ekte Chrome / E2E:** alle 7 sider + alle 5 faner i Selskapsrommet testet på `localhost:3000` med 0 konsoll-, hydration- og 404/500-feil + full ende-til-ende-test av alle nøkkelflyter (test-artefakter ryddes etterpå).
3. **Port 3 – Visuell QA:** `1440×900`-skjermbilder (mørk + lys) sammenlignet side-om-side mot `.design-ref/fiscal-ai-reference.jpg` på de 6 aksene i `SPEC.md` Seksjon 5 — **ingen akse < 8/10 og snitt ≥ 9,0/10**.
4. **Port 4 – Personvern & GitHub:** `git check-ignore -v data .env.local .cache .design-ref` bekreftet ignorert, 0 API-nøkler kreves for `demo-data/`, fungerende `npm run init-portfolio`, og oppdatert `README.md` med skarpe skjermbilder fra den ferdige appen.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
