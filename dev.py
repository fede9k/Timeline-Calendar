#!/usr/bin/env python3
"""Unified development & 6-gate mechanical quality runner for Timeline-Calendar.

Zero external Python dependencies (Python 3.10+ stdlib only).
Identical execution across Windows PowerShell, Git pre-commit, Antigravity Stop hook, and Gitea Actions CI.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND_DIR = ROOT / "backend"
WEB_DIR = ROOT / "web"

ALLOWED_RUNTIME_SPDX = frozenset(
    {
        "MIT",
        "Apache-2.0",
        "BSD-2-Clause",
        "BSD-3-Clause",
        "ISC",
        "0BSD",
        "Unlicense",
        "CC0-1.0",
        "BlueOak-1.0.0",
        "Python-2.0",
        "PostgreSQL",
    }
)
# Build-only browser support tables (e.g. caniuse-lite) may use Attribution-only CC-BY-4.0 (never SA/NC/ND).
ALLOWED_DEV_ONLY_SPDX = ALLOWED_RUNTIME_SPDX | frozenset({"CC-BY-4.0"})

FORBIDDEN_GO_LICENSE_MARKERS = (
    "gnu general public license",
    "gnu lesser general public",
    "gnu affero general public",
    "server side public license",
    "business source license",
    "commons clause",
)

PERMISSIVE_GO_LICENSE_MARKERS = (
    "mit license",
    "permission is hereby granted, free of charge",
    "apache license",
    "redistribution and use in source and binary forms",
    "isc license",
    "postgresql license",
    "the unlicense",
)

# EU MDR 2017/745 (MDCG 2019-11 & MDCG 2025-4) prohibited clinical/diagnostic/therapeutic terms in code/SQL/UI.
# Sub-tokenizes prose, snake_case, kebab-case, camelCase, and PascalCase identifiers (e.g. clinical_score, userADHDFlag).
SEMANTIC_WORD_TOKEN_RE = re.compile(r"[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|[A-Z]?[a-z]+")
BANNED_CLINICAL_TOKENS = frozenset(
    {
        # English clinical/diagnostic/therapeutic tokens
        "adhd",
        "symptom",
        "symptoms",
        "therapy",
        "therapeutic",
        "therapist",
        "diagnosis",
        "diagnostic",
        "clinical",
        "disorder",
        "disorders",
        "patient",
        "patients",
        "treatment",
        "treatments",
        "medication",
        "medications",
        "psychiatry",
        "psychiatric",
        # Italian clinical/diagnostic/therapeutic tokens
        "sintomo",
        "sintomi",
        "terapia",
        "terapie",
        "terapeutico",
        "terapeutica",
        "terapista",
        "diagnosi",
        "diagnostico",
        "diagnostica",
        "clinico",
        "clinica",
        "clinici",
        "cliniche",
        "disturbo",
        "disturbi",
        "paziente",
        "pazienti",
        "trattamento",
        "trattamenti",
        "farmaco",
        "farmaci",
        "psichiatria",
        "psichiatrico",
        "psichiatrica",
    }
)

FORBIDDEN_GO_DOMAIN_IMPORTS = (
    "/internal/adapters",
    "/cmd/",
    "net/http",
    "database/sql",
    "os/exec",
    "github.com/jackc/pgx",
)

TS_IMPORT_RE = re.compile(
    r"""(?:import|export)\s+(?:type\s+)?(?:[^"']*?\s+from\s+)?["']([^"']+)["']"""
)


def resolve_bin(name: str) -> str:
    resolved = shutil.which(name)
    if resolved is None:
        print(f"[dev] ERROR: required binary '{name}' not found in PATH.", file=sys.stderr)
        raise SystemExit(1)
    return resolved


