import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeScenario } from "@/test/fixtures";
import { REQUEST_TEMPLATES } from "../catalog/catalog";
import { useScenarioStore } from "../store/scenarioStore";
import { CataloguePanel } from "./CataloguePanel";

const store = () => useScenarioStore.getState();
// Filter pills carry aria-pressed; the catalogue cards are the other buttons.
const cards = () => screen.getAllByRole("button").filter((button) => !button.hasAttribute("aria-pressed"));

beforeEach(() => {
  useScenarioStore.setState({ pendingLoad: null, selectedLoadId: null });
  store().loadScenario(makeScenario());
  store().selectLoad("load-1");
});

describe("CataloguePanel filter", () => {
  it("has no All pill: a picked filter clicked again switches back to everything", async () => {
    const user = userEvent.setup();
    render(<CataloguePanel onPick={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "All" })).not.toBeInTheDocument();
    expect(cards()).toHaveLength(REQUEST_TEMPLATES.length);

    const create = screen.getByRole("button", { name: "Create" });
    await user.click(create);
    expect(create).toHaveAttribute("aria-pressed", "true");
    expect(cards()).toHaveLength(REQUEST_TEMPLATES.filter((t) => t.operation === "create").length);

    await user.click(create);
    expect(create).toHaveAttribute("aria-pressed", "false");
    expect(cards()).toHaveLength(REQUEST_TEMPLATES.length);
  });

  it("deselects the target filter the same way", async () => {
    const user = userEvent.setup();
    render(<CataloguePanel onPick={vi.fn()} />);
    const aas = screen.getByRole("button", { name: "AAS" });
    await user.click(aas);
    expect(cards().length).toBeLessThan(REQUEST_TEMPLATES.length);
    await user.click(aas);
    expect(cards()).toHaveLength(REQUEST_TEMPLATES.length);
  });
});

describe("CataloguePanel authoring badge", () => {
  it("explains on hover that the engine sends the nearest call it knows, and which one", async () => {
    const user = userEvent.setup();
    render(<CataloguePanel onPick={vi.fn()} />);
    const authoringCount = REQUEST_TEMPLATES.filter((t) => t.execution === "authoring").length;
    expect(screen.getAllByText("authoring")).toHaveLength(authoringCount);

    const card = cards().find((button) => button.textContent?.includes("Read Submodel $value"))!;
    const badge = within(card).getByText("authoring");
    const tooltip = document.getElementById(badge.getAttribute("aria-describedby")!)!;
    expect(tooltip).not.toBeVisible();

    await user.hover(badge);
    expect(tooltip).toBeVisible();
    expect(tooltip).toHaveTextContent(/Authoring only/);
    expect(tooltip).toHaveTextContent("Issues GET /submodels/{id} instead of GET /submodels/{smId}/$value.");
    // Not a second tab stop inside the card's button; the card itself carries the explanation.
    expect(badge).not.toHaveAttribute("tabindex");
    expect(card.getAttribute("aria-description")).toContain("instead of GET /submodels/{smId}/$value");

    await user.unhover(badge);
    expect(tooltip).not.toBeVisible();
  });

  it("says a multi-step card is not compiled at all", async () => {
    const user = userEvent.setup();
    render(<CataloguePanel onPick={vi.fn()} />);
    const card = cards().find((button) => button.textContent?.includes("Create AAS + Submodels"))!;
    const badge = within(card).getByText("authoring");
    await user.hover(badge);
    expect(document.getElementById(badge.getAttribute("aria-describedby")!)).toHaveTextContent(/Sequences are not compiled yet/);
  });
});
