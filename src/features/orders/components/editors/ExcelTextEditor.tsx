import React, { useState, useEffect, useLayoutEffect, useRef, forwardRef, useImperativeHandle } from "react";
import { ICellEditorParams } from "ag-grid-community";

declare global {
  interface Window {
    __isOrderCellEditing?: boolean;
  }
}

export const ExcelTextEditor = forwardRef((props: ICellEditorParams, ref) => {
  const colId = props.column?.getColId();
  const isUppercaseCol = colId === "description" || colId === "descrizione";

  const isTypedChar = Boolean(props.eventKey && props.eventKey.length === 1);
  const isDelete = props.eventKey === "Backspace" || props.eventKey === "Delete";

  let startValue = props.value ?? "";
  if (isTypedChar && props.eventKey) startValue = props.eventKey;
  if (isDelete) startValue = "";
  if (isUppercaseCol && typeof startValue === "string") {
    startValue = startValue.toUpperCase();
  }

  const [value, setValue] = useState<string>(String(startValue));
  const valueRef = useRef<string>(String(startValue));
  const inputRef = useRef<HTMLInputElement>(null);
  const propsRef = useRef<ICellEditorParams>(props);
  propsRef.current = props;
  const selectionRef = useRef<{ start: number | null; end: number | null }>({ start: null, end: null });

  // Quick edit vs Deep edit:
  // Se l'utente digita un carattere, cancella o entra con Tab, le frecce muovono la cella stile Excel.
  // Se fa doppio clic, F2 o Invio, le frecce muovono il cursore all'interno del testo (tranne Su/Giù).
  const isTabEntry = props.eventKey === "Tab";
  const isDeepEdit = !isTypedChar && !isDelete && !isTabEntry && (!props.eventKey || props.eventKey === "F2" || props.eventKey === "Enter");
  const isQuickEdit = useRef(!isDeepEdit);
  const initializedSelectionRef = useRef(false);
  const pendingInitialCharRef = useRef<{ char: string; active: boolean }>({
    char: isTypedChar && props.eventKey ? props.eventKey : "",
    active: isTypedChar,
  });

  const applyInitialFocusAndSelection = () => {
    if (!inputRef.current) return;
    inputRef.current.focus();
    if (initializedSelectionRef.current) return;
    initializedSelectionRef.current = true;
    if (isTypedChar || props.eventKey === "F2") {
      const len = inputRef.current.value.length;
      inputRef.current.setSelectionRange(len, len);
    } else if (props.eventKey === "Enter" || !props.eventKey) {
      inputRef.current.select();
    }
  };

  // Ripristina la posizione esatta del cursore dopo la trasformazione uppercase e il re-render di React
  useLayoutEffect(() => {
    if (selectionRef.current.start !== null && inputRef.current) {
      inputRef.current.setSelectionRange(
        selectionRef.current.start,
        selectionRef.current.end ?? selectionRef.current.start
      );
      selectionRef.current = { start: null, end: null };
    }
  });

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;
    const caretStart = e.target.selectionStart;
    const caretEnd = e.target.selectionEnd;
    const next = isUppercaseCol ? rawVal.toUpperCase() : rawVal;

    selectionRef.current = { start: caretStart, end: caretEnd };
    valueRef.current = next;
    setValue(next);
  };

  useImperativeHandle(ref, () => ({
    getValue: () =>
      isUppercaseCol && typeof valueRef.current === "string"
        ? valueRef.current.toUpperCase()
        : valueRef.current,
    isPopup: () => false,
    afterGuiAttached: () => {
      applyInitialFocusAndSelection();
    },
    focusIn: () => {
      if (inputRef.current) {
        inputRef.current.focus();
      }
    },
  }));

  useEffect(() => {
    window.__isOrderCellEditing = true;
    applyInitialFocusAndSelection();

    // Clears the same-turn duplicate-char guard right after the opening keydown event finishes
    const clearGuardTimer = window.setTimeout(() => {
      pendingInitialCharRef.current.active = false;
    }, 0);

    const rafId = requestAnimationFrame(() => {
      if (inputRef.current && document.activeElement !== inputRef.current) {
        inputRef.current.focus();
      }
    });

    const el = inputRef.current;
    const gridRoot = el?.closest(".ag-root-wrapper") ?? null;

    const handleBeforeInput = (e: InputEvent) => {
      if (
        pendingInitialCharRef.current.active &&
        e.data &&
        e.data.toLowerCase() === pendingInitialCharRef.current.char.toLowerCase()
      ) {
        e.preventDefault();
        pendingInitialCharRef.current.active = false;
      }
    };

    const handleNativeKeyDown = (e: KeyboardEvent) => {
      const currentProps = propsRef.current;

      if (e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const api = currentProps.api;
        const targetNode = currentProps.node;
        const currentColId = currentProps.column?.getColId();
        if (!api || !targetNode || !currentColId) return;

        const backwards = e.shiftKey;
        api.stopEditing(false);

        setTimeout(() => {
          const rowCount = api.getDisplayedRowCount?.() || 0;
          const currentRowIndex = targetNode.rowIndex;
          if (currentRowIndex === null || currentRowIndex === undefined || currentRowIndex < 0 || rowCount === 0) {
            return;
          }

          const editableCols = api
            .getAllDisplayedColumns()
            .filter((c) => c.isCellEditable(targetNode))
            .map((c) => c.getColId());
          if (editableCols.length === 0) return;

          const colIdx = editableCols.indexOf(currentColId);
          let nextRow = currentRowIndex;
          let nextColIdx = colIdx === -1 ? (backwards ? editableCols.length - 1 : 0) : colIdx + (backwards ? -1 : 1);

          if (nextColIdx < 0) {
            if (nextRow > 0) {
              nextRow--;
              nextColIdx = editableCols.length - 1;
            } else {
              nextColIdx = 0;
            }
          } else if (nextColIdx >= editableCols.length) {
            if (nextRow < rowCount - 1) {
              nextRow++;
              nextColIdx = 0;
            } else {
              nextColIdx = editableCols.length - 1;
            }
          }

          const targetCol = editableCols[nextColIdx];
          const targetNextNode = api.getDisplayedRowAtIndex(nextRow);
          if (!targetCol || !targetNextNode) return;

          api.setFocusedCell(nextRow, targetCol);
          const resolvedRow = targetNextNode.rowIndex ?? nextRow;
          api.ensureIndexVisible(resolvedRow, null);
          api.ensureColumnVisible(targetCol);
          api.startEditingCell({ rowIndex: resolvedRow, colKey: targetCol, key: "Tab" });
        }, 15);
        return;
      }

      const isVerticalArrow = e.key === "ArrowUp" || e.key === "ArrowDown";
      const isHorizontalArrow = e.key === "ArrowLeft" || e.key === "ArrowRight";
      const isInputEmpty = !inputRef.current?.value;

      if (isVerticalArrow || ((isQuickEdit.current || isInputEmpty) && isHorizontalArrow)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const rowIndex = currentProps.node?.rowIndex;
        const currentColId = currentProps.column?.getColId();
        if (rowIndex === null || rowIndex === undefined || !currentColId || !currentProps.api) return;

        const columns = currentProps.api.getAllDisplayedColumns();
        const currentIdx = columns.findIndex((c) => c.getColId() === currentColId);
        if (currentIdx === -1) return;

        let nextRow = rowIndex;
        let nextCol = currentIdx;

        if (e.key === "ArrowRight") nextCol++;
        if (e.key === "ArrowLeft") nextCol--;
        if (e.key === "ArrowDown") nextRow++;
        if (e.key === "ArrowUp") nextRow--;

        const api = currentProps.api;
        api.stopEditing();

        setTimeout(() => {
          const rowCount = api.getDisplayedRowCount?.() || 0;
          const targetRow = nextRow >= 0 && nextRow < rowCount ? nextRow : rowIndex;
          const targetColId =
            nextCol >= 0 && nextCol < columns.length ? columns[nextCol].getColId() : currentColId;

          api.ensureIndexVisible(targetRow, null);
          api.ensureColumnVisible(targetColId);
          api.setFocusedCell(targetRow, targetColId);

          requestAnimationFrame(() => {
            const focusedCell = (gridRoot ?? document).querySelector<HTMLElement>(".ag-cell-focus");
            if (focusedCell && document.activeElement !== focusedCell) {
              focusedCell.focus({ preventScroll: true });
            }
          });
        }, 10);
      }
    };

    el?.addEventListener("beforeinput", handleBeforeInput);
    el?.addEventListener("keydown", handleNativeKeyDown);
    return () => {
      window.clearTimeout(clearGuardTimer);
      cancelAnimationFrame(rafId);
      el?.removeEventListener("beforeinput", handleBeforeInput);
      el?.removeEventListener("keydown", handleNativeKeyDown);
      window.__isOrderCellEditing = false;
    };
  }, []);

  return (
    <input
      ref={inputRef}
      value={value}
      onChange={handleInputChange}
      style={{
        width: "100%",
        height: "100%",
        padding: "0 8px",
        boxSizing: "border-box",
        border: "none",
        background: "#1e293b",
        color: "#f8fafc",
        outline: "2px solid #3b82f6",
        fontSize: "11px",
        fontWeight: 500,
      }}
    />
  );
});

ExcelTextEditor.displayName = "ExcelTextEditor";
