import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import SharePage from "../SharePage";
import { getShareSnapshot } from "../../services/share.service";

const link = "v1-fixture~abcde";
const row = {
  id: 42,
  name: "project",
  fullName: "fixture/project",
  owner: { login: "fixture", avatarUrl: "https://avatars.githubusercontent.com/u/42" },
  description: "Markdown tools",
  language: null,
  stargazersCount: 0,
  forksCount: 0,
  htmlUrl: "https://github.com/fixture/project",
  createdAt: "2024-01-01",
  updatedAt: "2024-01-02",
};
const snapshot = { version: 1, active: true, title: "Shared stars", description: "", stars: [row] };
const respond = (body: unknown) => {
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => JSON.parse(JSON.stringify(body)),
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const open = () =>
  render(
    <MemoryRouter initialEntries={["/share/" + link]}>
      <Routes>
        <Route path="/share/:shareId" element={<SharePage />} />
      </Routes>
    </MemoryRouter>,
  );
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("public share snapshots", () => {
  it.each([
    { ...snapshot, title: {} },
    { ...snapshot, description: ["not text"] },
    { ...snapshot, stars: [null] },
    { ...snapshot, stars: [{ ...row, fullName: {} }] },
    { ...snapshot, stars: [{ ...row, stargazersCount: null }] },
    { ...snapshot, stars: [{ ...row, language: {} }] },
    { ...snapshot, stars: [{ ...row, owner: null }] },
    { ...snapshot, stars: [row, row] },
  ])("rejects malformed snapshot %# before rendering", async (body) => {
    respond(body);
    await expect(getShareSnapshot(link)).rejects.toThrow("分享数据格式无效");
  });
  it("renders a readable error for corrupt records", async () => {
    respond({ ...snapshot, stars: [null] });
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("分享数据格式无效");
  });
  it("renders valid rows and supports search with zero stars and null language", async () => {
    const fetch = respond(snapshot);
    open();
    expect(
      (await screen.findByRole("link", { name: "fixture/project" })).getAttribute("href"),
    ).toBe(row.htmlUrl);
    expect(screen.getByText("Markdown tools")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "unmatched" } });
    expect(screen.getByRole("status").textContent).toContain("没有符合条件的仓库");
    expect(fetch).toHaveBeenCalledWith(
      "https://gist.githubusercontent.com/fixture/abcde/raw/starkeeper-share-v1.json",
      expect.objectContaining({ credentials: "omit", redirect: "error" }),
    );
  });
  it("reports unreadable JSON without exposing parser diagnostics", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError("bad JSON");
        },
      }),
    );
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("分享数据格式无效");
  });
  it("keeps the revoked-share message", async () => {
    respond({ ...snapshot, active: false });
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("分享未开启或已撤销");
  });
  it("does not create an actionable link for non-GitHub URLs", async () => {
    respond({ ...snapshot, stars: [{ ...row, htmlUrl: "https://example.test/project" }] });
    open();
    expect((await screen.findByText(row.fullName)).closest("a")?.getAttribute("href")).toBeNull();
  });
  it("accepts a valid empty snapshot", async () => {
    respond({ ...snapshot, stars: [] });
    open();
    expect(await screen.findByText("没有符合条件的仓库")).toBeTruthy();
  });
});
