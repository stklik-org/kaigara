import type { ReactNode } from "react";
import type { Load } from "@kaigara/shared-types";
import { ResizableColumns } from "@/components/ui/ResizableColumns";
import { INSPECTOR_COLUMN } from "../compose/panels/panelLayout";
import { RunCompositionPanel } from "./RunCompositionPanel";
import { RunLoadShapePanel } from "./RunLoadShapePanel";

/** Versioned: the composition column went from flex to a fixed quarter when `aside` arrived, and
 *  widths dragged under the old split would otherwise keep overriding the new defaults. */
const COLUMN_SIZES_KEY = "kaigara.inspect.infoColumns.v2";

/** The top pane of the Run and Analyze screens: the read-only twins of Compose's Load shape and
 *  Request composition panels, for whichever Load was last clicked on the timeline, at the same
 *  matched widths Compose opens them with. Where Compose has its catalogue (nothing is added to a
 *  Load once it has run), each screen puts its own `aside` — Run's live execution, Analyze's
 *  totals for the selected Loads. One storage key for both screens, so the split carries over. */
export function LoadInspector({
  load,
  aside,
  asideLabel,
}: {
  load: Load | undefined;
  aside: ReactNode;
  /** Accessible name of the handle between the composition and the aside. */
  asideLabel: string;
}) {
  return (
    <ResizableColumns
      className="h-full"
      storageKey={COLUMN_SIZES_KEY}
      columns={[
        {
          key: "shape",
          ...INSPECTOR_COLUMN,
          render: () => <RunLoadShapePanel load={load} />,
        },
        {
          key: "composition",
          ...INSPECTOR_COLUMN,
          handleLabel: "Resize the request composition panel",
          render: () => <RunCompositionPanel load={load} />,
        },
        {
          key: "aside",
          flex: true,
          minWidth: 260,
          handleLabel: asideLabel,
          render: () => aside,
        },
      ]}
    />
  );
}
