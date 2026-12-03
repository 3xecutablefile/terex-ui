// biome-ignore-all lint/suspicious/noArrayIndexKey: CPU threads, sparkline segments and GPU order are fixed lists.
import "@/styles/system-monitor.css";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  bytes,
  capabilityNotes,
  diskKey,
  duration,
  gpuLabel,
  linkSpeed,
  parseArguments,
  percent,
  processMatches,
  rate,
  ratio,
  sortProcesses,
  type DiskRates,
  type ProcessInfo,
  type ProcessSortKey,
  type SortDirection,
  type Summary,
  type TaskViewId,
} from "./model";
import { useSystemMonitor } from "./useSystemMonitor";

type Props = {
  cwd: string | null;
  onClose: () => void;
};

type ControlAction = "terminate" | "kill";

const COLUMNS: { key: ProcessSortKey; label: string }[] = [
  { key: "name", label: "NAME" },
  { key: "pid", label: "PID" },
  { key: "cpu", label: "CPU" },
  { key: "memory", label: "MEMORY" },
  { key: "gpu", label: "GPU" },
  { key: "status", label: "STATUS" },
  { key: "user", label: "USER" },
  { key: "runTime", label: "UPTIME" },
];

const VIEWS: { id: TaskViewId; label: string }[] = [
  { id: "overview", label: "OVERVIEW" },
  { id: "cpu", label: "CPU" },
  { id: "gpu", label: "GPU" },
  { id: "memory", label: "MEMORY" },
  { id: "storage", label: "STORAGE" },
  { id: "network", label: "NETWORK" },
  { id: "sensors", label: "SENSORS" },
  { id: "processes", label: "PROCESSES" },
];

/** Unreported metrics keep an explicit reason instead of a fabricated value. */
const NO_NATIVE_METRIC =
  "The native telemetry does not expose this metric on any supported platform yet.";

