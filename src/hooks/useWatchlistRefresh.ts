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
  type WatchSnapshot,
} from "../services/watchlist.service";

export interface WatchlistEntry {
  record?: WatchRecord;
  message?: string;
  failure?: string;
  localOnly?: boolean;
}

/** observedAt is the metadata observation time; checkedAt may be later or
 * even move backward with the wall clock. Legacy records only have checkedAt. */
function observation(snapshot: WatchSnapshot): number {
  return snapshot.observedAt ?? snapshot.checkedAt;
}

function sameSnapshotContent(left: WatchSnapshot, right: WatchSnapshot): boolean {
  return left.archived === right.archived &&
    left.release?.id === right.release?.id &&
    left.release?.tag === right.release?.tag &&
    left.release?.publishedAt === right.release?.publishedAt;
}

function sameSnapshot(left: WatchSnapshot, right: WatchSnapshot): boolean {
  return left.observedAt === right.observedAt &&
    left.checkedAt === right.checkedAt && sameSnapshotContent(left, right);
}

/** A failed storage write may leave an acknowledged result only in memory.
 * Keep it for the identical observation, but never prefer it to a newer or
 * conflicting equal-time observation saved by another tab. */
function latestEntry(cached: WatchlistEntry, stored?: WatchRecord): WatchlistEntry {
  if (!stored) return cached;
  if (!cached.record) return { record: stored };
  const cachedTime = observation(cached.record.snapshot);
  const storedTime = observation(stored.snapshot);
  if (cachedTime > storedTime ||
      (cachedTime === storedTime && cached.localOnly &&
        sameSnapshot(cached.record.snapshot, stored.snapshot))) return cached;
  return { record: stored };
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

  function markRead(repoId: number, entry: WatchlistEntry) {
    if (!enabled || pending.current) return;
    const record = entry.record;
    if (!record || (!record.newRelease && !record.archiveChanged)) return;

    const latest = latestEntry(entry, readWatchRecord(userId, repoId));
    const currentRecord = latest.record ?? record;
    if (!sameSnapshot(currentRecord.snapshot, record.snapshot) ||
        (currentRecord.newRelease && !record.newRelease) ||
        (currentRecord.archiveChanged && !record.archiveChanged)) {
      // Never clear a newer or conflicting observation (or an unread flag)
      // which has not yet been shown to the person clicking Mark as read.
      setEntries((current) => ({ ...current, [repoId]: {
        ...latest, message: "关注状态已更新，请查看后再次标为已读。",
      } }));
      return;
    }
    persistEntry(repoId, { ...currentRecord, newRelease: false, archiveChanged: false });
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
        const cached = latestEntry(getEntry(repo.id), readWatchRecord(userId, repo.id));
        setEntries((current) => ({ ...current, [repo.id]: {
          record: cached.record, localOnly: cached.localOnly,
        } }));
        try {
          const snapshot = await fetchWatchSnapshot(token, repo, signal);
          if (signal.aborted) {
            stopped = "cancelled";
            break;
          }
          const latest = latestEntry(cached, readWatchRecord(userId, repo.id));
          const previous = latest.record;
          const previousObservation = previous?.snapshot.observedAt;
          // If clocks give indistinguishable observation times but the snapshots
          // differ, do not overwrite a persisted observation or invent a delta.
          const conflictingTie = !!previous && previousObservation !== undefined &&
            previousObservation === snapshot.observedAt &&
            !sameSnapshotContent(previous.snapshot, snapshot);
          if (previous && previousObservation !== undefined && snapshot.observedAt !== undefined &&
              (previousObservation > snapshot.observedAt || conflictingTie)) {
            setEntries((current) => ({
              ...current,
              [repo.id]: {
                record: previous,
                localOnly: latest.localOnly,
                message: conflictingTie ? "已保留同一时刻的关注状态，请稍后重试。" : "已保留较新的关注状态。",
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
          const latest = latestEntry(cached, readWatchRecord(userId, repo.id));
          setEntries((current) => ({
            ...current,
            [repo.id]: {
              record: latest.record, localOnly: latest.localOnly,
              failure: watchErrorMessage(error, navigator.onLine),
            },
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
