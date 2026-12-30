import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StarredRepo } from "../../types";
import { useAuthStore, useStarsStore } from "../../store";
import { loadSessionStars } from "../session-stars.service";

const mock = vi.hoisted(() => ({
  fetchStars: vi.fn(),
  readCache: vi.fn(),
  writeCache: vi.fn(),
}));
vi.mock("../github.service", () => ({ getAllStarredRepos: mock.fetchStars }));
vi.mock("../browser-cache.service", () => ({
  readCache: mock.readCache,
  writeCache: mock.writeCache,
}));

const user = { id: 42, login: "fixture", name: null, avatarUrl: "" };
const publicRepo = { id: 1, isPrivate: false, visibility: "public" } as StarredRepo;
const privateRepo = { id: 2, isPrivate: true, visibility: "private" } as StarredRepo;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  mock.readCache.mockResolvedValue(undefined);
  mock.writeCache.mockResolvedValue(undefined);
  useAuthStore.getState().logout();
  useAuthStore.getState().login(user, "fixture-old");
});

describe("Stars session isolation", () => {
  it("does not reuse the old token's in-flight request after re-login", async () => {
    const old = deferred<StarredRepo[]>();
    const next = deferred<StarredRepo[]>();
    mock.fetchStars.mockImplementation((token) =>
      token === "fixture-old" ? old.promise : next.promise,
    );
    const first = loadSessionStars("fixture-old", user.id);
    await vi.waitFor(() => expect(mock.fetchStars).toHaveBeenCalledTimes(1));

    useAuthStore.getState().logout();
    useAuthStore.getState().login(user, "fixture-new");
    const second = loadSessionStars("fixture-new", user.id);

    old.resolve([privateRepo]);
    await first;
    expect(useStarsStore.getState().stars).toEqual([]);

    const duplicate = loadSessionStars("fixture-new", user.id);
    next.resolve([publicRepo]);
    await expect(second).resolves.toEqual([publicRepo]);
    await expect(duplicate).resolves.toEqual([publicRepo]);
    expect(mock.fetchStars).toHaveBeenCalledTimes(2);
    expect(useStarsStore.getState().stars).toEqual([publicRepo]);
    expect(mock.writeCache).toHaveBeenCalledExactlyOnceWith("stars-v04:42", [publicRepo]);
  });

  it("clears previous in-memory stars when the same account changes token", async () => {
    mock.fetchStars.mockResolvedValueOnce([privateRepo]);
    await loadSessionStars("fixture-old", user.id);
    expect(useStarsStore.getState().stars).toEqual([privateRepo]);
    expect(mock.writeCache).toHaveBeenCalledWith("stars-v04:42", []);

    useAuthStore.getState().login(user, "fixture-new");
    mock.fetchStars.mockResolvedValueOnce([publicRepo]);
    await expect(loadSessionStars("fixture-new", user.id)).resolves.toEqual([publicRepo]);
    expect(useStarsStore.getState().stars).toEqual([publicRepo]);
  });

  it("starts a fresh request when logging out and back in with the same token", async () => {
    const old = deferred<StarredRepo[]>();
    const progress = vi.fn();
    mock.fetchStars.mockReturnValueOnce(old.promise).mockResolvedValueOnce([publicRepo]);
    const first = loadSessionStars("fixture-old", user.id, progress);
    await vi.waitFor(() => expect(mock.fetchStars).toHaveBeenCalledTimes(1));

    useAuthStore.getState().logout();
    useAuthStore.getState().login(user, "fixture-old");
    await expect(loadSessionStars("fixture-old", user.id)).resolves.toEqual([publicRepo]);
    mock.fetchStars.mock.calls[0]?.[1]?.({ current: 10, hasMore: false });
    old.resolve([privateRepo]);
    await first;
    expect(progress).not.toHaveBeenCalled();
    expect(useStarsStore.getState().stars).toEqual([publicRepo]);
    expect(mock.writeCache).toHaveBeenCalledExactlyOnceWith("stars-v04:42", [publicRepo]);
  });

  it("does not return active session stars to an outdated loader", async () => {
    useAuthStore.getState().login(user, "fixture-new");
    useStarsStore.getState().setStars([privateRepo]);
    await expect(loadSessionStars("fixture-old", user.id)).rejects.toThrow(/会话/);
    expect(mock.fetchStars).not.toHaveBeenCalled();
  });
});
