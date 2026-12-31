import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeduplicationPage from "../DeduplicationPage";
import { useAuthStore, useStarsStore } from "../../store";
import type { StarredRepo } from "../../types";
import type { ReactNode } from "react";

const update = vi.hoisted(() => vi.fn());
vi.mock("../../services/session-metadata.service", () => ({ updateSessionMetadata: update }));
vi.mock("../../components/layout/MainLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
const repo = (id: number): StarredRepo => ({
  id,
  name: "same",
  fullName: "fixture" + id + "/same",
  owner: { login: "fixture" + id, avatarUrl: "" },
  description: "markdown development",
  language: "TypeScript",
  topics: ["markdown"],
  stargazersCount: 100 - id,
  forksCount: 1,
  htmlUrl: "https://example.test/" + id,
  createdAt: "2023-01-01",
  updatedAt: "2023-01-01",
  pushedAt: "2023-01-01",
  archived: false,
  isPrivate: false,
  starredAt: "2023-01-01",
});
const repos = [repo(1), repo(2), repo(3)];
const user = { id: 123, login: "fixture", name: null, avatarUrl: "" };
const open = () =>
  render(
    <MemoryRouter>
      <DeduplicationPage />
    </MemoryRouter>,
  );
const batch = () => screen.queryByRole("button", { name: "批量归档" });
const selectOne = () => fireEvent.click(screen.getAllByRole("button", { name: "选择移除" })[0]);
const selectGroup = () => fireEvent.click(screen.getByRole("button", { name: "快速选择非推荐项" }));
beforeEach(() => {
  update.mockReset().mockResolvedValue(undefined);
  useAuthStore.getState().logout();
  useAuthStore.getState().login(user, "synthetic-token");
  useStarsStore.getState().setStars(repos);
  useStarsStore.getState().setMetadata({});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
});

describe("deduplication report and archive selection", () => {
  it("does not present archive candidates for unrelated repositories with missing metadata", () => {
    useStarsStore.getState().setStars([
      { ...repo(1), name: "aaa", description: null, language: null, topics: [] },
      { ...repo(2), name: "bbb", description: null, language: null, topics: [] },
    ]);
    open();
    expect(screen.getByText("未发现符合当前阈值的相似项目")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "选择移除" })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
  it("shows a real empty state instead of spinning", () => {
    useStarsStore.getState().setStars([]);
    open();
    expect(screen.queryByText("正在分析重复项目...")).toBeNull();
    expect(screen.getByText("暂无已加载的 Stars")).toBeTruthy();
  });
  it("clears a stale report and selection when the star list becomes empty", () => {
    open();
    selectOne();
    act(() => useStarsStore.getState().setStars([]));
    expect(screen.queryByText(repos[1].fullName)).toBeNull();
    expect(batch()).toBeNull();
    act(() => useStarsStore.getState().setStars([...repos]));
    expect(batch()).toBeNull();
  });
  it("clears selection at a new threshold even if the same group remains", () => {
    open();
    selectOne();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "0.85" } });
    expect(batch()).toBeNull();
    expect(screen.getAllByRole("button", { name: "选择移除" })).toHaveLength(2);
  });
  it("clears selected IDs when the account session changes", () => {
    open();
    selectOne();
    act(() => {
      useAuthStore.getState().login(user, "synthetic-token-replacement");
      useStarsStore.getState().setStars(repos);
      useStarsStore.getState().setMetadata({});
    });
    expect(batch()).toBeNull();
  });
  it("excludes already locally archived stars and clears selection after metadata changes", () => {
    open();
    selectOne();
    act(() =>
      useStarsStore.getState().setMetadata({
        2: {
          archived: { archivedAt: Date.now(), expiresAt: Date.now() + 1000, canRestore: true },
        },
      }),
    );
    expect(screen.queryByText(repos[1].fullName)).toBeNull();
    expect(batch()).toBeNull();
    expect(screen.getAllByRole("button", { name: "选择移除" })).toHaveLength(1);
  });
  it("selects all nonrecommended items in a partially selected group, then clears all", () => {
    open();
    selectOne();
    selectGroup();
    expect(screen.getAllByRole("button", { name: "已选择移除" })).toHaveLength(2);
    selectGroup();
    expect(batch()).toBeNull();
  });
  it("does not submit archive when the authenticated session changes during confirmation", async () => {
    open();
    selectOne();
    vi.spyOn(window, "confirm").mockImplementation(() => {
      useAuthStore.getState().login(user, "synthetic-replacement");
      return true;
    });
    await act(async () => fireEvent.click(batch()!));
    expect(update).not.toHaveBeenCalled();
  });
  it("shows loading only while stars are actually being loaded", () => {
    useStarsStore.getState().setStars([]);
    useStarsStore.getState().setLoading(true);
    open();
    expect(screen.getByText("正在分析重复项目...")).toBeTruthy();
    act(() => useStarsStore.getState().setLoading(false));
    expect(screen.getByText("暂无已加载的 Stars")).toBeTruthy();
  });
  it("does not recommend any already archived star when all are archived", () => {
    useStarsStore
      .getState()
      .setMetadata(Object.fromEntries(repos.map((r) => [r.id, { archived: true }])));
    open();
    expect(screen.getByText("未发现符合当前阈值的相似项目")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "选择移除" })).toBeNull();
  });
  it("disables report mutations during a pending archive and refreshes from returned metadata", async () => {
    let finish!: () => void;
    update.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    open();
    selectOne();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(batch()!);
    expect(screen.getByRole("slider")).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "快速选择非推荐项" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByRole("button", { name: "已选择移除" })).toHaveProperty("disabled", true);
    await act(async () => {
      useStarsStore.getState().setMetadata({ 2: { archived: true } });
      finish();
    });
    expect(screen.getByRole("slider")).toHaveProperty("disabled", false);
    expect(screen.queryByText(repos[1].fullName)).toBeNull();
    expect(batch()).toBeNull();
  });
  it("archives only selected nonrecommended IDs using the current report", async () => {
    open();
    selectGroup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await act(async () => fireEvent.click(batch()!));
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0][0].changes).toEqual({
      2: {
        archived: {
          archivedAt: expect.any(Number),
          expiresAt: expect.any(Number),
          canRestore: true,
        },
        archivedReason: "duplicate",
      },
      3: {
        archived: {
          archivedAt: expect.any(Number),
          expiresAt: expect.any(Number),
          canRestore: true,
        },
        archivedReason: "duplicate",
      },
    });
    expect(batch()).toBeNull();
  });
});
