import { describe, expect, it } from "vitest";
import {
  capabilityNotes,
  DiskThroughput,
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
  sumReported,
  type Capabilities,
  type DiskInfo,
  type ProcessInfo,
} from "./model";

const process = (overrides: Partial<ProcessInfo>): ProcessInfo => ({
  pid: 1,
  parent: null,
  name: "node",
  exe: null,
  cpu: 0,
  memory: 0,
  virtualMemory: 0,
  gpu: null,
  status: "Sleeping",
  user: null,
  started: 1,
  runTime: 60,
  ...overrides,
});

const disk = (overrides: Partial<DiskInfo>): DiskInfo => ({
  name: "disk0",
  mount: "/",
  fileSystem: "ext4",
  kind: "SSD",
  total: 1_000,
  available: 400,
  removable: false,
  readBytes: 0,
  writtenBytes: 0,
  ...overrides,
});

const capabilities: Capabilities = {
  gpu: false,
  gpuUsage: false,
  gpuMemory: false,
  gpuReason: "No GPU was reported by the operating system.",
  thermal: true,
  thermalReason: null,
  loadAverage: false,
  loadAverageReason: "Windows does not report a system load average.",
  diskIo: true,
  networkSpeed: false,
  processOwner: false,
  efficiencyMode: true,
  efficiencyReason: null,
};

describe("task manager model", () => {
  it("sorts processes by the requested column without mutating the input", () => {
    const input = [
      process({ pid: 3, name: "zeta", cpu: 2 }),
      process({ pid: 1, name: "alpha", cpu: 40 }),
      process({ pid: 2, name: "beta", cpu: 10 }),
    ];
    expect(
      sortProcesses(input, "cpu", "desc").map((entry) => entry.pid),
    ).toEqual([1, 2, 3]);
    expect(
      sortProcesses(input, "name", "asc").map((entry) => entry.name),
    ).toEqual(["alpha", "beta", "zeta"]);
    expect(input.map((entry) => entry.pid)).toEqual([3, 1, 2]);
  });

  it("sorts GPU usage with unreported readings last", () => {
    const input = [
      process({ pid: 1, gpu: null }),
      process({ pid: 2, gpu: 0 }),
      process({ pid: 3, gpu: 42.5 }),
    ];
    expect(
      sortProcesses(input, "gpu", "desc").map((entry) => entry.pid),
    ).toEqual([3, 2, 1]);
    expect(
      sortProcesses(input, "gpu", "asc").map((entry) => entry.pid),
    ).toEqual([1, 2, 3]);
  });

  it("filters by name, pid, owner and executable path", () => {
    const entry = process({
      pid: 4242,
      name: "Code",
      user: "ada",
      exe: "C:\\Program Files\\Code\\Code.exe",
    });
    expect(processMatches(entry, "code")).toBe(true);
    expect(processMatches(entry, "4242")).toBe(true);
    expect(processMatches(entry, "ada")).toBe(true);
    expect(processMatches(entry, "program files")).toBe(true);
    expect(processMatches(entry, "firefox")).toBe(false);
    expect(processMatches(entry, "  ")).toBe(true);
  });

  it("never renders an unreported metric as zero", () => {
    expect(percent(null)).toBe("--");
    expect(percent(Number.NaN)).toBe("--");
    expect(percent(12.34)).toBe("12.3%");
    expect(rate(null)).toBe("--");
    expect(rate(2048)).toBe("2.0 KB/s");
    expect(linkSpeed(null)).toBe("--");
    expect(linkSpeed(1_000_000_000)).toBe("953.7 Mbps");
    expect(ratio(4, 0)).toBe(0);
    expect(duration(90)).toBe("1m 30s");
  });

  it("parses arguments without a shell and keeps quoted Windows paths", () => {
    expect(parseArguments("")).toEqual([]);
    expect(parseArguments("--flag value")).toEqual(["--flag", "value"]);
    expect(
      parseArguments('"C:\\Program Files\\App.exe" --x "two words"'),
    ).toEqual(["C:\\Program Files\\App.exe", "--x", "two words"]);
    expect(parseArguments("'single quoted'")).toEqual(["single quoted"]);
    expect(() => parseArguments('"unclosed')).toThrow("Unclosed quote");
  });

  it("reports only real capability reasons", () => {
    const notes = capabilityNotes(capabilities);
    expect(notes).toContain("No GPU was reported by the operating system.");
    expect(notes).toContain("Windows does not report a system load average.");
    expect(notes).not.toContain(
      "GPU memory totals are not exposed by this driver.",
    );
    const withGpu = { ...capabilities, gpu: true, gpuReason: null };
    expect(capabilityNotes(withGpu)).not.toContain(
      "No GPU was reported by the operating system.",
    );
    expect(
      capabilityNotes({
        ...withGpu,
        gpuUsage: true,
        gpuMemory: true,
        loadAverage: true,
        loadAverageReason: null,
        processOwner: true,
      }),
    ).toEqual([]);
  });

  it("labels a GPU from real identity fields", () => {
    expect(
      gpuLabel({
        name: "NVIDIA GeForce RTX 4070",
        vendor: "NVIDIA",
        model: "GeForce RTX 4070",
        pci: "0000:01:00.0",
        usage: 10,
        usedMemory: 1024,
        totalMemory: 8192,
      }),
    ).toBe("NVIDIA GeForce RTX 4070");
    expect(
      gpuLabel({
        name: null,
        vendor: null,
        model: null,
        pci: "0000:01:00.0",
        usage: null,
        usedMemory: null,
        totalMemory: null,
      }),
    ).toBe("GPU 0000:01:00.0");
  });

  it("sums only reported values and keeps unsampled metrics null", () => {
    expect(sumReported([])).toBeNull();
    expect(sumReported([null, null])).toBeNull();
    expect(sumReported([100, null, 50])).toBe(150);
    expect(sumReported([0, null])).toBe(0);
    expect(sumReported([Number.NaN, 12])).toBe(12);
    expect(sumReported([-5, 10])).toBe(10);
  });

  it("derives disk throughput from cumulative counters only after a real interval", () => {
    const tracker = new DiskThroughput();
    const first = tracker.sample([disk({ readBytes: 1_000, writtenBytes: 500 })], 0);
    expect(first.get(diskKey(disk({})))).toEqual({
      readBps: null,
      writeBps: null,
    });

    const unchanged = tracker.sample(
      [disk({ readBytes: 1_000, writtenBytes: 500 })],
      2_000,
    );
    expect(unchanged.get(diskKey(disk({})))?.readBps).toBeNull();

    const changed = tracker.sample(
      [disk({ readBytes: 5_000, writtenBytes: 1_500 })],
      6_000,
    );
    expect(changed.get(diskKey(disk({})))).toEqual({
      readBps: 667,
      writeBps: 167,
    });

    const held = tracker.sample(
      [disk({ readBytes: 5_000, writtenBytes: 1_500 })],
      8_000,
    );
    expect(held.get(diskKey(disk({})))?.readBps).toBe(667);
  });

  it("ignores a remounted volume counter reset and drops vanished disks", () => {
    const tracker = new DiskThroughput();
    tracker.sample([disk({ readBytes: 9_000 })], 0);
    const reset = tracker.sample([disk({ readBytes: 10 })], 5_000);
    expect(reset.get(diskKey(disk({})))?.readBps).toBeNull();

    tracker.sample([], 10_000);
    const remounted = tracker.sample([disk({ readBytes: 1_010 })], 11_000);
    expect(remounted.get(diskKey(disk({})))?.readBps).toBeNull();
  });
});
