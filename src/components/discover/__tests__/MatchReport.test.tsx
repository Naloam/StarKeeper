import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MatchReport from "../MatchReport";
import { analyzeProjectMatch, buildProjectMatch } from "../../../services/project-match.service";
import { toPublicRepo } from "../../../services/discovery.service";

const api = vi.hoisted(() => ({ get: vi.fn(), getReadme: vi.fn(), advice: vi.fn() }));
vi.mock("../../../services/github.service", () => ({
  createOctokitClient: () => ({ repos: api }),
}));
vi.mock("../../../services/browser-cache.service", () => ({
  readCache: async () => undefined,
  writeCache: async () => undefined,
}));
vi.mock("../../../services/dashscope.service", () => ({
  generateProjectAdvice: api.advice,
}));
vi.mock("../../../store/settings", () => ({
  useSettingsStore: (select: (value: { deepseekApiKey: string }) => unknown) =>
    select({ deepseekApiKey: "test-only" }),
}));

function payload(id: number, name: string, description: string) {
  return {
    id, name, full_name: `dev/${name}`, html_url: `https://github.com/dev/${name}`,
    owner: { login: "dev", avatar_url: "" }, description,
    private: false, visibility: "public", language: null, topics: ["graphics"],
    stargazers_count: 1, forks_count: 0, created_at: "", updated_at: "", pushed_at: "",
    archived: false, disabled: false, fork: false,
  };
}

const candidateData = payload(1, "candidate", "A public mesh inspection tool.");
const targetData = payload(2, "target", "A project to compare against.");
const candidate = toPublicRepo(candidateData)!;
const project = {
  repo: toPublicRepo(targetData)!, goal: "Compare mesh tools", keywords: ["mesh"],
};

beforeEach(() => {
  api.get.mockReset().mockImplementation(async ({ repo }) => {
    if (repo === "candidate") return { data: candidateData };
    throw { status: 404 };
  });
  api.getReadme.mockReset().mockRejectedValue({ status: 404 });
  api.advice.mockReset();
});
afterEach(cleanup);

it("shows candidate facts and sources when the comparison repo is unavailable", async () => {
  render(<MatchReport candidate={candidate} project={project} onClose={vi.fn()} />);
  const dialog = within(screen.getByRole("dialog"));
  await dialog.findByText(/暂时无法读取「我的项目」的公开资料/);
  expect(dialog.getByText(candidateData.description)).toBeTruthy();
  expect(dialog.getByRole("link", { name: "dev/candidate" }).getAttribute("href")).toBe(
    candidateData.html_url,
  );
  expect(dialog.queryByRole("link", { name: /dev\/target/ })).toBeNull();
  expect(dialog.queryByRole("button", { name: "用 AI 深入分析" })).toBeNull();

  const report = await buildProjectMatch(candidate, project);
  expect(report.evidence).toEqual([]);
  await expect(analyzeProjectMatch(report)).rejects.toThrow("对照仓库资料不可用");
  expect(api.advice).not.toHaveBeenCalled();
});

it("keeps normal matching and optional analysis when both repos are available", async () => {
  api.get.mockImplementation(async ({ repo }) => ({
    data: repo === "candidate" ? candidateData : targetData,
  }));
  render(<MatchReport candidate={candidate} project={project} onClose={vi.fn()} />);
  await screen.findByText("共同话题 graphics");
  expect(screen.getByRole("button", { name: "用 AI 深入分析" })).toBeTruthy();
  expect(screen.queryByText(/暂时无法读取「我的项目」/)).toBeNull();
});

it("does not produce candidate facts when the candidate is unavailable", async () => {
  api.get.mockRejectedValue({ status: 404 });
  render(<MatchReport candidate={candidate} project={project} onClose={vi.fn()} />);
  expect((await screen.findByRole("alert")).textContent).toContain("无法读取公开项目资料");
  expect(screen.queryByText(candidateData.description)).toBeNull();
});
