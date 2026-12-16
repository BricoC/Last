// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExcelTextEditor } from "../components/editors/ExcelTextEditor";

describe("ExcelTextEditor", () => {
  beforeEach(() => {
    window.__isOrderCellEditing = false;
  });

  afterEach(() => {
    cleanup();
    window.__isOrderCellEditing = false;
    vi.restoreAllMocks();
  });

  const makeProps = (overrides: Record<string, unknown> = {}) =>
    ({
      value: "VECCHIO",
      eventKey: "a",
      column: { getColId: () => "description" },
      node: { rowIndex: 0, data: {} },
      api: {
        stopEditing: vi.fn(),
        getDisplayedRowCount: () => 1,
        getAllDisplayedColumns: () => [],
        setFocusedCell: vi.fn(),
        ensureIndexVisible: vi.fn(),
        ensureColumnVisible: vi.fn(),
      },
      ...overrides,
    }) as any;

  it("prevents duplicate initial character from same-turn beforeinput while allowing subsequent identical characters", async () => {
    const ref = React.createRef<any>();
    const { container } = render(<ExcelTextEditor ref={ref} {...makeProps({ eventKey: "a" })} />);
    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("A");

    // Simulate same-turn browser beforeinput for the opening keystroke 'a'
    const dupEvent = new InputEvent("beforeinput", {
      data: "a",
      inputType: "insertText",
      cancelable: true,
      bubbles: true,
    });
    const dispatched = input.dispatchEvent(dupEvent);
    expect(dispatched).toBe(false);
    expect(dupEvent.defaultPrevented).toBe(true);

    // After the opening event turn completes (setTimeout 0), a real second 'a' is allowed
    await new Promise((r) => setTimeout(r, 10));
    const nextEvent = new InputEvent("beforeinput", {
      data: "a",
      inputType: "insertText",
      cancelable: true,
      bubbles: true,
    });
    const dispatchedNext = input.dispatchEvent(nextEvent);
    expect(dispatchedNext).toBe(true);
    expect(nextEvent.defaultPrevented).toBe(false);
  });

  it("does not re-select typed text on animation frame when opened with Enter", async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    const ref = React.createRef<any>();
    const { container } = render(<ExcelTextEditor ref={ref} {...makeProps({ eventKey: "Enter", value: "VECCHIO" })} />);
    const input = container.querySelector("input") as HTMLInputElement;

    // Initial mount selects existing text
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("VECCHIO".length);

    // User types "NUOVO" and places caret at end before rAF fires
    fireEvent.change(input, { target: { value: "NUOVO", selectionStart: 5, selectionEnd: 5 } });
    expect(input.value).toBe("NUOVO");

    // When rAF fires, it must NOT call select() and wipe the user's caret
    act(() => {
      rafCallbacks.forEach((cb) => cb(16));
    });
    expect(input.selectionStart).toBe(5);
    expect(input.selectionEnd).toBe(5);
  });
});
