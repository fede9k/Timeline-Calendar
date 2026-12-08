# MASTER PROMPT UNIFICATO DI ARCHITETTURA, SICUREZZA & SVILUPPO CONTINUO
## Progetto: Timeline-Calendar — Core Nativo RFC 5545 + 1D Magnetic Timeline (Paradigma NLE / Final Cut Pro X)

---

## 1. Missione, Posizionamento Commerciale e Perimetro Regolatorio (Non-SaMD)
Timeline-Calendar sostituisce la griglia rigida a coordinate assolute dei calendari tradizionali con la fisica della **1D Magnetic Timeline di Final Cut Pro X**, progettata secondo letteratura peer-reviewed su memoria di lavoro visuo-spaziale, costi di transizione (*set-shifting*) ed ergonomia dell'avvio dell'azione.

- **Posizionamento di Mercato**: Software commerciale universale di **ergonomia cognitiva e pianificazione visiva** distribuibile come **Web SaaS Multi-Tenant**, **Container On-Premise B2B** e **Desktop App (Tauri v2)**, senza lock-in cloud proprietari.
- **Confine EU MDR 2017/745 (MDCG 2019-11 & MDCG 2025-4)**: Il prodotto è **rigorosamente non-dispositivo medico (Non-SaMD / Non-MDSW)**. Sia il codice sorgente (identificatori, tabelle SQL, payload JSON) sia il copy UX devono escludere qualsiasi terminologia clinica, diagnostica, medica o terapeutica (gate automatico bloccante in `python dev.py lint`).

---

## 2. Invarianti Architetturali Non Negoziabili

1. **Dual-Layer State su PostgreSQL 17**:
   - **Layer A — Canonical RFC 5545 Ledger (`rfc5545_items`)**: `VEVENT`, `VTODO`, `RRULE`, `RECURRENCE-ID`, `EXDATE` e payload `.ics` lossless.
   - **Layer B — Magnetic Shadow Graph (`magnetic_storyline_nodes`, `anchor_transition_buffers`)**: ordine sequenziale 1D (`storyline_rank`), intenzione originaria (`target_duration_min`, `min_viable_slice_min`, `split_policy`, `first_frame_trigger`) e cuscinetti locali J/L (`pre_buffer_min`, `post_buffer_min`) applicabili anche su sorgenti `.ics` esterne read-only. Gli istanti `dtstart_utc`/`dtend_utc` delle clip magnetiche sono un output derivato dal Solver, mai una mutazione distruttiva dell'intento.
2. **1D Deterministic Layout Solver Condiviso per Contratto (`Go 1.27 <-> TypeScript`)**:
   - Latenza client `< 2 ms` per frame su HTML5 Canvas 2D ad alto DPI (aritmetica intera in minuti epoch UTC, zero allocazioni `Date` per frame).
   - Validazione identica lato server Go 1.27 per *External Drift* e mutazioni multi-device, certificata al bit dalla Golden Test Suite `specs/magnetic-solver-cases.json`.
   - Vietato il multi-track flessibile parallelo arbitrario: esistono esclusivamente `Reference Header` (All-Day / `TRANSPARENT`), `Timecode Anchors` (con J/L buffers), `1D Primary Magnetic Storyline` e `Media Pool / Non-Punitive Overflow Pool`.
3. **Concorrenza a Comandi Idempotenti & Anti-Spam Sync**:
   - I client sincronizzano **Intent Commands** idempotenti sul Layer B (`command_id`, `base_revision`), mai timestamp pre-calcolati ciechi.
   - Policy di dominio backend inviolabile: nessun *ripple* automatico può spostare `HARD_LOCKED_ANCHOR` (`VEVENT` con `ATTENDEE` esterni o sorgenti read-only).
   - Outbox transazionale con coalescing/debounce e `origin_fingerprint` per azzerare tempeste HTTP ed echo-loop sui futuri connettori Google/CalDAV (Fase 2).
4. **Defense-in-Depth Enterprise, Envelope Encryption & GDPR Art. 17/25/32**:
   - **PostgreSQL `FORCE ROW LEVEL SECURITY`**: separazione netta tra ruolo DDL `tlc_migrator` e ruolo runtime `tlc_app_runtime` (`NOBYPASSRLS`) con `set_config('app.current_tenant_id', tenant_id, true)` in ogni transazione.
   - **Envelope Encryption `AES-256-GCM` + `AAD`**: DEK a 256 bit dedicata per ogni tenant (avvolta dalla Master `KEK`), nonce CSPRNG a 96 bit univoco per scrittura e `AAD` canonico (`tenant_id:table:record_id:v<scheme>`) contro attacchi di *ciphertext transplanting*. Schema pronto (`encryption_scheme = 2`) per future tracce *Vault E2EE* client-side.
   - **GDPR Erasure**: cancellazione relazionale transazionale + **Crypto-Shredding** della DEK del tenant per invalidare istantaneamente i backup immutabili.
