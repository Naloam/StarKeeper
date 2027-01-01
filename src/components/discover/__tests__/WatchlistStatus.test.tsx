import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicRepo } from "../../../types/discovery";
import {
  compareWatchSnapshots,
  forgetWatchRecord,
  readWatchRecord,
  saveWatchRecord,
  type WatchSnapshot,
} from "../../../services/watchlist.service";
import WatchlistStatus from "../WatchlistStatus";
import { useWatchlistRefresh } from "../../../hooks/useWatchlistRefresh";

const api = vi.hoisted(() => ({ get: vi.fn(), getLatestRelease: vi.fn() }));
vi.mock("../../../services/github.service", () => ({
  createOctokitClient: () => ({ repos: api }),
}));

const repo = {
  id: 1,
  name: "example",
  fullName: "dev/example",
  owner: { login: "dev" },
} as PublicRepo;
const repoData = (archived = false) => ({
  ...repo,
  archived,
  private: false,
  visibility: "public",
});
const releaseData = (id: number) => ({
  id,
  tag_name: `v${id}`,
  published_at: `2026-11-${String(id).padStart(2, "0")}T00:00:00Z`,
});

function WatchRow({ online, userId }: { online: boolean; userId: number }) {
  const result = useWatchlistRefresh({ token: "test", userId, enabled: true, online });
  return (
    <WatchlistStatus
      repo={repo}
      entry={result.getEntry(repo.id)}
      online={online}
      busy={result.busy}
      loading={result.activeId === repo.id}
      onRefresh={() => void result.refresh([repo])}
      onMarkRead={(entry) => result.markRead(repo.id, entry)}
    />
  );
}

function renderWatchlist(online = true, userId = 42) {
  return render(<WatchRow userId={userId} online={online} />);
}

const refresh = () =>
  fireEvent.click(screen.getByRole("button", { name: "刷新 dev/example 的关注状态" }));

beforeEach(() => {
  localStorage.clear();
  api.get.mockReset().mockResolvedValue({ data: repoData() });
  api.getLatestRelease.mockReset().mockResolvedValue({ data: releaseData(1) });
});
afterEach(cleanup);

