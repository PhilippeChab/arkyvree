import { describe, expect, test } from "bun:test";

import { useDirtyFormsStore } from "@/client/src/stores/dirtyFormsStore.ts";

describe("useDirtyFormsStore", () => {
  test("tracks modal forms in count for beforeunload without incrementing inlineCount", () => {
    const store = useDirtyFormsStore.getState();
    store.increment(true);
    expect(useDirtyFormsStore.getState().count).toBe(1);
    expect(useDirtyFormsStore.getState().inlineCount).toBe(0);

    store.increment(false);
    expect(useDirtyFormsStore.getState().count).toBe(2);
    expect(useDirtyFormsStore.getState().inlineCount).toBe(1);

    store.decrement(false);
    store.decrement(true);
    expect(useDirtyFormsStore.getState().count).toBe(0);
    expect(useDirtyFormsStore.getState().inlineCount).toBe(0);
  });
});
