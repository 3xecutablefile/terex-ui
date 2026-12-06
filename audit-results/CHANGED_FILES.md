# Changed files

Base: `7df3e0a` (`main` at audit start). Everything below is on
`tarex-ui/audit-2026-12`.

## CI and release

| File | Change | Why |
| --- | --- | --- |
| `.github/workflows/ci.yml` | Modified | Adds a rustfmt gate, cross-platform Rust jobs (Linux clippy plus nextest, Windows/macOS check plus nextest), terminal tests on Windows/macOS, an advisory launch smoke test, a coverage job, workflow permissions, timeouts, manual dispatch and `--no-fail-fast` nextest |
| `.github/workflows/release.yml` | Modified | Adds a `dry_run` dispatch input that defaults to true; keeps the SignPath Authenticode steps from `main`; publish still requires every build |
| `scripts/smoke-launch.mjs` | Added, then extended | Launches the debug bundle, waits for the `pty opened` marker, and dumps the app log file when the marker never arrives |
| `.gitignore` | Modified | Ignores `release-assets/` (assembled download directory) and `src-tauri/lcov.info` (coverage output) |
| `docs/audits/BASELINE.md` | Added | Baseline check results for the remediation branch |
| `docs/audits/CI_FAILURE_AUDIT.md` | Added | The earlier CI failure audit that drove the repairs |

## Filesystem and workspace security

| File | Change | Why |
| --- | --- | --- |
| `src-tauri/src/modules/fs/protect.rs` | Added | Native sensitive-path deny-list (read and write tiers), path normalization for Windows forms, 10 tests |
| `src-tauri/src/modules/fs/file.rs` | Modified | Every read/write/stat/canonicalize path goes through `ensure_authorized_path` / `ensure_writable_path` |
| `src-tauri/src/modules/fs/mutate.rs` | Modified | Create, rename, move and delete are authorized and stay inside the workspace |
| `src-tauri/src/modules/fs/tree.rs` | Modified | Directory reads are authorized |
| `src-tauri/src/modules/fs/search.rs` | Modified | Authorizes the root and now filters sensitive files from fuzzy search and file listing |
| `src-tauri/src/modules/fs/grep.rs` | Modified | Authorizes the root and now filters sensitive files from grep and glob results |
| `src-tauri/src/modules/fs/watch.rs` | Modified | Watch paths are authorized |
| `src-tauri/src/modules/workspace.rs` | Modified | Authorization registry with canonical cache, picked-path grants, symlink-safe reconstruction, launch-dir-only bootstrap, and a narrowed renderer grant (directory-only, protected paths refused) |
| `src-tauri/src/modules/dialog.rs` | Added | Native open/save dialogs mint grants in Rust; `open_path` refuses executable payloads |
| `src-tauri/src/modules/mod.rs` | Modified | Registers the new modules |
| `src-tauri/src/lib.rs` | Modified | Registers the new commands, log scoping, asset-grant hook |
| `src-tauri/capabilities/default.json` | Modified | Drops `opener:allow-open-path` |
| `src-tauri/tauri.conf.json` | Modified | Narrow CSP, asset scope `$RESOURCE/**`, new updater public key |

## Secrets, plan mode, LSP, network

| File | Change | Why |
| --- | --- | --- |
| `src-tauri/src/modules/secrets.rs` | Modified | Service fixed to `tarex-ai`, account allowlist, legacy import command, Linux file fallback with 0600 and atomic write; duplicate import removed |
| `src-tauri/src/modules/ai_session.rs` | Added | Agent session token plus native plan-mode gate for agent writes |
| `src-tauri/src/modules/lsp/policy.rs` | Added | Preset allowlist, argument/env validation, Rust-side custom-server registration with native confirmation |
| `src-tauri/src/modules/lsp/mod.rs`, `session.rs`, `framing.rs` | Modified | Spawns go through the policy; framing hardening and tests |
| `src-tauri/src/modules/net.rs` | Modified | IP classification (mapped IPv6, link-local, metadata, RFC1918, CGNAT), DNS pinning, manual redirect following with per-hop validation |
| `src-tauri/src/modules/shared_storage.rs` | Modified | Import allowlist, symlink rejection, JSON validation, command quarantine |
| `src-tauri/src/modules/process_control.rs` | Modified | Windows `BOOL` import fix plus protection reasons |
| `src-tauri/src/modules/system_monitor.rs` | Modified | sysinfo 0.40 `Cpu::usage`, GPU telemetry |
| `src-tauri/src/modules/dashboard.rs` | Modified | sysinfo 0.40 API (`usage`, `Result` accessors), lazy monitor preserved from `main` |
| `src-tauri/src/modules/keyboard.rs` | Modified | Shortcut handling moved/covered |
| `src-tauri/src/modules/agent.rs`, `control.rs`, `history/parse.rs`, `proc/rss.rs`, `shell/*`, `pty/*`, `vibrancy.rs`, `git/*` | Modified | Instrumentation tests, log scoping, and the repo-wide rustfmt baseline |

## Frontend

