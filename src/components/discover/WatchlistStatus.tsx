import { RefreshCw } from "lucide-react";
import type { PublicRepo } from "../../types/discovery";
import type { WatchlistEntry } from "../../hooks/useWatchlistRefresh";

interface Props {
  repo: PublicRepo;
  entry: WatchlistEntry;
  online: boolean;
  busy: boolean;
  loading: boolean;
  onRefresh: () => void;
  onMarkRead: (entry: WatchlistEntry) => void;
}

export default function WatchlistStatus({
  repo,
  entry,
  online,
  busy,
  loading,
  onRefresh,
  onMarkRead,
}: Props) {
  const { record, message, failure } = entry;
  return (
    <div className="space-y-1 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-text-primary">版本与归档</span>
        <button
          type="button"
          className="btn-secondary"
          aria-label={`刷新 ${repo.fullName} 的关注状态`}
          disabled={!online || busy}
          onClick={onRefresh}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {loading ? "正在刷新…" : "刷新关注状态"}
        </button>
      </div>
      <div role="status">
        {record ? (
          <>
            <p className="break-all">
              {record.newRelease && <strong>有未读 Release 更新 · </strong>}
              {record.snapshot.release
                ? `最新稳定版：${record.snapshot.release.tag}`
                : "暂无稳定 Release"}
              {" · "}
              {record.archiveChanged && <strong>归档状态有未读变化 · </strong>}
              {record.snapshot.archived ? "已归档" : "未归档"}
            </p>
            <p>上次成功检查：{new Date(record.snapshot.checkedAt).toLocaleString()}</p>
          </>
        ) : (
          <p>尚未建立基线。首次刷新只记录当前状态。</p>
        )}
        {message && <p>{message}</p>}
        {!online && <p>离线，无法刷新。</p>}
      </div>
      {record && (record.newRelease || record.archiveChanged) && (
        <button
          type="button"
          className="btn-secondary"
          aria-label={`将 ${repo.fullName} 的关注变化标为已读`}
          disabled={busy}
          onClick={() => onMarkRead(entry)}
        >
          标为已读
        </button>
      )}
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}
