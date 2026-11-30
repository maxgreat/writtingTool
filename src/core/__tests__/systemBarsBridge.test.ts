import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The backend's way to the Android app's system bars: window.androidSystemBars, set up by
 * MainActivity.kt. Only the bars' icons depend on it, so it must never break the page.
 */
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => (command === "app_info" ? { canOpenFolders: false } : null)),
  isTauri: () => true,
}));

type Bridge = { androidSystemBars?: unknown };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  delete (globalThis as Bridge).androidSystemBars;
  vi.restoreAllMocks();
});

async function backend() {
  const { loadBackend } = await import("../backend");
  return loadBackend();
}

describe("the system bars", () => {
  it("are told whether the page is dark, through the Android app", async () => {
    const bridge = {
      calls: [] as boolean[],
      setDark(this: { calls: boolean[] }, dark: boolean) {
        this.calls.push(dark);
      },
    };
    (globalThis as Bridge).androidSystemBars = bridge;
    const { setSystemBarsDark } = await backend();
    setSystemBarsDark!(true);
    setSystemBarsDark!(false);
    expect(bridge.calls).toEqual([true, false]);
  });

  it("aren't there without the Android app", async () => {
    expect((await backend()).setSystemBarsDark).toBeUndefined();
  });

  it("aren't there when the app's object has lost its method", async () => {
    (globalThis as Bridge).androidSystemBars = {};
    expect((await backend()).setSystemBarsDark).toBeUndefined();
  });

  it("log a failure instead of throwing it into the page", async () => {
    (globalThis as Bridge).androidSystemBars = {
      setDark() {
        throw new Error("Java exception");
      },
    };
    const { setSystemBarsDark } = await backend();
    expect(() => setSystemBarsDark!(true)).not.toThrow();
    expect(console.error).toHaveBeenCalledWith("Cannot set the system bars' colors", expect.any(Error));
  });
});
