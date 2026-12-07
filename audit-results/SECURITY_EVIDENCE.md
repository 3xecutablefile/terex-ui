# Security evidence

Independent review of the implementation on `tarex-ui/audit-2026-12`, not a
restatement of `TAREX_SECURITY_AUDIT.md`. Each row says what the code does,
what the test actually proves, and what remains exposed.

Rust tests could not run on this workstation (Application Control blocks build
scripts). Results below come from the CI `rust` and `rust-test` jobs; the run
id for each claim is in `CI_EVIDENCE.md`.

## Filesystem and workspace

| Control | Implementation | What the test proves | Residual |
| --- | --- | --- | --- |
| Path authorization | `workspace::ensure_authorized_path` canonicalizes through `reconstruct` (nearest existing ancestor for targets that do not exist yet), applies `protect::readable_violation`, then requires `Path::starts_with` on an authorized root | Tests cover inside/outside, not-yet-created targets, nested roots, prefix-sibling roots, symlink escape (unix only) | Point-in-time check; a symlink swapped between check and use is not closed (TOCTOU). Exploit needs local write access to the workspace. |
| Write tier | `ensure_writable_path` adds `WRITE_DENY_PREFIXES` and Rust-owned basenames (`secrets.json`, `lsp-allowed-servers.json`) | `write_tier_refuses_system_dirs_even_when_authorized`, `authorized_root_still_refuses_protected_paths` | Same TOCTOU note. |
| Sensitive paths | `protect.rs` normalizes separators, drive letters, verbatim prefixes, NTFS streams, trailing dots and case before matching basename regexes and directory lists | 10 unit tests: protected dirs, secret basenames, near-miss allowances, Windows forms, control bytes | A deny-list, so a novel secret filename can slip through. It is one layer, not the boundary. |
| Search surfaces | `fs_grep`, `fs_glob`, `fs_search`, `fs_list_files` skip any candidate failing `readable_violation` | `tests/fs_sensitive_paths.rs` (4 tests) assert a workspace `secrets.json`, `*.pem`, `id_rsa`, `credentials` and `.env` never appear in results | The agent-facing `list_directory` tool now drops names matching `isSensitiveName`; the raw `fs_read_dir` behind the explorer still returns them, by design. |
| Native dialogs | `dialog_open_files` / `dialog_save_as` run in Rust and mint session grants | `grant_picked` tests: open grants reads only, save grants writes, grants do not leak to siblings | Grants are additive for the session; restart clears them. |
| Renderer workspace grant | `workspace_authorize` now requires an existing directory and refuses protected locations | `workspace_authorize_only_grants_plain_directories` | A compromised renderer can still grant any ordinary directory. See the threat-model note at the end. |
| `open_path` | Refuses `.app`, `.appex`, extensionless binaries and executable-bit payloads | `executable_payloads_are_detected_by_extension`, `extensionless_executables_are_refused_but_regular_files_are_not` | Heuristic, not a sandbox. |

## AI agent, plan mode and shell

- `ai_session.rs` issues a per-process token and refuses `ai_write_file`,
  `ai_create_file` and `ai_create_dir` without it, and refuses all three while
  plan mode is on (`ensure_writable`). Tests cover the refusal text and the
  token mismatch.
- The token is deliberately not a secret from the renderer: `ai_session_create`
  returns it. It proves the write came through the agent surface, so a tool that
  forgets its own plan-mode check still cannot mutate. It does not stop a
  compromised webview, which could call the token command first.
- **Shell execution is gated by plan mode at the native boundary.**
  `bash_run` and `bash_background` now call `ai_shell_session_open`,
  `ai_shell_session_run` and `ai_shell_bg_spawn`, which run the same
  `ensure_agent_action` check as the write commands: a live session token is
  required and every one of them is refused while plan mode is on. The
  user-facing `shell_*` commands stay available to the UI, so this does not
  block the app's own process management. Read-only investigation in plan mode
  goes through `read_file` / `grep` / `glob` / `list_directory`. Tests:
  `agent_actions_require_the_session_token` and
  `plan_mode_refuses_writes_but_still_requires_a_live_token` in
  `ai_session.rs`; the `surfaces the native plan-mode refusal` case in
  `shell.test.ts`.
- Read-before-edit is enforced in the `edit` / `multi_edit` tools
  (`tools.edit.test.ts`).

## Network

