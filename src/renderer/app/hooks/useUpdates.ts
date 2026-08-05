import { useCallback, useEffect, useRef, useState } from "react";

import type { UpdateStatus, UpdatesApi } from "../../../shared/contracts";

const STARTING_STATES = new Set<UpdateStatus["state"]>(["checking", "downloading", "verifying"]);

export function useUpdates() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const activeOperationRef = useRef<string | null>(null);
  const retiredOperationsRef = useRef(new Set<string>());
  const receivedEventRef = useRef(false);
  const lastReleaseVersionRef = useRef<string | null>(null);

  const acceptStatus = useCallback((next: UpdateStatus, explicit = false) => {
    if (retiredOperationsRef.current.has(next.operationId)) return;
    if (next.state === "downloading") setBusy(false);
    if (explicit || STARTING_STATES.has(next.state) || activeOperationRef.current === null) {
      const previous = activeOperationRef.current;
      if (previous && previous !== next.operationId) retiredOperationsRef.current.add(previous);
      activeOperationRef.current = next.operationId;
      if ("release" in next) lastReleaseVersionRef.current = next.release.version;
      setStatus(next);
      return;
    }
    if (activeOperationRef.current === next.operationId) {
      if ("release" in next) lastReleaseVersionRef.current = next.release.version;
      setStatus(next);
    }
  }, []);

  useEffect(() => {
    const updates = window.scribe?.updates;
    if (!updates) return;
    let alive = true;
    const removeListener = updates.onStatus((next) => {
      if (!alive) return;
      receivedEventRef.current = true;
      acceptStatus(next);
    });
    void updates.getStatus().then((result) => {
      if (alive && result.ok && !receivedEventRef.current) acceptStatus(result.value, true);
    }).catch(() => undefined);
    return () => {
      alive = false;
      removeListener();
    };
  }, [acceptStatus]);

  const run = useCallback(async (
    operation: (updates: UpdatesApi) => ReturnType<UpdatesApi["check"]>,
  ) => {
    const updates = window.scribe?.updates;
    if (!updates) return false;
    setBusy(true);
    setActionError(null);
    try {
      const result = await operation(updates);
      if (!result.ok) {
        setActionError(result.error.message);
        return false;
      }
      acceptStatus(result.value, true);
      return true;
    } catch {
      setActionError("更新操作失败，请重试");
      return false;
    } finally {
      setBusy(false);
    }
  }, [acceptStatus]);

  const currentVersion = status && "release" in status ? status.release.version : null;
  const actionableVersion = currentVersion ?? lastReleaseVersionRef.current;

  const startDownload = useCallback(() => {
    const updates = window.scribe?.updates;
    const version = actionableVersion;
    if (!updates || !version) return Promise.resolve(false);
    setBusy(true);
    setActionError(null);
    try {
      void updates.download({ version }).then((result) => {
        setBusy(false);
        if (result.ok) acceptStatus(result.value);
        else setActionError(result.error.message);
      }).catch(() => {
        setBusy(false);
        setActionError("下载更新失败，请重试");
      });
      // The main process owns the long-running task and reports progress by
      // events. Do not keep UI actions locked until the download Promise ends.
      return Promise.resolve(true);
    } catch {
      setBusy(false);
      setActionError("下载更新失败，请重试");
      return Promise.resolve(false);
    }
  }, [acceptStatus, actionableVersion]);

  return {
    status,
    busy,
    actionError,
    available: Boolean(window.scribe?.updates),
    check: () => run((updates) => updates.check({ source: "manual" })),
    defer: () => currentVersion
      ? run((updates) => updates.defer({ version: currentVersion }))
      : Promise.resolve(false),
    ignore: () => currentVersion
      ? run((updates) => updates.ignore({ version: currentVersion }))
      : Promise.resolve(false),
    download: startDownload,
    retry: () => status?.state === "error" && status.source === "download" && actionableVersion
      ? run((updates) => updates.download({ version: actionableVersion }))
      : run((updates) => updates.check({ source: "manual" })),
    cancelDownload: () => status?.state === "downloading"
      ? run((updates) => updates.cancelDownload({ operationId: status.operationId }))
      : Promise.resolve(false),
    openDownloaded: async () => {
      const updates = window.scribe?.updates;
      if (!updates || !actionableVersion) return false;
      setBusy(true);
      setActionError(null);
      try {
        const result = await updates.openDownloaded({ version: actionableVersion });
        if (!result.ok) {
          setActionError(result.error.message);
          return false;
        }
        return true;
      } catch {
        setActionError("无法打开安装包，请重试");
        return false;
      } finally {
        setBusy(false);
      }
    },
    openReleasePage: async () => {
      const updates = window.scribe?.updates;
      if (!updates || !currentVersion) return false;
      try {
        const result = await updates.openReleasePage({ version: currentVersion });
        return result.ok;
      } catch {
        return false;
      }
    },
  };
}
