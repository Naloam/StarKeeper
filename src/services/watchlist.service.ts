import type { PublicRepo } from "../types/discovery";
import { createOctokitClient } from "./github.service";

interface Release {
  id: number;
  tag: string;
  publishedAt: string;
}

export interface WatchSnapshot {
  checkedAt: number;
  observedAt?: number;
  archived: boolean;
  release: Release | null;
}

export interface WatchRecord {
  snapshot: WatchSnapshot;
  newRelease: boolean;
  archiveChanged: boolean;
}

type WatchedRepo = Pick<PublicRepo, "id" | "name" | "owner">;

function watchKey(userId: number, repoId: number) {
  return `starkeeper-watch-v1:${userId}:${repoId}`;
}

export function readWatchRecord(userId: number, repoId: number): WatchRecord | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(watchKey(userId, repoId)) ?? "null");
    const snapshot = value?.snapshot;
    const release = snapshot?.release;
    if (
      typeof snapshot?.checkedAt === "number" &&
      Number.isFinite(snapshot.checkedAt) &&
      (snapshot.observedAt === undefined || Number.isFinite(snapshot.observedAt)) &&
      typeof snapshot.archived === "boolean" &&
      typeof value.newRelease === "boolean" &&
      typeof value.archiveChanged === "boolean" &&
      (release === null ||
        (Number.isSafeInteger(release?.id) &&
          typeof release.tag === "string" &&
          typeof release.publishedAt === "string" &&
          Number.isFinite(Date.parse(release.publishedAt))))
    ) {
      return value;
    }
  } catch {
    // A missing, damaged, or inaccessible record starts with a fresh baseline.
  }
}

export function saveWatchRecord(userId: number, repoId: number, value: WatchRecord) {
  localStorage.setItem(watchKey(userId, repoId), JSON.stringify(value));
}

export function forgetWatchRecord(userId: number, repoId: number) {
  localStorage.removeItem(watchKey(userId, repoId));
}

interface WatchError {
  status?: number;
  message?: string;
  response?: { headers?: Record<string, string | number | undefined> };
}

export function isWatchRateLimit(error: unknown) {
  const { status, message, response } = (error ?? {}) as WatchError;
  const headers = response?.headers;
  return (
    status === 429 ||
    (status === 403 &&
      (String(headers?.["x-ratelimit-remaining"]) === "0" ||
        headers?.["retry-after"] !== undefined ||
        /rate limit|abuse/i.test(message ?? "")))
  );
}

export function watchErrorMessage(error: unknown, online: boolean) {
  if (!online) return "当前离线。仍显示上次成功结果（如有）。";
  const { status } = (error ?? {}) as WatchError;
  if (isWatchRateLimit(error)) return "GitHub 请求已限流，请稍后重试。未覆盖上次结果。";
  if (status === 401) return "GitHub 授权已失效，请重新登录。";
  if (status === 403 || status === 404)
    return "仓库不可访问，可能已改名或不再公开。未覆盖上次结果。";
  return "暂时无法刷新关注状态。未覆盖上次结果。";
}

export async function fetchWatchSnapshot(
  token: string,
  saved: WatchedRepo,
  signal: AbortSignal,
): Promise<WatchSnapshot> {
  const { repos } = createOctokitClient(token);
  const request = { signal };
  const { data: repo } = await repos.get({
    owner: saved.owner.login,
    repo: saved.name,
    request,
  });
  if (repo.id !== saved.id || repo.private || (repo.visibility && repo.visibility !== "public")) {
    throw Object.assign(new Error("The saved public repository is no longer available"), {
      status: 404,
    });
  }

  // The release lookup can finish much later than this metadata observation.
  const observedAt = performance.timeOrigin + performance.now();
  let release: Release | null = null;
  try {
    const { data } = await repos.getLatestRelease({
      owner: repo.owner.login,
      repo: repo.name,
      request,
    });
    release = {
      id: data.id,
      tag: data.tag_name,
      publishedAt: data.published_at ?? data.created_at,
    };
  } catch (error) {
    // This endpoint returns 404 for repositories without a stable release.
    if ((error as WatchError | null)?.status !== 404 || signal.aborted) throw error;
  }
  return { archived: repo.archived, release, checkedAt: Date.now(), observedAt };
}

export function compareWatchSnapshots(
  previous: WatchSnapshot | undefined,
  snapshot: WatchSnapshot,
): WatchRecord {
  const release = snapshot.release;
  const oldRelease = previous?.release;
  const timestamp = release ? Date.parse(release.publishedAt) : 0;
  const oldTimestamp = oldRelease ? Date.parse(oldRelease.publishedAt) : 0;
  return {
    snapshot,
    archiveChanged: !!previous && previous.archived !== snapshot.archived,
    newRelease:
      !!previous &&
      !!release &&
      (!oldRelease ||
        (release.id !== oldRelease.id &&
          (timestamp > oldTimestamp ||
            (timestamp === oldTimestamp && release.id > oldRelease.id)))),
  };
}
