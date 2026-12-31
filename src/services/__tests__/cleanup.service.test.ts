import { describe, it, expect } from "vitest";
import {
  detectAbandonedRepos,
  detectSimilarRepos,
  detectLowEngagementRepos,
  generateCleanupSuggestions,
  archiveRepos,
  restoreArchivedRepos,
  getArchivedRepos,
} from "../cleanup.service";

describe("cleanup.service", () => {
  describe("detectAbandonedRepos", () => {
    it("should detect archived repos", () => {
      const stars = [{ id: 1, archived: true, updatedAt: "2024-01-01" }];
      const result = detectAbandonedRepos(stars, {});
      expect(result).toHaveLength(1);
      expect(result[0].severity).toBe("high");
      expect(result[0].reason).toContain("归档");
    });

    it("should detect repos with low health and old update", () => {
      const stars = [
        {
          id: 1,
          archived: false,
          updatedAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString(),
        },
      ];
      const metadata = { 1: { healthScore: { score: 20 } } };
      const result = detectAbandonedRepos(stars, metadata);
      expect(result).toHaveLength(1);
      expect(result[0].reason).toContain("健康度低");
    });

    it("should not flag healthy repos", () => {
      const stars = [
        {
          id: 1,
          archived: false,
          updatedAt: new Date().toISOString(),
        },
      ];
      const metadata = { 1: { healthScore: { score: 80 } } };
      const result = detectAbandonedRepos(stars, metadata);
      expect(result).toHaveLength(0);
    });
  });

  describe("detectLowEngagementRepos", () => {
    it("should detect old stars without tags or notes", () => {
      const stars = [
        {
          id: 1,
          starredAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString(), // 200 days ago
          updatedAt: new Date().toISOString(),
        },
      ];
      const metadata = { 1: { tags: [], notes: "" } };
      const result = detectLowEngagementRepos(stars, metadata);
      expect(result).toHaveLength(1);
      expect(result[0].severity).toBe("low");
    });

    it("should not flag repos with tags", () => {
      const stars = [
        {
          id: 1,
          starredAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ];
      const metadata = { 1: { tags: ["important"] } };
      const result = detectLowEngagementRepos(stars, metadata);
      expect(result).toHaveLength(0);
    });

    it("should not flag recently starred repos", () => {
      const stars = [
        {
          id: 1,
          starredAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(), // 10 days ago
          updatedAt: new Date().toISOString(),
        },
      ];
      const metadata = { 1: {} };
      const result = detectLowEngagementRepos(stars, metadata);
      expect(result).toHaveLength(0);
    });
  });

  describe("archiveRepos", () => {
    it("should mark repos as archived", () => {
      const metadata = { 1: { tags: ["react"] } };
      const result = archiveRepos(["1"], metadata);
      expect(result["1"].archived).toBeDefined();
      expect(result["1"].archived).toMatchObject({ canRestore: true });
      expect(result["1"].tags).toEqual(["react"]); // preserve existing
    });

    it("should create metadata entry if not exists", () => {
      const metadata = {};
      const result = archiveRepos(["1"], metadata);
      expect(result["1"]).toBeDefined();
      expect(result["1"].archived).toBeDefined();
    });
  });

  describe("restoreArchivedRepos", () => {
    it("should remove archived status", () => {
      const metadata = archiveRepos(["1"], { 1: { tags: ["react"] } });
      const result = restoreArchivedRepos(["1"], metadata);
      expect(result["1"].archived).toBeUndefined();
      expect(result["1"].tags).toEqual(["react"]);
    });
  });

  describe("getArchivedRepos", () => {
    it("should list archived repos with the recorded archive date", () => {
      const stars = [{ id: 1, name: "old-project" }];
      const metadata = {
        1: {
          archived: {
            archivedAt: Date.now() - 5 * 24 * 60 * 60 * 1000,
            expiresAt: Date.now() + 25 * 24 * 60 * 60 * 1000,
            canRestore: true,
          },
        },
      };
      const result = getArchivedRepos(stars, metadata);
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("old-project");
      expect(result[0].archivedAt).toBe(metadata[1].archived.archivedAt);
      expect(result[0].canRestore).toBe(true);
    });

    it("includes and allows restoring legacy boolean and expired archives", () => {
      const result = getArchivedRepos([{ id: 1 }, { id: 2 }], {
        1: { archived: true, archivedAt: "2024-01-01T00:00:00Z" },
        2: { archived: { archivedAt: 1, expiresAt: 2, canRestore: false } },
      });
      expect(result.map(repo => repo.id).sort()).toEqual([1, 2]);
      expect(result.every(repo => repo.canRestore)).toBe(true);
      expect(result.find(repo => repo.id === 1)?.archivedAt).toBe(Date.parse("2024-01-01T00:00:00Z"));
    });

    it("handles null archive metadata and unknown dates safely", () => {
      const result = getArchivedRepos([{ id: 1 }, { id: 2 }, { id: 3 }], {
        1: { archived: null as never },
        2: { archived: true },
        3: { archived: false },
      });
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ id: 2, canRestore: true });
      expect(result[0].archivedAt).toBeUndefined();
    });

    it("should exclude non-archived repos", () => {
      const stars = [{ id: 1, name: "active-project" }];
      const metadata = { 1: { tags: ["react"] } };
      const result = getArchivedRepos(stars, metadata);
      expect(result).toHaveLength(0);
    });
  });

  describe("detectSimilarRepos", () => {
    const repo = (id: number, name: string, stargazersCount = 10) => ({
      id, name, stargazersCount, updatedAt: "2026-12-01", language: "TS",
      description: "structured rendering engine",
    });

    it("does not inflate identical names without supporting metadata into cleanup candidates", () => {
      const stars = [1, 2].map(id => ({ id, name: "utils", updatedAt: "2026-12-01" }));
      expect(detectSimilarRepos(stars, {})).toHaveLength(0);
    });

    it("reports similarity relative to the actual recommended repository", () => {
      const stars = [repo(1, "abcde"), repo(2, "abcdf", 3000)];
      const [group] = detectSimilarRepos(stars, {});
      expect(group.recommended.id).toBe(2);
      expect(group.repos[1].similarityScore).toBe(82);
      expect(group.avgSimilarity).toBe(82);
    });

    it("does not label another anchor's neighbor as a match to the recommended repo", () => {
      const stars = [repo(1, "abcde"), repo(2, "abcdf", 3000), repo(3, "xbcde")];
      for (const order of [stars, [...stars].reverse()]) {
        const groups = detectSimilarRepos(order, {}, 80);
        expect(groups).toHaveLength(1);
        expect(groups[0].recommended.id).toBe(2);
        expect(groups[0].repos.map(r => r.id)).toEqual([2, 1]);
        expect(groups[0].avgSimilarity).toBe(82);
      }
    });
  });

  describe("generateCleanupSuggestions", () => {
    it("reports zero candidates and zero percentage on an empty collection", () => {
      const report = generateCleanupSuggestions([], {});
      expect(report.summary.potentialCleanupCount).toBe(0);
      expect(report.summary.cleanupPercentage).toBe(0);
    });

    it("counts each review candidate once despite overlap between categories", () => {
      const stars = [1, 2, 3].map(id => ({
        id, name: "similar-tool", archived: true, updatedAt: "2023-01-01",
        starredAt: "2023-01-01", stargazersCount: 10, language: "TS",
      }));
      const report = generateCleanupSuggestions(stars, {});
      expect(report.categories.abandoned).toHaveLength(3);
      expect(report.categories.similar).toHaveLength(1);
      expect(report.categories.lowEngagement).toHaveLength(3);
      expect(report.summary.potentialCleanupCount).toBe(3);
      expect(report.summary.cleanupPercentage).toBe(100);
    });

    it("excludes the recommended similar repo unless another category flags it", () => {
      const stars = [1, 2].map(id => ({
        id, name: "same-tool", archived: false, updatedAt: new Date().toISOString(),
        starredAt: new Date().toISOString(), stargazersCount: id * 100, language: "TS",
      }));
      const report = generateCleanupSuggestions(stars, {});
      expect(report.categories.similar[0].recommended.id).toBe(2);
      expect(report.summary.potentialCleanupCount).toBe(1);
      expect(report.summary.cleanupPercentage).toBe(50);
    });

    it("counts one unorganized old star as a review candidate, not an estimated half", () => {
      const report = generateCleanupSuggestions([
        { id: 1, archived: false, updatedAt: new Date().toISOString(), starredAt: "2023-01-01" },
      ], {});
      expect(report.summary.potentialCleanupCount).toBe(1);
      expect(report.summary.cleanupPercentage).toBe(100);
    });

    it("should generate complete cleanup report", () => {
      const stars = [
        {
          id: 1,
          archived: true,
          updatedAt: "2023-01-01",
          stargazersCount: 10,
          language: "JS",
          name: "a",
          description: "a",
          topics: [],
        },
        {
          id: 2,
          archived: false,
          updatedAt: new Date().toISOString(),
          stargazersCount: 100,
          language: "TS",
          name: "b",
          description: "b",
          topics: [],
        },
      ];
      const metadata = {};
      const report = generateCleanupSuggestions(stars, metadata);

      expect(report).toHaveProperty("summary");
      expect(report).toHaveProperty("categories");
      expect(report).toHaveProperty("recommendations");
      expect(report.summary.totalStars).toBe(2);
      expect(report.categories.abandoned).toHaveLength(1);
    });
  });
});