export function SystemMonitor(props: Props) {
  const monitor = useSystemMonitor(true);
  const { summary, processes, history, diskRates, error, refresh } = monitor;
  const closeButton = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<TaskViewId>("overview");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<ProcessSortKey>("cpu");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [busyPid, setBusyPid] = useState<number | null>(null);
  const [killing, setKilling] = useState<ProcessInfo | null>(null);
  const [efficientPids, setEfficientPids] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [program, setProgram] = useState("");
  const [argumentText, setArgumentText] = useState("");
  const [workingDirectory, setWorkingDirectory] = useState(props.cwd ?? "");
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    closeButton.current?.focus();
  }, []);

  const visible = useMemo(
    () =>
      sortProcesses(
        processes.filter((process) => processMatches(process, query)),
        sortKey,
        sortDirection,
      ),
    [processes, query, sortKey, sortDirection],
  );

  const changeSort = (key: ProcessSortKey) => {
    if (key === sortKey) {
      setSortDirection((current) => (current === "desc" ? "asc" : "desc"));
      return;
    }
    setSortKey(key);
    setSortDirection(
      key === "name" || key === "status" || key === "user" ? "asc" : "desc",
    );
  };

  const control = useCallback(
    async (process: ProcessInfo, action: ControlAction) => {
      if (busyPid !== null) return;
      setBusyPid(process.pid);
      try {
        await invoke("control_process", {
          pid: process.pid,
          started: process.started,
          action,
        });
        toast.success(
          action === "kill"
            ? `Force killed ${process.name}`
            : `Asked ${process.name} to close`,
        );
        setKilling(null);
        refresh();
      } catch (cause) {
        toast.error(String(cause));
      } finally {
        setBusyPid(null);
      }
    },
    [busyPid, refresh],
  );

  const toggleEfficiency = useCallback(
    async (process: ProcessInfo) => {
      if (busyPid !== null) return;
      const enabled = !efficientPids.has(process.pid);
      setBusyPid(process.pid);
      try {
        await invoke("system_monitor_efficiency", {
          pid: process.pid,
          started: process.started,
          enabled,
        });
        setEfficientPids((current) => {
          const next = new Set(current);
          if (enabled) next.add(process.pid);
          else next.delete(process.pid);
          return next;
        });
        toast.success(
          enabled
            ? `${process.name} now runs at the lowest priority`
            : `${process.name} priority restored`,
        );
      } catch (cause) {
        toast.error(String(cause));
      } finally {
        setBusyPid(null);
      }
    },
    [busyPid, efficientPids],
  );

  const startTask = async () => {
    if (starting) return;
    let args: string[];
    try {
      args = parseArguments(argumentText);
    } catch (cause) {
      toast.error(String(cause));
      return;
    }
    setStarting(true);
    try {
      const pid = await invoke<number>("system_monitor_start_process", {
        program,
        args,
        cwd: workingDirectory.trim() ? workingDirectory : null,
      });
      toast.success(`Started ${program.trim()} (PID ${pid})`);
      setNewTaskOpen(false);
      setProgram("");
      setArgumentText("");
      setView("processes");
      refresh();
    } catch (cause) {
      toast.error(String(cause));
    } finally {
      setStarting(false);
    }
  };

  const notes = summary ? capabilityNotes(summary.capabilities) : [];

  return (
    <section
      id="tarex-task-panel"
      className="tarex-task-panel"
      aria-label="Task Manager"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          props.onClose();
        }
      }}
    >
      <header className="tarex-task-header">
        <div>
          <h2>TASK MANAGER</h2>
          <p>
            {summary
              ? `${summary.system.hostname ?? "Local machine"} · ${summary.cpu.logicalCores} threads`
              : "Reading system telemetry"}
          </p>
        </div>
        <button
          ref={closeButton}
          type="button"
          onClick={props.onClose}
          aria-label="Close Task Manager"
          title="Close Task Manager (Esc)"
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="m4 4 8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>

      <div className="tarex-task-tabs" role="tablist" aria-label="Task Manager views">
        {VIEWS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={view === entry.id}
            onClick={() => setView(entry.id)}
          >
            {entry.label}
            {entry.id === "processes" ? <span>{processes.length}</span> : null}
          </button>
        ))}
        <button
          type="button"
          className="tarex-task-new"
          onClick={() => {
            setWorkingDirectory((current) => current || props.cwd || "");
            setNewTaskOpen(true);
          }}
        >
          + NEW TASK
        </button>
      </div>

      {error ? (
        <p role="status" className="tarex-task-error" title={error}>
          SYSTEM DATA UNAVAILABLE
        </p>
      ) : null}

      {!summary ? (
        <p className="tarex-task-loading" role="status">
          Reading system telemetry…
        </p>
      ) : view === "overview" ? (
        <div className="tarex-task-overview">
          <CpuCard summary={summary} history={history.cpu} />
          <MemoryCard summary={summary} history={history.memory} />
          <GpuCard summary={summary} history={history.gpu} />
          <StorageCard summary={summary} />
          <NetworkCard summary={summary} />
          <ThermalCard summary={summary} />
          <SystemCard summary={summary} />
          {notes.length > 0 ? (
            <details className="tarex-task-notes">
              <summary>DATA SOURCES &amp; LIMITS</summary>
              <ul>
                {notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : view === "cpu" ? (
        <CpuView summary={summary} history={history.cpu} />
      ) : view === "gpu" ? (
        <GpuView summary={summary} history={history.gpu} />
      ) : view === "memory" ? (
        <MemoryView summary={summary} history={history.memory} />
      ) : view === "storage" ? (
        <StorageView
          summary={summary}
          rates={diskRates}
          readHistory={history.diskRead}
          writeHistory={history.diskWrite}
        />
      ) : view === "network" ? (
        <NetworkView
          summary={summary}
          downHistory={history.networkDown}
          upHistory={history.networkUp}
        />
      ) : view === "sensors" ? (
        <SensorsView summary={summary} />
      ) : (
        <div className="tarex-task-processes">
          <div className="tarex-task-process-tools">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="FILTER NAME / PID / USER"
              aria-label="Filter processes"
            />
            <span>
              {visible.length} / {processes.length}
            </span>
          </div>
          <div className="tarex-task-table-wrap">
            <table className="tarex-task-table">
              <thead>
                <tr>
                  {COLUMNS.map((column) => (
                    <th
                      key={column.key}
                      aria-sort={
                        sortKey === column.key
                          ? sortDirection === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        type="button"
                        onClick={() => changeSort(column.key)}
                      >
                        {column.label}
                        {sortKey === column.key
                          ? sortDirection === "asc"
                            ? " ▲"
                            : " ▼"
                          : ""}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((process) => (
                  <ProcessRow
                    key={`${process.pid}-${process.started}`}
                    process={process}
                    busy={busyPid === process.pid}
                    efficient={efficientPids.has(process.pid)}
                    onEndTask={() => void control(process, "terminate")}
                    onKill={() => setKilling(process)}
                    onEfficiency={() => void toggleEfficiency(process)}
                  />
                ))}
              </tbody>
            </table>
            {visible.length === 0 ? (
              <p className="tarex-task-empty">
                {processes.length === 0
                  ? "NO PROCESSES REPORTED"
                  : "NO MATCHES"}
              </p>
            ) : null}
          </div>
          <p className="tarex-task-hint">
            Right-click a process to end it, force kill, or switch on efficiency
            mode. Per-process GPU usage appears where the OS exposes GPU engine
            counters; elsewhere it stays unavailable.
          </p>
        </div>
      )}

      <AlertDialog
        open={killing !== null}
        onOpenChange={(open) => {
          if (!open && busyPid === null) setKilling(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Force kill {killing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Force kill process {killing?.pid} immediately? Unsaved work in
              that process may be lost. End task first for a graceful close.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyPid !== null}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={busyPid !== null}
              onClick={(event) => {
                event.preventDefault();
                if (killing) void control(killing, "kill");
              }}
            >
              Force kill process
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={newTaskOpen} onOpenChange={setNewTaskOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start a new task</DialogTitle>
            <DialogDescription>
              Runs the program immediately with your user permissions. Arguments
              are passed directly, never through a shell.
            </DialogDescription>
          </DialogHeader>
          <div className="tarex-task-form">
            <label>
              <span>PROGRAM OR EXECUTABLE</span>
              <input
                value={program}
                onChange={(event) => setProgram(event.target.value)}
                placeholder="notepad.exe"
                autoFocus
              />
            </label>
            <label>
              <span>ARGUMENTS</span>
              <input
                value={argumentText}
                onChange={(event) => setArgumentText(event.target.value)}
                placeholder="--flag &quot;two words&quot;"
              />
            </label>
            <label>
              <span>WORKING DIRECTORY</span>
              <input
                value={workingDirectory}
                onChange={(event) => setWorkingDirectory(event.target.value)}
                placeholder={props.cwd ?? "Optional"}
              />
            </label>
          </div>
          <DialogFooter>
            <button
              type="button"
              className="tarex-task-cancel"
              disabled={starting}
              onClick={() => setNewTaskOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="tarex-task-primary"
              disabled={starting || !program.trim()}
              onClick={() => void startTask()}
            >
              {starting ? "Starting…" : "Start task"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ProcessRow(props: {
  process: ProcessInfo;
  busy: boolean;
  efficient: boolean;
  onEndTask: () => void;
  onKill: () => void;
  onEfficiency: () => void;
}) {
  const { process } = props;
  const protectedProcess = process.started === 0;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <tr
          tabIndex={0}
          title={`${process.name}\nPID ${process.pid}${
            process.exe ? `\n${process.exe}` : ""
          }\nCPU ${process.cpu.toFixed(1)}%\nMemory ${bytes(
            process.memory,
          )}${process.gpu !== null ? `\nGPU ${process.gpu.toFixed(1)}%` : ""}`}
        >
          <td>
            {props.efficient ? (
              <i className="tarex-task-pip" aria-hidden="true" />
            ) : null}
            {process.name}
          </td>
          <td>{process.pid}</td>
          <td>{process.cpu.toFixed(1)}%</td>
          <td>{bytes(process.memory)}</td>
          <td>{process.gpu !== null ? `${process.gpu.toFixed(1)}%` : "--"}</td>
          <td>{process.status}</td>
          <td>{process.user ?? "--"}</td>
          <td>{duration(process.runTime)}</td>
        </tr>
      </ContextMenuTrigger>
      <ContextMenuContent className="rounded-sm border border-border">
        <ContextMenuItem
          disabled={props.busy || protectedProcess}
          onSelect={props.onEndTask}
        >
          End task {process.name}
        </ContextMenuItem>
        <ContextMenuItem
          variant="destructive"
          disabled={props.busy || protectedProcess}
          onSelect={props.onKill}
        >
          Force kill {process.name}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={props.busy || protectedProcess}
          onSelect={props.onEfficiency}
        >
          {props.efficient ? "Restore normal priority" : "Efficiency mode"}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function Sparkline(props: {
  values: (number | null)[];
  label: string;
  max?: number;
}) {
  const max = props.max ?? 100;
  const width = 200;
  const height = 40;
  const segments: string[][] = [];
  let current: string[] = [];
  props.values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      return;
    }
    const x =
      props.values.length <= 1
        ? 0
        : (index / (props.values.length - 1)) * width;
    const y = height - (Math.min(max, Math.max(0, value)) / max) * (height - 2);
    current.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (current.length > 0) segments.push(current);
  return (
    <svg
      className="tarex-task-spark"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={props.label}
    >
      <title>{props.label}</title>
      {segments.map((points, index) => (
        <polyline
          key={`segment-${index}`}
          points={points.join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

function Unavailable({ reason }: { reason?: string | null }) {
  return (
    <span className="tarex-task-unavailable" title={reason ?? undefined}>
      Unavailable
    </span>
  );
}

function Meter({ value, label }: { value: number; label: string }) {
  return (
    <div className="tarex-task-meter" role="img" aria-label={label}>
      <i style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </div>
  );
}

function CpuCard({
  summary,
  history,
}: {
  summary: Summary;
  history: number[];
}) {
  const cpu = summary.cpu;
  return (
    <section className="tarex-task-card tarex-task-card-wide">
      <div className="tarex-task-card-head">
        <span>CPU</span>
        <strong>{percent(cpu.globalUsage)}</strong>
      </div>
      <Sparkline
        values={history}
        label={`CPU usage ${cpu.globalUsage.toFixed(1)} percent`}
      />
      <div className="tarex-task-cores" aria-hidden="true">
        {cpu.usage.slice(0, 64).map((value, index) => (
          <div
            key={`core-${index}`}
            title={`Thread ${index + 1}: ${value.toFixed(1)}%`}
          >
            <i style={{ height: `${Math.max(2, value)}%` }} />
          </div>
        ))}
      </div>
      <dl className="tarex-task-facts">
        <div>
          <dt>MODEL</dt>
          <dd title={cpu.brand ?? undefined}>{cpu.brand ?? <Unavailable />}</dd>
        </div>
        <div>
          <dt>CORES / THREADS</dt>
          <dd>
            {cpu.physicalCores ?? "--"} / {cpu.logicalCores || "--"}
          </dd>
        </div>
        <div>
          <dt>FREQUENCY</dt>
          <dd>
            {cpu.frequencyMhz ? `${cpu.frequencyMhz} MHz` : <Unavailable />}
          </dd>
        </div>
        <div>
          <dt>TEMPERATURE</dt>
          <dd title={cpu.temperatureLabel ?? "No CPU sensor reported"}>
            {cpu.temperatureC !== null ? (
              `${cpu.temperatureC.toFixed(1)} °C`
            ) : (
              <Unavailable reason="No CPU temperature sensor was reported by the OS." />
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function MemoryCard({
  summary,
  history,
}: {
  summary: Summary;
  history: number[];
}) {
  const memory = summary.memory;
  const used = ratio(memory.used, memory.total);
  return (
    <section className="tarex-task-card">
      <div className="tarex-task-card-head">
        <span>MEMORY</span>
        <strong>
          {memory.total > 0 ? `${Math.round(used * 100)}%` : "--"}
        </strong>
      </div>
      <Sparkline
        values={history}
        label={`Memory usage ${(used * 100).toFixed(0)} percent`}
      />
      <Meter
        value={used}
        label={`Memory ${(used * 100).toFixed(0)} percent used`}
      />
      <dl className="tarex-task-facts">
        <div>
          <dt>USED / TOTAL</dt>
          <dd>
            {memory.total > 0 ? (
              `${bytes(memory.used)} / ${bytes(memory.total)}`
            ) : (
              <Unavailable />
            )}
          </dd>
        </div>
        <div>
          <dt>AVAILABLE</dt>
          <dd>
            {memory.total > 0 ? bytes(memory.available) : <Unavailable />}
          </dd>
        </div>
        <div>
          <dt>SWAP</dt>
          <dd>
            {memory.swapTotal > 0
              ? `${bytes(memory.swapUsed)} / ${bytes(memory.swapTotal)}`
              : "None reported"}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function GpuCard({
  summary,
  history,
}: {
  summary: Summary;
  history: (number | null)[];
}) {
  return (
    <section className="tarex-task-card">
      <div className="tarex-task-card-head">
        <span>GPU</span>
        <strong>{summary.gpus.length > 0 ? summary.gpus.length : "--"}</strong>
      </div>
      {summary.gpus.length > 0 ? (
        <>
          <Sparkline values={history} label="Average GPU usage" />
          <ul className="tarex-task-list">
            {summary.gpus.map((gpu, index) => (
              <li key={`${gpu.pci ?? gpu.name ?? "gpu"}-${index}`}>
                <div>
                  <strong title={gpuLabel(gpu)}>{gpuLabel(gpu)}</strong>
                  <span>
                    {gpu.usage !== null ? (
                      percent(gpu.usage)
                    ) : (
                      <Unavailable reason={summary.capabilities.gpuReason} />
                    )}
                  </span>
                </div>
                <span className="tarex-task-sub">
                  {gpu.totalMemory !== null
                    ? `${bytes(gpu.usedMemory ?? 0)} / ${bytes(gpu.totalMemory)} VRAM`
                    : "VRAM Unavailable"}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="tarex-task-note">
          <Unavailable reason={summary.capabilities.gpuReason} />
          {summary.capabilities.gpuReason
            ? ` — ${summary.capabilities.gpuReason}`
            : null}
        </p>
      )}
    </section>
  );
}

function StorageCard({ summary }: { summary: Summary }) {
  return (
    <section className="tarex-task-card">
      <div className="tarex-task-card-head">
        <span>STORAGE</span>
        <strong>{summary.disks.length || "--"}</strong>
      </div>
      {summary.disks.length > 0 ? (
        <ul className="tarex-task-list">
          {summary.disks.map((disk) => {
            const used = ratio(disk.total - disk.available, disk.total);
            return (
              <li key={`${disk.mount}-${disk.name}`}>
                <div>
                  <strong title={disk.name}>{disk.mount}</strong>
                  <span>{Math.round(used * 100)}%</span>
                </div>
                <Meter
                  value={used}
                  label={`${disk.mount} ${Math.round(used * 100)} percent used`}
                />
                <span className="tarex-task-sub">
                  {bytes(disk.total - disk.available)} / {bytes(disk.total)} ·{" "}
                  {disk.kind}
                  {disk.removable ? " · removable" : ""}
                </span>
                {summary.capabilities.diskIo ? (
                  <span className="tarex-task-sub">
                    READ {bytes(disk.readBytes)} · WRITE{" "}
                    {bytes(disk.writtenBytes)}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="tarex-task-note">
          <Unavailable reason="No mounted disk with capacity was reported." />
        </p>
      )}
    </section>
  );
}

function NetworkCard({ summary }: { summary: Summary }) {
  return (
    <section className="tarex-task-card">
      <div className="tarex-task-card-head">
        <span>NETWORK</span>
        <strong>{summary.networks.length || "--"}</strong>
      </div>
      {summary.networks.length > 0 ? (
        <ul className="tarex-task-list">
          {summary.networks.map((net) => (
            <li key={net.name}>
              <div>
                <strong title={net.mac ?? net.name}>{net.name}</strong>
                <span>{net.state ?? "--"}</span>
              </div>
              <span className="tarex-task-sub">
                ▼ {rate(net.receiveBps)} · ▲ {rate(net.transmitBps)}
              </span>
              <span className="tarex-task-sub">
                LINK{" "}
                {summary.capabilities.networkSpeed ? (
                  linkSpeed(net.linkSpeedBps)
                ) : (
                  <Unavailable reason="The driver did not report a link speed." />
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="tarex-task-note">
          <Unavailable reason="No network interfaces were reported." />
        </p>
      )}
    </section>
  );
}

function ThermalCard({ summary }: { summary: Summary }) {
  return (
    <section className="tarex-task-card">
      <div className="tarex-task-card-head">
        <span>THERMAL</span>
        <strong>{summary.components.length || "--"}</strong>
      </div>
      {summary.components.length > 0 ? (
        <ul className="tarex-task-list tarex-task-thermal">
          {summary.components.map((component) => (
            <li key={`${component.label}-${component.temperature ?? "none"}`}>
              <div>
                <strong title={component.label}>{component.label}</strong>
                <span>
                  {component.temperature !== null ? (
                    `${component.temperature.toFixed(1)} °C`
                  ) : (
                    <Unavailable reason="This sensor reported no temperature." />
                  )}
                </span>
              </div>
              <span className="tarex-task-sub">
                MAX{" "}
                {component.max !== null
                  ? `${component.max.toFixed(0)} °C`
                  : "--"}{" "}
                · CRITICAL{" "}
                {component.critical !== null
                  ? `${component.critical.toFixed(0)} °C`
                  : "--"}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="tarex-task-note">
          <Unavailable reason={summary.capabilities.thermalReason} />
          {summary.capabilities.thermalReason
            ? ` — ${summary.capabilities.thermalReason}`
            : null}
        </p>
      )}
    </section>
  );
}

function SystemCard({ summary }: { summary: Summary }) {
  const system = summary.system;
  return (
    <section className="tarex-task-card">
      <div className="tarex-task-card-head">
        <span>SYSTEM</span>
        <strong>{duration(system.uptime)}</strong>
      </div>
      <dl className="tarex-task-facts">
        <div>
          <dt>HOST</dt>
          <dd>{system.hostname ?? <Unavailable />}</dd>
        </div>
        <div>
          <dt>OS</dt>
          <dd>
            {system.os ?? <Unavailable />}
            {system.osVersion ? ` ${system.osVersion}` : ""}
          </dd>
        </div>
        <div>
          <dt>KERNEL</dt>
          <dd>{system.kernel ?? <Unavailable />}</dd>
        </div>
        <div>
          <dt>ARCH</dt>
          <dd>{system.architecture}</dd>
        </div>
        <div>
          <dt>UPTIME</dt>
          <dd>{duration(system.uptime)}</dd>
        </div>
        <div>
          <dt>LOAD 1 / 5 / 15</dt>
          <dd>
            {system.loadAverage ? (
              system.loadAverage.map((value) => value.toFixed(2)).join(" / ")
            ) : (
              <Unavailable reason={summary.capabilities.loadAverageReason} />
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** Scales a live rate graph to its own peak so idle and busy periods both read. */
function lastValue(values: readonly (number | null)[]): number | null {
  return values.length > 0 ? values[values.length - 1] : null;
}

function graphMax(values: readonly (number | null)[]): number {
  let max = 1;
  for (const value of values) {
    if (value !== null && Number.isFinite(value) && value > max) max = value;
  }
  return max;
}

function CpuView({
  summary,
  history,
}: {
  summary: Summary;
  history: number[];
}) {
  const cpu = summary.cpu;
  const threads = cpu.usage;
  const peak = threads.length > 0 ? Math.max(...threads) : null;
  const average =
    threads.length > 0
      ? threads.reduce((sum, value) => sum + value, 0) / threads.length
      : null;
  return (
    <div className="tarex-task-detail">
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>PROCESSOR</h3>
          <strong>{percent(cpu.globalUsage)}</strong>
        </div>
        <Sparkline
          values={history}
          label={`CPU usage ${cpu.globalUsage.toFixed(1)} percent`}
        />
        <dl className="tarex-task-facts">
          <div>
            <dt>MODEL</dt>
            <dd title={cpu.brand ?? undefined}>{cpu.brand ?? <Unavailable />}</dd>
          </div>
          <div>
            <dt>CORES / THREADS</dt>
            <dd>
              {cpu.physicalCores ?? "--"} / {cpu.logicalCores || "--"}
            </dd>
          </div>
          <div>
            <dt>CLOCK SPEED</dt>
            <dd>
              {cpu.frequencyMhz ? `${cpu.frequencyMhz} MHz` : <Unavailable />}
            </dd>
          </div>
          <div>
            <dt>BASE / MAX CLOCK</dt>
            <dd>
              <Unavailable reason="Base and maximum clocks are not exposed by the OS through the native telemetry." />
            </dd>
          </div>
          <div>
            <dt>TEMPERATURE</dt>
            <dd title={cpu.temperatureLabel ?? "No CPU sensor reported"}>
              {cpu.temperatureC !== null ? (
                `${cpu.temperatureC.toFixed(1)} °C`
              ) : (
                <Unavailable reason="No CPU temperature sensor was reported by the OS." />
              )}
            </dd>
          </div>
          <div>
            <dt>SENSOR</dt>
            <dd>{cpu.temperatureLabel ?? "--"}</dd>
          </div>
          <div>
            <dt>PEAK / AVERAGE THREAD</dt>
            <dd>
              {peak !== null && average !== null
                ? `${percent(peak)} / ${percent(average)}`
                : <Unavailable />}
            </dd>
          </div>
          <div>
            <dt>LOAD 1 / 5 / 15</dt>
            <dd>
              {summary.system.loadAverage ? (
                summary.system.loadAverage
                  .map((value) => value.toFixed(2))
                  .join(" / ")
              ) : (
                <Unavailable reason={summary.capabilities.loadAverageReason} />
              )}
            </dd>
          </div>
        </dl>
      </section>
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>THREADS</h3>
          <strong>{threads.length || "--"}</strong>
        </div>
        {threads.length > 0 ? (
          <ul className="tarex-task-threads">
            {threads.map((value, index) => (
              <li key={`thread-${index}`}>
                <span>CPU {index}</span>
                <Meter
                  value={value / 100}
                  label={`Thread ${index} at ${value.toFixed(0)} percent`}
                />
                <span>{value.toFixed(0)}%</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tarex-task-note">
            <Unavailable reason="The OS reported no per-thread usage." />
          </p>
        )}
      </section>
    </div>
  );
}

function GpuView({
  summary,
  history,
}: {
  summary: Summary;
  history: (number | null)[];
}) {
  return (
    <div className="tarex-task-detail">
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>AVERAGE GPU LOAD</h3>
          <strong>
            {summary.capabilities.gpuUsage ? "LIVE" : <Unavailable />}
          </strong>
        </div>
        <Sparkline values={history} label="Average GPU usage" />
      </section>
      {summary.gpus.length === 0 ? (
        <p className="tarex-task-note">
          <Unavailable reason={summary.capabilities.gpuReason} />{" "}
          {summary.capabilities.gpuReason ?? ""}
        </p>
      ) : (
        summary.gpus.map((gpu, index) => (
          <section
            className="tarex-task-view"
            key={`${gpu.pci ?? gpu.name ?? "gpu"}-${index}`}
          >
            <div className="tarex-task-view-head">
              <h3 title={gpuLabel(gpu)}>GPU {index + 1}</h3>
              <strong>
                {gpu.usage !== null ? (
                  percent(gpu.usage)
                ) : (
                  <Unavailable reason={summary.capabilities.gpuReason} />
                )}
              </strong>
            </div>
            <Meter
              value={ratio(gpu.usage ?? 0, 100)}
              label={`GPU ${index + 1} at ${gpu.usage?.toFixed(0) ?? 0} percent`}
            />
            <dl className="tarex-task-facts">
              <div>
                <dt>DEVICE</dt>
                <dd title={gpuLabel(gpu)}>{gpuLabel(gpu)}</dd>
              </div>
              <div>
                <dt>VENDOR</dt>
                <dd>{gpu.vendor ?? <Unavailable />}</dd>
              </div>
              <div>
                <dt>MODEL</dt>
                <dd>{gpu.model ?? <Unavailable />}</dd>
              </div>
              <div>
                <dt>PCI ADDRESS</dt>
                <dd>{gpu.pci ?? <Unavailable />}</dd>
              </div>
              <div>
                <dt>DEDICATED MEMORY</dt>
                <dd>
                  {gpu.totalMemory !== null ? (
                    `${bytes(gpu.usedMemory)} / ${bytes(gpu.totalMemory)}`
                  ) : (
                    <Unavailable reason="This driver does not expose GPU memory." />
                  )}
                </dd>
              </div>
              <div>
                <dt>MEMORY USE</dt>
                <dd>
                  {gpu.totalMemory !== null ? (
                    percent(ratio(gpu.usedMemory ?? 0, gpu.totalMemory) * 100)
                  ) : (
                    <Unavailable reason="This driver does not expose GPU memory." />
                  )}
                </dd>
              </div>
              <div>
                <dt>SHARED MEMORY</dt>
                <dd>
                  <Unavailable reason="Shared GPU memory is not separated from dedicated memory by the native telemetry." />
                </dd>
              </div>
              <div>
                <dt>CLOCK SPEED</dt>
                <dd>
                  <Unavailable reason="GPU clocks require a vendor sensor API that Tarex does not call yet." />
                </dd>
              </div>
              <div>
                <dt>TEMPERATURE</dt>
                <dd>
                  <Unavailable reason="GPU temperatures require a vendor sensor API that Tarex does not call yet." />
                </dd>
              </div>
              <div>
                <dt>POWER DRAW</dt>
                <dd>
                  <Unavailable reason="GPU power draw requires a vendor sensor API that Tarex does not call yet." />
                </dd>
              </div>
            </dl>
          </section>
        ))
      )}
    </div>
  );
}

function MemoryView({
  summary,
  history,
}: {
  summary: Summary;
  history: number[];
}) {
  const memory = summary.memory;
  const used = ratio(memory.used, memory.total);
  const swap = ratio(memory.swapUsed, memory.swapTotal);
  return (
    <div className="tarex-task-detail">
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>PHYSICAL MEMORY</h3>
          <strong>{memory.total > 0 ? percent(used * 100) : "--"}</strong>
        </div>
        <Sparkline
          values={history}
          label={`Memory usage ${(used * 100).toFixed(0)} percent`}
        />
        <Meter value={used} label={`Memory ${(used * 100).toFixed(0)} percent used`} />
        <dl className="tarex-task-facts">
          <div>
            <dt>TOTAL</dt>
            <dd>{memory.total > 0 ? bytes(memory.total) : <Unavailable />}</dd>
          </div>
          <div>
            <dt>USED</dt>
            <dd>{memory.total > 0 ? bytes(memory.used) : <Unavailable />}</dd>
          </div>
          <div>
            <dt>AVAILABLE</dt>
            <dd>{memory.total > 0 ? bytes(memory.available) : <Unavailable />}</dd>
          </div>
          <div>
            <dt>UTILISATION</dt>
            <dd>{memory.total > 0 ? percent(used * 100) : <Unavailable />}</dd>
          </div>
          <div>
            <dt>SPEED / TYPE</dt>
            <dd>
              <Unavailable reason="Module speed, type, and channel information need a separate hardware inventory API that Tarex does not call yet." />
            </dd>
          </div>
        </dl>
      </section>
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>SWAP / PAGEFILE</h3>
          <strong>
            {memory.swapTotal > 0 ? percent(swap * 100) : "NONE"}
          </strong>
        </div>
        {memory.swapTotal > 0 ? (
          <>
            <Meter value={swap} label={`Swap ${(swap * 100).toFixed(0)} percent used`} />
            <dl className="tarex-task-facts">
              <div>
                <dt>USED / TOTAL</dt>
                <dd>
                  {bytes(memory.swapUsed)} / {bytes(memory.swapTotal)}
                </dd>
              </div>
              <div>
                <dt>AVAILABLE</dt>
                <dd>{bytes(memory.swapTotal - memory.swapUsed)}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="tarex-task-note">
            This system reported no configured swap or pagefile.
          </p>
        )}
      </section>
    </div>
  );
}

function StorageView({
  summary,
  rates,
  readHistory,
  writeHistory,
}: {
  summary: Summary;
  rates: ReadonlyMap<string, DiskRates>;
  readHistory: (number | null)[];
  writeHistory: (number | null)[];
}) {
  const readNow = lastValue(readHistory);
  const writeNow = lastValue(writeHistory);
  return (
    <div className="tarex-task-detail">
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>DISK THROUGHPUT</h3>
          <strong>{summary.disks.length || "--"}</strong>
        </div>
        <div className="tarex-task-graphs">
          <div>
            <span className="tarex-task-sub">READ {rate(readNow)}</span>
            <Sparkline values={readHistory} max={graphMax(readHistory)} label="Disk read throughput" />
          </div>
          <div>
            <span className="tarex-task-sub">WRITE {rate(writeNow)}</span>
            <Sparkline values={writeHistory} max={graphMax(writeHistory)} label="Disk write throughput" />
          </div>
        </div>
        {readNow === null && writeNow === null ? (
          <p className="tarex-task-note">
            Throughput appears after the cumulative disk counters change. The
            native counters refresh every five seconds.
          </p>
        ) : null}
      </section>
      {summary.disks.length === 0 ? (
        <p className="tarex-task-note">
          <Unavailable reason="No mounted disk with capacity was reported." />
        </p>
      ) : (
        summary.disks.map((disk) => {
          const used = ratio(disk.total - disk.available, disk.total);
          const entry = rates.get(diskKey(disk));
          return (
            <section
              className="tarex-task-view"
              key={`${disk.mount}-${disk.name}`}
            >
              <div className="tarex-task-view-head">
                <h3 title={disk.name}>{disk.mount}</h3>
                <strong>{percent(used * 100)}</strong>
              </div>
              <Meter
                value={used}
                label={`${disk.mount} ${Math.round(used * 100)} percent used`}
              />
              <dl className="tarex-task-facts">
                <div>
                  <dt>DEVICE</dt>
                  <dd title={disk.name}>{disk.name}</dd>
                </div>
                <div>
                  <dt>KIND</dt>
                  <dd>
                    {disk.kind}
                    {disk.removable ? " · removable" : ""}
                  </dd>
                </div>
                <div>
                  <dt>FILE SYSTEM</dt>
                  <dd>{disk.fileSystem ?? <Unavailable />}</dd>
                </div>
                <div>
                  <dt>CAPACITY</dt>
                  <dd>{bytes(disk.total)}</dd>
                </div>
                <div>
                  <dt>USED</dt>
                  <dd>{bytes(disk.total - disk.available)}</dd>
                </div>
                <div>
                  <dt>AVAILABLE</dt>
                  <dd>{bytes(disk.available)}</dd>
                </div>
                <div>
                  <dt>READ / WRITE</dt>
                  <dd>
                    {entry ? (
                      `${rate(entry.readBps)} / ${rate(entry.writeBps)}`
                    ) : (
                      <Unavailable reason="Throughput is measured between native counter refreshes." />
                    )}
                  </dd>
                </div>
                <div>
                  <dt>TOTAL READ / WRITTEN</dt>
                  <dd>
                    {bytes(disk.readBytes)} / {bytes(disk.writtenBytes)}
                  </dd>
                </div>
              </dl>
            </section>
          );
        })
      )}
    </div>
  );
}

function NetworkView({
  summary,
  downHistory,
  upHistory,
}: {
  summary: Summary;
  downHistory: (number | null)[];
  upHistory: (number | null)[];
}) {
  const downNow = lastValue(downHistory);
  const upNow = lastValue(upHistory);
  return (
    <div className="tarex-task-detail">
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>NETWORK THROUGHPUT</h3>
          <strong>{summary.networks.length || "--"}</strong>
        </div>
        <div className="tarex-task-graphs">
          <div>
            <span className="tarex-task-sub">DOWNLOAD {rate(downNow)}</span>
            <Sparkline values={downHistory} max={graphMax(downHistory)} label="Network download throughput" />
          </div>
          <div>
            <span className="tarex-task-sub">UPLOAD {rate(upNow)}</span>
            <Sparkline values={upHistory} max={graphMax(upHistory)} label="Network upload throughput" />
          </div>
        </div>
      </section>
      {summary.networks.length === 0 ? (
        <p className="tarex-task-note">
          <Unavailable reason="No network interfaces were reported." />
        </p>
      ) : (
        summary.networks.map((net) => (
          <section className="tarex-task-view" key={net.name}>
            <div className="tarex-task-view-head">
              <h3 title={net.name}>{net.name}</h3>
              <strong>{net.state ?? "--"}</strong>
            </div>
            <dl className="tarex-task-facts">
              <div>
                <dt>DOWNLOAD</dt>
                <dd>{rate(net.receiveBps)}</dd>
              </div>
              <div>
                <dt>UPLOAD</dt>
                <dd>{rate(net.transmitBps)}</dd>
              </div>
              <div>
                <dt>RECEIVED TOTAL</dt>
                <dd>{bytes(net.receivedTotal)}</dd>
              </div>
              <div>
                <dt>SENT TOTAL</dt>
                <dd>{bytes(net.transmittedTotal)}</dd>
              </div>
              <div>
                <dt>LINK SPEED</dt>
                <dd>
                  {summary.capabilities.networkSpeed ? (
                    linkSpeed(net.linkSpeedBps)
                  ) : (
                    <Unavailable reason="The driver did not report a link speed." />
                  )}
                </dd>
              </div>
              <div>
                <dt>MAC ADDRESS</dt>
                <dd>{net.mac ?? "--"}</dd>
              </div>
            </dl>
          </section>
        ))
      )}
    </div>
  );
}

function SensorsView({ summary }: { summary: Summary }) {
  return (
    <div className="tarex-task-detail">
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>TEMPERATURE SENSORS</h3>
          <strong>{summary.components.length || "--"}</strong>
        </div>
        {summary.components.length > 0 ? (
          <ul className="tarex-task-list tarex-task-thermal">
            {summary.components.map((component) => (
              <li key={`${component.label}-${component.temperature ?? "none"}`}>
                <div>
                  <strong title={component.label}>{component.label}</strong>
                  <span>
                    {component.temperature !== null ? (
                      `${component.temperature.toFixed(1)} °C`
                    ) : (
                      <Unavailable reason="This sensor reported no temperature." />
                    )}
                  </span>
                </div>
                <span className="tarex-task-sub">
                  MAX {component.max !== null ? `${component.max.toFixed(0)} °C` : "--"}{" "}
                  · CRITICAL{" "}
                  {component.critical !== null
                    ? `${component.critical.toFixed(0)} °C`
                    : "--"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tarex-task-note">
            <Unavailable reason={summary.capabilities.thermalReason} />
            {summary.capabilities.thermalReason
              ? ` ${summary.capabilities.thermalReason}`
              : ""}
          </p>
        )}
      </section>
      <section className="tarex-task-view">
        <div className="tarex-task-view-head">
          <h3>POWER AND COOLING</h3>
          <strong>
            <Unavailable reason={NO_NATIVE_METRIC} />
          </strong>
        </div>
        <dl className="tarex-task-facts">
          <div>
            <dt>FAN SPEED</dt>
            <dd>
              <Unavailable reason="Fan tachometers need per-vendor SMBus or EC access that Tarex does not call yet." />
            </dd>
          </div>
          <div>
            <dt>POWER DRAW</dt>
            <dd>
              <Unavailable reason="Package power needs per-vendor energy counters that Tarex does not call yet." />
            </dd>
          </div>
          <div>
            <dt>VOLTAGE</dt>
            <dd>
              <Unavailable reason="Voltage rails need per-vendor sensor access that Tarex does not call yet." />
            </dd>
          </div>
          <div>
            <dt>CPU CLOCK</dt>
            <dd>
              {summary.cpu.frequencyMhz ? (
                `${summary.cpu.frequencyMhz} MHz`
              ) : (
                <Unavailable />
              )}
            </dd>
          </div>
        </dl>
        <p className="tarex-task-note">
          Tarex reports only what the operating system exposes, so unsupported
          sensors stay Unavailable rather than showing invented readings.
        </p>
      </section>
    </div>
  );
}