| File | Change | Why |
| --- | --- | --- |
| `src/app/App.tsx` | Modified | Wires the agent session token and plan-mode sync |
| `src/modules/ai/lib/agentSession.ts` | Added | Thin wrapper over the native session commands |
| `src/modules/ai/lib/native.ts` | Modified | New native calls (dialogs, session, authorized writes) |
| `src/modules/ai/store/planStore.ts` | Modified | Plan mode mirrors to Rust |
| `src/modules/ai/tools/fs.ts`, `edit.ts` | Modified | Writes go through the authorized agent commands; `list_directory` now drops credential-shaped names before they reach model context |
| `src/modules/ai/lib/security.ts` | Modified | Exports `isSensitiveName`, the basename matcher reused by the listing filter |
| `src/modules/ai/lib/security.test.ts` | Modified | Covers `isSensitiveName` for both matching and near-miss names |
| `src/modules/ai/tools/fs.test.ts` | Added, then extended | Tool-level authorization tests plus the filtered `list_directory` output |
| `src/modules/ai/tools/edit.test.ts` | Modified | Updated for the authorized write path |
| `src/modules/settings/importedCommands.ts`, `importedCommands.test.ts` | Added | Legacy command quarantine model and tests |
| `src/modules/settings/components/ImportedCommandsReview.tsx` | Added | Review UI for quarantined commands |
| `src/modules/command-palette/commands.ts`, `.test.ts` | Modified | Review command entry |
| `src/modules/editor/ImagePreview.tsx` | Modified | Loads through the scoped asset protocol |
| `src/modules/editor/lib/languageResolver.test.ts` | Modified | Forces the Svelte parse instead of reading a partial tree (flaky test) |

## Tests

| File | Change | Why |
| --- | --- | --- |
| `src-tauri/tests/fs_sensitive_paths.rs` | Added | Proves grep, glob, fuzzy search and file listing hide sensitive files |
| `src-tauri/tests/fs_search.rs` | Modified | Adjusts expectations for authorized search and adds coverage |
| `src-tauri/tests/git_operations.rs`, `shell_background.rs`, `common/mod.rs` | Modified | Authorization fixtures and API updates |

## CI repair and release polishing (second pass)

| File | Change | Why |
| --- | --- |
| `.github/workflows/ci.yml` | Modified again | `rust-test` now runs on Windows and macOS too; Rust 1.100 CLI flags dropped; Linux smoke runs under `dbus-run-session` with the documented WebKit headless and sandbox switches |
| `src-tauri/src/modules/workspace.rs` | Modified again | Guard tests run on every platform; the 12 WSL path tests and three distro-validator tests stay Windows-gated |
| `src-tauri/src/modules/system_monitor.rs` | Modified again | Disk ordering uses `sort_unstable_by_key`; the process test accepts Windows PID 0 |
| `src-tauri/tests/fs_search.rs` | Modified again | `.env` is excluded even with `show_hidden`, matching the deny-list |
| `src-tauri/tests/fs_sensitive_paths.rs` | Unchanged | Already covered the new filtering |
| `src-tauri/src/lib.rs` | Modified again | Logs `tarex ui started` in the setup closure so a headless launch failure is diagnosable; registers the three agent shell commands |
| `src-tauri/src/modules/ai_session.rs` | Modified again | `ensure_agent_action` gates shell execution too; adds `ai_shell_session_open`, `ai_shell_session_run` and `ai_shell_bg_spawn` |
| `src-tauri/src/modules/shell/mod.rs` | Modified | Extracts shared `open_session`, `run_in_session` and `spawn_background` so the gated commands reuse the implementation |
| `src/modules/ai/lib/native.ts` | Modified again | Adds the token-carrying `aiShell*` calls |
| `src/modules/ai/lib/sessionShells.ts` | Modified | Opens agent shells through the gated command |
| `src/modules/ai/tools/shell.ts`, `shell.test.ts` | Modified | Shell tools pass the session token and surface the native plan-mode refusal |
| `src-tauri/src/modules/ai_session.rs` | Modified again | `ShellRunRequest` groups the per-command fields so `ai_shell_session_run` passes clippy without a suppression |
| `src/lib/tauriSecurityConfig.test.ts` | Added | Pins the CSP directives, asset scope and capability allowlist |

## Dependencies

| File | Change | Why |
| --- | --- | --- |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` | Modified | zod 4.6.5 to 4.6.7 and `@ai-sdk/provider-utils` ^4.0.36 for advisories; supply-chain policy settings |
| `src-tauri/Cargo.lock`, `Cargo.toml` | Modified | sysinfo 0.40 with default features (GPU included) |

## Documentation and audit material

| File | Change | Why |
| --- | --- | --- |
| `TAREX.md` | Modified | Records the native security modules |
| `TAREX_PROGRESS.md` | Modified | Phase 4 remediation status, merge and re-audit entry, known issues |
| `TAREX_SECURITY_AUDIT.md` | Modified | Status per finding, corrected claim about `workspace_authorize`, search-result finding, re-verification table |
| `docs/architecture/security-model.md` | Modified | Native enforcement, search filtering, launch-dir-only bootstrap, narrowed grant |
| `docs/audits/UPSTREAM_SYNC_AUDIT.md` | Modified | Merge note and fork divergence |
| `README.md` | Modified | Manual-dispatch releases and security posture |
| `audit-results/*` | Added | This review material |
