import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { PublicRepo } from "../../types/discovery";
import {
  compareWatchSnapshots,
  fetchWatchSnapshot,
  readWatchRecord,
  saveWatchRecord,
  watchErrorMessage,
} from "../../services/watchlist.service";

interface Props {
  repo: PublicRepo;
  token: string;
  userId: number;
  online: boolean;
}

export default function WatchlistStatus({ repo, token, userId, online }: Props) {
  const [record, setRecord] = useState(() => readWatchRecord(userId, repo.id));
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, []);

  async function refresh() {
    if (!online || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setFailure("");
    setMessage("");

    try {
      const snapshot = await fetchWatchSnapshot(token, repo, controller.signal);
      if (controller.signal.aborted) return;
      // Read again so another tab's most recent successful check is the baseline.
      const previous = readWatchRecord(userId, repo.id) ?? record;
      const next = compareWatchSnapshots(previous?.snapshot, snapshot);
      setRecord(next);
      if (!previous) setMessage("已建立基线，本次不计为变化。");
      else if (!next.newRelease && !next.archiveChanged) setMessage("未发现新版本或归档变化。");
      try {
        saveWatchRecord(userId, repo.id, next);
      } catch {
        setFailure("浏览器存储不可用，本次结果只保留在当前页面。");
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(watchErrorMessage(error, navigator.onLine));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <div className="space-y-1 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-text-primary">版本与归档</span>
        <button
          type="button"
          className="btn-secondary"
          aria-label={`刷新 ${repo.fullName} 的关注状态`}
          disabled={!online || loading}
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {loading ? "正在刷新…" : "刷新关注状态"}
        </button>
      </div>
      <div role="status">
        {record ? (
          <>
            <p className="break-all">
              {record.newRelease && <strong>有新 Release · </strong>}
              {record.snapshot.release
                ? `最新稳定版：${record.snapshot.release.tag}`
                : "暂无稳定 Release"}
              {" · "}
              {record.archiveChanged
                ? record.snapshot.archived
                  ? "已变更为归档"
                  : "已取消归档"
                : record.snapshot.archived
                  ? "已归档"
                  : "未归档"}
            </p>
            <p>上次成功检查：{new Date(record.snapshot.checkedAt).toLocaleString()}</p>
          </>
        ) : (
          <p>尚未建立基线。首次刷新只记录当前状态。</p>
        )}
        {message && <p>{message}</p>}
        {!online && <p>离线，无法刷新。</p>}
      </div>
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}
