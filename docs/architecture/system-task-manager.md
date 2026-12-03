# Task Manager and system telemetry

`TASKS` in the title bar opens a read-mostly Task Manager beside the workspace
(full-width on compact layouts). It is an alternative to the small Activity
toolbelt, not a tab kind: `App.tsx` owns `systemOpen`, `Desktop.tsx` renders the
panel through the same workspace flex row as Activity, and the two panels are
mutually exclusive.

## Layout

- `src/modules/system/SystemMonitor.tsx` - panel, per-subsystem views, process
  table, dialogs. Loaded lazily (`SystemMonitor-*.js` is a separate chunk).
- `src/modules/system/useSystemMonitor.ts` - polling hook. Gated on window
  visibility and released on unmount. It owns the 60-sample history used by the
  live graphs and the disk throughput tracker.
- `src/modules/system/model.ts` - wire types, formatting, sorting, filtering,
  argument parsing, reported-value aggregation, disk throughput derivation,
  interval selection.
- `src/styles/system-monitor.css` - panel styling. The panel clamps to
  360-640 px (60% below 1150 px); the process table keeps a 560 px minimum and
  scrolls horizontally instead of collapsing its columns on narrow layouts.
  Views use the shared `--background`, `--border`, `--muted`, `--ring`, and
  `--primary` tokens, so light and dark themes both apply.

## Views

One tab per subsystem, plus the process table:

| View | Content |
| --- | --- |
| Overview | Compact cards for CPU, memory, GPU, storage, network, thermal, and system facts, each with its live reading. |
| CPU | Total utilisation sparkline, peak and average thread load, per-thread meters with numeric percentages, model, cores/threads, clock speed, temperature with its sensor label, load average. |
| GPU | Average load sparkline plus one section per adapter: usage, dedicated memory used/total, vendor, model, PCI address. GPU clock, temperature, power draw, and shared memory stay Unavailable with a reason. |
| Memory | Utilisation sparkline and meter, total/used/available, utilisation percentage, swap meter with used/total. Module speed, type, and channel stay Unavailable. |
| Storage | Aggregate read/write throughput graphs, then per-device capacity, live throughput, cumulative counters, filesystem, kind, and removability. |
| Network | Aggregate download/upload graphs, then per-interface rates, cumulative totals, link speed, MAC address, and operational state. |
| Sensors | Every thermal component the OS labels, with max and critical thresholds, plus power, fan, and voltage rows that stay Unavailable. |
| Processes | Process table with filtering, sorting, row details, per-process CPU, memory and GPU usage, end task, force kill, and efficiency mode. |

A metric that an OS does not report renders "Unavailable" with the reason in
its tooltip; a genuine zero still renders as 0%.

## Native commands

| Command | Purpose |
| --- | --- |
| `system_monitor_summary` | CPU, memory, GPUs, disks, networks, thermal components, OS/uptime/load summary and capability flags. |
| `system_monitor_processes` | Full process list with PID, parent, name, exe, CPU, memory, status, owner, start time, run time. |
| `system_monitor_close` | Drops GPU and process handles when the panel closes. |
| `system_monitor_efficiency` | Lowers (or restores) one process's priority. Reuses `checked_process` protection. |
| `system_monitor_start_process` | Starts a program with `std::process::Command` - no shell. |

Process termination reuses `control_process` (`terminate` = graceful,
`kill` = destructive), including its protection rules: PID 0/1, Tarex itself,
Tarex ancestors, critical system processes, and PID-reuse start-time checks.

## No fabricated telemetry

Every metric that an OS may not report is either `Option<T>` on the wire or has a
capability flag with a human-readable reason:

- GPU identity/usage/memory come from sysinfo's `Gpus` (gpu feature, sysinfo
  0.40+). If GPU enumeration fails, `gpus` is empty and `capabilities.gpu` is
  `false` with `gpuReason`.
- Thermal components are listed exactly as the OS labels them. CPU temperature
  is the hottest component whose label matches a CPU hint; if none matches, the
  field is `null` and the UI shows Unavailable. The sensor label is shown.
- Windows load average is `null` with the platform reason.
- Disk usage uses `total - available`; zero-capacity disks are omitted.
- Network rates are `null` until a previous sample exists and at least 250 ms
  elapsed, so the UI never divides a counter by zero.
- Every percentage is clamped and checked for finiteness.

