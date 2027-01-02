import { describe, expect, it } from "vitest";
import type { StarredRepo } from "../../types";
import {
  generateStatsReport,
  calculateTagStats,
  getTagTrendChartData,
  calculateStarsGrowthTrend,
  getStarsGrowthChartData,
} from "../stats.service";

const repo = (id: number): StarredRepo => ({
  id,
  name: "fixture" + id,
  fullName: "fixture/" + id,
  owner: { login: "fixture", avatarUrl: "" },
  description: null,
  language: "TypeScript",
  stargazersCount: 1,
  forksCount: 0,
  htmlUrl: "https://example.test/" + id,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  pushedAt: "2026-01-01",
  archived: false,
  isPrivate: false,
});
const metadata = {
  1: { tags: ["visible", "visible"], notes: "note", aiSummary: "summary" },
  2: { tags: ["outside"], notes: "outside", aiSummary: { summary: "outside" } },
  3: { tags: ["archived"], notes: "archived", aiSummary: "archived", archived: true },
};
describe("scoped dashboard stats", () => {
  it("counts only displayed repos and includes missing metadata in denominator", () => {
    const report = generateStatsReport([repo(1), repo(4)], metadata);
    expect(report.basic).toEqual({
      totalStars: 2,
      totalTags: 1,
      withNotes: 1,
      withAISummary: 1,
      notesPercentage: 50,
      aiSummaryPercentage: 50,
    });
    expect(report.tags).toEqual([{ tag: "visible", count: 1, percentage: 50 }]);
  });
  it("reports zero when no repositories match", () => {
    const report = generateStatsReport([], metadata);
    expect(report.basic).toEqual({
      totalStars: 0,
      totalTags: 0,
      withNotes: 0,
      withAISummary: 0,
      notesPercentage: 0,
      aiSummaryPercentage: 0,
    });
    expect(report.tags).toEqual([]);
  });
  it("uses identical tag scope for chart data", () => {
    expect(getTagTrendChartData([repo(1), repo(4)], metadata).labels).toEqual(["visible"]);
    expect(getTagTrendChartData([repo(1), repo(4)], metadata).datasets[0].data).toEqual([1]);
    expect(getTagTrendChartData([], metadata).labels).toEqual([]);
  });
  it("preserves standalone metadata-only denominator and counts each repo once", () => {
    expect(calculateTagStats(metadata)).toEqual([
      { tag: "visible", count: 1, percentage: 33 },
      { tag: "outside", count: 1, percentage: 33 },
      { tag: "archived", count: 1, percentage: 33 },
    ]);
  });
});

describe("Stars growth aggregation", () => {
  const dates = [
    "2026-02-15T12:00:00Z",
    "2025-01-15T12:00:00Z",
    "2025-03-15T12:00:00Z",
    "2025-08-15T12:00:00Z",
    "2025-01-15T12:00:00Z",
    "2025-12-15T12:00:00Z",
    "2025-02-15T12:00:00Z",
    "2026-01-15T12:00:00Z",
    "2025-03-15T12:00:00Z",
    "2025-12-15T12:00:00Z",
    "2026-02-15T12:00:00Z",
  ];
  const stars = dates.map((starredAt, id) => ({ ...repo(id + 1), starredAt }));

  it("uses the end-of-quarter cumulative count, even with skipped months", () => {
    const chart = getStarsGrowthChartData(stars, "quarter");
    expect(chart.labels).toEqual(["2025-Q1", "2025-Q3", "2025-Q4", "2026-Q1"]);
    expect(chart.datasets[0].data).toEqual([5, 1, 2, 3]);
    expect(chart.datasets[1].data).toEqual([5, 6, 8, 11]);
  });

  it("uses the end-of-year cumulative count and retains previous years", () => {
    const chart = getStarsGrowthChartData(stars, "year");
    expect(chart.labels).toEqual(["2025", "2026"]);
    expect(chart.datasets[0].data).toEqual([8, 3]);
    expect(chart.datasets[1].data).toEqual([8, 11]);
  });

  it("does not invent a NaN period for missing or unparsable times", () => {
    const mixed = [
      ...stars,
      repo(100),
      { ...repo(101), starredAt: "" },
      { ...repo(102), starredAt: "not a date" },
    ];
    expect(calculateStarsGrowthTrend(mixed)).toEqual(calculateStarsGrowthTrend(stars));
    for (const period of ["month", "quarter", "year"]) {
      const chart = getStarsGrowthChartData(mixed, period);
      expect(chart).toEqual(getStarsGrowthChartData(stars, period));
      expect(chart.datasets[1].data[chart.datasets[1].data.length - 1]).toBe(stars.length);
      expect(
        getStarsGrowthChartData([repo(200), { ...repo(201), starredAt: "bad" }], period).labels,
      ).toEqual([]);
    }
  });

  it("preserves local-calendar boundaries and monthly order", () => {
    const localBoundary = [
      { ...repo(1), starredAt: new Date(2025, 11, 31, 23, 59).toISOString() },
      { ...repo(2), starredAt: new Date(2026, 0, 1, 0, 1).toISOString() },
      { ...repo(3), starredAt: new Date(2026, 0, 1, 0, 2).toISOString() },
    ];
    expect(calculateStarsGrowthTrend(localBoundary)).toEqual([
      { month: "2025-12", count: 1, cumulative: 1 },
      { month: "2026-01", count: 2, cumulative: 3 },
    ]);
  });
  it("matches a direct calendar-period count oracle across shuffled collections", () => {
    let rng = 12345;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng;
    };
    for (let trial = 0; trial < 100; trial++) {
      const rows = Array.from({ length: next() % 80 }, (_, id) => {
        const year = 2022 + (next() % 5);
        const month = next() % 12;
        const known = next() % 7 !== 0;
        return {
          star: {
            ...repo(id),
            starredAt: known ? new Date(year, month, 15, 12).toISOString() : "bad",
          },
          year,
          month,
          known,
        };
      });
      for (const period of ["month", "quarter", "year"]) {
        const counts = new Map<string, number>();
        for (const { year, month, known } of rows) {
          if (!known) continue;
          const label =
            period === "month"
              ? `${year}-${String(month + 1).padStart(2, "0")}`
              : period === "quarter"
                ? `${year}-Q${Math.floor(month / 3) + 1}`
                : String(year);
          counts.set(label, (counts.get(label) ?? 0) + 1);
        }
        const labels = [...counts.keys()].sort();
        const additions = labels.map((label) => counts.get(label)!);
        let cumulative = 0;
        const expected = additions.map((count) => (cumulative += count));
        const actual = getStarsGrowthChartData(
          rows.map((row) => row.star),
          period,
        );
        expect(actual.labels).toEqual(labels);
        expect(actual.datasets[0].data).toEqual(additions);
        expect(actual.datasets[1].data).toEqual(expected);
      }
    }
  });
});
