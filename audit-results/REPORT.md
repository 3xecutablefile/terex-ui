# Tarex UI: audit, stabilisation and security implementation

Date: 2026-12-04, final update 2026-12-06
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
| `CI` run 47069433888, job `rust` (`cargo check` on ubuntu) | `secrets.rs` imported `std::path::PathBuf` twice (line 20 and line 44 under `cfg(target_os = "linux")`), error E0252 | `src-tauri/src/modules/secrets.rs` (merged from `b1de0ba`) | Single unconditional import | CI 47327513685 green |
| `CI` run 47069433888, job `rust-test (windows-latest)` (`cargo check`) | `windows_sys::Win32::Foundation::BOOL` does not exist (E0432); `Cpu::cpu_usage()` was removed in sysinfo 0.40 (E0599, two sites) | `process_control.rs` (merged from `0a63ee1`), `dashboard.rs`, `system_monitor.rs` | Import `BOOL` from `windows_sys::core`; use `Cpu::usage()` | CI 47327513685 green |
| `CI` run 47069433888, job `rust-test (macos-latest)` | Cancelled because the matrix run failed elsewhere; same `Cpu::usage()` defect | as above | as above | CI 47327513685 green |

Log evidence came from the GitHub Actions job log API (the local `gh` CLI is
not installed). The exact compiler output is quoted in `CI_EVIDENCE.md`.

## C. Release build repairs

| Platform | Original failure | Root cause | Fix | Result |
| --- | --- | --- | --- | --- |
| Windows x64 | `Build native installers` failed | `BOOL` import plus `Cpu::usage()` | Merged fix plus API fix | EXE/MSI built in release 47329372280 |
| macOS Intel | `Build native installers` failed | `Cpu::usage()` | API fix | DMG built in release 47329372280 |
| macOS Apple Silicon | Cancelled after a sibling failure | Same defect | API fix | DMG built in release 47329372280 |
| Linux x64 | `Build native installers` failed | Duplicate `PathBuf` import plus `Cpu::usage()` | Merged fix plus API fix | AppImage/DEB/RPM built in release 47329372280 |

Local installers were not built on this workstation: Rust cannot compile here
(see F). Release run 47329372280 built every target on GitHub-hosted runners
from `92a392a`. Windows Authenticode signing and macOS notarization were
skipped because the credentials are not configured; the release body says so.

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
| Windows x64 | `cargo check` + clippy pass in CI | 461 Rust tests, 73 terminal test files, frontend 1408 tests | NSIS EXE + MSI built, unsigned | Debug bundle launched, PTY opened, alive 30 s | Verified except Authenticode signing |
| macOS Intel | `cargo check` pass in CI | 478 Rust tests, 74 terminal test files | DMG + app archive built, ad-hoc signed | Not launched in CI | Verified except notarization |
| macOS Apple Silicon | `cargo check` pass in CI | Rust suite on `macos-latest` | DMG + app archive built, ad-hoc signed | Not launched in CI | Verified except notarization |
| Linux x64 | `cargo check` + clippy pass in CI | 487 Rust tests + fish integration | AppImage, DEB, RPM built | Launched under xvfb, PTY opened, alive 30 s | Verified |

Frontend checks all ran on Windows x64 and passed. The Rust toolchain is
installed (1.100.1) but the Application Control policy on this machine refuses
to execute any cargo build script (`os error 4551`), including in a target
directory outside the project, so no Rust compile, test, clippy or bundler run
is possible here. Claiming otherwise would be fabrication.

## G. Remaining issues

1. ~~Rust compile, clippy, nextest and installer builds are unverified until CI
   runs on the pushed branch.~~ Closed: CI 47327513685 and release 47329372280
   both succeeded on `92a392a`, and every platform built.
2. ~~The `workspace.rs` guard tests only run on Windows CI
   (`cfg(all(test, windows))`).~~ Closed: the shared guard suite now compiles on
   every platform (commit `e863d12`).
3. `frame-src` still allows `http:`/`https:`. Narrowing it needs a product
   decision about which origins the preview feature may load.
4. `opener:default` still lets the renderer open URLs and reveal paths.
5. A compromised renderer remains able to grant a normal directory through
   `workspace_authorize`, and remains able to drive the PTY at all.
6. ~~Shell tools are not blocked by plan mode; they still require approval.~~
   Closed: agent shells now use `ai_shell_*` and share the native plan-mode gate.
7. Directory listings reveal protected filenames in the raw explorer; the agent
   `list_directory` tool filters them out. Contents stay unreadable either way.
8. The updater endpoint is live: `build-12-1` serves `latest.json` (0.1.12)
   from `releases/latest/download/latest.json` (verified 2026-12-07).
9. Hardware GPU clocks, fan speed and power draw stay "Unavailable" by design.
10. Windows Authenticode signing and macOS notarization remain blocked on
    credentials and infrastructure (SignPath project variables/token, Apple
    Developer ID certificate and notary credentials).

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
- CI 47327513685 succeeded on `92a392a` (all jobs). Release 47329372280
  succeeded on the same commit and published `build-9-1` with assets for all
  four targets.
