import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunArchiveEntry } from "@kaigara/shared-types";
import { ArchivePickerDialog } from "./ArchivePickerDialog";
import { serverKey } from "./serverKey";

const ENTRY: RunArchiveEntry = {
  id: "abc",
  runId: "run-1",
  scenarioName: "Steady reads",
  targetBaseUrl: "http://localhost:8081",
  engineId: "k6",
  calledAt: "2026-11-06T10:00:00.000Z",
} as RunArchiveEntry;

function renderDialog(onDelete = vi.fn(async () => {})) {
  const onSelect = vi.fn();
  render(
    <ArchivePickerDialog entries={[ENTRY]} loading={false} error={null} onSelect={onSelect} onDelete={onDelete} onClose={() => {}} />,
  );
  return { onDelete, onSelect };
}

describe("ArchivePickerDialog delete", () => {
  it("Cancel closes the confirm without deleting", async () => {
    const user = userEvent.setup();
    const { onDelete, onSelect } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Delete Steady reads" }));
    expect(screen.getByText("Sure?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onDelete).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByText("Sure?")).toBeNull();
    expect(screen.getByRole("button", { name: "Delete Steady reads" })).toBeTruthy();
  });

  it("puts Cancel last, where the trash can was", async () => {
    const user = userEvent.setup();
    renderDialog();
    const trash = screen.getByRole("button", { name: "Delete Steady reads" });
    const row = trash.parentElement!;
    expect(row.lastElementChild).toBe(trash);

    await user.click(trash);
    const controls = screen.getByRole("button", { name: "Cancel" }).parentElement!;
    expect(controls.lastElementChild).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("deletes on the second click", async () => {
    const user = userEvent.setup();
    const { onDelete } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Delete Steady reads" }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith(ENTRY);
  });

  it("shows the server's refusal inline and keeps the row", async () => {
    const user = userEvent.setup();
    renderDialog(vi.fn(async () => Promise.reject(new Error("Run run-1 is still executing"))));

    await user.click(screen.getByRole("button", { name: "Delete Steady reads" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Run run-1 is still executing")).toBeTruthy();
  });
});

describe("ArchivePickerDialog server name", () => {
  it("shows a saved connection's name, with the URL on hover", () => {
    render(
      <ArchivePickerDialog
        entries={[ENTRY]}
        loading={false}
        error={null}
        serverNames={new Map([[serverKey("http://localhost:8081/"), "Local stub"]])}
        onSelect={() => {}}
        onClose={() => {}}
      />,
    );
    const name = screen.getByText("Local stub");
    expect(name.getAttribute("title")).toBe("http://localhost:8081");
    expect(screen.queryByText("http://localhost:8081")).toBeNull();
  });

  it("falls back to the URL for a server that is not saved", () => {
    render(<ArchivePickerDialog entries={[ENTRY]} loading={false} error={null} onSelect={() => {}} onClose={() => {}} />);
    expect(screen.getByText("http://localhost:8081")).toBeTruthy();
  });
});
