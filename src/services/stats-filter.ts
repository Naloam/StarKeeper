import type { RepoMetadata, StarredRepo } from "@/types";

export type StatsFilter = { id: number; label: string } & (
  | { type: "select"; dimension: "language" | "healthLevel"; value: string | null }
  | { type: "range"; dimension: "stars" | "forks"; value: { min?: string; max?: string } | null }
  | { type: "multiselect"; dimension: "tags"; value: string[] | null }
  | { type: "boolean"; dimension: "hasNotes" | "hasAISummary" | "hasHealth"; value: boolean | null }
  | {
      type: "daterange";
      dimension: "dateRange" | "updateTime";
      value: { start?: string; end?: string } | null;
    }
);

export function applyStatsFilters(
  stars: readonly StarredRepo[],
  metadata: Record<string, RepoMetadata>,
  filters: readonly StatsFilter[],
): StarredRepo[] {
  return stars.filter((star) => {
    return filters.every((filter) => {
      const repoMeta = metadata[star.id] || {};

      switch (filter.dimension) {
        case "language":
          return !filter.value || star.language === filter.value;

        case "stars":
          if (!filter.value) return true;
          const { min, max } = filter.value;
          return (
            star.stargazersCount >= (min ? Number(min) : 0) &&
            star.stargazersCount <= (max ? Number(max) : Infinity)
          );

        case "forks":
          if (!filter.value) return true;
          return (
            star.forksCount >= (filter.value.min ? Number(filter.value.min) : 0) &&
            star.forksCount <= (filter.value.max ? Number(filter.value.max) : Infinity)
          );

        case "tags":
          if (!filter.value || filter.value.length === 0) return true;
          return filter.value.some((tag) => repoMeta.tags?.includes(tag));

        case "hasNotes":
          return filter.value === null || (filter.value ? !!repoMeta.notes : !repoMeta.notes);

        case "hasAISummary":
          return (
            filter.value === null || (filter.value ? !!repoMeta.aiSummary : !repoMeta.aiSummary)
          );

        case "hasHealth":
          return (
            filter.value === null ||
            (filter.value
              ? !!repoMeta.healthScore && !repoMeta.healthScore.error
              : !repoMeta.healthScore || !!repoMeta.healthScore.error)
          );

        case "healthLevel":
          return (
            !filter.value ||
            (!repoMeta.healthScore?.error && repoMeta.healthScore?.level === filter.value)
          );

        case "dateRange":
          if (!filter.value) return true;
          const starDate = new Date(star.starredAt ?? "");
          return (
            starDate >= new Date(filter.value.start ?? "") &&
            starDate <= new Date(filter.value.end ?? "")
          );

        case "updateTime":
          if (!filter.value) return true;
          const updateDate = new Date(star.pushedAt);
          return (
            updateDate >= new Date(filter.value.start ?? "") &&
            updateDate <= new Date(filter.value.end ?? "")
          );

        default:
          return true;
      }
    });
  });
}
