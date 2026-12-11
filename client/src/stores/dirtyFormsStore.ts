import { create } from "zustand";

interface DirtyFormsState {
  count: number;
  decrement: (modal?: boolean) => void;
  increment: (modal?: boolean) => void;
  /** Dirty inline page forms only (excludes modal `FormDialog`s, which guard their own dismissal and redirect on submit). */
  inlineCount: number;
}

/**
 * Global counter of currently-dirty forms. `useDirtyForm` alone counts them (a dialog's form through `FormDialog`, an
 * inline one's through `useFormSync`): it increments on mount-while-dirty and
 * decrements on cleanup / when isDirty flips false. The `beforeunload` handler
 * in main.tsx checks `count > 0` to gate the native "leave site?" prompt,
 * while in-app navigation blocking in `AppMain` checks `inlineCount > 0`.
 *
 * `useDirtyFormsStore.getState()` is read synchronously inside event handlers
 * (no React subscription) so it doesn't trigger re-renders.
 */
export const useDirtyFormsStore = create<DirtyFormsState>((set) => ({
  count: 0,
  inlineCount: 0,
  increment: (modal = false) =>
    set((state) => ({
      count: state.count + 1,
      inlineCount: modal ? state.inlineCount : state.inlineCount + 1,
    })),
  decrement: (modal = false) =>
    set((state) => ({
      count: Math.max(0, state.count - 1),
      inlineCount: modal ? state.inlineCount : Math.max(0, state.inlineCount - 1),
    })),
}));
