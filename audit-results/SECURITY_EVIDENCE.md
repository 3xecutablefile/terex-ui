# Security evidence

Every finding below is implemented in code, and each names the test that locks
the behaviour. Rust tests could not be executed in this session (see
`TEST_EVIDENCE.md`); their results come from the CI `rust` and `rust-test` jobs.
Frontend tests did run locally.

| Finding | Control | Test |
| --- | --- | --- |
| Unrestricted filesystem reads and writes | `ensure_authorized_path` / `ensure_writable_path` in `workspace.rs`, called by every `fs_*` command | `workspace.rs` module tests (authorized root, outside root, symlink escape, create/rename/delete incl. a symlinked destination), `tests/fs_search.rs` |
| Home automatically authorized | `bootstrap_registry` grants only the launch directory | `workspace.rs` bootstrap tests |
| Renderer can authorize arbitrary paths | File open/save through native dialogs; `workspace_authorize` restricted to existing directories and non-protected paths | `workspace_authorize_only_grants_plain_directories`, dialog tests |
| Arbitrary LSP process execution | `lsp/policy.rs` preset allowlist, bounded args, env allowlist, Rust-registered custom servers | `policy.rs`: `every_shipped_preset_is_accepted`, `preset_pairs_are_matched_exactly`, `command_shape_rejects_scripts_and_control_bytes`, `argument_bounds_are_enforced`, `only_preset_environment_keys_are_allowed`, `request_validation_covers_all_three_inputs` |
| Arbitrary copy source/destination | Source authorized, destination must be a Rust-minted writable grant | `fs/file.rs` and `dialog.rs` tests |
| Unscoped secret access | Service fixed, account allowlist, compat-id validation | `secrets.rs`: `rejects_other_services`, `rejects_accounts_outside_the_allowlist`, `rejects_accounts_that_could_inject_the_key_separator`, `rejects_overlong_compat_ids` |
| Plan mode enforced only by prompt | `ai_session.rs` session token plus native plan-mode refusal | `ai_session.rs` tests, `src/modules/ai/tools/fs.test.ts` |
| Broad opener capability | `opener:allow-open-path` removed; `open_path` refuses executables | `dialog.rs`: `executable_payloads_are_detected_by_extension`, `ordinary_documents_are_openable`, `extensionless_executables_are_refused_but_regular_files_are_not` |
| Broad asset protocol scope | Scope `$RESOURCE/**` plus per-authorization grants | registry replay tests |
| CSP too broad | `connect-src` limited to the two provider endpoints plus localhost and IPC | reviewed in `tauri.conf.json`; no automated test (configuration) |
| SSRF edge cases | `net.rs` classification, DNS pinning, manual redirects | `metadata_ips_classified_as_blocked`, `loopback_classified_as_loopback`, `validate_url_blocks_userinfo_and_metadata_hostnames`, plus mapped-IPv6 and redirect tests |
| Legacy import risks | Import allowlist, symlink rejection, JSON validation, command quarantine | `shared_storage.rs` tests incl. `skips_symlinked_and_malformed_files`; `src/modules/settings/importedCommands.test.ts` |
| Verbose diagnostics | Local-only release logs, debug-level spawn records | `lib.rs` log target tests |
| Sensitive files exposed through search results | `readable_violation` applied in `fs_grep`, `fs_glob`, `fs_search`, `fs_list_files` | `tests/fs_sensitive_paths.rs`: four tests |

## Secret handling

- Keys live in the OS keychain (macOS Keychain, Windows Credential Manager) or
  the Linux fallback file written with mode 0600 through an atomic temp file
  rename. Tests: `write_uses_mode_0600`, `write_overwrites_existing_atomically`,
  `write_does_not_leave_tmp_file_on_success`, `read_store_at_garbage_file_errors`.
- No command logs a secret value. Release builds write only to the app log
  directory.
- The legacy `terax-ai` keychain values are copied only after an explicit user
  prompt.

## IPC and process control

- Every Tauri command takes typed arguments (serde); malformed payloads fail
  before reaching the body.
- Process actions refuse PID <= 1, self, ancestors, critical system processes
  and PID-reuse mismatches, each with a named reason. Tests:
  `protected_pids_are_rejected`, `protection_reasons_name_the_rule`,
  `ancestor_walk_follows_parents_with_a_depth_cap`,
  `live_tarex_parent_is_protected`.
- Terminate is a graceful request; force kill stays a separate destructive
  action.

## Not covered

- No test drives the webview against these commands, so the tests prove the
  Rust functions, not the full IPC round trip.
- The CSP and capability files are configuration; they are reviewed by reading,
  not by a test.
- A compromised renderer can still drive the PTY. The controls above stop
  prompt-injected tools and remote content from escalating; they are not a
  boundary against a hostile webview. This is documented in
  `TAREX_SECURITY_AUDIT.md` under Residual risks.
