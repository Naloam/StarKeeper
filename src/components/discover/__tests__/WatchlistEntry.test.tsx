import { act, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DiscoverPage from "../../../pages/DiscoverPage";
import { readWatchRecord } from "../../../services/watchlist.service";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  getLatestRelease: vi.fn(),
  getPublicProject: vi.fn(),
}));

vi.mock("../../../services/github.service", () => ({
  createOctokitClient: () => ({ repos: api }),
}));
vi.mock("../../../components/layout/MainLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("../../../store", () => {
  const state = { stars: [], metadata: {}, collections: [], addStar: vi.fn() };
  return {
    useAuthStore: () => ({ accessToken: "test", user: { id: 42, login: "dev" } }),
    useStarsStore: (select: (value: typeof state) => unknown) => select(state),
  };
});
vi.mock("../../../services/project-match.service", () => ({
  getPublicProject: api.getPublicProject,
}));
vi.mock("../../../services/session-stars.service", () => ({
  loadSessionStars: async () => [],
}));
vi.mock("../../../services/discovery.service", () => ({
  buildQueries: () => [],
  dedupeCandidates: (value: unknown) => value,
  discoverRepos: async () => ({ repos: [] }),
}));

const savedRepo = (id: number, name: string) => ({
  id,
  name,
  fullName: `dev/${name}`,
  owner: { login: "dev" },
  htmlUrl: `https://github.com/dev/${name}`,
  topics: [],
  stargazersCount: 0,
  createdAt: "",
  pushedAt: "",
});

const first = savedRepo(1, "example");
const second = savedRepo(2, "second");
const third = savedRepo(3, "third");
const open = (...saved: ReturnType<typeof savedRepo>[]) => {
  localStorage.setItem("starkeeper-discover-v1:42", JSON.stringify({ saved }));
  render(<DiscoverPage />);
  fireEvent.click(screen.getByRole("button", { name: `本地收藏 (${saved.length})` }));
};

const batchButton = () => screen.getByRole("button", { name: "一键刷新本地收藏" });
const resumeButton = () => screen.getByRole("button", { name: "继续刷新未完成项" });
const batchStatus = () => screen.getByRole("status", { name: "批量刷新进度" });

beforeEach(() => {
  api.get.mockReset().mockImplementation(async ({ repo }) => {
    const item = [first, second, third].find((candidate) => candidate.name === repo);
    return { data: { ...item, archived: false } };
  });
  api.getLatestRelease.mockReset().mockRejectedValue({ status: 404 });
  api.getPublicProject.mockReset();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

it("opens the watch controls from existing local favorites and removes the baseline on unsave", async () => {
  open(first);
  expect(api.get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "刷新 dev/example 的关注状态" }));
  await screen.findByText("已建立基线，本次不计为变化。");
  expect(readWatchRecord(42, 1)?.snapshot.release).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "取消收藏" }));
  expect(screen.getByText("还没有收藏的项目。")).toBeTruthy();
  expect(readWatchRecord(42, 1)).toBeUndefined();
});

