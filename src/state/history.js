// Full Undo / Redo History Stack for Music Studio Pro 2026
// Supports Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y across arrangement, notes, automation, and mixer state.

export function createHistoryStack(maxDepth = 50) {
  let past = [];
  let future = [];
  let current = null;

  const cloneState = (obj) => {
    if (obj === null || obj === undefined) return obj;
    try {
      return structuredClone(obj);
    } catch {
      return JSON.parse(JSON.stringify(obj));
    }
  };

  return {
    init(initialState, label = "Initial") {
      past = [];
      future = [];
      current = { label, state: cloneState(initialState), ts: Date.now() };
    },

    push(nextState, label = "Edit") {
      if (current !== null) {
        past.push(current);
        if (past.length > maxDepth) past.shift();
      }
      current = { label, state: cloneState(nextState), ts: Date.now() };
      future = [];
    },

    undo() {
      if (!past.length) return null;
      if (current !== null) future.push(current);
      current = past.pop();
      return { label: current.label, state: cloneState(current.state) };
    },

    redo() {
      if (!future.length) return null;
      if (current !== null) past.push(current);
      current = future.pop();
      return { label: current.label, state: cloneState(current.state) };
    },

    canUndo() {
      return past.length > 0;
    },

    canRedo() {
      return future.length > 0;
    },

    getMeta() {
      return {
        canUndo: past.length > 0,
        canRedo: future.length > 0,
        undoLabel: past.length ? past[past.length - 1].label : "",
        redoLabel: future.length ? future[future.length - 1].label : "",
        depth: past.length,
      };
    },

    clear() {
      past = [];
      future = [];
      current = null;
    },
  };
}