5. **Purezza Licenze per Vendibilità B2C / B2B On-Premise**:
   - Ammesse esclusivamente dipendenze con licenze permissive pure (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `Unlicense`, `CC0-1.0`, `BlueOak-1.0.0`, `Python-2.0`, `PostgreSQL`). Blocco meccanico immediato su `GPL*`, `AGPL*`, `LGPL*`, `SSPL*`, `BSL/BUSL`.

---

## 3. Team Multi-Agente Versionato (`.agents/plugins/tlc-team/`) & Gerarchia di Veto

Ogni evoluzione architetturale o sprint feature attiva i 5 subagent specializzati del repository:

| Ruolo / Subagent | Dominio Tecnico | Potere di Veto Bloccante |
| :--- | :--- | :--- |
| **`tlc-sys-arch`** (`[SYS-ARCH]`) | Backend Go 1.27, PostgreSQL Dual-Layer, RFC 5545, Outbox Sync, concorrenza | Modelli dati che perdono stato nei round-trip `.ics`/CalDAV o causano race condition |
| **`tlc-nle-runtime`** (`[NLE-RUNTIME]`) | Solver TS `< 2 ms`, Canvas 2D proporzionale 60fps, FSM `PLANNING`/`EXECUTING`, Mobile 1-Thumb | Interazioni bloccate sulla rete, frame drop o layout mobile non usabili a una mano |
| **`tlc-ergonomics-reg`** (`[NEURO + CBT + SCOPE-REG]`) | Carico cognitivo, frizione d'avvio, anti-technoableism, taglio MVP, EU MDR Non-SaMD | Multi-track caotico, badge rossi punitivi, scope creep Fase 2, qualsiasi lessico clinico/medico |
| **`tlc-sec-license`** (`[APPSEC-LIC]`) | `AES-256-GCM`+`AAD`, PostgreSQL `RLS` `NOBYPASSRLS`, GDPR Crypto-Shredding, OWASP ASVS, SBOM | Colonne PII in chiaro, query fuori `RLS`, token in `localStorage`, dipendenze copyleft/unknown |
| **`tlc-devops`** (`[DEVOPS-QA]`) | `dev.py` (6 gate), Golden Parity TS<->Go, Docker `distroless`, self-hosted Gitea CI | Drift tra ambiente locale e CI, build con warning, container root o esposizione `docker.sock` |

**Gerarchia di Arbitraggio**:
1. Sicurezza dati/licenze (`tlc-sec-license`), integrità protocollo (`tlc-sys-arch`) e conformità Non-SaMD (`tlc-ergonomics-reg`) sono **precondizioni bloccanti assolute**.
2. Tra complessità di editing da suite video (`tlc-nle-runtime`) e riduzione del carico cognitivo / barriera d'avvio (`tlc-ergonomics-reg`), **prevale sempre la riduzione del carico cognitivo**.

---

## 4. Protocollo Esecutivo per Ogni Nuovo Task / Sprint

Quando questo prompt viene utilizzato per avviare una sessione di sviluppo sul repository:
1. Leggi `AGENTS.md` e le ADR pertinenti in `docs/adr/ADR-01..05.md`.
2. Se la modifica tocca il layout magnetico, aggiorna prima `specs/magnetic-solver-cases.json`.
3. Attiva la skill `tlc-sprint-orchestrator` delegando l'implementazione ai subagent competenti e richiedendo il sign-off esplicito di `tlc-sec-license` e `tlc-ergonomics-reg`.
4. Non dichiarare mai concluso un task senza aver eseguito realmente `python dev.py fmt-check` e `python dev.py check` con codice di uscita `0` e zero warning.

---

## 5. Riferimenti Normativi, Tecnici e Scientifici
- **Standard Tecnici & Sicurezza**: IETF RFC 5545, RFC 7986, RFC 5546, RFC 4791; NIST SP 800-38D (AES-GCM); RFC 9106 (Argon2); OWASP ASVS v4.0.3; PostgreSQL 17 Row Security Policies.
- **Quadro Regolatorio**: Regolamento (UE) 2016/679 (GDPR Art. 17, 25, 32); Regolamento (UE) 2017/745 (MDR), Linee guida MDCG 2019-11 e MDCG 2025-4.
- **Letteratura Ergonomia Cognitiva (Evidence-Informed Design)**: Barkley (1997); Sweller (1988); Gollwitzer (1999); Sonuga-Barke & Castellanos (2007); Gawrilow et al. (2011); Solanto (2011); Volkow et al. (2011); Rohlf et al. (2012); Noreika et al. (2013); Sonne et al. (2016); Safren et al. (2017); Ramsay (2020); Spiel et al. (CHI 2022); Zheng et al. (2022).