it("resumes after a rate limit without re-requesting completed repositories", async () => {
  const calls: string[] = [];
  let finishFirst: () => void = () => {};
  api.getLatestRelease.mockImplementation(async ({ repo }) => {
    calls.push(repo);
    if (repo === first.name) {
      return new Promise((resolve) => {
        finishFirst = () =>
          resolve({
            data: {
              id: 5,
              tag_name: "v5",
              published_at: "2026-11-05T00:00:00Z",
            },
          });
      });
    }
    throw { status: 429 };
  });
  open(first, second, third);
  fireEvent.click(batchButton());

  await waitFor(() => expect(calls).toEqual(["example"]));
  expect(api.get).toHaveBeenCalledTimes(1);
  expect((batchButton() as HTMLButtonElement).disabled).toBe(true);
  expect(
    (screen.getByRole("button", { name: "刷新 dev/third 的关注状态" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);

  await act(async () => finishFirst());
  await screen.findByText(/GitHub 限流，已停止后续请求/);
  expect(batchStatus().textContent).toContain("成功 1，失败 0，未完成 2");
  expect(batchStatus().textContent).toContain("dev/second");
  expect(batchStatus().textContent).toContain("dev/third");
  expect(calls).toEqual(["example", "second"]);
  expect(readWatchRecord(42, 1)?.snapshot.release?.tag).toBe("v5");
  expect(readWatchRecord(42, 2)).toBeUndefined();
  expect(readWatchRecord(42, 3)).toBeUndefined();

  api.getLatestRelease.mockRejectedValue({ status: 404 });
  fireEvent.click(resumeButton());
  await screen.findByText(/共 3 项：成功 3，失败 0，未完成 0/);
  expect(api.get.mock.calls.map(([request]) => request.repo)).toEqual([
    "example", "second", "second", "third",
  ]);
  expect(readWatchRecord(42, 1)?.snapshot.release?.tag).toBe("v5");
});

it("continues after an ordinary repository failure", async () => {
  api.get.mockRejectedValueOnce({ status: 404 });
  open(first, second);
  fireEvent.click(batchButton());
  await screen.findByText(/成功 1，失败 1，未完成 0/);
  expect(api.get.mock.calls.map(([request]) => request.repo)).toEqual(["example", "second"]);
  expect(readWatchRecord(42, 1)).toBeUndefined();
  expect(readWatchRecord(42, 2)?.snapshot.release).toBeNull();
});

it("cancels active and remaining work when requested, without writing a baseline", async () => {
  let finish: () => void = () => {};
  api.getLatestRelease.mockReturnValue(
    new Promise((resolve) => {
      finish = () =>
        resolve({ data: { id: 1, tag_name: "v1", published_at: "2026-11-01T00:00:00Z" } });
    }),
  );
  open(first, second);
  fireEvent.click(batchButton());
  await waitFor(() => expect(api.getLatestRelease).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "停止刷新" }));
  expect(api.getLatestRelease.mock.calls[0][0].request.signal.aborted).toBe(true);
  await act(async () => finish());
  await screen.findByText(/已停止刷新/);
  expect(batchStatus().textContent).toContain("未完成 2");
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(readWatchRecord(42, 1)).toBeUndefined();

  api.getLatestRelease.mockRejectedValue({ status: 404 });
  fireEvent.click(resumeButton());
  await screen.findByText(/共 2 项：成功 2，失败 0，未完成 0/);
  expect(api.get.mock.calls.map(([request]) => request.repo)).toEqual([
    "example", "example", "second",
  ]);
});

it("stops on a mid-batch disconnect and preserves the checked result", async () => {
  const online = vi.spyOn(Navigator.prototype, "onLine", "get").mockReturnValue(true);
  let finish: () => void = () => {};
  api.getLatestRelease.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () =>
        resolve({ data: { id: 1, tag_name: "v1", published_at: "2026-11-01T00:00:00Z" } });
    }),
  );
  open(first, second);
  fireEvent.click(batchButton());
  await waitFor(() => expect(api.getLatestRelease).toHaveBeenCalledTimes(1));

  online.mockReturnValue(false);
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
    finish();
  });
  await screen.findByText(/网络已断开，已停止后续请求/);
  expect(batchStatus().textContent).toContain("成功 1，失败 0，未完成 1");
  expect(batchStatus().textContent).toContain("dev/second");
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(readWatchRecord(42, 1)?.snapshot.release?.tag).toBe("v1");
  expect((batchButton() as HTMLButtonElement).disabled).toBe(true);
  expect((resumeButton() as HTMLButtonElement).disabled).toBe(true);
  online.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(api.get).toHaveBeenCalledTimes(1);
  fireEvent.click(resumeButton());
  await screen.findByText(/共 2 项：成功 2，失败 0，未完成 0/);
  expect(api.get.mock.calls.map(([request]) => request.repo)).toEqual(["example", "second"]);
});

it("does not resume repositories removed from local favorites", async () => {
  api.get.mockRejectedValueOnce({ status: 429 });
  open(first, second);
  fireEvent.click(batchButton());
  await screen.findByText(/GitHub 限流，已停止后续请求/);
  fireEvent.click(screen.getAllByRole("button", { name: "取消收藏" })[0]);
  expect(batchStatus().textContent).toContain("共 1 项");
  fireEvent.click(resumeButton());
  await screen.findByText(/共 1 项：成功 1，失败 0，未完成 0/);
  expect(api.get.mock.calls.map(([request]) => request.repo)).toEqual(["example", "second"]);
  expect(readWatchRecord(42, 1)).toBeUndefined();
});

