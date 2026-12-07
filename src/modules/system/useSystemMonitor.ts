import { usePreferencesStore } from "@/modules/settings/preferences";
import { subscribeWindowPresentation } from "@/modules/terminal/ghostty/windowPresentation";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DiskThroughput,
  monitorIntervalMs,
  processIntervalMs,
  ratio,
  sumReported,
  type DiskRates,
  type ProcessInfo,
  type Summary,
} from "./model";

export type MonitorHistory = {
  cpu: number[];
  memory: number[];
  gpu: (number | null)[];
  diskRead: (number | null)[];
  diskWrite: (number | null)[];
  networkDown: (number | null)[];
  networkUp: (number | null)[];
};

const EMPTY_HISTORY: MonitorHistory = {
  cpu: [],
  memory: [],
  gpu: [],
  diskRead: [],
  diskWrite: [],
  networkDown: [],
  networkUp: [],
};

/**
 * Polls the native Task Manager while the panel is visible. GPU and process
 * handles are created on the first sample and released on unmount, so a closed
 * panel costs no extra RAM.
 */
export function useSystemMonitor(enabled = true) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [history, setHistory] = useState<MonitorHistory>(EMPTY_HISTORY);
  const [diskRates, setDiskRates] = useState<ReadonlyMap<string, DiskRates>>(
    () => new Map(),
  );
  const [error, setError] = useState("");
  const efficiencyMode = usePreferencesStore((state) => state.efficiencyMode);
  const throughput = useRef(new DiskThroughput());
  const resample = useRef<() => void>(() => {});
  const refresh = useCallback(() => resample.current(), []);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let summaryBusy = false;
    let processBusy = false;
    let summaryTimer: ReturnType<typeof setInterval> | undefined;
    let processTimer: ReturnType<typeof setInterval> | undefined;

    const sampleSummary = async () => {
      if (disposed || summaryBusy) return;
      summaryBusy = true;
      try {
        const next = await invoke<Summary>("system_monitor_summary");
        if (disposed) return;
        setSummary(next);
        setError("");
        const gpuUsage = next.gpus
          .map((gpu) => gpu.usage)
          .filter((usage): usage is number => usage !== null);
        const rates = throughput.current.sample(next.disks, next.sampledAt);
        setDiskRates(rates);
        const nextDiskRead = sumReported(
          [...rates.values()].map((entry) => entry.readBps),
        );
        const nextDiskWrite = sumReported(
          [...rates.values()].map((entry) => entry.writeBps),
        );
        const nextNetworkDown = sumReported(
          next.networks.map((net) => net.receiveBps),
        );
        const nextNetworkUp = sumReported(
          next.networks.map((net) => net.transmitBps),
        );
        setHistory((previous) => ({
          cpu: [...previous.cpu.slice(-59), next.cpu.globalUsage],
          memory: [
            ...previous.memory.slice(-59),
            ratio(next.memory.used, next.memory.total) * 100,
          ],
          gpu: [
            ...previous.gpu.slice(-59),
            gpuUsage.length > 0
              ? gpuUsage.reduce((sum, value) => sum + value, 0) /
                gpuUsage.length
              : null,
          ],
          diskRead: [...previous.diskRead.slice(-59), nextDiskRead],
          diskWrite: [...previous.diskWrite.slice(-59), nextDiskWrite],
          networkDown: [...previous.networkDown.slice(-59), nextNetworkDown],
          networkUp: [...previous.networkUp.slice(-59), nextNetworkUp],
        }));
      } catch (cause) {
        if (!disposed) setError(String(cause));
      } finally {
        summaryBusy = false;
      }
    };

    const sampleProcesses = async () => {
      if (disposed || processBusy) return;
      processBusy = true;
      try {
        const next = await invoke<ProcessInfo[]>("system_monitor_processes");
        if (!disposed) setProcesses(next);
      } catch (cause) {
        if (!disposed) setError(String(cause));
      } finally {
        processBusy = false;
      }
    };

    const start = () => {
      void sampleSummary();
      void sampleProcesses();
      resample.current = start;
      clearInterval(summaryTimer);
      clearInterval(processTimer);
      summaryTimer = setInterval(
        () => void sampleSummary(),
        monitorIntervalMs(efficiencyMode),
      );
      processTimer = setInterval(
        () => void sampleProcesses(),
        processIntervalMs(efficiencyMode),
      );
    };

    const unsubscribe = subscribeWindowPresentation((state) => {
      clearInterval(summaryTimer);
      clearInterval(processTimer);
      summaryTimer = undefined;
      processTimer = undefined;
      if (state.visible) start();
    });

    return () => {
      disposed = true;
      resample.current = () => {};
      clearInterval(summaryTimer);
      clearInterval(processTimer);
      unsubscribe();
      throughput.current.reset();
      void invoke("system_monitor_close").catch(() => {});
    };
  }, [enabled, efficiencyMode]);

  return { summary, processes, history, diskRates, error, refresh };
}
