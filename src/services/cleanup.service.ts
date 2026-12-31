import type { RepoMetadata, StarredRepo } from "@/types";
import { calculateRepoSimilarity } from "./similarity.service";

type CleanupRepo = Pick<StarredRepo, "id" | "updatedAt"> &
  Partial<
    Pick<
      StarredRepo,
      "name" | "archived" | "starredAt" | "stargazersCount" | "language" | "description" | "topics"
    >
  >;
type CleanupMetadata = Record<
  string,
  Pick<RepoMetadata, "tags" | "notes" | "aiSummary"> & { healthScore?: { score: number; error?: string } }
>;
export type CleanupReport = ReturnType<typeof generateCleanupSuggestions<StarredRepo>>;

/**
 * 智能清理分析服务
 * 提供废弃项目检测、相似项目分析、低交互项目识别等功能
 */

/**
 * 检测废弃项目
 * @param {Array} stars - Star 项目列表
 * @param {Object} metadata - 项目元数据（包含健康度信息）
 * @returns {Array} 废弃项目列表
 */
export function detectAbandonedRepos<T extends Pick<CleanupRepo, "id" | "updatedAt" | "archived">>(
  stars: readonly T[],
  metadata: CleanupMetadata,
) {
  const oneYearAgo = new Date();
  oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

  return stars
    .filter((star) => {
      const meta = metadata[star.id] || {};
      const healthScore = meta.healthScore;
      const lastUpdate = new Date(star.updatedAt);

      // 规则：健康度 < 30 且 1年以上未更新
      const isLowHealth = healthScore && !healthScore.error && healthScore.score < 30;
      const isOutdated = lastUpdate < oneYearAgo;
      const isArchived = star.archived;

      return (isLowHealth && isOutdated) || isArchived;
    })
    .map((star) => {
      const meta = metadata[star.id] || {};
      const lastUpdate = new Date(star.updatedAt);
      const daysSinceUpdate = Math.floor(
        (Date.now() - lastUpdate.getTime()) / (1000 * 60 * 60 * 24),
      );

      return {
        ...star,
        reason: star.archived
          ? "项目已被归档，不再维护"
          : `健康度低 (${meta.healthScore?.score || 0}分)，${daysSinceUpdate}天未更新`,
        severity: star.archived ? "high" : daysSinceUpdate > 730 ? "high" : "medium",
        recommendation: star.archived
          ? "建议取消 Star，寻找活跃的替代项目"
          : "建议评估是否仍需关注此项目",
        daysSinceUpdate,
      };
    })
    .sort((a, b) => b.daysSinceUpdate - a.daysSinceUpdate);
}

/**
 * 检测相似/重复项目
 * @param {Array} stars - Star 项目列表
 * @param {Object} metadata - 项目元数据
 * @param {number} threshold - 相似度阈值 (默认 60)
 * @returns {Array} 相似项目组列表
 */
export function detectSimilarRepos<T extends CleanupRepo>(
  stars: readonly T[],
  metadata: CleanupMetadata,
  threshold = 60,
) {
  const similarGroups = [];
  const processed = new Set<number>();
  // Pick the highest-ranked remaining repo first, so each displayed score
  // actually compares against the repository recommended for retention.
  const ranked = stars.map((repo) => {
    const health = metadata[repo.id]?.healthScore;
    const healthScore = health && !health.error && Number.isFinite(health.score) ? health.score : 0;
    return {
      ...repo,
      recommendScore: healthScore * 0.7 + Math.min((repo.stargazersCount || 0) / 100, 30),
    };
  }).sort((a, b) => b.recommendScore - a.recommendScore || a.id - b.id);

  for (let i = 0; i < ranked.length; i++) {
    const recommended = ranked[i];
    if (processed.has(recommended.id)) continue;

    const repos: (T & {
      recommendScore: number;
      similarityScore?: number;
      similarityDetails?: Record<string, number>;
    })[] = [recommended];
    let totalSimilarity = 0;

    for (let j = i + 1; j < ranked.length; j++) {
      const candidate = ranked[j];
      if (processed.has(candidate.id)) continue;

      // Share the dedup page's fixed weights. Missing language/description/
      // topics do not supply evidence or inflate the remaining dimensions.
      const similarity = calculateRepoSimilarity(
        { ...recommended, name: recommended.name ?? "" },
        { ...candidate, name: candidate.name ?? "" },
      );
      const score = Math.round(similarity.score * 100);
      if (score >= threshold) {
        repos.push({
          ...candidate,
          similarityScore: score,
          similarityDetails: Object.fromEntries(
            Object.entries(similarity.details).map(([key, value]) => [key, Math.round(value * 100)]),
          ),
        });
        totalSimilarity += score;
        processed.add(candidate.id);
      }
    }

    if (repos.length > 1) {
      processed.add(recommended.id);
      similarGroups.push({
        id: `group-${recommended.id}`,
        repos,
        recommended,
        reason: `发现 ${repos.length} 个可能相似的项目，请人工核对`,
        avgSimilarity: Math.round(totalSimilarity / (repos.length - 1)),
      });
    }
  }

  return similarGroups.sort((a, b) => b.repos.length - a.repos.length);
}

/**
 * 检测低交互项目（用户可能不需要的）
 * @param {Array} stars - Star 项目列表
 * @param {Object} metadata - 项目元数据
 * @returns {Array} 低交互项目列表
 */
export function detectLowEngagementRepos<
  T extends Pick<CleanupRepo, "id" | "updatedAt" | "starredAt">,
