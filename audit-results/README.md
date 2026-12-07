# Audit results

Review materials for the 2026-12-04 audit of `Kishir298/tarex-ui`.

Start with `REPORT.md`. Every other file is supporting evidence for it.

| File | Contents |
| --- | --- |
| `REPORT.md` | Main report: audit, CI repairs, release repairs, security work, unfinished work, cross-platform table, remaining issues, changed files, GitHub status |
| `CHANGED_FILES.md` | Every changed file with the reason it changed |
| `TEST_EVIDENCE.md` | Commands run, exit codes, pass/fail counts |
| `SECURITY_EVIDENCE.md` | Each security finding, the control that closes it, and the test that proves it |
| `CI_EVIDENCE.md` | GitHub Actions runs and jobs inspected, with root causes |
| `BUILD_EVIDENCE.md` | Per-platform compile, test, package and runtime results |
| Full patch (not stored) | Reproduce with `git diff 7df3e0a..60f0a53`; the patch file was never committed to this directory |

These files are outside every build input: `tsconfig.json` includes only `src`,
Biome lints `./src`, knip's project is `src/**/*.{ts,tsx}`, the size budget reads
`dist/`, and the Tauri bundle ships only `licenses/` as a resource. Nothing in
this directory is compiled or packaged.