it("keeps unread changes through another batch and reload, until explicitly marked read", async () => {
  const release = (id: number) => ({
    data: { id, tag_name: `v${id}`, published_at: `2026-11-0${id}T00:00:00Z` },
  });
  const markReadButton = () =>
    screen.getByRole("button", { name: "将 dev/example 的关注变化标为已读" });
  const unreadRelease = /有未读 Release 更新/;
  const unreadArchive = /归档状态有未读变化/;

  api.getLatestRelease.mockResolvedValue(release(1));
  open(first);
  fireEvent.click(batchButton());
  await screen.findByText(/共 1 项：成功 1/);
  expect(screen.queryByText(unreadRelease)).toBeNull();

  api.get.mockResolvedValue({ data: { ...first, archived: true } });
  api.getLatestRelease.mockResolvedValue(release(2));
  fireEvent.click(batchButton());
  await screen.findByText(unreadRelease);
  expect(screen.getByText(unreadArchive)).toBeTruthy();

  fireEvent.click(batchButton());
  await screen.findByText("本次未发现新版本或归档变化。");
  expect(screen.getByText(unreadRelease)).toBeTruthy();
  expect(screen.getByText(unreadArchive)).toBeTruthy();
  cleanup();
  open(first);
  expect(screen.getByText(unreadRelease)).toBeTruthy();
  expect(screen.getByText(unreadArchive)).toBeTruthy();
  const snapshot = readWatchRecord(42, 1)?.snapshot;

  fireEvent.click(markReadButton());
  expect(api.get).toHaveBeenCalledTimes(3);
  expect(readWatchRecord(42, 1)).toEqual({
    snapshot,
    newRelease: false,
    archiveChanged: false,
  });
  cleanup();
  open(first);
  expect(screen.queryByText(unreadRelease)).toBeNull();
  expect(screen.queryByText(unreadArchive)).toBeNull();
  expect(screen.getByText(/最新稳定版：v2 · 已归档/)).toBeTruthy();

  api.getLatestRelease.mockResolvedValue(release(3));
  api.get.mockResolvedValue({ data: { ...first, archived: false } });
  fireEvent.click(batchButton());
  await screen.findByText(unreadRelease);
  expect(screen.getByText(unreadArchive)).toBeTruthy();
  expect(screen.getByText(/最新稳定版：v3/).textContent).toContain("未归档");
});

it("keeps project notes and a recently changed favorite when a lookup returns the same repository", async () => {
  const renamed = savedRepo(first.id, "renamed");
  let finish: (repo: typeof renamed) => void = () => {};
  api.getPublicProject.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const key = "starkeeper-discover-v1:42";
  localStorage.setItem(key, JSON.stringify({
    saved: [second],
    project: { repo: first, goal: "Improve rendering", keywords: ["graphics"] },
  }));
  const view = render(<DiscoverPage />);
  await screen.findByText(/没有符合条件的项目/);
  fireEvent.click(screen.getByRole("button", { name: "本地收藏 (1)" }));
  fireEvent.click(screen.getByRole("button", { name: /我的项目/ }));
  fireEvent.change(screen.getByLabelText("或输入公开 GitHub 仓库"), {
    target: { value: renamed.fullName },
  });
  fireEvent.click(screen.getByRole("button", { name: "使用此仓库" }));
  expect(api.getPublicProject).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("项目目标"), { target: { value: "Improve CAE rendering" } });
  fireEvent.click(screen.getByRole("button", { name: "取消收藏" }));
  await act(async () => finish(renamed));

  expect(screen.getByRole("button", { name: /我的项目.*renamed/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "本地收藏 (0)" })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(key) ?? "{}")).toMatchObject({
    saved: [],
    project: { repo: renamed, goal: "Improve CAE rendering", keywords: ["graphics"] },
  });

  view.unmount();
  render(<DiscoverPage />);
  await screen.findByText(/没有符合条件的项目/);
  fireEvent.click(screen.getByRole("button", { name: /我的项目.*renamed/ }));
  expect((screen.getByLabelText("项目目标") as HTMLTextAreaElement).value).toBe("Improve CAE rendering");
  expect((screen.getByLabelText(/项目关键词/) as HTMLInputElement).value).toBe("graphics");
});

it("starts with empty notes when choosing a different repository", async () => {
  api.getPublicProject.mockResolvedValue(second);
  const key = "starkeeper-discover-v1:42";
  localStorage.setItem(key, JSON.stringify({
    project: { repo: first, goal: "Only for example", keywords: ["graphics"] },
  }));
  render(<DiscoverPage />);
  fireEvent.click(screen.getByRole("button", { name: /我的项目/ }));
  fireEvent.change(screen.getByLabelText("或输入公开 GitHub 仓库"), {
    target: { value: second.fullName },
  });
  fireEvent.click(screen.getByRole("button", { name: "使用此仓库" }));

  await screen.findByRole("button", { name: /我的项目.*second/ });
  expect(JSON.parse(localStorage.getItem(key) ?? "{}").project).toEqual({
    repo: second, goal: "", keywords: [],
  });
});
