import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoadTimeline } from "@kaigara/shared-types";
import { ThemeContext } from "@/app/ThemeContext";
import { makeTimeline } from "@/test/fixtures";
import { useScenarioStore } from "../store/scenarioStore";
import { CodeEditorView } from "./CodeEditorView";
import { toText } from "./scenarioSerialization";

// Monaco needs a real browser (workers, layout). The component only talks to it through `onMount`,
// `onChange` and `editor.setValue`, so a textarea that honours exactly that contract is enough to
// test the sync behaviour; Monaco itself is covered by the browser smoke test.
vi.mock("@monaco-editor/react", async () => {
  const React = await import("react");
  return {
    default: function FakeEditor(props: {
      onMount: (editor: { setValue: (value: string) => void }, monaco: unknown) => void;
      onChange: (value: string | undefined) => void;
    }) {
      const ref = React.useRef<HTMLTextAreaElement>(null);
      const mounted = React.useRef(false);
      const { onMount } = props;
      // Monaco calls onMount once, however often the parent re-renders and hands over a new callback.
      React.useEffect(() => {
        if (mounted.current) return;
        mounted.current = true;
        onMount(
          { setValue: (value) => ref.current && (ref.current.value = value) },
          { languages: { json: { jsonDefaults: { setDiagnosticsOptions: () => {} } } } },
        );
      }, [onMount]);
      return <textarea aria-label="editor" ref={ref} onChange={(event) => props.onChange(event.target.value)} />;
    },
  };
});

const store = () => useScenarioStore.getState();
const editor = () => screen.getByLabelText("editor") as HTMLTextAreaElement;

function type(text: string) {
  fireEvent.change(editor(), { target: { value: text } });
}

function setup() {
  render(
    <ThemeContext.Provider value={{ theme: "light", toggleTheme: () => {} }}>
      <CodeEditorView />
    </ThemeContext.Provider>,
  );
}

beforeEach(() => {
  useScenarioStore.setState({ scenarioName: "", timeline: makeTimeline() });
});

describe("CodeEditorView", () => {
  it("shows the store's timeline as the document", () => {
    setup();

    expect(editor().value).toBe(toText(store().timeline));
    expect(screen.getByText("Edits sync to the timeline as you type.")).toBeInTheDocument();
  });

  it("syncs a valid edit into the store after the debounce", async () => {
    setup();
    const edited = JSON.parse(toText(store().timeline));
    edited.totalDurationSeconds = 90;

    type(JSON.stringify(edited, null, 2));

    expect(store().timeline.totalDurationSeconds).toBe(60);
    await waitFor(() => expect(store().timeline.totalDurationSeconds).toBe(90));
    expect(store().timeline).toBeInstanceOf(LoadTimeline);
    expect(await screen.findByText("Synced to timeline — no issues.")).toBeInTheDocument();
  });

  it("holds the last good document and says why when an edit is invalid", async () => {
    setup();
    const before = store().timeline;

    type('{ "totalDurationSeconds": ');

    expect(await screen.findByText(/Not synced — 1 error/)).toBeInTheDocument();
    expect(store().timeline).toBe(before);
  });

  it("recovers once the text is valid again", async () => {
    setup();
    type("{");
    await screen.findByText(/Not synced/);

    type(toText(store().timeline));

    expect(await screen.findByText("Synced to timeline — no issues.")).toBeInTheDocument();
  });

  it("surfaces warnings without blocking the sync", async () => {
    setup();
    const edited = JSON.parse(toText(store().timeline));
    edited.totalDurationSeconds = 5;

    type(JSON.stringify(edited));

    expect(await screen.findByText(/Synced to timeline · \d+ warning/)).toBeInTheDocument();
    expect(store().timeline.totalDurationSeconds).toBe(5);
  });

  it("pushes a change made elsewhere (the Visual view) into the text", async () => {
    setup();
    type("{");
    await screen.findByText(/Not synced/);

    act(() => store().setTotalDuration(120));

    await waitFor(() => expect(JSON.parse(editor().value).totalDurationSeconds).toBe(120));
    expect(screen.getByText("Edits sync to the timeline as you type.")).toBeInTheDocument();
  });
});
