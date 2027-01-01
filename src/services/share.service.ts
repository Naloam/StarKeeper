import type { ShareConfig, SharedStar, StarredRepo } from "../types";
import {
  createGist,
  fetchGist,
  METADATA_FILE,
  SHARE_FILE,
  statusOf,
  writeGistFiles,
} from "./gist.service";
import {
  hasLegacySharingRisk,
  LegacySharingGist,
  loadMetadataFromGist,
  mutateMetadata,
} from "./metadata.service";

const SHARE_LINK = /^v1-([a-z0-9-]{1,39})~([a-f0-9]{5,64})$/i;
const DESCRIPTION = "StarKeeper shared repository snapshot";
type ShareInput = Pick<ShareConfig, "isPublic" | "shareTitle" | "shareDescription">;

interface ShareSnapshot {
  version: 1;
  active: boolean;
  title: string;
  description: string;
  stars: SharedStar[];
}

export function buildShareSnapshot(config: ShareInput, repos: StarredRepo[]): ShareSnapshot {
  return {
    version: 1,
    active: config.isPublic,
    title: config.shareTitle.trim().slice(0, 120) || "My Stars Collection",
    description: config.shareDescription.trim().slice(0, 500),
    stars: config.isPublic
      ? repos
          .filter((repo) => repo.isPrivate === false && repo.visibility === "public")
          .map((repo) => ({
            id: repo.id,
            name: repo.name,
            fullName: repo.fullName,
            owner: { login: repo.owner.login, avatarUrl: repo.owner.avatarUrl },
            description: repo.description,
            language: repo.language,
            stargazersCount: repo.stargazersCount,
            forksCount: repo.forksCount,
            htmlUrl: repo.htmlUrl,
            createdAt: repo.createdAt,
            updatedAt: repo.updatedAt,
          }))
      : [],
  };
}

export function isShareLink(id: string) {
  return SHARE_LINK.test(id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNullableText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isSharedStar(value: unknown): value is SharedStar {
  return (
    isRecord(value) &&
    isCount(value.id) &&
    value.id > 0 &&
    typeof value.name === "string" &&
    typeof value.fullName === "string" &&
    isRecord(value.owner) &&
    typeof value.owner.login === "string" &&
    typeof value.owner.avatarUrl === "string" &&
    isNullableText(value.description) &&
    isNullableText(value.language) &&
    isCount(value.stargazersCount) &&
    isCount(value.forksCount) &&
    typeof value.htmlUrl === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

export async function getShareSnapshot(shareId: string): Promise<ShareSnapshot> {
  const match = SHARE_LINK.exec(shareId);
  if (!match) throw new Error("旧版分享链接已停用。请联系分享者生成新链接。");
  const [, owner, gistId] = match;
  // Fetch only the public share file. Even a forged link cannot fetch a metadata JSON.
  const response = await fetch(
    `https://gist.githubusercontent.com/${owner}/${gistId}/raw/${SHARE_FILE}`,
    {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    },
  );
  if (!response.ok) throw new Error("分享未开启或已撤销");
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error("分享数据格式无效，请联系分享者重新生成链接。");
  }
  if (!isRecord(value) || value.version !== 1 || value.active !== true) {
    throw new Error("分享未开启或已撤销");
  }
  if (
    typeof value.title !== "string" ||
    typeof value.description !== "string" ||
    !Array.isArray(value.stars) ||
    !value.stars.every(isSharedStar) ||
    new Set(value.stars.map((star) => star.id)).size !== value.stars.length
  ) {
    throw new Error("分享数据格式无效，请联系分享者重新生成链接。");
  }
  return {
    version: 1,
    active: true,
    title: value.title,
    description: value.description,
    stars: value.stars,
  };
}

export async function updateShareSnapshot(
  token: string,
  id: string,
  owner: { id: number; login: string },
  input: ShareInput,
  stars: StarredRepo[],
) {
  if (!navigator.onLine) throw new Error("联网后可发布或撤销分享");
  const metadata = await loadMetadataFromGist(token, id, owner.id);
  if (hasLegacySharingRisk(metadata, id)) throw new LegacySharingGist();
  const { shareConfig } = metadata;
  const snapshot = buildShareSnapshot(input, stars);
  let snapshotId = SHARE_LINK.exec(shareConfig?.shareId ?? "")?.[2] ?? "";
  if (snapshotId) {
    try {
      const gist = await fetchGist(token, snapshotId);
      if (gist.owner?.id !== owner.id || gist.files?.[METADATA_FILE] || !gist.files?.[SHARE_FILE]) {
        throw new Error("分享快照无法验证");
      }
      await writeGistFiles(token, snapshotId, {
        [SHARE_FILE]: { content: JSON.stringify(snapshot) },
      });
    } catch (error) {
      if (statusOf(error) !== 404) throw error;
      snapshotId = "";
    }
  }
  if (!snapshotId && snapshot.active) {
    snapshotId = await createGist(token, DESCRIPTION, SHARE_FILE, snapshot);
  }
  const config: ShareConfig = {
    isPublic: snapshot.active,
    shareId: snapshotId ? `v1-${owner.login}~${snapshotId}` : "",
    shareTitle: snapshot.title,
    shareDescription: snapshot.description,
    updatedAt: new Date().toISOString(),
  };
  const result = await mutateMetadata(token, id, [{ kind: "share", config }], owner.id);
  return { ...result, config };
}