describe("local Watchlist", () => {
  it("never auto-refreshes, silently establishes a baseline, and persists release and archive changes", async () => {
    const first = renderWatchlist();
    expect(api.get).not.toHaveBeenCalled();

    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    expect(screen.queryByText(/有未读 Release 更新/)).toBeNull();
    expect(readWatchRecord(42, 1)?.snapshot.release?.tag).toBe("v1");

    api.get.mockResolvedValue({ data: repoData(true) });
    api.getLatestRelease.mockResolvedValue({ data: releaseData(2) });
    refresh();
    await screen.findByText(/有未读 Release 更新/);
    expect(screen.getByRole("status").textContent).toContain("归档状态有未读变化");
    first.unmount();

    renderWatchlist();
    expect(screen.getByRole("status").textContent).toContain("最新稳定版：v2");
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("retains an in-memory acknowledgement through storage failures and later refreshes", async () => {
    renderWatchlist();
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");

    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      api.getLatestRelease.mockResolvedValue({ data: releaseData(2) });
      refresh();
      await screen.findByText(/有未读 Release 更新/);
      fireEvent.click(screen.getByRole("button", { name: "将 dev/example 的关注变化标为已读" }));
      expect(screen.getByRole("alert").textContent).toContain("只保留在当前页面");
      expect(screen.queryByText(/有未读 Release 更新/)).toBeNull();
      expect(readWatchRecord(42, 1)?.snapshot.release?.tag).toBe("v1");
    } finally {
      setItem.mockRestore();
    }

    refresh();
    await screen.findByText("本次未发现新版本或归档变化。");
    expect(readWatchRecord(42, 1)?.newRelease).toBe(false);
    expect(readWatchRecord(42, 1)?.snapshot.release?.tag).toBe("v2");
  });

  it("keeps a newer observation from another instance when a slow release lookup finishes last", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(10);
    try {
      render(
        <>
          <div aria-label="Tab A"><WatchRow online={true} userId={42} /></div>
          <div aria-label="Tab B"><WatchRow online={true} userId={42} /></div>
        </>,
      );
      const a = within(screen.getByLabelText("Tab A"));
      const b = within(screen.getByLabelText("Tab B"));
      const check = (tab: typeof a) =>
        fireEvent.click(tab.getByRole("button", { name: "刷新 dev/example 的关注状态" }));
      check(a);
      await a.findByText("已建立基线，本次不计为变化。");

      clock.mockReturnValue(20);
      let finish: () => void = () => {};
      api.getLatestRelease.mockReturnValueOnce(new Promise((resolve) => {
        finish = () => resolve({ data: releaseData(1) });
      }));
      check(a);
      await waitFor(() => expect(api.getLatestRelease).toHaveBeenCalledTimes(2));

      clock.mockReturnValue(30);
      api.get.mockResolvedValue({ data: repoData(true) });
      api.getLatestRelease.mockResolvedValue({ data: releaseData(2) });
      check(b);
      await b.findByText(/归档状态有未读变化/);
      const newer = readWatchRecord(42, 1);
      expect(newer?.snapshot.archived).toBe(true);
      expect(newer?.snapshot.release?.tag).toBe("v2");

      clock.mockReturnValue(40);
      await act(async () => finish());
      await a.findByText("已保留较新的关注状态。");
      expect(a.getByText(/归档状态有未读变化/)).toBeTruthy();
      expect(a.getByRole("status").textContent).toContain("最新稳定版：v2 · 归档状态有未读变化 · 已归档");
      expect(readWatchRecord(42, 1)).toEqual(newer);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([0, -1])("does not acknowledge an unseen observation when wall clock is equal or earlier (%s)", async (delta) => {
    renderWatchlist();
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    api.getLatestRelease.mockResolvedValue({ data: releaseData(2) });
    refresh();
    await screen.findByText(/有未读 Release 更新/);
    const visible = readWatchRecord(42, 1)!;
    const remote = {
      ...visible,
      snapshot: {
        ...visible.snapshot,
        checkedAt: visible.snapshot.checkedAt + delta,
        observedAt: (visible.snapshot.observedAt ?? visible.snapshot.checkedAt) + 1,
        release: { id: 3, tag: "v3", publishedAt: "2026-11-03T00:00:00Z" },
      },
      newRelease: true,
      archiveChanged: true,
    };
    saveWatchRecord(42, 1, remote);
    fireEvent.click(screen.getByRole("button", { name: "将 dev/example 的关注变化标为已读" }));
    expect(readWatchRecord(42, 1)).toEqual(remote);
    expect(screen.getByRole("status").textContent).toContain("v3");
    expect(screen.getByRole("status").textContent).toContain("归档状态有未读变化");
    fireEvent.click(screen.getByRole("button", { name: "将 dev/example 的关注变化标为已读" }));
    expect(readWatchRecord(42, 1)).toEqual({ ...remote, newRelease: false, archiveChanged: false });
  });

  it("does not overwrite an unseen same-time snapshot with different content", async () => {
    renderWatchlist();
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    api.getLatestRelease.mockResolvedValue({ data: releaseData(2) });
    refresh();
    await screen.findByText(/有未读 Release 更新/);
    const visible = readWatchRecord(42, 1)!;
    const remote = { ...visible, snapshot: { ...visible.snapshot, archived: true }, archiveChanged: true };
    saveWatchRecord(42, 1, remote);
    fireEvent.click(screen.getByRole("button", { name: "将 dev/example 的关注变化标为已读" }));
    expect(readWatchRecord(42, 1)).toEqual(remote);
    expect(screen.getByRole("status").textContent).toContain("已归档");
  });

  it("retains a newer cross-tab observation after a failed refresh", async () => {
    renderWatchlist();
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    const visible = readWatchRecord(42, 1)!;
    let fail: (error: unknown) => void = () => {};
    api.getLatestRelease.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    refresh();
    await waitFor(() => expect(api.getLatestRelease).toHaveBeenCalledTimes(2));
    const remote = {
      ...visible,
      newRelease: true,
      snapshot: {
        ...visible.snapshot,
        observedAt: (visible.snapshot.observedAt ?? visible.snapshot.checkedAt) + 1,
        release: { id: 2, tag: "v2", publishedAt: "2026-11-02T00:00:00Z" },
      },
    };
    saveWatchRecord(42, 1, remote);
    await act(async () => fail({ status: 500 }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("v2");
    expect(readWatchRecord(42, 1)).toEqual(remote);
  });

  it("protects a newer saved observation even when the visible one was local-only", async () => {
    renderWatchlist();
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    const older = readWatchRecord(42, 1)!;
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    try {
      api.getLatestRelease.mockResolvedValue({ data: releaseData(2) });
      refresh();
      await screen.findByText(/有未读 Release 更新/);
      expect(screen.getByRole("status").textContent).toContain("v2");
    } finally {
      storage.mockRestore();
    }
    const remote = {
      ...older,
      newRelease: true,
      snapshot: {
        ...older.snapshot,
        observedAt: (older.snapshot.observedAt ?? older.snapshot.checkedAt) + 100000,
        release: { id: 3, tag: "v3", publishedAt: "2026-11-03T00:00:00Z" },
      },
    };
    saveWatchRecord(42, 1, remote);
    fireEvent.click(screen.getByRole("button", { name: "将 dev/example 的关注变化标为已读" }));
    expect(readWatchRecord(42, 1)).toEqual(remote);
    expect(screen.getByRole("status").textContent).toContain("v3");
  });

  it("acknowledges only the rendered local-storage snapshot even before the first refresh", () => {
    const older = {
      snapshot: { checkedAt: 10, archived: false, release: { id: 1, tag: "v1", publishedAt: "2026-11-01T00:00:00Z" } },
      newRelease: true, archiveChanged: false,
    };
    saveWatchRecord(42, 1, older);
    renderWatchlist();
    expect(screen.getByRole("status").textContent).toContain("v1");
    const remote = { ...older, snapshot: { ...older.snapshot, checkedAt: 11, archived: true }, archiveChanged: true };
    saveWatchRecord(42, 1, remote);
    fireEvent.click(screen.getByRole("button", { name: "将 dev/example 的关注变化标为已读" }));
    expect(readWatchRecord(42, 1)).toEqual(remote);
    expect(screen.getByRole("status").textContent).toContain("归档状态有未读变化");
  });

  it("keeps the persisted state when a concurrent observation has identical timing but different release metadata", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(10);
    try {
      render(
        <>
          <div aria-label="Tab A"><WatchRow online={true} userId={42} /></div>
          <div aria-label="Tab B"><WatchRow online={true} userId={42} /></div>
        </>,
      );
      const a = within(screen.getByLabelText("Tab A"));
      const b = within(screen.getByLabelText("Tab B"));
      const check = (tab: typeof a) =>
        fireEvent.click(tab.getByRole("button", { name: "刷新 dev/example 的关注状态" }));
      check(a);
      await a.findByText("已建立基线，本次不计为变化。");
      clock.mockReturnValue(20);
      let finish: () => void = () => {};
      api.getLatestRelease.mockReturnValueOnce(new Promise((resolve) => {
        finish = () => resolve({ data: { ...releaseData(2), tag_name: "v2-old-tag" } });
      }));
      check(a);
      await waitFor(() => expect(api.getLatestRelease).toHaveBeenCalledTimes(2));
      api.getLatestRelease.mockResolvedValue({ data: releaseData(2) });
      check(b);
      await b.findByText(/有未读 Release 更新/);
      const stored = readWatchRecord(42, 1);
      await act(async () => finish());
      expect(readWatchRecord(42, 1)).toEqual(stored);
      expect(a.getByRole("status").textContent).not.toContain("v2-old-tag");
      expect(a.queryByText(/有未读 Release 更新/)).toBeTruthy();
    } finally {
      clock.mockRestore();
    }
  });

  it("shows cached status offline and isolates records between accounts", async () => {
    const view = renderWatchlist();
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    view.unmount();

    const offline = renderWatchlist(false);
    refresh();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("离线，无法刷新");
    expect(screen.getByRole("status").textContent).toContain("v1");
    offline.unmount();

    renderWatchlist(false, 43);
    expect(screen.getByRole("status").textContent).toContain("尚未建立基线");
    forgetWatchRecord(42, 1);
    expect(readWatchRecord(42, 1)).toBeUndefined();
  });

  it("does not overwrite a baseline when GitHub rate-limits the release request", async () => {
    renderWatchlist();
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    const old = readWatchRecord(42, 1);

    api.getLatestRelease.mockRejectedValue({
      status: 403,
      response: { headers: { "x-ratelimit-remaining": "0" } },
    });
    refresh();
    expect((await screen.findByRole("alert")).textContent).toContain("限流");
    expect(readWatchRecord(42, 1)).toEqual(old);
    expect(screen.getByRole("status").textContent).toContain("v1");
  });

  it("establishes a valid no-release baseline and then recognizes the first release", async () => {
    renderWatchlist();
    api.getLatestRelease.mockRejectedValue({ status: 404 });
    refresh();
    await screen.findByText("已建立基线，本次不计为变化。");
    expect(readWatchRecord(42, 1)?.snapshot.release).toBeNull();

    api.getLatestRelease.mockResolvedValue({ data: releaseData(1) });
    refresh();
    await screen.findByText(/有未读 Release 更新/);
  });

  it("does not treat an inaccessible repository as a repository without releases", async () => {
    api.get.mockRejectedValue({ status: 404 });
    renderWatchlist();
    refresh();
    expect((await screen.findByRole("alert")).textContent).toContain("仓库不可访问");
    expect(api.getLatestRelease).not.toHaveBeenCalled();
    expect(readWatchRecord(42, 1)).toBeUndefined();
  });

  it("does not write a result after leaving or removing the repository", async () => {
    let finish: (value: { data: ReturnType<typeof releaseData> }) => void = () => {};
    api.getLatestRelease.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const view = renderWatchlist();
    refresh();
    await waitFor(() => expect(api.getLatestRelease).toHaveBeenCalled());
    const { request } = api.getLatestRelease.mock.calls[0][0];
    view.unmount();
    expect(request.signal.aborted).toBe(true);
    await act(async () => finish({ data: releaseData(1) }));
    expect(readWatchRecord(42, 1)).toBeUndefined();
  });

  it("does not report a fallback to an older stable release as new, and detects unarchiving", () => {
    const old: WatchSnapshot = {
      checkedAt: 1,
      archived: true,
      release: { id: 2, tag: "v2", publishedAt: "2026-11-02T00:00:00Z" },
    };
    const next: WatchSnapshot = {
      checkedAt: 2,
      archived: false,
      release: { id: 1, tag: "v1", publishedAt: "2026-11-01T00:00:00Z" },
    };
    expect(compareWatchSnapshots(old, next)).toEqual({
      snapshot: next,
      newRelease: false,
      archiveChanged: true,
    });
  });
});
