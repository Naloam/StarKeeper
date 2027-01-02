import type { RepoMetadata, StarredRepo } from "@/types";

type Metadata = Record<string, RepoMetadata>;
export type HealthStats = ReturnType<typeof calculateHealthStats>;
export type StatsReport = ReturnType<typeof generateStatsReport>;

interface GrowthPoint {
  month: string;
  count: number;
  cumulative: number;
}

/**
 * 统计分析服务
 * 提供项目数据的统计和趋势分析
 */

/**
 * 计算基础统计数据
 * @param {Array} stars - 项目列表
 * @param {Object} metadata - 元数据
 * @returns {Object} 统计数据
 */
export function calculateBasicStats(stars: readonly StarredRepo[], metadata: Metadata) {
  const totalStars = stars.length;
  const visibleMetadata = stars.map((star) => metadata[star.id] ?? {});

  // 统计标签数
  const allTags = new Set();
  visibleMetadata.forEach((meta) => {
    if (meta.tags && Array.isArray(meta.tags)) {
      meta.tags.forEach((tag) => allTags.add(tag));
    }
  });
  const totalTags = allTags.size;

  // 统计有笔记的项目数
  const withNotes = visibleMetadata.filter(
    (meta) => meta.notes && typeof meta.notes === "string" && meta.notes.trim().length > 0,
  ).length;

  // 统计有 AI 摘要的项目数
  const withAISummary = visibleMetadata.filter((meta) => {
    if (!meta.aiSummary) return false;
    // 支持字符串格式
    if (typeof meta.aiSummary === "string") {
      return meta.aiSummary.trim().length > 0;
    }
    // 支持对象格式
    if (typeof meta.aiSummary === "object") {
      return typeof meta.aiSummary.summary === "string" && meta.aiSummary.summary.trim().length > 0;
    }
    return false;
  }).length;

  return {
    totalStars,
    totalTags,
    withNotes,
    withAISummary,
    notesPercentage: totalStars > 0 ? Math.round((withNotes / totalStars) * 100) : 0,
    aiSummaryPercentage: totalStars > 0 ? Math.round((withAISummary / totalStars) * 100) : 0,
  };
}

/**
 * 计算健康度统计
 * @param {Array} stars - 项目列表
 * @param {Object} metadata - 元数据
 * @returns {Object} 健康度统计
 */
export function calculateHealthStats(stars: readonly StarredRepo[], metadata: Metadata) {
  const healthDistribution = {
    excellent: 0, // 80-100
    good: 0, // 60-79
    fair: 0, // 40-59
    poor: 0, // 20-39
    critical: 0, // 0-19
    unknown: 0, // 未分析
  };

  let totalScore = 0;
  let analyzedCount = 0;

  stars.forEach((star) => {
    const repoMeta = metadata[star.id];
    if (repoMeta?.healthScore && !repoMeta.healthScore.error) {
      const { score, level } = repoMeta.healthScore;
      healthDistribution[level] = (healthDistribution[level] || 0) + 1;
      totalScore += score;
      analyzedCount++;
    } else {
      healthDistribution.unknown++;
    }
  });

  const averageScore = analyzedCount > 0 ? Math.round(totalScore / analyzedCount) : 0;
  const analyzedPercentage =
    stars.length > 0 ? Math.round((analyzedCount / stars.length) * 100) : 0;

  return {
    distribution: healthDistribution,
    averageScore,
    analyzedCount,
    analyzedPercentage,
  };
}

/**
 * 计算语言分布
 * @param {Array} stars - 项目列表
 * @returns {Array} 语言统计数组
 */
