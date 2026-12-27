# Automatisk rapportdag-agent (Kvartalsrapporter)

Denne guiden viser hvordan du kan sette opp en planlagt Antigravity-automasjon (`/schedule`) som overvåker `next_earnings_date` i din private portefølje (`./data/`), laster ned offentlig tilgjengelige kvartalsdokumenter lokalt til `quarters/files/`, og forbereder et førsteutkast merket `reviewed: false` i `Oppfølging`.

---

## 1. Hva agenten gjør på rapportdagen

Når et selskap i `data/companies/<TICKER>/company.yaml` har `next_earnings_date` i dag (eller de siste 3 dagene der siste kvartal mangler dokumenter):

1. **Sjekker offentlige kilder uten betalingsmur eller bot-omgåelse:**
   - **Norske selskaper (`.OL`):** Oslo Børs / NewsWeb (`newsweb_issuer` i `company.yaml`) for offisielle kvartalsrapporter og presentasjoner (PDF-vedlegg).
   - **Amerikanske selskaper:** SEC EDGAR (`10-Q` / `10-K` / `8-K` via offentlig User-Agent).
   - **Alle selskaper:** Selskapets egen `ir_url` fra `company.yaml` for offentlig kvartalsrapport, resultatpresentasjon og åpen webcast-/transcript-lenke.
2. **Lagrer dokumenter lokalt i `quarters/files/`:**
   - Filnavn følger fast mal: `<PERIOD>-report.pdf`, `<PERIOD>-presentation.pdf`, `<PERIOD>-transcript.md`.
   - Katalogiserer hvert dokument i `data/companies/<TICKER>/quarters/metrics.yaml` under `documents[]` med `type` (`report` | `presentation` | `transcript` | `webcast`), `label`, `local_file`, `source_url` og `downloaded_at`.
3. **Lager førsteutkast merket `reviewed: false`:**
   - Fyller inn nøkkeltall (`revenue`, `yoy_growth_pct`, `operating_margin_pct`, `eps`, `fcf` og selskapets `custom_kpis`) i `quarters/metrics.yaml`.
   - Skriver et strukturert utkast i `quarters/<PERIOD>.md` (Hovedpunkter, Guiding vs. faktisk, foreløpig tese-sjekk) og beholder `reviewed: false` slik at rapporten dukker opp øverst i **Oppfølging** på forsiden.
4. **Respekterer alltid personvern, betalingsmurer og bot-sperrer:**
   - Dersom en IR-side krever innlogging eller blokkerer automatisk nedlasting, lagrer agenten kun `source_url` i `metrics.yaml` og legger inn en kort merknad slik at du kan dra-og-slippe PDF-en rett inn i nettleseren i Kvartalsfanen.

---

## 2. Oppsett med `/schedule` i Antigravity

Kjør `/schedule` i Antigravity (f.eks. én gang hver ukedag kl. `08:30` eller `18:00`, cron: `30 8 * * 1-5`) med følgende instruksjon:

```text
Sjekk alle selskaper i data/companies/*/company.yaml.
For hvert selskap der next_earnings_date er i dag eller siste 3 dager, og der tilhørende kvartal ennå ikke har dokumenter i quarters/metrics.yaml:
1. Søk kun offentlige, åpne kilder (Oslo Børs NewsWeb for .OL-selskaper, SEC EDGAR for amerikanske selskaper, og selskapets ir_url). Omgå aldri betalingsmurer eller CAPTCHA.
2. Last ned offentlig kvartalsrapport (PDF) og presentasjon (PDF) til data/companies/<TICKER>/quarters/files/<PERIOD>-report.pdf og <PERIOD>-presentation.pdf. Hvis fritt tilgjengelig transcript eller webcast-lenke finnes, legg inn local_file eller source_url.
3. Registrer dokumentene i data/companies/<TICKER>/quarters/metrics.yaml under documents[], fyll inn nøkkeltall + custom_kpis, og sett reviewed: false.
4. Opprett førsteutkast i data/companies/<TICKER>/quarters/<PERIOD>.md basert på templates/company/quarters/quarter-template.md.
5. Oppsummer hvilke selskaper som ble oppdatert og eventuelle dokumenter brukeren bør laste opp manuelt via dra-og-slipp i appen.
```

---

## 3. Git-hygiene for privat `data/`-repo

Store PDF-er kan gjøre det private data-repoet tungt over mange år. Derfor legger `npm run init-portfolio` automatisk inn `*.pdf` i `data/.gitignore`:

- **Versjonskontrollert i Git:** `metrics.yaml` (inkl. `source_url` for enkel gjenhenting), `<PERIOD>.md` (notater), `thesis.md`, `valuation.yaml`, `valuation-history.yaml`, `dividends.yaml`, `accounts.yaml` og `transactions.csv`.
- **Kun lokalt på disk:** `quarters/files/*.pdf` (åpnes umiddelbart i nettleseren med 1-klikks **Se PDF**, også offline).
- **Valgfritt:** Ønsker du å synkronisere PDF-ene mellom flere maskiner via Git, kan du fjerne `*.pdf` fra `data/.gitignore` og i stedet bruke `git lfs track "*.pdf"`.
