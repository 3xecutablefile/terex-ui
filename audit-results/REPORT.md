# Tarex UI: audit, stabilisation and security implementation

Date: 2026-12-04
Branch: `tarex-ui/audit-2026-12`
Audit start commit: `7df3e0a` (`main`)
Working tree at start: clean
Upstream: `3xecutablefile/terex-ui` at `49a799b` (the fork base, no new commits)

## A. Repository audit

Inspected: `AGENTS.md`, `README.md`, `TAREX.md`, `TAREX_PROGRESS.md`,
`TAREX_AUDIT.md`, `TAREX_SECURITY_AUDIT.md`, `docs/audits/*`,
`docs/architecture/security-model.md`, `package.json`, `src-tauri/Cargo.toml`,
`src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, both
workflows, every module under `src-tauri/src/modules/`, and the AI tool
surface under `src/modules/ai/`.

Architecture as found: Tauri 2 + React 19 + Vite 8, two processes (Rust owns
OS access, the webview calls `invoke`), PTY sessions through portable-pty,
Ghostty WASM terminal model, CodeMirror editor with an LSP host, a Git module,
a filesystem module, a secrets module (keyring plus a Linux 0600 file), the AI
subsystem with BYOK providers, and a Task Manager fed by sysinfo.

Findings:

| # | Finding | Classification |
| --- | --- | --- |
| 1 | `main` did not compile: duplicate `PathBuf` import in `secrets.rs` (Linux), `windows_sys::Win32::Foundation::BOOL` (Windows), `Cpu::cpu_usage` removed in sysinfo 0.40 (all platforms) | Confirmed defect |
| 2 | Every release job failed for the same three reasons; no installer had ever been produced | Confirmed defect |
| 3 | A complete security remediation existed on `tarex-ui/security-remediation-2026-11` but was never merged, so `main` still had all the audited weaknesses | Confirmed missing implementation on `main` |
| 4 | Sensitive-path rules were not applied to `fs_grep`, `fs_glob`, `fs_search` or `fs_list_files` | Confirmed missing implementation |
| 5 | `workspace_authorize` remained a renderer-callable arbitrary directory grant, contradicting the audit's "renderer cannot self-authorize" claim | Partially implemented |
| 6 | `workspace.rs` path-guard tests are gated on `cfg(all(test, windows))`, so Linux and macOS CI skip them | Potential risk, documented |
| 7 | Directory listings reveal protected names (contents unreadable) | Potential risk, accepted |
| 8 | `frame-src` in the CSP still allows `http:`/`https:` for remote previews | Potential risk, documented |
| 9 | Upstream has no security work to compare against: `upstream/main` is still `49a799b`, the fork base | Already implemented / not applicable |
| 10 | VPN support is deferred by decision, and no fake status is shown | Already implemented |

## B. CI repairs

| Workflow and job | Root cause | Files changed | Fix | Verification |
| --- | --- | --- | --- | --- |
| `CI` run 47069433888, job `rust` (`cargo check` on ubuntu) | `secrets.rs` imported `std::path::PathBuf` twice (line 20 and line 44 under `cfg(target_os = "linux")`), error E0252 | `src-tauri/src/modules/secrets.rs` (merged from `b1de0ba`) | Single unconditional import | `cargo fmt` passes; CI pending |
| `CI` run 47069433888, job `rust-test (windows-latest)` (`cargo check`) | `windows_sys::Win32::Foundation::BOOL` does not exist (E0432); `Cpu::cpu_usage()` was removed in sysinfo 0.40 (E0599, two sites) | `process_control.rs` (merged from `0a63ee1`), `dashboard.rs`, `system_monitor.rs` | Import `BOOL` from `windows_sys::core`; use `Cpu::usage()` | CI pending |
| `CI` run 47069433888, job `rust-test (macos-latest)` | Cancelled because the matrix run failed elsewhere; same `Cpu::usage()` defect | as above | as above | CI pending |

Log evidence came from the GitHub Actions job log API (the local `gh` CLI is
not installed). The exact compiler output is quoted in `CI_EVIDENCE.md`.

## C. Release build repairs

| Platform | Original failure | Root cause | Fix | Result |
| --- | --- | --- | --- | --- |
| Windows x64 | `Build native installers` failed | `BOOL` import plus `Cpu::usage()` | Merged fix plus API fix | CI pending |
| macOS Intel | `Build native installers` failed | `Cpu::usage()` | API fix | CI pending |
| macOS Apple Silicon | Cancelled after a sibling failure | Same defect | API fix | CI pending |
| Linux x64 | `Build native installers` failed | Duplicate `PathBuf` import plus `Cpu::usage()` | Merged fix plus API fix | CI pending |

No installer was built in this session: Rust cannot compile on this
workstation (see F). The workflow itself is coherent after the merge: the
SignPath Authenticode steps from `main` and the dry-run input from the security
branch both survive, and `publish` stays behind `needs: build` plus
`inputs.dry_run != true`.

## D. Security implementation

Adopted from `tarex-ui/security-remediation-2026-11` after review (not a blind
merge): native path authorization, native file dialogs, sensitive-path rules,
SSRF hardening with per-hop redirect validation, secrets service/account
allowlist, LSP preset allowlist plus Rust-side custom-server registration, plan
mode and agent session tokens in Rust, renderer capability and CSP tightening,
legacy-import quarantine with a review UI, local-only logging, workflow
hardening, and the repo-wide `cargo fmt` baseline.

New in this session:

- `fs_grep`, `fs_glob`, `fs_search` and `fs_list_files` now skip every candidate
  that fails `fs::protect::readable_violation`, with tests in
  `src-tauri/tests/fs_sensitive_paths.rs`.
- `workspace_authorize` accepts only an existing directory and refuses protected
  locations, with a unit test.
- The audit document's overstated claim about that command is corrected.

Every finding in `TAREX_SECURITY_AUDIT.md` now has a status, a file and a test.
See `SECURITY_EVIDENCE.md`.

## E. Unfinished work completed

| Feature | Previous state | Work completed | Evidence |
| --- | --- | --- | --- |
| Security remediation | Complete on a side branch, absent from `main` | Merged with five conflicts resolved by hand | `75a1d63`, frontend suite green |
| Search-result filtering | Missing | Implemented on all four surfaces | `11c7701`, 4 new integration tests |
| Workspace grant hardening | Renderer could grant anything | Directory-only plus protected-path refusal | `558c38b`, unit test |
| Cross-platform CI | Absent on `main` | Present after the merge (fmt, frontend, Linux Rust, Windows/macOS Rust, terminal, advisory smoke, coverage) | `.github/workflows/ci.yml` |
| Release dry run | Every dispatch published | `dry_run` input defaults to true | `.github/workflows/release.yml` |

## F. Cross-platform compatibility

| Platform | Compile | Tests | Package | Runtime smoke test | Status |
| --- | --- | --- | --- | --- | --- |
| Windows x64 | Not verified locally (Application Control blocks build scripts) | Frontend passed, 1404 tests; Rust not run | Not built | Not run | Blocked locally, CI pending |
| macOS Intel | Not run | Not run | Not built | Not run | CI pending |
| macOS Apple Silicon | Not run | Not run | Not built | Not run | CI pending |
| Linux x64 | Not run | Not run | Not built | Not run | CI pending |

Frontend checks all ran on Windows x64 and passed. The Rust toolchain is
installed (1.100.1) but the Application Control policy on this machine refuses
to execute any cargo build script (`os error 4551`), including in a target
directory outside the project, so no Rust compile, test, clippy or bundler run
is possible here. Claiming otherwise would be fabrication.

## G. Remaining issues

1. Rust compile, clippy, nextest and installer builds are unverified until CI
   runs on the pushed branch. This is the largest open item.
2. The `workspace.rs` guard tests only run on Windows CI
   (`cfg(all(test, windows))`). Splitting the Windows-only helpers out is a
   follow-up.
3. `frame-src` still allows `http:`/`https:`. Narrowing it needs a product
   decision about which origins the preview feature may load.
4. `opener:default` still lets the renderer open URLs and reveal paths.
5. A compromised renderer remains able to grant a normal directory through
   `workspace_authorize`, and remains able to drive the PTY at all.
6. Shell tools are not blocked by plan mode; they still require approval.
7. Directory listings reveal protected filenames; contents stay unreadable.
8. The updater endpoint returns 404 until the first release is published.
9. Hardware GPU clocks, fan speed and power draw stay "Unavailable" by design.

## H. Changed files

See `CHANGED_FILES.md`. Groups: CI and release workflows, security modules,
filesystem search, tests, documentation, audit material.

## I. GitHub status

- Latest CI on `main` before this work: run 47069433888, failure (three compile
  defects).
- Latest release on `main`: run 47069433853, failure (same defects). No
  installer artifacts exist from `main`.
- The security branch's last runs were green: CI 45002101903, Release 45002114994.
- Branch `tarex-ui/audit-2026-12` was created from `7df3e0a`.
- Commits created and pushed by this task are listed in `CI_EVIDENCE.md`, together
  with the runs they triggered. No merge to `main`, no release and no repository
  setting change was performed.
