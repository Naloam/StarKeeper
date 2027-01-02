import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { StarredRepo } from "../../types";
import DashboardPage from "../DashboardPage";
import { useStarsStore, useAuthStore } from "../../store";

vi.mock("../../components/layout/MainLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/common/StatsVisualization", () => ({ default: () => null }));
vi.mock("../../components/common/RelationGraph", () => ({ default: () => null }));
vi.mock("../../components/common/SemanticSearch", () => ({
  default: ({
    stars,
    onResults,
  }: {
    stars: StarredRepo[];
    onResults: (results: { repo: StarredRepo; score: number; relevance: string }[] | null) => void;
  }) => (
    <div>
      <button
        onClick={() =>
          onResults(stars.slice(0, 1).map((repo) => ({ repo, score: 1, relevance: "" })))
        }
      >
        fixture search
      </button>
      <button onClick={() => onResults([])}>fixture empty</button>
      <button onClick={() => onResults(null)}>fixture clear</button>
    </div>
  ),
}));
const repo = (id: number, language: string): StarredRepo => ({
  id,
  name: "fixture" + id,
  fullName: "fixture/" + id,
  owner: { login: "fixture", avatarUrl: "" },
  description: null,
  language,
  stargazersCount: 1,
  forksCount: 0,
  htmlUrl: "https://example.test/" + id,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  pushedAt: "2026-01-01",
  archived: false,
  isPrivate: false,
});
const repos = [repo(1, "TypeScript"), repo(2, "Python")];
const stat = (label: string) =>
  within(screen.getByText("数据概览").parentElement!).getByText(label, { exact: true })
    .previousElementSibling?.textContent;
beforeEach(() => {
  useAuthStore.getState().logout();
  const store = useStarsStore.getState();
  store.setStars(repos);
  store.setMetadata({
    1: { notes: "one", tags: ["visible"] },
    2: { notes: "two", tags: ["other"] },
    3: { notes: "stale", tags: ["stale"] },
  });
  store.applyFilters();
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
});
describe("Dashboard filter statistics", () => {
  it("updates overview for sidebar, empty selection, and metadata refresh", () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(stat("总 Stars")).toBe("2");
    act(() => {
      useStarsStore.getState().setSelectedLanguages(["TypeScript"]);
      useStarsStore.getState().applyFilters();
    });
    expect(stat("总 Stars")).toBe("1");
    expect(stat("有笔记")).toBe("1");
    act(() => {
      useStarsStore.getState().setMetadata({ 2: { notes: "two" } });
      useStarsStore.getState().applyFilters();
    });
    expect(stat("总 Stars")).toBe("1");
    expect(stat("有笔记")).toBe("0");
    act(() => {
      useStarsStore.getState().setSelectedLanguages(["Rust"]);
      useStarsStore.getState().applyFilters();
    });
    expect(stat("总 Stars")).toBe("0");
    expect(screen.getByText("没有匹配的项目")).toBeTruthy();
  });
  it("uses actual custom filter controls and clears empty results", () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "添加条件" }));
    fireEvent.click(screen.getByRole("button", { name: /编程语言/ }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Python" } });
    fireEvent.click(screen.getByRole("button", { name: /应用过滤条件/ }));
    expect(stat("总 Stars")).toBe("1");
    expect(stat("有笔记")).toBe("1");
    act(() => {
      useStarsStore.getState().setStars([repos[0]]);
      useStarsStore.getState().applyFilters();
    });
    expect(stat("总 Stars")).toBe("0");
    expect(screen.getByText("没有匹配的项目")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除过滤" }));
    expect(stat("总 Stars")).toBe("1");
  });
  it("re-evaluates applied custom conditions when metadata changes", () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "添加条件" }));
    fireEvent.click(screen.getByRole("button", { name: /有笔记/ }));
    fireEvent.click(screen.getByRole("button", { name: "是", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: /应用过滤条件/ }));
    expect(stat("总 Stars")).toBe("2");
    act(() => {
      useStarsStore.getState().setMetadata({ 2: { notes: "two" } });
      useStarsStore.getState().applyFilters();
    });
    expect(stat("总 Stars")).toBe("1");
    expect(stat("有笔记")).toBe("1");
  });
  it("keeps empty semantic results distinct from clearing search", () => {
    useAuthStore.getState().setGistId("synthetic");
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "fixture search" }));
    expect(stat("总 Stars")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "fixture empty" }));
    expect(stat("总 Stars")).toBe("0");
    expect(screen.getByText("没有匹配的项目")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "fixture clear" }));
    expect(stat("总 Stars")).toBe("2");
  });
});