def run(cmd: list[str], *, cwd: Path = ROOT, env: dict[str, str] | None = None) -> None:
    print(f"[dev] ({cwd.name or '.'}) $ {' '.join(cmd)}", flush=True)
    result = subprocess.run(cmd, cwd=str(cwd), env=env, check=False)
    if result.returncode != 0:
        raise SystemExit(result.returncode)


def capture(cmd: list[str], *, cwd: Path = ROOT) -> str:
    result = subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if result.returncode != 0:
        sys.stderr.write(result.stderr or result.stdout)
        raise SystemExit(result.returncode)
    return result.stdout


# ---------------------------------------------------------------------------
# Gate 1: Hexagonal Layer Purity (Domain Isolation)
# ---------------------------------------------------------------------------
def assert_domain_boundaries() -> None:
    print("[dev] [Gate 1/6] Checking hexagonal domain boundaries...", flush=True)
    go_bin = resolve_bin("go")
    out = capture(
        [go_bin, "list", "-f", '{{.ImportPath}}|{{join .Imports ","}}', "./internal/domain/..."],
        cwd=BACKEND_DIR,
    )
    violations: list[str] = []
    for line in out.splitlines():
        if not line.strip():
            continue
        pkg, imports_csv = line.split("|", 1)
        for imp in filter(None, imports_csv.split(",")):
            if any(bad in imp for bad in FORBIDDEN_GO_DOMAIN_IMPORTS):
                violations.append(f"Go domain package '{pkg}' imports forbidden dependency '{imp}'")

    web_domain_dir = WEB_DIR / "src" / "domain"
    for ts_file in sorted(web_domain_dir.rglob("*.ts")):
        content = ts_file.read_text(encoding="utf-8")
        for match in TS_IMPORT_RE.finditer(content):
            spec = match.group(1)
            if (
                spec in {"react", "react-dom"}
                or spec.startswith(("react/", "node:", "../adapters", "../app"))
            ):
                rel = ts_file.relative_to(ROOT)
                violations.append(f"TS domain file '{rel}' imports forbidden module '{spec}'")

    if violations:
        for v in violations:
            print(f"[dev] BOUNDARY VIOLATION: {v}", file=sys.stderr)
        raise SystemExit(1)


# ---------------------------------------------------------------------------
# Gate 2: Commercial Permissive SPDX License Allowlist
# ---------------------------------------------------------------------------
def _spdx_satisfied(expr: str, allowed: frozenset[str]) -> bool:
    cleaned = expr.strip()
    if not cleaned:
        return False
    if cleaned.startswith("(") and cleaned.endswith(")"):
        cleaned = cleaned[1:-1].strip()

    # SPDX 'OR': compliant if at least one branch is permissive.
    if " OR " in cleaned:
        return any(_spdx_satisfied(part, allowed) for part in cleaned.split(" OR "))

    # SPDX 'AND': compliant only if ALL branches are permissive.
    if " AND " in cleaned:
        return all(_spdx_satisfied(part, allowed) for part in cleaned.split(" AND "))

    return cleaned in allowed


