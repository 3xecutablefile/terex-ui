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

| Platform | Compile | Tests | Package | Runtime | Evidence source |
| --- | --- | --- | --- | --- | --- |
| Windows x64 | Not verified locally | Frontend passed (1404), Rust not run | Not built | Not run | CI pending |
| macOS Intel | Not run | Not run | Not built | Not run | CI pending |
| macOS Apple Silicon | Not run | Not run | Not built | Not run | CI pending |
| Linux x64 | Not run | Not run | Not built | Not run | CI pending |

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
