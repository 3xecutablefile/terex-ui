# Build evidence

## Local (Windows 11 x64, this workstation)

| Target | Command | Result |
| --- | --- | --- |
| Frontend | `pnpm build` | Passed |
| Frontend bundle budget | `pnpm size` | Passed, every budget met |
| Frontend types | `pnpm check-types` | Passed |
| Frontend lint | `pnpm lint` | Exit 0, 88 pre-existing warnings |
| Rust format | `cargo fmt --all --check` | Passed |
| Rust compile | `cargo check --locked` | Blocked by machine policy, see below |
| Rust tests | `cargo nextest run --locked` | Not run, same block |
| Rust lint | `cargo clippy --all-targets -- -D warnings` | Not run, same block |
| Tauri bundle / installer | `pnpm tauri build` | Not run, same block |
| Application launch | none | Not run |

Block:

```
error: failed to run custom build command for `serde v1.0.229`
  could not execute process `...\target\debug\build\serde\...\build_script_build` (never executed)
  Caused by: An Application Control policy has blocked this file. (os error 4551)
```

Reproduced with `CARGO_TARGET_DIR` set to a temporary directory outside the
repository, so the policy applies to the whole machine and not to this project.
Installing the rustfmt component succeeded, so the toolchain itself is intact;
only unsigned build-script executables are refused.

## Cross-platform

CI run 47630387876 on `a4564c9` succeeded, as did the earlier run 47327513685
on `92a392a`; release run 47329372280 built and published every target from
`92a392a`.

| Platform | Compile | Tests | Package | Runtime | Evidence source |
| --- | --- | --- | --- | --- | --- |
| Windows x64 | `cargo check` + clippy pass | 461 Rust tests pass, 73 terminal test files pass | NSIS EXE and MSI built (unsigned) | Debug bundle launched, `pty opened id=1`, alive 30 s | CI jobs `rust-test`, `terminal-test`, `smoke`; release job `Build Windows x64` |
| macOS Intel | `cargo check` pass | 478 Rust tests pass, 74 terminal test files pass | DMG and app archive built (ad-hoc signed, not notarized) | Not launched in CI | CI jobs `rust-test`, `terminal-test`; release job `Build macOS Intel` |
| macOS Apple Silicon | `cargo check` pass | Rust suite runs on `macos-latest` | DMG and app archive built (ad-hoc signed, not notarized) | Not launched in CI | CI job `rust-test`; release job `Build macOS Apple Silicon` |
| Linux x64 | `cargo check` + clippy pass | 487 Rust tests pass, fish integration pass | AppImage, DEB, RPM built | Debug bundle launched under xvfb, `tarex ui started` and `pty opened id=1`, alive 30 s | CI jobs `rust`, `smoke`; release job `Build Linux x64` |

Local frontend verification on the final commit (`a4564c9`): type check, lint
(88 pre-existing warnings), 1414 tests, production build and bundle budget all
pass. Rust still cannot compile on this workstation (see the block above).

Remote verification, once CI runs on the pushed branch:

- `rustfmt`: `cargo fmt --all --check` on ubuntu-latest.
- `rust`: `cargo check --all-targets --locked`, `cargo clippy --all-targets --locked -- -D warnings`,
  `cargo nextest run --locked --no-fail-fast`, fish integration on ubuntu-22.04.
- `rust-test`: `cargo check` and `cargo nextest` on windows-latest and macos-latest.
- `smoke`: debug bundle build plus launch on ubuntu-22.04 (xvfb) and
  windows-latest. Advisory, because a GUI launch can fail for runner reasons.
- `release.yml` (manual, `dry_run` default true): the four installer targets.

A green workflow file is not proof on its own. Only step conclusions reported by
GitHub are treated as evidence, and anything not run is reported as not run.