def assert_permissive_licenses() -> None:
    print("[dev] [Gate 2/6] Auditing npm & Go dependency licenses for commercial compliance...", flush=True)
    violations: list[str] = []

    lock_path = WEB_DIR / "package-lock.json"
    if not lock_path.is_file():
        print("[dev] ERROR: web/package-lock.json missing.", file=sys.stderr)
        raise SystemExit(1)

    lock_data = json.loads(lock_path.read_text(encoding="utf-8"))
    for pkg_path, meta in lock_data.get("packages", {}).items():
        if pkg_path == "":
            continue
        lic = str(meta.get("license", "")).strip()
        is_dev = bool(meta.get("dev", False))
        allowed = ALLOWED_DEV_ONLY_SPDX if is_dev else ALLOWED_RUNTIME_SPDX
        if not _spdx_satisfied(lic, allowed):
            violations.append(f"npm package '{pkg_path}' (dev={is_dev}) has disallowed license '{lic or 'MISSING'}'")

    go_bin = resolve_bin("go")
    go_out = capture(
        [
            go_bin,
            "list",
            "-deps",
            "-test",
            "-f",
            "{{with .Module}}{{.Main}}|{{.Path}}|{{.Dir}}{{end}}",
            "./...",
        ],
        cwd=BACKEND_DIR,
    )
    seen_mods: dict[str, Path] = {}
    for line in go_out.splitlines():
        if not line.strip():
            continue
        parts = line.split("|", 2)
        if len(parts) != 3:
            continue
        is_main, mod_path, mod_dir = parts
        if is_main == "true" or not mod_dir:
            continue
        seen_mods[mod_path] = Path(mod_dir)

    for mod_path, mod_dir in sorted(seen_mods.items()):
        lic_candidates = list(mod_dir.glob("LICENSE*")) + list(mod_dir.glob("COPYING*"))
        if not lic_candidates:
            violations.append(f"Go module '{mod_path}' has no LICENSE file in {mod_dir}")
            continue
        text_lower = lic_candidates[0].read_text(encoding="utf-8", errors="replace").lower()
        if any(bad in text_lower for bad in FORBIDDEN_GO_LICENSE_MARKERS):
            violations.append(f"Go module '{mod_path}' contains copyleft/restrictive license text")
            continue
        if not any(ok in text_lower for ok in PERMISSIVE_GO_LICENSE_MARKERS):
            violations.append(f"Go module '{mod_path}' has unrecognized license header in {lic_candidates[0].name}")

    if violations:
        for v in violations:
            print(f"[dev] LICENSE VIOLATION: {v}", file=sys.stderr)
        raise SystemExit(1)


# ---------------------------------------------------------------------------
# Gate 3: EU MDR 2017/745 Non-SaMD Lexicon Scanner
# ---------------------------------------------------------------------------
def find_banned_clinical_token(line: str) -> str | None:
    for match in SEMANTIC_WORD_TOKEN_RE.finditer(line):
        token = match.group(0)
        if token.lower() in BANNED_CLINICAL_TOKENS:
            return token
    return None


def assert_non_samd_lexicon() -> None:
    print("[dev] [Gate 3/6] Scanning source code, SQL, and UI for EU MDR Non-SaMD lexicon compliance...", flush=True)
    scan_roots = (
        BACKEND_DIR / "cmd",
        BACKEND_DIR / "internal",
        BACKEND_DIR / "migrations",
        WEB_DIR / "src",
        WEB_DIR / "index.html",
    )
    allowed_suffixes = {".go", ".sql", ".ts", ".tsx", ".html", ".css"}
    violations: list[str] = []

    for item in scan_roots:
        files = [item] if item.is_file() else sorted(item.rglob("*"))
        for fpath in files:
            if not fpath.is_file() or fpath.suffix not in allowed_suffixes:
                continue
            for lineno, line in enumerate(fpath.read_text(encoding="utf-8").splitlines(), start=1):
                hit = find_banned_clinical_token(line)
                if hit is not None:
                    rel = fpath.relative_to(ROOT)
                    violations.append(f"{rel}:{lineno}: banned clinical/medical term '{hit}'")

    if violations:
        for v in violations:
            print(f"[dev] NON-SAMD LEXICON VIOLATION: {v}", file=sys.stderr)
        raise SystemExit(1)


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------
def cmd_fmt() -> None:
    gofmt_bin = resolve_bin("gofmt")
    npm_bin = resolve_bin("npm")
    run([gofmt_bin, "-w", "."], cwd=BACKEND_DIR)
    run([npm_bin, "run", "fmt"], cwd=WEB_DIR)


def cmd_fmt_check() -> None:
    gofmt_bin = resolve_bin("gofmt")
    npm_bin = resolve_bin("npm")
    unformatted = capture([gofmt_bin, "-l", "."], cwd=BACKEND_DIR).strip()
    if unformatted:
        print(f"[dev] Unformatted Go files:\n{unformatted}", file=sys.stderr)
        raise SystemExit(1)
    run([npm_bin, "run", "fmt:check"], cwd=WEB_DIR)


