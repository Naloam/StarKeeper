import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChartData } from "chart.js";
import type { StarredRepo } from "../../../types";
import StatsVisualization from "../StatsVisualization";

vi.mock("../../charts/LineChart", () => ({
  default: ({ data }: { data: ChartData<"line"> }) => (
    <output data-testid="line-data">{JSON.stringify(data)}</output>
  ),
}));

const repo = (id: number, starredAt: string): StarredRepo => ({
  id,
  name: "fixture" + id,
  fullName: "fixture/" + id,
  owner: { login: "fixture", avatarUrl: "" },
  description: null,
  language: "TypeScript",
  stargazersCount: 1,
  forksCount: 0,
  htmlUrl: "https://example.test/" + id,
  createdAt: "2025-01-01",
  updatedAt: "2025-01-01",
  pushedAt: "2025-01-01",
  archived: false,
  isPrivate: false,
  starredAt,
});
const stars = [
  repo(1, "2025-01-15T12:00:00Z"),
  repo(2, "2025-03-15T12:00:00Z"),
  repo(3, "2025-08-15T12:00:00Z"),
  repo(4, "2026-02-15T12:00:00Z"),
];
const data = () => JSON.parse(screen.getByTestId("line-data").textContent ?? "");
afterEach(cleanup);

describe("StatsVisualization growth period selector", () => {
  it("passes correct period-end totals to the actual chart component prop on toggles and filter changes", () => {
    const { rerender } = render(<StatsVisualization stars={stars} metadata={{}} />);
    expect(data().datasets[1].data).toEqual([1, 2, 3, 4]);
    expect(screen.getByText(/不代表历史全部收藏记录/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "按季" }));
    expect(data().labels).toEqual(["2025-Q1", "2025-Q3", "2026-Q1"]);
    expect(data().datasets[1].data).toEqual([2, 3, 4]);
    fireEvent.click(screen.getByRole("button", { name: "按年" }));
    expect(data().datasets[1].data).toEqual([3, 4]);
    rerender(<StatsVisualization stars={[stars[1], stars[2]]} metadata={{}} />);
    expect(data().labels).toEqual(["2025"]);
    expect(data().datasets[1].data).toEqual([2]);
    fireEvent.click(screen.getByRole("button", { name: "按月" }));
    expect(data().datasets[1].data).toEqual([1, 2]);
  });
});
