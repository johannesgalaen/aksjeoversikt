# Aksjeoversikt – Spesifikasjon

- **Status:** Under utforming – Grill-me pågår
- **Dato:** 2026-12-26
- **Plassering:** `/Users/johannesgalaen/Prosjekter/aksjeoversikt`

---

## 1. Visjon & Kjernekrav

En total, personlig aksjeoversikt som samler alt på ett sted:
- Kontoer, beholdning og fordeling
- Investeringsteser og personlige notater
- Forventet avkastning (per selskap og samlet for porteføljen)
- Nyheter og hendelser m.m.

**Ledende prinsipper:**
- **Bærekraftig i hverdagen:** minimal manuell friksjon og høy sannsynlighet for faktisk langtidsbruk.
- **Effektiv og knirkefri:** raske oppslag, tydelig informasjonshierarki og automatisering av maskindata (kurser, valuta, vekter).
- **100 % dataeierskap:** ingen innlåsing i skjøre databaser eller lukkede tjenester.

---

## 2. Overordnet Arkitektur *(besluttet)*

- **Lokal web-app over åpen mappestruktur:**
  - `Markdown` (`.md`) for investeringsteser, notater, beslutningslogg og nyhetsoppsummeringer.
  - `CSV` / `YAML` for kontoer, transaksjoner og strukturerte forventninger/målpriser.
  - Gjenoppbyggbar lokal cache for markedsdata (kurser, valutakurser, nøkkeltall).
- **Plassering:** `/Users/johannesgalaen/Prosjekter/aksjeoversikt` (bevisst utenfor Google Drive / OneDrive for å unngå synk-konflikter).
- **Offentlig app-repo (`aksjeoversikt`):** inneholder all app-kode, `demo-data/` (komplett, realistisk eksempelportefølje for 30-sek hurtigstart og levende dokumentasjon), `templates/` (tomme startmaler), `.env.example` og streng `.gitignore` (ignorerer `data/`, `.env.local` og lokal cache fra dag én).
- **Privat data-repo (backup & versjonshistorikk):** ekte porteføljedata (CSV/YAML/Markdown) lagres helt adskilt i eget privat GitHub-repo (enten i `.gitignore`-et `./data/` eller i egen søskenmappe som `../aksjeoversikt-data`), aldri i det offentlige repoet.
- **Datakilde-oppslag i appen:** prioritert rekkefølge `DATA_DIR` (fra `.env.local`) → lokal `./data/` → `./demo-data/` (med diskret Demo-badge i UI), samt én `init`-kommando som oppretter ny brukerportefølje fra `templates/` og pre-commit-sikring mot utilsiktede lekkasjer.
- **AI-native arbeidsflyt:** Antigravity + Keenable kan lese og oppdatere nyheter, analyser og notater rett i de samme filene som web-grensesnittet viser.

---

## 3. Design, Typografi & UX-retning *(besluttet utgangspunkt)*

Sterk visuell inspirasjon fra **fiscal.ai**:
- Moderne, ren og presis finansterminal-estetikk med høy datatetthet uten rot.
- Tydelig typografisk hierarki: ren sans-serif for tekst/grensesnitt + monospace og `tabular-nums` (konsekvent desimaljustering) for alle tall, beløp og tickere.
- Subtile `1px` kantlinjer, ryddige tabeller og god luft rundt nøkkeltall.
- Interaktive grafer med hover-crosshair, tydelige verktøytips og estimat-markering/striping for fremskrivninger.
- Hurtigsøk (`Cmd+K`) for rask navigering mellom selskaper, kontoer og notater.
- Raske, dempede mikroanimasjoner som støtter flyt uten å føles tunge.

*(Eksakte detaljer for mørkt/lyst tema, forside-layout, grafer og fargepalett avklares i Runde 4.)*

---

## 4. Funksjonsområder *(under avklaring)*

- **Kontoer & transaksjoner:** meglere, kontotyper, import/registrering av handler og kontanter.
- **Portefølje & fordeling:** eksponering per aksje, sektor, geografi, valuta og konto.
- **Investeringsteser & notater:** tese, katalysatorer, risiko, salgsregler og kronologisk beslutningslogg.
- **Forventet avkastning:** modell/scenarier (f.eks. Bear/Base/Bull), horisont og vektet portefølje-CAGR.
- **Nyheter & hendelser:** kvartalstall, børsmeldinger, nyheter og AI-assistert oppdatering.
- **Overvåkningsliste & ekstra funksjoner:** trigger-priser, sammenligninger og eventuelle tilleggsønsker.

---

## 5. Åpne beslutninger *(Grill-me-sjekkliste)*

- [ ] **Runde 1:** Kontoer, meglere, aktivaklasser, oppdateringsflyt, markeder/valuta og Mac vs. mobil
- [ ] **Runde 2:** Investeringsteser, forventet avkastning (modell/horisont), notater/beslutningsdagbok og ekstra ønsker
- [ ] **Runde 3:** Nyheter, kvartalstall, varsler og AI-arbeidsflyt (Keenable / automatisering)
- [ ] **Runde 4:** Fiscal.ai-inspirert UI, tema (dark/light), forside/cockpit, grafer og nøkkeltall
- [ ] **Runde 5:** Teknisk stack, datakilder (gratis/åpne), sikkerhet/backup og avgrensning av v1 vs. v2

---

## 6. Beslutningslogg

| Dato | Beslutning | Begrunnelse |
| :--- | :--- | :--- |
| 2026-12-26 | Mappeplassering: `/Users/johannesgalaen/Prosjekter/aksjeoversikt` | Kort sti uten mellomrom/æøå, utenfor skysynk (Google Drive / OneDrive), klar til å settes som workspace og kobles mot privat GitHub-repo. |
| 2026-12-26 | Arkitektur: Lokal web-app over filstruktur (Markdown + CSV/YAML) | Kombinerer raskt og pent grensesnitt med 100 % dataeierskap, lang levetid og sømløst samarbeid med AI/Keenable. |
| 2026-12-26 | Designretning: Sterk inspirasjon fra fiscal.ai | Moderne, presis finansterminal-estetikk med høy lesbarhet, `tabular-nums`, interaktive grafer og dempede animasjoner. |
| 2026-12-26 | Todelt repo-strategi: offentlig app-repo med `demo-data/` + `templates/` og separat privat data-repo (`DATA_DIR` → `./data/` → `./demo-data/`) | Trygg fremvisning uten risiko for datalekkasje, enkel 30-sek onboarding og konfliktfri oppdatering via `git pull` for andre som vil bruke appen på GitHub. |