- The audit branch is merged into `main` as `16685a4` after local validation.
  Its first CI run (47623734714) failed at clippy because the new shell command
  took nine arguments; `aa1e3b7` groups them into a request struct and
  `a4564c9` adds the CSP/capability test. CI 47630387876 on `a4564c9` passed
  all ten jobs.
- `build-9-1` was built from `92a392a`, so it predates the clippy fix and the
  plan-mode shell gate. **Superseded on 2026-12-07 by `build-12-1`**, which is
  built from `main` at `60f0a53` and is now the latest release (section L).

## J. Final status (2026-12-06)

| Area | Initial status | Final status | Evidence |
| --- | --- | --- | --- |
| Security | `main` lacked the remediation branch; search surfaces leaked protected paths; shell bypassed plan mode | 14 findings remediated; agent shells now enforce the native plan-mode gate | `TAREX_SECURITY_AUDIT.md`, `SECURITY_EVIDENCE.md`, CI Rust suites |
| Rust | Did not compile on `main` | Compiles, clippy-clean, test suites pass on Linux/Windows/macOS | CI 47630387876 |
| Frontend | Green before the merge | Typecheck, lint (88 pre-existing warnings), 1414 tests, build and size budget pass | CI 47630387876 and `TEST_EVIDENCE.md` |
| Keyboard shortcuts | Implemented, selection-aware copy/paste/cut | Unchanged and covered by `GhosttyInputController.test.ts` | `TAREX.md` terminal section |
| Task Manager | Implemented with per-subsystem views | Unchanged; CI compile plus `model.test.ts` | `src/modules/system/` |
| Ollama | Configured as a local provider | PASS: live local endpoint answered `/v1/models` and generated with streaming | `TEST_EVIDENCE.md` live endpoint section |
| Windows | CI red, no installer | CI green, EXE/MSI built and launched, unsigned | Release `build-9-1` |
| macOS | CI red, no installer | CI green, DMG/app built, ad-hoc signed, not notarized | Release `build-9-1` |
| Linux | CI red, no installer | CI green, AppImage/DEB/RPM built and launched | Release `build-9-1` |
| Release pipeline | Every run failed | Dry-run gate, all four targets build, signed updater manifest | CI 47329372280 |
| Documentation | Stale audit claims | Audit, security, build and test evidence updated | This directory |

Not claimed: Windows code signing, macOS notarization, a manual UI
walkthrough, or GPU sensor readings on physical hardware.

## K. Release readiness

> Executed on 2026-12-07. This section records what was true before the
> dispatch; the result is in section L.

Target: the current `main` head. The code commit verified by CI is `a4564c9`;
any commits after it in this task only change documentation. No new tag or
release was created.

The release workflow is `workflow_dispatch` only and defaults `dry_run` to
true, so it cannot publish accidentally. On a real dispatch it stamps the
version, builds `app,dmg` on both macOS targets, `appimage,deb,rpm` on Linux and
`nsis,msi` on Windows, validates `latest.json` and `SHA256SUMS`, then publishes
tag `build-<run_number>-<attempt>` from the dispatched commit.

| Item | Status | Evidence |
| --- | --- | --- |
| Target commit on `main` | PASS | `a4564c9`, pushed |
| Required CI on that commit | PASS | run 47630387876, ten of ten jobs |
| Release workflow wiring | PASS | `verify`, four build targets, manifest assembly, artifact checks, publish only when `dry_run` is false |
| Updater signing secrets | PASS | `build-9-1` shipped `.sig` files and validated updater manifests |
| Windows Authenticode | BLOCKED | `SIGNPATH_*` variables and token are absent; signing steps skipped in 47329372280 |
| macOS notarization | BLOCKED | no Developer ID or notary credentials configured; release body states ad-hoc signing, not notarized |
| Local installer build | BLOCKED | this workstation refuses every Rust build script (`os error 4551`) |
| Dispatch from this session | BLOCKED | `gh` is absent and no dispatch-capable token was supplied |

What a release dispatch would need:

1. Run `Release Tarex UI` on `main` with `dry_run` unchecked, from the
   current head that passed CI.
2. Confirm the `verify` job and all four `Build` jobs pass, then confirm the
   `Publish all platforms` job uploads every asset.
3. Download `latest.json`, `SHA256SUMS` and the per-platform archives and check
   the checksums and updater signatures against the committed public key.
4. Install the Windows EXE/MSI, a macOS DMG and the Linux AppImage on real
   machines, and launch each before calling the build production-ready.

Even after a successful dispatch the result is an unsigned Windows build and
an unnotarized macOS build. It is a usable release, not a fully signed one, and
must be described that way.

## L. Release executed (2026-12-07)