`net.rs` resolves once, classifies every address, pins reqwest to the resolved
IPs, and follows redirects manually with a per-hop re-check of scheme, userinfo
and metadata hostnames. Tests: `metadata_ips_classified_as_blocked`,
`loopback_classified_as_loopback`, `validate_url_blocks_userinfo_and_metadata_hostnames`,
plus mapped-IPv6 and redirect cases.

Residual: `allow_private_network` lets the agent reach loopback and RFC1918 for
local LLM endpoints. Metadata and link-local stay blocked regardless. This is
the same capability the PTY already gives the renderer.

## LSP

`lsp/policy.rs` accepts 18 shipped presets with bounded argument templates,
rejects shell metacharacters, control bytes, `-e` interpreter forms, overlong
argument lists and environment keys outside the allowlist. Custom servers must
be registered in Rust (`lsp-allowed-servers.json`, which `protect.rs` refuses to
let the renderer write) and require a native confirmation. Tests:
`every_shipped_preset_is_accepted`, `preset_pairs_are_matched_exactly`,
`command_shape_rejects_scripts_and_control_bytes`, `argument_bounds_are_enforced`,
`only_preset_environment_keys_are_allowed`,
`request_validation_covers_all_three_inputs`.

Residual: a preset binary resolved through `PATH` can be shadowed by an
executable earlier in `PATH`. That is inherent to spawning a language server and
requires the attacker to control the PATH the app resolves.

## Secrets

`secrets.rs` fixes the service to `tarex-ai`, allows the provider accounts plus
`compat-<id>-api-key` with an id length cap and separator rejection, and keeps
legacy `terax-ai` values behind an explicit import command
(`legacy_import_credentials`) surfaced by `LegacyImportPrompt`. Tests:
`rejects_other_services`, `rejects_accounts_outside_the_allowlist`,
`rejects_accounts_that_could_inject_the_key_separator`,
`rejects_overlong_compat_ids`, and the Linux store tests
(`write_uses_mode_0600`, `write_overwrites_existing_atomically`,
`write_does_not_leave_tmp_file_on_success`, `read_store_at_garbage_file_errors`).

Residual: the Linux fallback is a file protected by permissions only, which is
what the design documents; an attacker who can read the user's files reads the
keys.

## Legacy import

`shared_storage.rs` allowlists filenames, rejects symlinks and malformed JSON,
skips `secrets.json`, `suspended-processes.json` and window state, and quarantines
`terminalShell`, `editorCustomFormatCommand`, `agentLaunchCommands` and
`lspCustomServers` for explicit review. Tests: `skips_symlinked_and_malformed_files`
and the imported-commands unit tests.

## Process control

`process_control.rs` refuses PID <= 1, self, ancestors, critical system
processes and PID-reuse mismatches with a named reason, and separates graceful
terminate from destructive force kill. Tests: `protected_pids_are_rejected`,
`protection_reasons_name_the_rule`, `ancestor_walk_follows_parents_with_a_depth_cap`,
`live_tarex_parent_is_protected`.

## Tauri and renderer surface

- `capabilities/default.json` no longer grants `opener:allow-open-path`.
- CSP: `connect-src` is the two provider endpoints plus localhost and IPC;
  `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`.
- Asset protocol scope is `$RESOURCE/**`; every authorization is mirrored into
  it by the registry hook.
- `frame-src` still allows `http:` and `https:`. This is required: the preview
  pane is an iframe with a user-editable address bar
  (`PreviewAddressBar.tsx`) for dev servers and remote pages. A frame is
  cross-origin isolated, gives the app no script or DOM access, and cannot read
  the parent. The exposure is that the app can display a hostile page inside the
  window (phishing) and that a remote page is fetched from this machine. It is
  not script execution in the app origin. Narrowing it to localhost would remove
  a shipped feature, so it is documented rather than changed.
- The CSP and capability files are covered by
  `src/lib/tauriSecurityConfig.test.ts` (6 tests): object/base/form directives,
  no wildcard or bare scheme in `connect-src`, the documented `frame-src`
  preview sources, the `$RESOURCE/**` asset scope, and the absence of
  `opener:allow-open-path` and `shell:*` permissions.

## Rust unsafe and command arguments

