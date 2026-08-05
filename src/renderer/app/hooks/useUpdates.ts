import { useCallback, useEffect, useRef, useState } from "react";

import type { UpdateStatus, UpdatesApi } from "../../../shared/contracts";

const STARTING_STATES = new Set<UpdateStatus["state"]>(["checking", "downloading", "verifying"]);

export function useUpdates() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const activeOperationRef = useRef<string | null>(null);
  const retiredOperationsRef = useRef(new Set<string>());
  const receivedEventRef = useRef(false);

  const acceptStatus = useCallback((next: UpdateStatus, explicit = false) => {
    if (retiredOperationsRef.current.has(next.operationId)) return;
    if (explicit || STARTING_STATES.has(next.state) || activeOperationRef.current === null) {
      const previous = activeOperationRef.current;
      if (previous && previous !== next.operationId) retiredOperationsRef.current.add(previous);
      activeOperationRef.current = next.operationId;
      setStatus(next);
      return;
    }
    if (activeOperationRef.current === next.operationId) setStatus(next);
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
    try {
      const result = await operation(updates);
      if (!result.ok) return false;
      acceptStatus(result.value, true);
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }, [acceptStatus]);

  const currentVersion = status && "release" in status ? status.release.version : null;

  return {
    status,
    busy,
    available: Boolean(window.scribe?.updates),
    check: () => run((updates) => updates.check({ source: "manual" })),
    defer: () => currentVersion
      ? run((updates) => updates.defer({ version: currentVersion }))
      : Promise.resolve(false),
    ignore: () => currentVersion
      ? run((updates) => updates.ignore({ version: currentVersion }))
      : Promise.resolve(false),
    download: () => currentVersion
      ? run((updates) => updates.download({ version: currentVersion }))
      : Promise.resolve(false),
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
