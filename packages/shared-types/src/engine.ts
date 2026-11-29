/**
 * Engine adapter identifiers. Kaigara has a pluggable multi-engine architecture, but only the
 * k6 adapter is implemented — everything else is a placeholder for a future adapter, not a promise of one.
 */
export type EngineId = "k6";

export interface EngineDescriptor {
  id: EngineId;
  name: string;
  status: "available" | "planned";
}

export const ENGINES: EngineDescriptor[] = [{ id: "k6", name: "Grafana k6", status: "available" }];
