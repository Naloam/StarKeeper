import { describe, expect, it } from "vitest";
import type { StarredRepo } from "../../types";
import { generateStatsReport, calculateTagStats, getTagTrendChartData } from "../stats.service";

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