def cmd_lint() -> None:
    assert_domain_boundaries()
    assert_permissive_licenses()
    assert_non_samd_lexicon()

    print("[dev] [Gate 4/6] Running Go & TypeScript static analyzers...", flush=True)
    go_bin = resolve_bin("go")
    run([go_bin, "vet", "./..."], cwd=BACKEND_DIR)

    golangci = shutil.which("golangci-lint")
    if golangci is not None:
        run([golangci, "run", "./..."], cwd=BACKEND_DIR)
    else:
        print("[dev] [INFO] golangci-lint not in PATH; go vet passed.", flush=True)

    npm_bin = resolve_bin("npm")
    run([npm_bin, "run", "lint"], cwd=WEB_DIR)


def _go_race_supported() -> bool:
    if os.name != "nt":
        return shutil.which("gcc") is not None or shutil.which("clang") is not None
    return False


def cmd_test() -> None:
    print("[dev] [Gate 5/6] Running Go & Vitest suites (including Golden Solver Parity)...", flush=True)
    go_bin = resolve_bin("go")
    go_test_cmd = [go_bin, "test"]
    if _go_race_supported():
        go_test_cmd.append("-race")
    go_test_cmd.append("./...")
    run(go_test_cmd, cwd=BACKEND_DIR)

    npm_bin = resolve_bin("npm")
    run([npm_bin, "test"], cwd=WEB_DIR)


def cmd_build() -> None:
    print("[dev] [Gate 6/6] Building static Go binary and production web bundle...", flush=True)
    go_bin = resolve_bin("go")
    bin_name = "tlc-api.exe" if os.name == "nt" else "tlc-api"
    out_path = BACKEND_DIR / "bin" / bin_name
    out_path.parent.mkdir(parents=True, exist_ok=True)

    env = os.environ.copy()
    env["CGO_ENABLED"] = "0"
    run([go_bin, "build", "-trimpath", "-o", str(out_path), "./cmd/tlc-api"], cwd=BACKEND_DIR, env=env)

    npm_bin = resolve_bin("npm")
    run([npm_bin, "run", "build"], cwd=WEB_DIR)


def cmd_check() -> None:
    cmd_lint()
    cmd_test()
    cmd_build()
    print("[dev] ALL 6 QUALITY GATES PASSED.", flush=True)


def cmd_install_hooks() -> None:
    git_hooks_dir = ROOT / ".git" / "hooks"
    if not git_hooks_dir.is_dir():
        print("[dev] .git/hooks not found; initialize git first.", file=sys.stderr)
        raise SystemExit(1)

    hook_file = git_hooks_dir / "pre-commit"
    hook_content = (
        "#!/bin/sh\n"
        "set -e\n"
        "if command -v python >/dev/null 2>&1; then\n"
        "  python dev.py fmt-check\n"
        "  python dev.py check\n"
        "else\n"
        "  python3 dev.py fmt-check\n"
        "  python3 dev.py check\n"
        "fi\n"
    )
    hook_file.write_text(hook_content, encoding="utf-8", newline="\n")
    hook_file.chmod(hook_file.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    print(f"[dev] Installed Git pre-commit hook at {hook_file}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Timeline-Calendar quality-gate runner")
    parser.add_argument(
        "action",
        choices=("fmt", "fmt-check", "lint", "test", "build", "check", "install-hooks"),
    )
    args = parser.parse_args()

    dispatch = {
        "fmt": cmd_fmt,
        "fmt-check": cmd_fmt_check,
        "lint": cmd_lint,
        "test": cmd_test,
        "build": cmd_build,
        "check": cmd_check,
        "install-hooks": cmd_install_hooks,
    }
    dispatch[args.action]()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