No `unsafe` was added by this work. The existing blocks are platform FFI:
Windows handle/message calls, macOS CoreFoundation callbacks, `libc::kill` and
`renameatx_np`/`MoveFileExW` for atomic writes. The inputs that reach them are
typed and checked before the call (for example WSL distro names are validated
before any spawn, and LSP commands go through `lsp/policy.rs`). `cargo clippy
--all-targets -- -D warnings` is clean on all three platforms in CI. This is a
review of the touched paths, not a formal proof over every FFI call.

## Known residual risks, with exposure

1. **A compromised renderer is trusted.** It can call `workspace_authorize` for
   an ordinary directory and can drive the PTY, which already means arbitrary
   file and process access as the user. The workspace registry, session token
   and plan-mode gate exist to stop prompt-injected model output and remote
   content from escalating; they are not a boundary against a hostile webview.
   No further restriction fixes this without removing the terminal product.
2. **Plan mode blocks agent shells entirely.** Even read-only commands are
   refused there, because a shell can mutate as easily as a write tool. Read
   tools remain available. This is a deliberate usability trade, verified in
   `shell.test.ts` and the `ai_session.rs` unit tests.
3. **Sensitive filenames appear in the file explorer.** `fs_read_dir` returns
   names only and contents stay refused, so the explorer shows that `.env`
   exists, which is required for a usable file manager. The model never sees
   those names: the `list_directory` tool filters them with
   `isSensitiveName`, tested in `src/modules/ai/tools/fs.test.ts`, and every
   other agent surface (`read_file`, `grep`, `glob`, `search`, `list_files`)
   refuses the path natively. Filenames in the user's own UI were judged
   non-secret; contents are the boundary.
4. **Directory grants are session-additive.**
5. **TOCTOU on the path check** for a symlink swapped after validation.
6. **No end-to-end webview-to-native IPC test.** The Rust tests call the
   command bodies directly, so they prove the guards, not the serialized IPC
   round trip. Building a real webview harness is out of scope here; the
   commands take typed arguments, so malformed payloads fail in serde.

## Release artifact integrity (2026-12-07)

Release `build-12-1` (0.1.12) was verified from the published assets, not from
the workflow's own success message.

| Claim | Evidence | Result |
| --- | --- | --- |
| Every download matches the published checksums | `shasum -a 256 -c SHA256SUMS` over all 19 listed files | 19/19 `OK` |
| Updater packages are signed by the key the app trusts | Ed25519 over Blake2b-512 of each package, verified against `plugins.updater.pubkey`; key id `84e8b9b75e6be1ab` matched | 5/5 verified (both `.app.tar.gz`, `.AppImage`, `.exe`, `.msi`) |
| Signatures cannot be replayed across versions | Trusted comment contains `version:0.1.12` and the exact file name; global trusted-comment signature verified | PASS |
| The updater endpoint serves this release | `releases/latest/download/latest.json` returned 200 and is byte-identical (SHA-256 `af7b9741…`) to the released `latest.json` | PASS |
| Manifest covers every updater platform | `latest.json` has `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`, `windows-x86_64-nsis`, `windows-x86_64-msi`, `linux-x86_64`, all on tag `build-12-1` | PASS |
| Windows installers are Authenticode-signed | PE certificate table on the EXE; `MsiDigitalSignature*` streams on the MSI | **No** — both unsigned |
| macOS bundle is Developer ID signed and notarized | `codesign -dvv` reports `Signature=adhoc`, no `TeamIdentifier`; `spctl -a -t exec` rejects | **No** — ad-hoc, unnotarized |

Residual risks that this release does not close:

- **Windows installers are unsigned.** SmartScreen can warn, and an attacker who
  can replace the download can also produce an unsigned installer. The updater
  signature still protects in-app updates, because those downloads are verified
  before install.
- **macOS is ad-hoc signed and not notarized.** Gatekeeper blocks the first
  launch until the user allows it, so the "download and double-click" path does
  not work without a manual override.
- **DEB and RPM are unsigned packages** with no updater path; integrity for
  those files rests on TLS plus the published `SHA256SUMS`.
- **Signing-key custody is procedural.** `TAURI_SIGNING_PRIVATE_KEY` and its
  password live in repository secrets and on the maintainer machine. A leaked
  key would allow a malicious update that the client would accept, so rotation
  must replace the `plugins.updater.pubkey` in the same change.
- **Releases are still manual.** Nothing prevents dispatching `release.yml` from
  a commit that did not pass CI, so the reviewer must confirm the CI run before
  dispatch; this task did that for `60f0a53`.
