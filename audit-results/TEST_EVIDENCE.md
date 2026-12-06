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

## Local results on the audit branch after the plan-mode shell fix

| Command | Exit | Output |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | lockfile valid |
| `pnpm check-types` | 0 | clean, 628 files |
| `pnpm lint` | 0 | 88 warnings, 1 info, no errors; same count as the baseline, none added |
| `pnpm test` | 0 | 194 files passed, 1 skipped (195 total); 1408 tests passed, 1 skipped |
| `pnpm build` | 0 | production build succeeded |
| `pnpm size` | 0 | every budget met (terminal WASM 414.83 kB of 450 kB, WebGL fallback 14.12 kB of 15 kB) |
| `cargo fmt --all --check` | 0 | clean |

The frontend count rose from 1382 to 1408 because of the tests added with the
security work: sensitive-path filtering in `fs_search.rs` (4 Rust integration
tests), plan-mode and tool gating tests (including the native shell refusal),
the workspace authorization test, the directory-listing filter tests
(`isSensitiveName` plus the filtered `list_directory` output) and the terminal
and AI tool tests merged from the security branch.

## Rust tests as run by CI

Rust cannot be compiled on this workstation (see below), so the Rust evidence
is the CI suite on the final commit:

| Job | Conclusion | Suite result |
| --- | --- | --- |
| `rust` (ubuntu-latest) | success | 487 passed, 1 skipped, plus `fish --no-config src-tauri/src/modules/pty/scripts/init.test.fish` |
| `rust-test (windows-latest)` | success | 461 passed |
| `rust-test (macos-latest)` | success | 478 passed, 1 skipped |
| `coverage` (ubuntu-latest) | success | `cargo llvm-cov nextest`, 487 passed, `lcov.info` uploaded |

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