export function calculateLanguageStats(stars: readonly StarredRepo[]) {
  const languageMap: Record<string, number> = {};

  stars.forEach((star) => {
    if (star.language) {
      languageMap[star.language] = (languageMap[star.language] || 0) + 1;
    } else {
      languageMap["Unknown"] = (languageMap["Unknown"] || 0) + 1;
    }
  });

  // 转换为数组并排序
  const languageStats = Object.entries(languageMap)
    .map(([language, count]) => ({
      language,
      count,
      percentage: stars.length > 0 ? Math.round((count / stars.length) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return languageStats;
}

/**
 * 计算标签统计
 * @param {Object} metadata - 元数据
 * @param {Array} stars - 可选：当前显示项目，包含无元数据的项目作为分母
 * @returns {Array} 标签统计数组
 */
export function calculateTagStats(metadata: Metadata, stars?: readonly StarredRepo[]) {
  const tagMap: Record<string, number> = Object.create(null);

  const entries = stars === undefined
    ? Object.values(metadata)
    : [...new Set(stars.map((star) => star.id))].map((id) => metadata[id] ?? {});

  entries.forEach((meta) => {
    if (meta.tags && Array.isArray(meta.tags)) {
      new Set(meta.tags).forEach((tag) => {
        tagMap[tag] = (tagMap[tag] || 0) + 1;
      });
    }
  });

  // 转换为数组并排序
  const totalRepositories = entries.length;
  const tagStats = Object.entries(tagMap)
    .map(([tag, count]) => ({
      tag,
      count,
      percentage: Math.round((count / totalRepositories) * 100),
    }))
    .sort((a, b) => b.count - a.count);

  return tagStats;
}

/**
 * 计算 Stars 增长趋势（按月）
 * @param {Array} stars - 项目列表
 * @returns {Array} 月度统计数组
 */
export function calculateStarsGrowthTrend(stars: readonly StarredRepo[]) {
  const monthlyMap: Record<string, number> = {};

  stars.forEach((star) => {
    if (star.starredAt) {
      const date = new Date(star.starredAt);
      // Missing/unparseable time is unknown, not a synthetic NaN month.
      if (!Number.isFinite(date.getTime())) return;
      const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      monthlyMap[monthKey] = (monthlyMap[monthKey] || 0) + 1;
    }
  });

  // 转换为数组并排序
  const monthlyStats: GrowthPoint[] = Object.entries(monthlyMap)
    .map(([month, count]) => ({
      month,
      count,
      cumulative: 0,
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  // 计算累计值
  let cumulative = 0;
  monthlyStats.forEach((stat) => {
    cumulative += stat.count;
    stat.cumulative = cumulative;
  });

  return monthlyStats;
}

/**
 * 计算最近活跃的项目
 * @param {Array} stars - 项目列表
 * @param {number} limit - 返回数量限制
 * @returns {Array} 最近活跃项目列表
 */
export function getRecentlyActiveRepos(stars: readonly StarredRepo[], limit = 10) {
  return stars
    .filter((star) => star.pushedAt)
    .sort((a, b) => Date.parse(b.pushedAt) - Date.parse(a.pushedAt))
    .slice(0, limit)
    .map((star) => ({
      id: star.id,
      fullName: star.fullName,
      name: star.name,
      owner: star.owner.login,
      pushedAt: star.pushedAt,
      language: star.language,
      stargazersCount: star.stargazersCount,
      htmlUrl: star.htmlUrl,
    }));
}

/**
 * 计算最热门的项目（按 stars 数）
 * @param {Array} stars - 项目列表
 * @param {number} limit - 返回数量限制
 * @returns {Array} 最热门项目列表
 */
export function getTopStarredRepos(stars: readonly StarredRepo[], limit = 10) {
  return [...stars]
    .sort((a, b) => b.stargazersCount - a.stargazersCount)
    .slice(0, limit)
    .map((star) => ({
      id: star.id,
      fullName: star.fullName,
      name: star.name,
      owner: star.owner.login,
      stargazersCount: star.stargazersCount,
      language: star.language,
      htmlUrl: star.htmlUrl,
    }));
}

/**
 * 计算项目活跃度热力图数据（按星期几和小时）
 * @param {Array} stars - 项目列表
 * @returns {Array} 热力图数据
 */
export function calculateActivityHeatmap(stars: readonly StarredRepo[]) {
  // 初始化 7x24 的矩阵（星期 x 小时）
  const heatmap = Array(7)
    .fill(0)
    .map(() => Array<number>(24).fill(0));

  stars.forEach((star) => {
    if (star.pushedAt) {
      const date = new Date(star.pushedAt);
      const dayOfWeek = date.getDay(); // 0-6 (周日-周六)
      const hour = date.getHours(); // 0-23
      heatmap[dayOfWeek][hour]++;
    }
  });

  return heatmap;
}

/**
 * 生成完整的统计报告
 * @param {Array} stars - 项目列表
 * @param {Object} metadata - 元数据
 * @returns {Object} 完整统计报告
 */
export function generateStatsReport(stars: readonly StarredRepo[], metadata: Metadata) {
  return {
    basic: calculateBasicStats(stars, metadata),
    health: calculateHealthStats(stars, metadata),
    languages: calculateLanguageStats(stars),
    tags: calculateTagStats(metadata, stars),
    growth: calculateStarsGrowthTrend(stars),
    recentlyActive: getRecentlyActiveRepos(stars, 10),
    topStarred: getTopStarredRepos(stars, 10),
    activityHeatmap: calculateActivityHeatmap(stars),
    generatedAt: new Date().toISOString(),
  };
}

/**
 * 获取健康度分布的图表数据
 * @param {Object} healthStats - 健康度统计
 * @returns {Array} 图表数据
 */
export function getHealthChartData(healthStats: HealthStats) {
  const { distribution } = healthStats;

  return [
    { level: "优秀", count: distribution.excellent, color: "#10b981" },
    { level: "良好", count: distribution.good, color: "#3b82f6" },
    { level: "一般", count: distribution.fair, color: "#eab308" },
    { level: "较差", count: distribution.poor, color: "#f97316" },
    { level: "危险", count: distribution.critical, color: "#ef4444" },
    { level: "未分析", count: distribution.unknown, color: "#6b7280" },
  ].filter((item) => item.count > 0);
}

/**
 * 获取语言分布的图表数据（Top 10）
 * @param {Array} languageStats - 语言统计
 * @returns {Array} 图表数据
 */
export function getLanguageChartData(languageStats: ReturnType<typeof calculateLanguageStats>) {
  return languageStats.slice(0, 10).map((item, index) => ({
    ...item,
    color: getLanguageColor(item.language, index),
  }));
}

/**
 * 获取语言对应的颜色
 * @param {string} language - 语言名称
 * @param {number} index - 索引（用于默认颜色）
 * @returns {string} 颜色值
 */
function getLanguageColor(language: string, index: number) {
  const colorMap: Record<string, string> = {
    JavaScript: "#f7df1e",
    TypeScript: "#3178c6",
    Python: "#3776ab",
    Java: "#007396",
    Go: "#00add8",
    Rust: "#ce422b",
    C: "#a8b9cc",
    "C++": "#f34b7d",
    "C#": "#239120",
    PHP: "#777bb4",
    Ruby: "#cc342d",
    Swift: "#fa7343",
    Kotlin: "#7f52ff",
    Dart: "#0175c2",
    Vue: "#42b883",
    HTML: "#e34c26",
    CSS: "#1572b6",
    Shell: "#89e051",
  };

  const defaultColors = [
    "#3b82f6",
    "#8b5cf6",
    "#ec4899",
    "#f59e0b",
    "#10b981",
    "#06b6d4",
    "#6366f1",
    "#84cc16",
  ];

  return colorMap[language] || defaultColors[index % defaultColors.length];
}

/**
 * 生成 Stars 增长趋势图表数据
 * @param {Array} stars - 项目列表
 * @param {string} period - 时间周期：'month', 'quarter', 'year'
 * @returns {Object} Chart.js 格式的数据
 */
export function getStarsGrowthChartData(stars: readonly StarredRepo[], period = "month") {
  const trend = calculateStarsGrowthTrend(stars);

  // 根据周期聚合数据
  let aggregatedData = trend;
  if (period === "quarter") {
    aggregatedData = aggregateByQuarter(trend);
  } else if (period === "year") {
    aggregatedData = aggregateByYear(trend);
  }

  return {
    labels: aggregatedData.map((item) => item.month),
    datasets: [
      {
        label: "新增 Stars",
        data: aggregatedData.map((item) => item.count),
        borderColor: "#C8956E",
        backgroundColor: "rgba(200, 149, 110, 0.1)",
        fill: true,
        tension: 0.3,
      },
      {
        label: "累计 Stars",
        data: aggregatedData.map((item) => item.cumulative),
        borderColor: "#7A9B76",
        backgroundColor: "rgba(122, 155, 118, 0.1)",
        fill: true,
        tension: 0.3,
      },
    ],
  };
}

/**
 * 生成语言分布饼图数据
 * @param {Array} stars - 项目列表
 * @returns {Object} Chart.js 格式的数据
 */
export function getLanguagePieChartData(stars: readonly StarredRepo[]) {
  const languages = calculateLanguageStats(stars);
  const topLanguages = languages.slice(0, 8);

  // 自然色系配色
  const naturalColors = [
    "#C8956E", // 暖棕
    "#7A9B76", // 苔绿
    "#B8A99A", // 沙色
    "#8B9D9B", // 烟蓝
    "#D4B5A0", // 浅卡其
    "#9CA89E", // 橄榄灰
    "#C5B8A8", // 月白
    "#A8B5A7", // 淡绿灰
  ];

  return {
    labels: topLanguages.map((item) => item.language),
    datasets: [
      {
        data: topLanguages.map((item) => item.count),
        backgroundColor: naturalColors,
        borderColor: "#FAF8F3",
        borderWidth: 3,
      },
    ],
  };
}

/**
 * 生成健康度分布柱状图数据
 * @param {Object} healthStats - 健康度统计数据
 * @returns {Object} Chart.js 格式的数据
 */
export function getHealthDistributionChartData(healthStats: HealthStats) {
  const { distribution } = healthStats;

  return {
    labels: ["优秀", "良好", "一般", "需关注", "未分析"],
    datasets: [
      {
        label: "项目数量",
        data: [
          distribution.excellent || 0,
          distribution.good || 0,
          distribution.fair || 0,
          (distribution.poor || 0) + (distribution.critical || 0),
          distribution.unknown || 0,
        ],
        backgroundColor: [
          "rgba(122, 155, 118, 0.8)", // 苔绿
          "rgba(184, 169, 154, 0.8)", // 沙色
          "rgba(200, 149, 110, 0.8)", // 暖棕
          "rgba(139, 157, 155, 0.8)", // 烟蓝
          "rgba(155, 150, 142, 0.8)", // 灰色
        ],
        borderColor: "#FAF8F3",
        borderWidth: 2,
        borderRadius: 8,
      },
    ],
  };
}

/**
 * 生成标签使用趋势数据
 * @param {Array} stars - 项目列表
 * @param {Object} metadata - 元数据
 * @returns {Object} Chart.js 格式的数据
 */
export function getTagTrendChartData(stars: readonly StarredRepo[], metadata: Metadata) {
  const tags = calculateTagStats(metadata, stars);
  const topTags = tags.slice(0, 10);

  return {
    labels: topTags.map((item) => item.tag),
    datasets: [
      {
        label: "使用次数",
        data: topTags.map((item) => item.count),
        backgroundColor: "rgba(200, 149, 110, 0.8)",
        borderColor: "#C8956E",
        borderWidth: 2,
        borderRadius: 8,
      },
    ],
  };
}

/**
 * 按季度聚合数据
 */
function aggregateByQuarter(monthlyData: GrowthPoint[]) {
  const quarterMap: Record<string, GrowthPoint> = {};

  monthlyData.forEach((item) => {
    const [year, month] = item.month.split("-");
    const quarter = Math.ceil(parseInt(month) / 3);
    const quarterKey = `${year}-Q${quarter}`;

    if (!quarterMap[quarterKey]) {
      quarterMap[quarterKey] = {
        month: quarterKey,
        count: 0,
        cumulative: item.cumulative,
      };
    }
    quarterMap[quarterKey].count += item.count;
    // Monthly data is chronological. The final month supplies the period-end total.
    quarterMap[quarterKey].cumulative = item.cumulative;
  });

  return Object.values(quarterMap).sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * 按年度聚合数据
 */
function aggregateByYear(monthlyData: GrowthPoint[]) {
  const yearMap: Record<string, GrowthPoint> = {};

  monthlyData.forEach((item) => {
    const year = item.month.split("-")[0];

    if (!yearMap[year]) {
      yearMap[year] = { month: year, count: 0, cumulative: item.cumulative };
    }
    yearMap[year].count += item.count;
    yearMap[year].cumulative = item.cumulative;
  });

  return Object.values(yearMap).sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * 生成活跃度热力图数据
 * @param {Array} stars - 项目列表
 * @returns {Array} 活跃度数据
 */
export function getActivityHeatmapData(stars: readonly StarredRepo[]) {
  const activityMap: Record<string, number> = {};

  stars.forEach((star) => {
    if (star.pushedAt) {
      const date = new Date(star.pushedAt);
      const dateKey = date.toISOString().split("T")[0];
      activityMap[dateKey] = (activityMap[dateKey] || 0) + 1;
    }
  });

  return Object.entries(activityMap)
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export default {
  calculateBasicStats,
  calculateHealthStats,
  calculateLanguageStats,
  calculateTagStats,
  calculateStarsGrowthTrend,
  getRecentlyActiveRepos,
  getTopStarredRepos,
  calculateActivityHeatmap,
  generateStatsReport,
  getHealthChartData,
  getLanguageChartData,
  getStarsGrowthChartData,
  getLanguagePieChartData,
  getHealthDistributionChartData,
  getTagTrendChartData,
  getActivityHeatmapData,
};
