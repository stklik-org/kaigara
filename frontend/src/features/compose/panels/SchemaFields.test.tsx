import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { requestTemplate } from "../catalog/catalog";
import { defaultConfig, strategiesFor } from "../catalog/resolve";
import { SchemaFields } from "./SchemaFields";

/** Create AAS's "Standard" shell payload — the one strategy that uses the stacked layout. */
function standardShell() {
  const parameter = requestTemplate("create-aas")!.parameters!.find((candidate) => candidate.type === "payload-template")!;
  return strategiesFor(parameter).find((strategy) => strategy.id === "standard")!;
}

function Harness() {
  const strategy = standardShell();
  const [config, setConfig] = useState<Record<string, unknown>>(defaultConfig(strategy));
  return <SchemaFields strategy={strategy} config={config} family={undefined} onChange={(key, value) => setConfig((c) => ({ ...c, [key]: value }))} />;
}

describe("SchemaFields — the stacked layout of Standard's extensions", () => {
  it("lists the extensions one under another, and shows each one's choices only once ticked, indented beneath it", () => {
    const { container } = render(<Harness />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("flex-col");

    const order = () => [...root.children].map((child) => (child as HTMLElement).dataset.testid);
    // Nothing ticked: just the three checkboxes, in order.
    expect(order()).toEqual(["schema-field-thumbnail", "schema-field-derivedFrom", "schema-field-submodels"]);

    fireEvent.click(screen.getByLabelText(/^Thumbnail/));
    fireEvent.click(screen.getByLabelText(/^Submodel references/));
    expect(order()).toEqual([
      "schema-field-thumbnail",
      "schema-field-thumbnailSource",
      "schema-field-derivedFrom",
      "schema-field-submodels",
      "schema-field-submodelsSource",
      "schema-field-submodelsMin",
      "schema-field-submodelsMax",
    ]);

    // Dependent fields are indented; the checkboxes themselves are not.
    expect(screen.getByTestId("schema-field-thumbnailSource").className).toContain("ml-5");
    expect(screen.getByTestId("schema-field-submodelsMax").className).toContain("ml-5");
    expect(screen.getByTestId("schema-field-thumbnail").className).not.toContain("ml-5");

    // Existing is the default choice for the thumbnail, like for the references.
    const thumbnailSource = screen.getByTestId("schema-field-thumbnailSource").querySelector("select") as HTMLSelectElement;
    expect([...thumbnailSource.options].map((option) => option.value)).toEqual(["existing", "non-existing"]);
    expect(thumbnailSource.value).toBe("existing");
  });
});
