---
trigger: model_decision
description: "Apply when adding dependencies, modifying database schemas, implementing auth/encryption/telemetry, or writing UX copy to enforce EU MDR 2017/745 Non-SaMD compliance, GDPR data protection, and commercial license safety."
---

# Security, Privacy (GDPR), EU MDR Non-SaMD & Commercial Licensing Guardrails

1. **EU MDR 2017/745 & MDCG 2019-11 / 2025-4 Non-SaMD Boundary**:
   - Position and name every feature strictly as universal visual planning and cognitive ergonomics.
   - Never add symptom trackers, clinical scores, diagnostic heuristics, or medical/therapeutic labels anywhere in code, SQL columns, comments, or UI strings.
2. **Commercial Dependency Hygiene**:
   - Before running `npm install <pkg>` or `go get <mod>`, verify its SPDX license is strictly permissive (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `PostgreSQL`) and minimize transitive dependency fan-out.
   - Run `python dev.py lint` immediately after modifying `package.json` or `go.mod` to confirm the automated license scanner passes.
3. **GDPR Data Minimization & Protection**:
   - Duration telemetry (`planned_duration` vs `actual_elapsed_duration`) is strictly private per-tenant data used solely for neutral user-facing duration hints—never exported to third-party analytics.
   - Never log plaintext PII (`title`, `description`, `location`, `attendees`, `first_frame_trigger`, OAuth tokens) in structured server logs or error traces.
