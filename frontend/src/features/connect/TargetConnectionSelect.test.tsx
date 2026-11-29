import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { mockConnections } from "@/lib/mock/connections";
import { TargetConnectionSelect } from "./TargetConnectionSelect";

describe("TargetConnectionSelect", () => {
  it("shows a target that is not in the list by its fallback label", () => {
    render(
      <TargetConnectionSelect
        connections={mockConnections}
        value="deleted-connection"
        fallbackLabel="http://gone.example/api/v3"
        disabled
        onActivate={vi.fn()}
      />,
    );

    const select = screen.getByRole("combobox", { name: "Target connection" });
    expect(select).toBeDisabled();
    expect(select).toHaveDisplayValue("http://gone.example/api/v3");
  });

  it("asks for a target when none is active", () => {
    render(<TargetConnectionSelect connections={mockConnections} value={null} onActivate={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Target connection" })).toHaveDisplayValue("Select a target…");
  });
});
