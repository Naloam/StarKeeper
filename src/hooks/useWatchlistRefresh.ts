import { useEffect, useRef, useState } from "react";
import type { PublicRepo } from "../types/discovery";
import {
  compareWatchSnapshots,
  fetchWatchSnapshot,
  isWatchRateLimit,
  readWatchRecord,
  saveWatchRecord,
  watchErrorMessage,
  type WatchRecord,
} from "../services/watchlist.service";

export interface WatchlistEntry {
  record?: WatchRecord;
  message?: string;
  failure?: string;
}

interface BatchProgress {
  successful: number;
  failed: number;
  unchecked: readonly PublicRepo[];
  stopped?: "rate-limit" | "offline" | "cancelled";
}

export function useWatchlistRefresh({
  token,
  userId,
  enabled,
  online,
}: {
  token: string;
  userId: number;
  enabled: boolean;
  online: boolean;
}) {
  const [entries, setEntries] = useState<Record<number, WatchlistEntry>>({});
  const [batch, setBatch] = useState<BatchProgress>();
  const [activeId, setActiveId] = useState<number>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const cancel = () => pending.current?.abort();

  useEffect(() => {
    return () => pending.current?.abort();
  }, [enabled, token, userId]);

  function getEntry(repoId: number): WatchlistEntry {
    return entries[repoId] ?? { record: readWatchRecord(userId, repoId) };
  }

  function forgetEntry(repoId: number) {
    setEntries((previous) => {
      const next = { ...previous };
      delete next[repoId];
      return next;
    });
  }

  async function refresh(
    repos: readonly PublicRepo[],
    batchMode = false,
    prior?: Pick<BatchProgress, "successful" | "failed">,
  ) {
    if (!enabled || !online || !navigator.onLine || pending.current || !repos.length) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    let successful = prior?.successful ?? 0;
    let failed = prior?.failed ?? 0;
    let processed = 0;
    let stopped: BatchProgress["stopped"];
    const report = () => {
      if (batchMode) {
        setBatch({
          successful,
          failed,
          unchecked: repos.slice(processed),
          stopped,
        });
      }
    };

    setBusy(true);
    report();

    try {
      for (const repo of repos) {
        if (signal.aborted || !navigator.onLine) {
          stopped = signal.aborted ? "cancelled" : "offline";
          break;
        }
        setActiveId(repo.id);
        const cached = getEntry(repo.id).record;
        setEntries((current) => ({ ...current, [repo.id]: { record: cached } }));
        try {
          const snapshot = await fetchWatchSnapshot(token, repo, signal);
          if (signal.aborted) {
            stopped = "cancelled";
            break;
          }
          const previous = readWatchRecord(userId, repo.id) ?? cached;
          const record = compareWatchSnapshots(previous?.snapshot, snapshot);
          const message = !previous
            ? "已建立基线，本次不计为变化。"
            : !record.newRelease && !record.archiveChanged
              ? "未发现新版本或归档变化。"
              : undefined;
          let failure: string | undefined;
          try {
            saveWatchRecord(userId, repo.id, record);
          } catch {
            failure = "浏览器存储不可用，本次结果只保留在当前页面。";
          }
          setEntries((current) => ({ ...current, [repo.id]: { record, message, failure } }));
          successful++;
        } catch (error) {
          if (signal.aborted) {
            stopped = "cancelled";
            break;
          }
          if (!navigator.onLine) stopped = "offline";
          else if (isWatchRateLimit(error)) stopped = "rate-limit";
          setEntries((current) => ({
            ...current,
            [repo.id]: { record: cached, failure: watchErrorMessage(error, navigator.onLine) },
          }));
          if (stopped) break;
          failed++;
        }
        processed++;
        report();
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        report();
        setActiveId(undefined);
        setBusy(false);
      }
    }
  }

  function resume(repos: readonly PublicRepo[]) {
    if (batch?.stopped) return refresh(repos, true, batch);
  }

  return { getEntry, forgetEntry, refresh, resume, cancel, activeId, busy, batch };
}
