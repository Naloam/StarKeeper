// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { HealthScore, StarredRepo } from "../../types";

const calls = vi.hoisted(() => ({
  releases: vi.fn(), commits: vi.fn(), issues: vi.fn(), pulls: vi.fn(), contributors: vi.fn(), ci: vi.fn(),
}));
vi.mock("@octokit/rest", () => ({
  Octokit: class {
    repos = { listReleases: calls.releases, listCommits: calls.commits, listContributors: calls.contributors };
    issues = { listForRepo: calls.issues };
    pulls = { list: calls.pulls };
    actions = { listWorkflowRunsForRepo: calls.ci };
  },
}));
vi.mock("../../config", () => ({ APP_CONFIG: { version: "test" }, GITHUB_CONFIG: { api: { baseUrl: "https://api.github.com" } } }));
vi.mock("../../utils/toast", () => ({ handleApiError: vi.fn() }));
import { calculateHealthScore, detectStaleRepo, analyzeActivity } from "../health.service";
import { detectAbandonedRepos } from "../cleanup.service";
import { calculateHealthStats } from "../stats.service";

const old = new Date(Date.now() - 400 * 86400000).toISOString();
const repo = { id: 1, owner: { login: "fixture" }, name: "repo", fullName: "fixture/repo", pushedAt: old, updatedAt: old, archived: false, stargazersCount: 0 } as StarredRepo;
beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset().mockResolvedValue({ data: [], headers: {}, status: 200 });
  calls.ci.mockResolvedValue({ data: { workflow_runs: [] } });
});

it.each(["releases", "commits", "issues", "pulls", "contributors", "ci"] as const)(
  "fails the health analysis instead of treating a failed %s query as zero",
  async (key) => {
    calls[key].mockRejectedValueOnce(Object.assign(new Error("fixture failure"), { status: 403 }));
    await expect(calculateHealthScore("fixture", repo)).rejects.toThrow("GitHub 健康度查询未完成");
  },
);
it("keeps a successful empty response and no-content contributors distinct from failure", async () => {
  calls.contributors.mockResolvedValueOnce({ status: 204, data: undefined });
  calls.commits.mockResolvedValueOnce({ data: [{}, {}] });
  const score = await calculateHealthScore("fixture", repo);
  expect(score.error).toBeUndefined();
  expect(score.details).toMatchObject({ commitsLast30Days: 2, contributors: 0, hasCI: false });
});
it("does not treat legacy failed health records as real scores", () => {
  const failed = { score: 0, level: "critical", error: "GitHub 健康度查询未完成", details: {} } as HealthScore;
  expect(detectStaleRepo(repo, failed)).toBe(false);
  expect(analyzeActivity(repo, failed).trend).toBe("unknown");
  expect(detectAbandonedRepos([repo], { 1: { healthScore: failed } })).toHaveLength(0);
  expect(calculateHealthStats([repo], { 1: { healthScore: failed } }).distribution.unknown).toBe(1);
  expect(detectAbandonedRepos([{ ...repo, archived: true }], { 1: { healthScore: failed } })).toHaveLength(1);
});

it("network failure and missing permission reject without generating a cacheable score", async () => {
  calls.ci.mockRejectedValueOnce(new Error("fixture disconnected"));
  await expect(calculateHealthScore("fixture", repo)).rejects.toThrow("GitHub 健康度查询未完成");
  calls.releases.mockRejectedValueOnce(Object.assign(new Error("fixture inaccessible"), { status: 404 }));
  await expect(calculateHealthScore("fixture", repo)).rejects.toThrow("GitHub 健康度查询未完成");
});
