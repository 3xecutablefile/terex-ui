# Test evidence

Machine: Windows 11 x64, Git Bash, Node 24.22.1, pnpm 11.9.0 (via corepack),
Rust 1.100.1.

All commands ran in the repository root unless noted.

## Baseline before any change (commit `7df3e0a`)

| Command | Exit | Output |
| --- | --- | --- |
| `pnpm check-types` | 0 | clean |
| `pnpm test` | 0 | 192 files passed, 1 skipped; 1382 tests passed, 1 skipped |
| `cargo check --manifest-path src-tauri/Cargo.toml --locked` | 1 | every build script blocked: `An Application Control policy has blocked this file. (os error 4551)` |

## After the merge (commit `75a1d63`)

| Command | Exit | Output |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | lockfile valid; zod 4.6.5 to 4.6.7 |
| `pnpm check-types` | 0 | clean |
| `pnpm lint` | 0 | 88 warnings, 1 info (identical to the pre-change count, none added) |
| `pnpm test` | 0 | 194 files passed, 1 skipped; 1404 tests passed, 1 skipped |
| `pnpm build` | 0 | production build succeeded |
| `pnpm size` | 0 | every budget met (terminal WASM 414.83 kB of 450 kB, total JS under 1560 kB) |
| `cargo fmt --manifest-path src-tauri/Cargo.toml --all --check` | 0 | clean (the rustfmt component had to be added to the local toolchain) |

## After the two security commits and the documentation updates

`11c7701` and `558c38b` touch only Rust files, so the frontend results above
still describe the same frontend tree. `cargo fmt --all --check` was re-run
after each Rust edit and stayed at exit 0.

| Command | Exit | Output |
| --- | --- | --- |
| `cargo fmt --manifest-path src-tauri/Cargo.toml --all --check` | 0 | clean |
| `pnpm test` | 0 | 194 files passed, 1 skipped; 1404 tests passed, 1 skipped |
| `pnpm check-types` | 0 | clean |
| `pnpm lint` | 0 | 88 warnings, 1 info |

## What could not run, and why

`cargo check`, `cargo clippy` and `cargo nextest` cannot run on this machine.
The Windows Application Control policy blocks execution of every Rust build
script, so compilation stops in the dependency graph before reaching this
crate:

```
error: failed to run custom build command for `serde v1.0.229`
  could not execute process `...\target\debug\build\serde\...\build_script_build` (never executed)
  Caused by: An Application Control policy has blocked this file. (os error 4551)
```

The same failure occurs with `CARGO_TARGET_DIR` pointed at a temporary
directory outside the project, so it is a machine policy and not a repository
problem. Rust verification therefore comes from the CI jobs (`rustfmt`, `rust`,
`rust-test`) on the pushed branch. Results are in `CI_EVIDENCE.md`; anything
not observed there is reported as not verified.

## Manual application testing

None was performed. The application was not launched, so startup, workspace
opening, editor, terminal, Git, LSP, permission prompts, Task Manager, process
manager, shortcuts, clipboard and settings persistence are **not** reported as
tested. Automated tests are not a substitute for this.
