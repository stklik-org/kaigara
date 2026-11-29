import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NoticeList } from "@/components/ui/NoticeList";
import { runNotices } from "./runNotices";

const warning = (message: string) => ({ path: "tracks[0]", message, severity: "warning" as const });

describe("runNotices", () => {
  it("has nothing to say before a run exists", () => {
    expect(runNotices(null, 5, "boom")).toEqual([]);
  });

  it("reports one composition warning inline, and drops with a thousands separator", () => {
    const message =
      "k6_track_1793981079356_1_constant_new_1793981081057_2_delete_aas_mw5612hb_1.js (New track · Constant 100 req/s): will start ~2000 deletes, but only 252 shells are known to exist at +0s";
    render(<NoticeList notices={runNotices({ warnings: [warning(message)] }, 818268, null)} />);
    expect(screen.getByText(`1 composition warning — ${message}`)).toBeInTheDocument();
    expect(screen.getByText(/^818,268 requests were dropped: scheduled, but never sent/)).toBeInTheDocument();
  });

  it("lists every warning when there are several, and puts a reopen failure first as an alert", () => {
    render(<NoticeList notices={runNotices({ warnings: [warning("first"), warning("second")] }, 0, "Could not reopen")} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not reopen");
    expect(screen.getByText("2 composition warnings:")).toBeInTheDocument();
    expect(screen.getByText("first")).toBeInTheDocument();
    expect(screen.getByText("second")).toBeInTheDocument();
    expect(screen.queryByText(/dropped/)).not.toBeInTheDocument();
  });
});
