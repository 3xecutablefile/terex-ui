/** Types and pure helpers for the Task Manager surface. */

export type Capabilities = {
  gpu: boolean;
  gpuUsage: boolean;
  gpuMemory: boolean;
  gpuReason: string | null;
  thermal: boolean;
  thermalReason: string | null;
  loadAverage: boolean;
  loadAverageReason: string | null;
  diskIo: boolean;
  networkSpeed: boolean;
  processOwner: boolean;
  efficiencyMode: boolean;
  efficiencyReason: string | null;
};

export type GpuInfo = {
  name: string | null;
  vendor: string | null;
  model: string | null;
  pci: string | null;
  usage: number | null;
  usedMemory: number | null;
  totalMemory: number | null;
};

export type DiskInfo = {
  name: string;
  mount: string;
  fileSystem: string | null;
  kind: string;
  total: number;
  available: number;
  removable: boolean;
  readBytes: number;
  writtenBytes: number;
};

export type NetworkInfo = {
  name: string;
  receivedTotal: number;
  transmittedTotal: number;
  receiveBps: number | null;
  transmitBps: number | null;
  linkSpeedBps: number | null;
  mac: string | null;
  state: string | null;
};

export type ComponentInfo = {
  label: string;
  temperature: number | null;
  max: number | null;
  critical: number | null;
};

export type SystemInfo = {
  hostname: string | null;
  os: string | null;
  osVersion: string | null;
  kernel: string | null;
  architecture: string;
  uptime: number;
  loadAverage: [number, number, number] | null;
};

export type CpuSummary = {
  brand: string | null;
  physicalCores: number | null;
  logicalCores: number;
  globalUsage: number;
  usage: number[];
  frequencyMhz: number | null;
  temperatureC: number | null;
  temperatureLabel: string | null;
};

export type MemorySummary = {
  total: number;
  used: number;
  available: number;
  swapTotal: number;
  swapUsed: number;
};

export type Summary = {
  cpu: CpuSummary;
  memory: MemorySummary;
  gpus: GpuInfo[];
  disks: DiskInfo[];
  networks: NetworkInfo[];
  components: ComponentInfo[];
  system: SystemInfo;
  capabilities: Capabilities;
  sampledAt: number;
};

export type ProcessInfo = {
  pid: number;
  parent: number | null;
  name: string;
  exe: string | null;
  cpu: number;
  memory: number;
  virtualMemory: number;
  /** Null when the OS does not expose per-process GPU counters. */
  gpu: number | null;
  status: string;
  user: string | null;
  started: number;
  runTime: number;
};

export type ProcessSortKey =
  | "cpu"
  | "memory"
  | "gpu"
  | "name"
  | "pid"
  | "status"
  | "user"
  | "runTime";

export type SortDirection = "asc" | "desc";

export type TaskViewId =
  | "overview"
  | "cpu"
  | "gpu"
  | "memory"
  | "storage"
  | "network"
  | "sensors"
  | "processes";

export type DiskRates = { readBps: number | null; writeBps: number | null };

export function percent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "--";
  return `${value.toFixed(1)}%`;
}

export function bytes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "--";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const index = Math.min(
    units.length - 1,
    Math.max(0, Math.floor(Math.log2(Math.max(1, value)) / 10)),
  );
  return `${(value / 1024 ** index).toFixed(index > 0 ? 1 : 0)} ${units[index]}`;
}

/** `--` when the OS did not report a rate, never a made-up zero. */
export function rate(value: number | null | undefined): string {
  return value === null || value === undefined ? "--" : `${bytes(value)}/s`;
}

export function linkSpeed(bitsPerSecond: number | null | undefined): string {
  if (bitsPerSecond === null || bitsPerSecond === undefined) return "--";
  const units = ["bps", "Kbps", "Mbps", "Gbps"];
  const index = Math.min(
    units.length - 1,
    Math.max(0, Math.floor(Math.log2(Math.max(1, bitsPerSecond)) / 10)),
  );
  return `${(bitsPerSecond / 1024 ** index).toFixed(index > 0 ? 1 : 0)} ${units[index]}`;
}

export function ratio(
  used: number | undefined,
  total: number | undefined,
): number {
  if (!total || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, (used ?? 0) / total));
}

/**
 * Sums only the values the OS reported. A metric that was never sampled stays
 * `null` so a graph shows a gap instead of a fabricated zero.
 */
export function sumReported(
  values: readonly (number | null)[] | Iterable<number | null>,
): number | null {
  let total: number | null = null;
  for (const value of values) {
    if (value === null || !Number.isFinite(value)) continue;
    total = (total ?? 0) + Math.max(0, value);
  }
  return total;
}

export function diskKey(disk: DiskInfo): string {
  return `${disk.mount}|${disk.name}`;
}

type DiskCounterSample = {
  read: number;
  written: number;
  at: number;
  readBps: number | null;
  writeBps: number | null;
};

/**
 * Derives per-disk read/write throughput from the cumulative byte counters in
 * the native snapshot. The native disk counters refresh every five seconds, so
 * the rate is measured over the time since the counters actually changed and
 * held until the next change; reporting the raw delta every two seconds would
 * alternate between fake zeroes and spikes.
 */
export class DiskThroughput {
  private readonly previous = new Map<string, DiskCounterSample>();

