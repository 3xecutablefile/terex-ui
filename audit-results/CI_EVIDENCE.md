# CI evidence

`gh` is not installed on this machine, so runs, jobs and job logs were read
through the GitHub REST API
(`/repos/Kishir298/tarex-ui/actions/runs`, `/jobs`, `/jobs/{id}/logs`) with the
repository owner's token, passed through an environment variable. The token is
not reproduced, logged or stored in this repository.

The workflow only triggers on `main` and on pull requests, so every run listed
for this branch was started with `workflow_dispatch` against
`tarex-ui/audit-2026-12`. Each run is recorded with the exact commit GitHub
reports as `head_sha`.

## Runs inspected

| Run | Workflow | Branch | Commit | Conclusion |
| --- | --- | --- | --- | --- |
| 47069433888 | CI | `main` | `7df3e0a` | failure |
| 47069433853 | Release Tarex UI | `main` | `7df3e0a` | failure |
| 47067975856 | Release Tarex UI | `main` | `da4f949` | failure |
| 47067975848 | CI | `main` | `da4f949` | cancelled |
| 45002101903 | CI | `tarex-ui/security-remediation-2026-11` | `de3ab5a` | success |
| 45002114994 | Release Tarex UI | `tarex-ui/security-remediation-2026-11` | `de3ab5a` | success |
| 47313806590 | CI | `tarex-ui/audit-2026-12` | `25b6db8` | failure |
| 47315399792 | CI | `tarex-ui/audit-2026-12` | `0389d0d` | failure |
| 47317165834 | CI | `tarex-ui/audit-2026-12` | `5eec835` | failure |
| 47317170181 | Release Tarex UI | `tarex-ui/audit-2026-12` | `5eec835` | failure (publish skipped) |
| 47323466241 | CI | `tarex-ui/audit-2026-12` | `6a39ff2` | failure |
| 47326195665 | CI | `tarex-ui/audit-2026-12` | `d3eab02` | failure (Linux smoke only) |
| **47327513685** | **CI** | **`tarex-ui/audit-2026-12`** | **`92a392a`** | **success** |
| **47329372280** | **Release Tarex UI** | **`tarex-ui/audit-2026-12`** | **`92a392a`** | **success (published `build-9-1`)** |

## The original failures on `main` (run 47069433888)

| Job | Conclusion | Failed step |
| --- | --- | --- |
| frontend | success | none |
| terminal-test (macos-latest) | success | none |
| terminal-test (windows-latest) | success | none |
| rust-test (macos-latest) | cancelled | none (cancelled after a sibling failure) |
| rust-test (windows-latest) | failure | `cargo check` |
| rust | failure | `cargo check` |
| coverage | skipped | depends on `rust` |

Linux job, verbatim:

```
error[E0252]: the name `PathBuf` is defined multiple times
  --> src/modules/secrets.rs:44:5
   |
20 | use std::path::PathBuf;
   |     ------------------ previous import of the type `PathBuf` here
44 | use std::path::PathBuf;
   |     ^^^^^^^^^^^^^^^^^^ `PathBuf` reimported here
error: could not compile `tarex` (lib) due to 1 previous error
```

Windows job, verbatim:

```
error[E0432]: unresolved import `windows_sys::Win32::Foundation::BOOL`
   --> src\modules\process_control.rs:199:42
199 |     use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    |                                          ^^^^ no `BOOL` in `Win32::Foundation`

error[E0599]: no method named `cpu_usage` found for reference `&Cpu` in the current scope
   --> src\modules\dashboard.rs:109:54

error[E0599]: no method named `cpu_usage` found for reference `&Cpu` in the current scope
   --> src\modules\system_monitor.rs:248:54
```

Root cause: sysinfo 0.40 renamed `Cpu::cpu_usage` to `Cpu::usage`, the Linux
`PathBuf` duplicate came back when the secrets allowlist landed on `main`
without the branch fix, and the Windows `BOOL` import needed `windows_sys::core`.

## Defects found only by running the full pipeline

Each of these was found in a later run, fixed at the cause, and re-verified.

| Run | Job | Observed failure | Root cause | Fix |
| --- | --- | --- | --- | --- |
| 47313806590 | `rust` | `error[E0433]: could not find system_monitor in modules` | the merge dropped `pub mod system_monitor;` | module declaration restored |
| 47315399792 | `rust-test (windows-latest)` | `GlobHit doesn't implement Debug` in `assert!` messages | test formatting | assertions use `{:?}`-free messages |
| 47315399792 | `rust` | `clippy: consider using sort_unstable_by_key` at `system_monitor.rs:432` | clippy is `-D warnings` | `sort_unstable_by_key(|d| Reverse(d.total))` |
| 47317165834 | `rust-test (windows-latest)` | `assertion failed: processes.iter().all(|process| process.pid > 0)` | Windows PID 0 is the system idle process and is legitimately returned | expectation accepts PID 0 on Windows |
| 47323466241 | `rust` | `error[E0425]: cannot find function is_safe_distro_name` (7 sites) | WSL helpers are `cfg(windows)` but their tests were not | tests gated `#[cfg(windows)]` |
| 47326195665 | `smoke (ubuntu-22.04)` | `expected marker not found: pty opened`, empty app log | WebKitGTK web process cannot start on the runner: no session bus, and the web-process sandbox needs user namespaces | smoke step runs under `dbus-run-session`, with the documented WebKit headless and sandbox switches |