Per-process GPU usage comes from sysinfo's GPU engine counters, which only
Windows reports today; elsewhere the column shows `--` while a real zero still
renders as `0.0%`.

GPU clocks, fan speed, power draw, voltage, and RAM speed/type are intentionally
absent: sysinfo does not expose them cross-platform, and inventing them is not
allowed. The Sensors view states that rather than showing placeholders.

## Throughput derivation

Network rates come from the native sampler, which divides the byte delta by the
measured elapsed time and returns `null` for any interval shorter than 250 ms.

Disk counters are cumulative and refresh natively every five seconds, so
`DiskThroughput` in `model.ts` derives the rate from the time since the counters
last changed and holds that rate until the next change. Dividing the raw delta
on every two-second poll would alternate between false zeroes and spikes. A
counter that moves backwards (a remounted volume) yields `null` instead of a
negative rate. This derivation runs on the frontend so it is unit-testable
without a Rust toolchain.

## Sampling and memory

- Summary: every 2 s; 5 s with Efficiency Mode. Processes: every 2.5 s / 6 s.
- Rust also rate-limits GPU enumeration to 3 s, disks to 5 s, thermal
  components to 10 s, and user-name resolution to 60 s.
- Sampling stops when the window is hidden or occluded.
- GPU sampling runs on a dedicated `tarex-gpu-monitor` thread because sysinfo's
  `Gpus` is `!Send` and Windows usage is time-diff based (the first query on a
  new handle returns `None`). The thread owns the handle and sends plain
  `GpuInfo` values over a channel. Closing the panel drops the channel, the
  thread exits, and the handle is released. A closed Task Manager therefore
  holds no GPU/process snapshot; only the existing dashboard continues at its
  old cadence.
- Because the first Windows GPU query has no previous sample, GPU usage shows
  Unavailable for roughly one sampling interval before real percentages appear.

## Starting processes

`system_monitor_start_process` validates the program (non-empty, no NUL or line
breaks, bounded length), limits arguments (64 max, 8 KB each), requires an
existing directory for `cwd`, and spawns with null stdio. There is no shell
involvement, so shell metacharacters are inert. The UI shows an explicit
confirmation dialog naming the program and arguments; this is a user-initiated
action, not something an AI tool can call.

## Platform notes

- Windows: efficiency mode sets `IDLE_PRIORITY_CLASS` via
  `SetPriorityClass(PROCESS_SET_INFORMATION)`; graceful end-task posts
  `WM_CLOSE` (a windowless process returns a clear error, use force kill).
  Per-process GPU usage is available here through the GPU engine counters.
- Unix: efficiency mode sets nice 19; restoring to 0 may be refused for
  unprivileged targets and that refusal is surfaced verbatim.
- Linux/macOS GPU usage comes from sysinfo's platform backends. Windows uses
  DXGI. Drivers that do not expose usage leave the field null; identity and
  memory may still be available. sysinfo 0.40 returns `Result` from
  `System::host_name`, `name`, `os_version`, `kernel_version`, and `uptime`, so
  the snapshot maps failures to `null` values (uptime to 0) instead of
  inventing text.

## Verification

Frontend: `src/modules/system/model.test.ts` covers sorting, filtering, argument
parsing, capability notes, Unavailable formatting, reported-value aggregation,
and the disk throughput tracker (first sample, unchanged counters, changed
counters, counter reset, removed device).

Results on the development workstation (Windows, 2026-12-03): `pnpm check-types`
passes, `pnpm test` passes 1379 tests across 192 files with 1 test skipped,
`pnpm lint` reports only the pre-existing warnings (the Task Manager files add
none), `pnpm build` succeeds, and `pnpm size` reports 1.54 MB gzipped against
the 1.56 MB budget.

Rust tests in `system_monitor.rs` assert finite percentages, bounded identity
fields, sorted process output, start-argument validation, and handle release.
They could not run on this workstation: Rust 1.100.1 is installed but Windows
Application Control blocks every build-script binary (`os error 4551`), so
`cargo check`/`test` fail before compiling this crate. CI must run them before a
release.

The earlier panel preview covered the overview, process table, and new-task
dialog at 302 px, 640 px, and 1440 px panel widths. The dedicated CPU, GPU,
memory, storage, network, and sensor views added later have not been visually
inspected in a browser window; their layout rests on the shared tokens and the
narrow-layout rules above and should be checked on each platform.
