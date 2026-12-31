import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CleanupPage from "../CleanupPage";
import { useAuthStore, useStarsStore } from "../../store";
import type { StarredRepo } from "../../types";

const update = vi.hoisted(() => vi.fn());
vi.mock("../../services/session-metadata.service", () => ({ updateSessionMetadata: update }));

const repository = (id: number, name: string, archived = false): StarredRepo => ({
  id, name, fullName: "fixture/" + name, owner: { login: "fixture", avatarUrl: "" },
  description: null, language: null, stargazersCount: 1, forksCount: 0,
  htmlUrl: "https://example.test/" + name,
  createdAt: "2023-01-01", updatedAt: "2023-01-01", pushedAt: "2023-01-01",
  archived, isPrivate: false, starredAt: "2023-01-01",
});
const abandoned = repository(1, "abandoned", true);
const stored = repository(2, "stored");
const user = { id: 123, login: "fixture", name: null, avatarUrl: "" };

function open() {
  return render(<MemoryRouter><CleanupPage /></MemoryRouter>);
}

beforeEach(() => {
  update.mockReset().mockResolvedValue(undefined);
  useAuthStore.getState().logout();
  useAuthStore.getState().login(user, "synthetic-token");
  useStarsStore.getState().setStars([abandoned, stored]);
  useStarsStore.getState().setMetadata({
    2: { archived: { archivedAt: Date.now(), expiresAt: Date.now() + 86400000, canRestore: true } },
  });
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
});

describe("cleanup page selection scope", () => {
  it("shows legacy archived stars and restores them without implying permanent deletion", async () => {
    useStarsStore.getState().setMetadata({ 2: { archived: true } });
    open();
    fireEvent.click(screen.getByRole("button", { name: /已归档/ }));
    expect(screen.getByText("fixture/stored")).toBeTruthy();
    expect(screen.getByText("归档时间未知")).toBeTruthy();
    expect(screen.queryByText(/30.*永久删除/)).toBeNull();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "恢复选中项" })));
    expect(update).toHaveBeenCalledExactlyOnceWith([{ kind: "repos", changes: {
      2: { archived: null, archivedAt: null, archivedReason: null },
    } }]);
  });

  it("does not suggest archiving a locally archived repository again", () => {
    useStarsStore.getState().setMetadata({ 1: { archived: true }, 2: { archived: null as never } });
    open();
    expect(screen.queryByText("fixture/abandoned")).toBeNull();
    expect(screen.queryByText("分析失败，请刷新重试")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /已归档/ }));
    expect(screen.getByText("fixture/abandoned")).toBeTruthy();
    expect(screen.queryByText("fixture/stored")).toBeNull();
  });

  it("shows actual similarity for a candidate when the highest-ranked repo is not first", () => {
    useStarsStore.getState().setMetadata({});
    useStarsStore.getState().setStars([
      { ...repository(1, "same-tool"), language: "TS", stargazersCount: 10 },
      { ...repository(2, "same-tool"), language: "TS", stargazersCount: 3000, fullName: "other/same-tool" },
    ]);
    open();
    fireEvent.click(screen.getByRole("button", { name: /相似项目/ }));
    expect(screen.getByText("与推荐仓库平均相似度 60% - 2 个项目")).toBeTruthy();
    expect(screen.getByText("相似度 60%")).toBeTruthy();
    expect(screen.getByText("other/same-tool")).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("shows an actionable empty state instead of spinning indefinitely", () => {
    useStarsStore.getState().setStars([]);
    open();
    expect(screen.queryByText("正在分析你的 Stars...")).toBeNull();
    expect(screen.getByText("暂无已加载的 Stars")).toBeTruthy();
  });

  it("does not carry selected abandoned repositories into the restore tab", async () => {
    open();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByRole("button", { name: "归档选中项" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /已归档/ }));
    expect(screen.queryByRole("button", { name: "恢复选中项" })).toBeNull();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "恢复选中项" })));
    expect(update).toHaveBeenCalledExactlyOnceWith([{ kind: "repos", changes: {
      2: { archived: null, archivedAt: null, archivedReason: null },
    } }]);
  });

  it("drops stale selections and results when the loaded list changes", () => {
    open();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    act(() => useStarsStore.getState().setStars([]));
    expect(screen.queryByText("fixture/abandoned")).toBeNull();
    expect(screen.queryByRole("button", { name: "归档选中项" })).toBeNull();
    act(() => useStarsStore.getState().setStars([abandoned, stored]));
    expect(screen.queryByRole("button", { name: "归档选中项" })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
  it("clears selections and returns to the default tab on a login session change", () => {
    open();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    act(() => {
      useAuthStore.getState().login(user, "replacement-synthetic-token");
      useStarsStore.getState().setStars([abandoned, stored]);
    });
    expect(screen.queryByRole("button", { name: "归档选中项" })).toBeNull();
    expect(screen.getAllByRole("checkbox")[0]).toHaveProperty("checked", false);
    expect(update).not.toHaveBeenCalled();
  });

  it("archives only the current selection after a tab switch", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /已归档/ }));
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getByRole("button", { name: /废弃项目/ }));
    expect(screen.queryByRole("button", { name: "归档选中项" })).toBeNull();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "归档选中项" })));
      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0][0][0].changes).toEqual({ 1: {
        archived: { archivedAt: expect.any(Number), expiresAt: expect.any(Number), canRestore: true },
      } });
    } finally {
      confirm.mockRestore();
    }
  });

});
