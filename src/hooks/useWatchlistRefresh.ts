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
  localOnly?: boolean;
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

  function persistEntry(repoId: number, record: WatchRecord, message?: string) {
    let localOnly = false;
    try {
      saveWatchRecord(userId, repoId, record);
    } catch {
      localOnly = true;
    }
    const failure = localOnly ? "浏览器存储不可用，本次结果只保留在当前页面。" : undefined;
    setEntries((current) => ({ ...current, [repoId]: { record, message, failure, localOnly } }));
  }

  function markRead(repoId: number) {
    if (!enabled || pending.current) return;
    const entry = getEntry(repoId);
    const record = entry.record;
    if (!record || (!record.newRelease && !record.archiveChanged)) return;

    const stored = entry.localOnly ? undefined : readWatchRecord(userId, repoId);
    if (stored && stored.snapshot.checkedAt > record.snapshot.checkedAt) {
      // Another tab checked this repo after the result shown here.
      setEntries((current) => ({ ...current, [repoId]: { record: stored } }));
      return;
    }
    persistEntry(repoId, { ...record, newRelease: false, archiveChanged: false });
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
        const { record: cached, localOnly } = getEntry(repo.id);
        setEntries((current) => ({ ...current, [repo.id]: { record: cached, localOnly } }));
        try {
          const snapshot = await fetchWatchSnapshot(token, repo, signal);
          if (signal.aborted) {
            stopped = "cancelled";
            break;
          }
          const stored = readWatchRecord(userId, repo.id);
          const preferCache = localOnly && !!cached && (
            !stored ||
            (cached.snapshot.observedAt ?? cached.snapshot.checkedAt) >=
              (stored.snapshot.observedAt ?? stored.snapshot.checkedAt)
          );
          const previous = preferCache ? cached : stored ?? cached;
          const previousObservation = previous?.snapshot.observedAt;
          if (previous && previousObservation !== undefined && snapshot.observedAt !== undefined &&
              previousObservation > snapshot.observedAt) {
            setEntries((current) => ({
              ...current,
              [repo.id]: {
                record: previous,
                localOnly: preferCache,
                message: "已保留较新的关注状态。",
              },
            }));
            successful++;
            processed++;
            report();
            continue;
          }
          const delta = compareWatchSnapshots(previous?.snapshot, snapshot);
          const message = !previous
            ? "已建立基线，本次不计为变化。"
            : !delta.newRelease && !delta.archiveChanged
              ? "本次未发现新版本或归档变化。"
              : undefined;
          persistEntry(
            repo.id,
            {
              snapshot,
              newRelease: delta.newRelease || !!previous?.newRelease,
              archiveChanged: delta.archiveChanged || !!previous?.archiveChanged,
            },
            message,
          );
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
            [repo.id]: { record: cached, localOnly, failure: watchErrorMessage(error, navigator.onLine) },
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

  return { getEntry, forgetEntry, markRead, refresh, resume, cancel, activeId, busy, batch };
}
