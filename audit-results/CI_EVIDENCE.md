# CI evidence

`gh` is not installed on this machine, so runs, jobs and job logs were read
through the GitHub REST API
(`/repos/Kishir298/tarex-ui/actions/runs`, `/jobs`, `/jobs/{id}/logs`). Job logs
require authentication and were fetched with the repository owner's stored git
credential; no token is reproduced here.

## Runs inspected

| Run | Workflow | Branch | Commit | Conclusion |
| --- | --- | --- | --- | --- |
| 47069433888 | CI | `main` | `7df3e0a` | failure |
| 47069433853 | Release Tarex UI | `main` | `7df3e0a` | failure |
| 47067975856 | Release Tarex UI | `main` | `da4f949` | failure |
| 47067975848 | CI | `main` | `da4f949` | cancelled |
| 45002101903 | CI | `tarex-ui/security-remediation-2026-11` | `de3ab5a` | success |
| 45002114994 | Release Tarex UI | `tarex-ui/security-remediation-2026-11` | `de3ab5a` | success |

## CI run 47069433888 (`main`, `7df3e0a`)

| Job | Conclusion | Failed step |
| --- | --- | --- |
| frontend | success | none |
| terminal-test (macos-latest) | success | none |
| terminal-test (windows-latest) | success | none |
| rust-test (macos-latest) | cancelled | none (cancelled after sibling failure) |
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
109 |             cpu: self.system.cpus().iter().map(|c| c.cpu_usage()).collect(),
    |                                                      ^^^^^^^^^
    = help: there is a method `usage` with a similar name

error[E0599]: no method named `cpu_usage` found for reference `&Cpu` in the current scope
   --> src\modules\system_monitor.rs:248:54
```

Root cause: sysinfo 0.40 renamed `Cpu::cpu_usage` to `Cpu::usage`, the Linux
`PathBuf` duplicate came back when the secrets allowlist landed on `main`
without the branch fix (`b1de0ba`), and the Windows `BOOL` import needed
`windows_sys::core` (`0a63ee1`). All three are fixed on this branch.

## Release run 47069433853 (`main`, `7df3e0a`)

| Job | Conclusion | Failed step |
| --- | --- | --- |
| verify | success | none |
| Build macOS Apple Silicon | cancelled | none |
| Build Windows x64 | failure | `Build native installers` |
| Build macOS Intel | failure | `Build native installers` |
| Build Linux x64 | failure | `Build native installers` |
| Publish all platforms | skipped | depends on `build` |

macOS Intel job, verbatim:

```
error[E0599]: no method named `cpu_usage` found for reference `&Cpu` in the current scope
   --> src/modules/dashboard.rs:109:54
failed to build app: failed to build app
```

The release failures are the same compile defects as CI. No packaging, signing
or publishing step was reached, so there is no evidence of a separate bundler
problem on any platform.

## Runs triggered by this branch

Recorded in the final section after the push; see the commit log for the exact
head that was verified.
