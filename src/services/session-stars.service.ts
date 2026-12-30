import { useAuthStore, useStarsStore } from "../store";
import type { StarredRepo } from "../types";
import { readCache, writeCache } from "./browser-cache.service";
import { getAllStarredRepos } from "./github.service";

type Progress = (progress: { current: number; hasMore: boolean }) => void;
const inflight = new Map<number, { epoch: number; operation: Promise<StarredRepo[]> }>();

export async function loadSessionStars(
  token: string,
  id: number,
  progress?: Progress,
  refresh = false,
) {
  const { sessionEpoch } = useAuthStore.getState();
  const isCurrentSession = () => {
    const auth = useAuthStore.getState();
    return auth.accessToken === token && auth.user?.id === id && auth.sessionEpoch === sessionEpoch;
  };
  if (!isCurrentSession()) throw new Error("登录会话已切换");
  const current: StarredRepo[] = useStarsStore.getState().stars;
  if (!refresh && current.length) return current;
  const pending = inflight.get(id);
  if (pending?.epoch === sessionEpoch) return pending.operation;
  const load = async () => {
    const key = `stars-v04:${id}`;
    const cached = await readCache<StarredRepo[]>(key);
    if (cached && (!current.length || !navigator.onLine) && isCurrentSession()) {
      useStarsStore.getState().setStars(cached);
    }
    if (!isCurrentSession()) throw new Error("登录会话已切换");
    if (!navigator.onLine && cached) return cached;
    const stars = await getAllStarredRepos(token, progress ? (value) => {
      if (isCurrentSession()) progress(value);
    } : undefined);
    if (isCurrentSession()) {
      useStarsStore.getState().setStars(stars);
      await writeCache(
        key,
        stars.filter((repo) => repo.isPrivate === false && repo.visibility === "public"),
      ).catch(() => undefined);
    }
    return stars;
  };
  const operation = load();
  inflight.set(id, { epoch: sessionEpoch, operation });
  try {
    return await operation;
  } finally {
    if (inflight.get(id)?.operation === operation) inflight.delete(id);
  }
}