  sample(disks: readonly DiskInfo[], now: number): Map<string, DiskRates> {
    const rates = new Map<string, DiskRates>();
    const seen = new Set<string>();
    for (const disk of disks) {
      const key = diskKey(disk);
      seen.add(key);
      const last = this.previous.get(key);
      if (!last) {
        this.previous.set(key, {
          read: disk.readBytes,
          written: disk.writtenBytes,
          at: now,
          readBps: null,
          writeBps: null,
        });
        rates.set(key, { readBps: null, writeBps: null });
        continue;
      }
      if (disk.readBytes === last.read && disk.writtenBytes === last.written) {
        rates.set(key, { readBps: last.readBps, writeBps: last.writeBps });
        continue;
      }
      const elapsed = (now - last.at) / 1000;
      if (elapsed < 0.25) {
        rates.set(key, { readBps: last.readBps, writeBps: last.writeBps });
        continue;
      }
      const readBps = counterRate(disk.readBytes, last.read, elapsed);
      const writeBps = counterRate(disk.writtenBytes, last.written, elapsed);
      this.previous.set(key, {
        read: disk.readBytes,
        written: disk.writtenBytes,
        at: now,
        readBps,
        writeBps,
      });
      rates.set(key, { readBps, writeBps });
    }
    for (const key of [...this.previous.keys()]) {
      if (!seen.has(key)) this.previous.delete(key);
    }
    return rates;
  }

  reset(): void {
    this.previous.clear();
  }
}

/** A counter that went backwards was reset (remounted volume), so no rate. */
function counterRate(
  current: number,
  previous: number,
  elapsedSeconds: number,
): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (current < previous || elapsedSeconds <= 0) return null;
  return Math.round((current - previous) / elapsedSeconds);
}

export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds))
    return "--";
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor(total / 3_600) % 24;
  const minutes = Math.floor(total / 60) % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${total % 60}s`;
}

export function gpuLabel(gpu: GpuInfo): string {
  return (
    gpu.name ?? gpu.model ?? gpu.vendor ?? (gpu.pci ? `GPU ${gpu.pci}` : "GPU")
  );
}

export function processMatches(process: ProcessInfo, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    process.name.toLowerCase().includes(needle) ||
    String(process.pid).includes(needle) ||
    (process.user?.toLowerCase().includes(needle) ?? false) ||
    (process.exe?.toLowerCase().includes(needle) ?? false)
  );
}

export function sortProcesses(
  processes: readonly ProcessInfo[],
  key: ProcessSortKey,
  direction: SortDirection,
): ProcessInfo[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...processes].sort((a, b) => {
    switch (key) {
      case "name":
        return a.name.localeCompare(b.name) * factor;
      case "status":
        return a.status.localeCompare(b.status) * factor;
      case "user":
        return (a.user ?? "").localeCompare(b.user ?? "") * factor;
      case "pid":
        return (a.pid - b.pid) * factor;
      case "runTime":
        return (a.runTime - b.runTime) * factor;
      case "memory":
        return (a.memory - b.memory) * factor;
      case "gpu":
        // An unreported GPU reading sorts below a real zero, never above it.
        return ((a.gpu ?? -1) - (b.gpu ?? -1)) * factor;
    }
    return (a.cpu - b.cpu) * factor;
  });
}

/**
 * Splits a command line into arguments without invoking a shell. Quotes are
 * stripped; backslashes are literal so Windows paths survive.
 */
export function parseArguments(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let hasContent = false;
  for (const character of input) {
    if (quote) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      hasContent = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (hasContent) {
        args.push(current);
        current = "";
        hasContent = false;
      }
      continue;
    }
    current += character;
    hasContent = true;
  }
  if (quote) throw new Error("Unclosed quote in arguments.");
  if (hasContent) args.push(current);
  return args;
}

/** Human-readable reasons for anything the OS did not supply. */
export function capabilityNotes(capabilities: Capabilities): string[] {
  const notes: string[] = [];
  if (!capabilities.gpu && capabilities.gpuReason)
    notes.push(capabilities.gpuReason);
  if (!capabilities.gpuUsage && capabilities.gpu) {
    notes.push(
      "GPU usage is not exposed by this driver; memory and identity may still be available.",
    );
  }
  if (!capabilities.gpuMemory && capabilities.gpu) {
    notes.push("GPU memory totals are not exposed by this driver.");
  }
  if (!capabilities.thermal && capabilities.thermalReason)
    notes.push(capabilities.thermalReason);
  if (!capabilities.loadAverage && capabilities.loadAverageReason) {
    notes.push(capabilities.loadAverageReason);
  }
  if (!capabilities.processOwner)
    notes.push("Process owners are not available on this system.");
  if (!capabilities.efficiencyMode && capabilities.efficiencyReason) {
    notes.push(capabilities.efficiencyReason);
  }
  return notes;
}

const MONITOR_INTERVAL_MS = 2_000;
const MONITOR_INTERVAL_EFFICIENCY_MS = 5_000;
const PROCESS_INTERVAL_MS = 2_500;
const PROCESS_INTERVAL_EFFICIENCY_MS = 6_000;

export function monitorIntervalMs(efficiencyMode: boolean): number {
  return efficiencyMode ? MONITOR_INTERVAL_EFFICIENCY_MS : MONITOR_INTERVAL_MS;
}

export function processIntervalMs(efficiencyMode: boolean): number {
  return efficiencyMode ? PROCESS_INTERVAL_EFFICIENCY_MS : PROCESS_INTERVAL_MS;
}
