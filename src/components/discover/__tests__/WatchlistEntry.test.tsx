import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import DiscoverPage from "../../../pages/DiscoverPage";
import { readWatchRecord } from "../../../services/watchlist.service";

const api = vi.hoisted(() => ({
  get: vi.fn().mockResolvedValue({
    data: { id: 1, name: "example", owner: { login: "dev" }, archived: false },
  }),
  getLatestRelease: vi.fn().mockRejectedValue({ status: 404 }),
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
vi.mock("../../../services/session-stars.service", () => ({
  loadSessionStars: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../../services/discovery.service", () => ({
  buildQueries: () => [],
  dedupeCandidates: (value: unknown) => value,
  discoverRepos: vi.fn().mockResolvedValue({ repos: [] }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("opens the watch controls from existing local favorites and removes the baseline on unsave", async () => {
  localStorage.setItem(
    "starkeeper-discover-v1:42",
    JSON.stringify({
      saved: [
        {
          id: 1,
          name: "example",
          fullName: "dev/example",
          owner: { login: "dev" },
          htmlUrl: "https://github.com/dev/example",
          topics: [],
          stargazersCount: 0,
          createdAt: "",
          pushedAt: "",
        },
      ],
    }),
  );

  render(<DiscoverPage />);
  fireEvent.click(screen.getByRole("button", { name: "本地收藏 (1)" }));
  expect(api.get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "刷新 dev/example 的关注状态" }));
  await screen.findByText("已建立基线，本次不计为变化。");
  expect(readWatchRecord(42, 1)?.snapshot.release).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "取消收藏" }));
  expect(screen.getByText("还没有收藏的项目。")).toBeTruthy();
  expect(readWatchRecord(42, 1)).toBeUndefined();
});