The `rust-test` matrix job previously ran `cargo check` and `cargo nextest`
only on non-Windows runners, which is why the Windows-only `workspace.rs`
guard tests never executed. The job now runs on all three platforms, and the
12 WSL path tests stay Windows-gated because the code they cover does not exist
elsewhere.

## Final run 47327513685 (`92a392a`, success)

https://github.com/Kishir298/tarex-ui/actions/runs/47327513685

| Job | Conclusion | What it proves |
| --- | --- | --- |
| `cargo fmt` | success | `cargo fmt --all --check` clean on ubuntu-latest |
| `frontend` | success | type check, biome lint, production build, bundle budget |
| `rust` | success | `cargo check --all-targets`, `cargo clippy --all-targets -- -D warnings`, `cargo nextest run`: 487 passed, 1 skipped, plus the fish integration test |
| `rust-test (windows-latest)` | success | same crate compiles and 461 tests pass on Windows |
| `rust-test (macos-latest)` | success | same crate compiles and 478 tests pass on macOS |
| `terminal-test (windows-latest)` | success | 73 terminal test files pass, 1 skipped |
| `terminal-test (macos-latest)` | success | 74 terminal test files pass |
| `smoke (windows-latest)` | success | debug bundle launches, logs `pty opened id=1`, stays alive 30 s |
| `smoke (ubuntu-22.04)` | success | debug bundle launches under xvfb, logs `tarex ui started` and `pty opened id=1`, stays alive 30 s |
| `coverage` | success | `cargo llvm-cov` over the same suite, report uploaded |

Test counts from the job logs, verbatim:

```
rust            Summary [  11.956s] 487 tests run: 487 passed, 1 skipped
rust-test (windows-latest)  Summary [   8.368s] 461 tests run: 461 passed, 0 skipped
rust-test (macos-latest)    Summary [   2.685s] 478 tests run: 478 passed, 1 skipped
frontend        Test Files  195 passed (195)
```

Smoke markers, verbatim from the two smoke job logs:

```
[INFO] tarex ui started
[INFO] pty opened id=1 cols=80 rows=24
smoke: process still alive after 30000ms with no panic
```

## Release run 47329372280 and `build-9-1`

https://github.com/Kishir298/tarex-ui/actions/runs/47329372280
https://github.com/Kishir298/tarex-ui/releases/tag/build-9-1

The run built all four targets and published a non-draft, non-prerelease
release at `build-9-1` from commit `92a392a`:

| Job | Conclusion |
| --- | --- |
| `verify` | success |
| `Build macOS Apple Silicon` | success |
| `Build macOS Intel` | success |
| `Build Windows x64` | success |
| `Build Linux x64` | success |
| `Publish all platforms` | success, including manifest assembly, asset verification and publish |

The published assets are `latest.json`, `SHA256SUMS`, DMG and app archives for
both macOS architectures, an EXE and MSI for Windows, AppImage/DEB/RPM for
Linux, per-platform updater manifests, and `.sig` files for the updater
archives and Windows installers. Sizes and asset states were read from the
GitHub Releases API; every asset is `uploaded`.

Signing status, read from the job steps and the release body:

- Windows Authenticode: steps `Stage unsigned Windows installers`, `Upload
  unsigned Windows installers to SignPath`, `Sign Windows installers with
  SignPath Foundation`, `Install signed Windows installers into the bundle` and
  `Verify Windows Authenticode signatures` were all **skipped**. The SignPath
  project variables and token are not configured for this repository.
- macOS: the release body states the app bundles use ad-hoc signing and are
  **not notarized**.
- Updater packages are signed with the Tarex minisign key.

So the release is real and installable, but it is not Windows-signed or
macOS-notarized. It must not be described as fully production-signed.

## What is not covered

- The smoke test is an advisory launch check, not a UI test: it proves the
  process starts, the Tauri setup closure runs and a PTY is spawned from the
  rendered webview. It does not exercise menus, dialogs or the editor.
- macOS smoke launch is not part of the matrix. The macOS jobs compile the
  crate and run the whole Rust suite, but no macOS bundle is launched in CI.
- The coverage job reports a number; this audit does not claim a coverage
  threshold because the workflow enforces none.
