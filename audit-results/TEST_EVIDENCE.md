# Test evidence

Machine: Windows 11 x64, Git Bash, Node 24.22.1, pnpm 11.9.0 (via corepack),
Rust 1.100.1. Frontend commands run in the repository root; Rust commands run
in `src-tauri`.

## Baseline before any change (commit `7df3e0a`)

| Command | Exit | Output |
| --- | --- | --- |
| `pnpm check-types` | 0 | clean |
| `pnpm test` | 0 | 192 files passed, 1 skipped; 1382 tests passed, 1 skipped |
| `cargo check --manifest-path src-tauri/Cargo.toml --locked` | 1 | every build script blocked: `An Application Control policy has blocked this file. (os error 4551)` |

## Local results on the final main commit (`a4564c9`)

| Command | Exit | Output |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | lockfile valid |
| `pnpm check-types` | 0 | clean, 629 files |
| `pnpm lint` | 0 | 88 warnings, 1 info, no errors; same count as the baseline, none added |
| `pnpm test` | 0 | 195 files passed, 1 skipped (196 total); 1414 tests passed, 1 skipped |
| `pnpm build` | 0 | production build succeeded |
| `pnpm size` | 0 | every budget met (terminal WASM 414.83 kB of 450 kB, WebGL fallback 14.12 kB of 15 kB) |
| `cargo fmt --all --check` | 0 | clean |

The frontend count rose from 1382 to 1414 because of the tests added with the
security work: sensitive-path filtering in `fs_search.rs` (4 Rust integration
tests), plan-mode and tool gating tests (including the native shell refusal),
the workspace authorization test, the directory-listing filter tests
(`isSensitiveName` plus the filtered `list_directory` output), the terminal and
AI tool tests merged from the security branch, and the CSP/capability
configuration test (6 cases).

## Rust tests as run by CI

Rust cannot be compiled on this workstation (see below), so the Rust evidence
is the CI suite on the final commit:

Run 47630387876 on `a4564c9` (all jobs green):

| Job | Conclusion | Suite result |
| --- | --- | --- |
| `rust` (ubuntu-latest) | success | `cargo check`, clippy with `-D warnings`, nextest and the fish integration step all passed |
| `rust-test (windows-latest)` | success | `cargo check` and nextest passed |
| `rust-test (macos-latest)` | success | `cargo check` and nextest passed |
| `coverage` (ubuntu-latest) | success | `cargo llvm-cov nextest` passed and the report was uploaded |

Exact per-suite counts for run 47327513685 on `92a392a` were 487/461/478; the
later commit added no Rust test, only the argument-grouping refactor and the
frontend configuration test. Job logs for the newer run require repository
admin rights and were not readable unauthenticated, so no new counts are
quoted from it.

The per-platform counts differ because the WSL helpers and their 12 path-guard
tests only exist on Windows, while some Unix-only modules only compile on macOS
and Linux. The Windows suite is not a subset of the Linux suite in either
direction, which is why all three platforms run it.

New tests that only exist because of this work:

| Test file | What it proves |
| --- | --- |
| `src-tauri/tests/fs_sensitive_paths.rs` | `fs_grep`, `fs_glob`, `fs_search` and `fs_list_files` never return a protected path, even when the pattern matches it |
| `src-tauri/src/modules/workspace.rs` (unit tests) | path authorization rejects traversal, protected directories and non-directories; resolve/UNC mapping only turns WSL paths into host paths |
| `src-tauri/src/modules/system_monitor.rs` (unit tests) | the process list tolerates Windows PID 0 |
| `src/modules/ai/lib/security.test.ts` | credential-shaped basenames are recognised, ordinary names are not |
| `src/modules/ai/tools/fs.test.ts` | `list_directory` drops credential-shaped names before they reach model context |
| `src/modules/ai/tools/shell.test.ts` | `bash_run` surfaces the native plan-mode refusal instead of executing |
| `src-tauri/src/modules/ai_session.rs` (unit tests) | shell actions require a live session token and are refused while plan mode is on |
| `src/lib/tauriSecurityConfig.test.ts` | the CSP directives, asset scope and capability allowlist cannot be loosened silently |

## Live Ollama endpoint (2026-12-06)

Ollama was running on this machine, so the app's default base URL
(`http://localhost:11434/v1`, `OLLAMA_DEFAULT_BASE_URL`) was exercised over
HTTP instead of being reported as untested.

| Request | Status | Result |
| --- | --- | --- |
| `GET /api/tags` | 200 | models include `smollm2:360m` |
| `GET /v1/models` | 200 | OpenAI-compatible model listing |
| `POST /v1/chat/completions` (`stream: false`) | 200 | `chatcmpl-924`, assistant content returned, usage 38 tokens |
| `POST /v1/chat/completions` (`stream: true`) | 200 | 13 SSE `data:` chunks, deltas for each token, terminating `[DONE]` |

This verifies provider connectivity and streaming at the endpoint the app
calls. It does not drive the desktop UI, so the in-app model picker, context
window setting and approval cards are not claimed as manually tested.

## What could not run locally, and why

`cargo check`, `cargo clippy`, `cargo nextest` and `cargo llvm-cov` cannot run
on this machine. The Windows Application Control policy blocks execution of
every Rust build script, so compilation stops in the dependency graph before
reaching this crate:

```
error: failed to run custom build command for `serde v1.0.229`
  could not execute process `...\target\debug\build\serde\...\build_script_build` (never executed)
  Caused by: An Application Control policy has blocked this file. (os error 4551)
```

The same failure occurs with `CARGO_TARGET_DIR` pointed at a temporary
directory outside the project, so it is a machine policy and not a repository
problem. `cargo fmt` works because rustfmt is a single allowed executable, and
it was run after every Rust edit.

Every Rust result in this document therefore comes from GitHub Actions on the
exact commit that is being released. Anything not observed there is reported as
not verified, not as passing.

## Manual application testing

The frontend and native app were not driven by hand on this workstation. The
automated CI smoke test launches the real debug bundle on Windows and Linux,
waits for the native startup line and a spawned PTY, and requires the process
to stay alive for 30 seconds; that is the only launch evidence. Editor, Git,
LSP, settings persistence, dialogs and shortcuts were not manually exercised,
and are not claimed as tested.

## Release and documentation commits (2026-12-07)

The release was dispatched from `main` after the pending documentation work was
committed (`0af2d5b`, `60f0a53`). Checks relevant to those commits:

| Command | Exit | Output |
| --- | --- | --- |
| `node --test scripts/release.check.mjs` | 0 | 3/3 pass: monotonic CI versions, version-bound signature metadata, identical stamped versions |
| Local Markdown link check over `README.md`, `docs/README.md`, `docs/contributing/release-signing.md`, `TAREX_SECURITY_AUDIT.md`, `docs/architecture/security-model.md` | 0 | every relative link resolves |
| CI run [47744905475](https://github.com/Kishir298/tarex-ui/actions/runs/47744905475) on `60f0a53` | 0 | all ten jobs green before dispatch |

Rust, clippy and the frontend suite were not re-run locally for the release: the
only changes after `a4564c9` were Markdown plus a stale-workflow discard, and CI
covered the release commit itself. The published binaries were verified
separately (checksums, updater signatures, macOS signature, PE/MSI signing
state) in `BUILD_EVIDENCE.md` and `REPORT.md`.