>(stars: readonly T[], metadata: CleanupMetadata) {
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

  return stars
    .filter((star) => {
      const meta = metadata[star.id] || {};
      const starredAt = new Date(star.starredAt || star.updatedAt);

      // 规则：6个月前 star + 无标签 + 无AI摘要 + 无笔记
      const isOldStar = starredAt < sixMonthsAgo;
      const hasNoTags = !meta.tags || meta.tags.length === 0;
      const hasNoSummary = !meta.aiSummary;
      const hasNoNotes = !meta.notes;

      return isOldStar && hasNoTags && hasNoSummary && hasNoNotes;
    })
    .map((star) => {
      const starredAt = new Date(star.starredAt || star.updatedAt);
      const daysSinceStarred = Math.floor(
        (Date.now() - starredAt.getTime()) / (1000 * 60 * 60 * 24),
      );

      return {
        ...star,
        reason: `${daysSinceStarred}天前收藏，从未整理或查看`,
        severity: "low",
        recommendation: "建议添加标签分类，或考虑取消 Star",
        daysSinceStarred,
      };
    })
    .sort((a, b) => b.daysSinceStarred - a.daysSinceStarred);
}

/**
 * 综合分析并生成清理建议
 * @param {Array} stars - Star 项目列表
 * @param {Object} metadata - 项目元数据
 * @returns {Object} 清理分析报告
 */
export function generateCleanupSuggestions<T extends CleanupRepo>(
  stars: readonly T[],
  metadata: CleanupMetadata,
) {
  const abandoned = detectAbandonedRepos(stars, metadata);
  const similar = detectSimilarRepos(stars, metadata);
  const lowEngagement = detectLowEngagementRepos(stars, metadata);

  // Count unique candidates for review, not an estimate of repos to unstar.
  const candidates = new Set([
    ...abandoned.map((repo) => repo.id),
    ...similar.flatMap((group) => group.repos.filter((repo) => repo.id !== group.recommended.id)
      .map((repo) => repo.id)),
    ...lowEngagement.map((repo) => repo.id),
  ]);
  const potentialCleanupCount = candidates.size;

  return {
    summary: {
      totalStars: stars.length,
      abandonedCount: abandoned.length,
      similarGroupsCount: similar.length,
      similarReposCount: similar.reduce((sum, group) => sum + group.repos.length, 0),
      lowEngagementCount: lowEngagement.length,
      potentialCleanupCount,
      cleanupPercentage: stars.length ? Math.round((potentialCleanupCount / stars.length) * 100) : 0,
    },
    categories: {
      abandoned,
      similar,
      lowEngagement,
    },
    recommendations: [
      {
        type: "abandoned",
        priority: "high",
        title: `清理 ${abandoned.length} 个废弃项目`,
        description: "这些项目长期未更新或已被归档，建议取消 Star",
      },
      {
        type: "similar",
        priority: "medium",
        title: `整理 ${similar.length} 组相似项目`,
        description: "根据项目元数据发现可能相似的项目，请确认后再决定是否归档",
      },
      {
        type: "lowEngagement",
        priority: "low",
        title: `审查 ${lowEngagement.length} 个低交互项目`,
        description: "这些项目收藏已久但从未整理，建议重新评估价值",
      },
    ].filter((rec) => rec.title.match(/\d+/)?.[0] !== "0"), // 过滤掉数量为0的建议
  };
}

/**
 * 归档项目（仅标记元数据，不取消 Star；可恢复）
 * @param {Array} repoIds - 要归档的仓库ID列表
 * @param {Object} metadata - 当前元数据
 * @returns {Object} 更新后的元数据
 */
export function archiveRepos(
  repoIds: readonly (string | number)[],
  metadata: Record<string, RepoMetadata>,
) {
  const now = Date.now();
  const updatedMetadata = { ...metadata };

  repoIds.forEach((repoId) => {
    if (!updatedMetadata[repoId]) {
      updatedMetadata[repoId] = {};
    }

    updatedMetadata[repoId].archived = {
      archivedAt: now,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000, // 保留旧版元数据字段，不触发删除
      canRestore: true,
    };
  });

  return updatedMetadata;
}

/**
 * 恢复归档的项目
 * @param {Array} repoIds - 要恢复的仓库ID列表
 * @param {Object} metadata - 当前元数据
 * @returns {Object} 更新后的元数据
 */
export function restoreArchivedRepos(
  repoIds: readonly (string | number)[],
  metadata: Record<string, RepoMetadata>,
) {
  const updatedMetadata = { ...metadata };

  repoIds.forEach((repoId) => {
    if (updatedMetadata[repoId]?.archived) {
      delete updatedMetadata[repoId].archived;
    }
  });

  return updatedMetadata;
}

/**
 * 获取归档的项目列表
 * @param {Array} stars - Star 项目列表
 * @param {Object} metadata - 项目元数据
 * @returns {Array} 归档项目列表（兼容旧版布尔标记；无自动删除）
 */
export function getArchivedRepos<T extends Pick<StarredRepo, "id">>(
  stars: readonly T[],
  metadata: Record<string, RepoMetadata>,
) {
  return stars
    .flatMap((star) => {
      const meta = metadata[star.id];
      const archived = meta?.archived;
      // Restoring clears only the local archive marker. Even old expired
      // records remain recoverable; no scheduled unstar operation exists.
      if (archived !== true && (!archived || typeof archived !== "object")) return [];
      const storedDate = typeof archived === "object" ? archived.archivedAt : undefined;
      const legacyDate = typeof meta?.archivedAt === "string" ? Date.parse(meta.archivedAt) : undefined;
      const archivedAt = [storedDate, legacyDate].find(
        (value): value is number => typeof value === "number" && Number.isFinite(new Date(value).getTime()),
      );
      return [{ ...star, archivedAt, canRestore: true }];
    })
    .sort((a, b) => (a.archivedAt ?? Infinity) - (b.archivedAt ?? Infinity));
}