The dispatch described in section K was carried out from `main`, not from the
audit branch: the pending documentation work was committed and pushed first, so
the release is built from a commit that both CI and the release workflow
validated.

| Item | Value |
| --- | --- |
| Release tag | `build-12-1` |
| Release title | Tarex UI build 12.1 |
| App version | `0.1.12` (`0.1.0` patch + `GITHUB_RUN_NUMBER` 12) |
| Tagged commit | `60f0a5377c6c6d71d4b90fb2e6eb8feb00369b93` (`main` HEAD) |
| Published (UTC) | 2026-12-07T04:12:38Z |
| Release URL | https://github.com/Kishir298/tarex-ui/releases/tag/build-12-1 |
| Assets | 20 files: 9 packages, 5 updater `.sig` files, 4 `updater-*.json` fragments, `latest.json`, `SHA256SUMS` |
| Latest flag | set (`github.sha` equalled the head of `main`) |
| CI before dispatch | run [47744905475](https://github.com/Kishir298/tarex-ui/actions/runs/47744905475), ten of ten jobs green on `60f0a53` |
| Dry run | run [47745418557](https://github.com/Kishir298/tarex-ui/actions/runs/47745418557), success, publish step skipped |
| Publication run | run [47746644711](https://github.com/Kishir298/tarex-ui/actions/runs/47746644711), success |

### Published assets

| Target | Asset | Size (bytes) |
| --- | --- | --- |
| macOS Apple Silicon | `Tarex-UI-aarch64-apple-darwin.dmg` | 6,206,912 |
| macOS Apple Silicon | `Tarex-UI-aarch64-apple-darwin.app.tar.gz` (+`.sig`) | 6,306,051 |
| macOS Intel | `Tarex-UI-x86_64-apple-darwin.dmg` | 6,631,413 |
| macOS Intel | `Tarex-UI-x86_64-apple-darwin.app.tar.gz` (+`.sig`) | 6,689,428 |
| Linux x64 | `Tarex-UI-x86_64-unknown-linux-gnu.AppImage` (+`.sig`) | 96,537,080 |
| Linux x64 | `Tarex-UI-x86_64-unknown-linux-gnu.deb` | 7,204,090 |
| Linux x64 | `Tarex-UI-x86_64-unknown-linux-gnu.rpm` | 7,205,497 |
| Windows x64 | `Tarex-UI-x86_64-pc-windows-msvc.exe` (+`.sig`) | 5,161,983 |
| Windows x64 | `Tarex-UI-x86_64-pc-windows-msvc.msi` (+`.sig`) | 6,410,240 |
| Manifest | `latest.json`, `updater-*.json` (4), `SHA256SUMS` | — |

### Verification performed

| Check | Method | Result |
| --- | --- | --- |
| Asset completeness | `gh release view`, 20 assets in `uploaded` state | PASS |
| Downloads usable | `gh release download build-12-1` fetched all 20 files | PASS |
| Checksums | `shasum -a 256 -c SHA256SUMS` on the downloaded set | PASS, 19/19 `OK` |
| Updater signatures | Ed25519 over the Blake2b-512 digest, verified with `plugins.updater.pubkey`; key id, trusted comment and `version:0.1.12` binding checked | PASS for all 5 updater artifacts |
| Manifest integrity | `latest.json` lists `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`, `windows-x86_64-nsis`, `windows-x86_64-msi`, `linux-x86_64`, all on tag `build-12-1` | PASS |
| Live updater endpoint | `curl -L .../releases/latest/download/latest.json` returned 200; SHA-256 identical to the released `latest.json` | PASS |
| Tag → commit | `git/ref/tags/build-12-1` resolves to the commit type and `60f0a53…` | PASS |
| macOS signature | Mounted the arm64 DMG: `Signature=adhoc`, `TeamIdentifier` unset, `codesign --verify --deep --strict` exit 0 | Ad-hoc only |
| macOS notarisation | `spctl -a -t exec` on the mounted app | Rejected — not notarized |
| macOS bundle version | `CFBundleShortVersionString` | `0.1.12` |
| Windows Authenticode (EXE) | PE optional-header certificate table | Absent (size 0) — unsigned |
| Windows Authenticode (MSI) | `MsiDigitalSignature` / `MsiDigitalSignatureEx` streams | Absent — unsigned |

### Not verified in this task

- Installing and launching the Windows EXE/MSI, the Linux AppImage/DEB/RPM, or
  the macOS bundle on hardware. The macOS app was inspected on disk, not run.
- An in-app update from `build-9-1` (0.1.9) to `build-12-1` (0.1.12). The
  signatures and manifest that the updater checks were verified, but the
  end-to-end install path was not exercised.
- Windows Authenticode and macOS notarisation remain absent: the `SIGNPATH_*`
  variables and `SIGNPATH_API_TOKEN` secret are not configured, and no Apple
  Developer ID or notary credentials exist. The release body states both.
