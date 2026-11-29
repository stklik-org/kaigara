import { useState } from "react";
import type { ServerConnection } from "@kaigara/shared-types";
import { useApi } from "@/lib/api/ApiContext";
import { useAsyncData } from "@/lib/useAsyncData";

/** The connection list and the one active target — what a run is sent against — plus a way to
 *  switch it. Compose and Run both read "the target" this way and both offer the same switcher
 *  ({@link TargetConnectionSelect}), so changing it on either screen is exactly the Connect
 *  screen's "Activate", without leaving the screen you are on. */
export function useActiveConnection() {
  const api = useApi();
  const { data: connections, reload } = useAsyncData(() => api.connections.list(), [api]);
  const activeConnection: ServerConnection | null = connections?.find((connection) => connection.active) ?? null;
  const [switching, setSwitching] = useState(false);

  async function activate(id: string) {
    if (!id || id === activeConnection?.id) return;
    setSwitching(true);
    try {
      await api.connections.activate(id);
      await reload();
    } finally {
      setSwitching(false);
    }
  }

  return { connections, activeConnection, switching, activate };
}
