// @vitest-environment jsdom
// Android draws its status and navigation bars over the page's own bars, so the page tells the
// app whether it is dark: from the theme chosen in Settings, or else the system's.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import type { Backend } from "../../core/backend";
import { DARK_QUERY } from "../hooks";

const setSystemBarsDark = vi.fn<(dark: boolean) => void>();

/** Android, still opening its project: the loading screen stays, which is all these tests need. */
const fake = {
  kind: "app",
  canOpenFolders: false,
  canCreateProjects: true,
  openSampleProject: () => new Promise(() => undefined),
  onCloseRequested: async () => () => undefined,
  setSystemBarsDark,
} as unknown as Backend;
vi.mock("../../core/backend", () => ({ loadBackend: async () => fake }));

/* The system's theme ----------------------------------------------------------------- */

let systemDark = false;
const themeListeners = new Set<() => void>();

function useSystemTheme() {
  window.matchMedia = ((query: string) => ({
    matches: query === DARK_QUERY && systemDark,
    media: query,
    addEventListener: (_type: string, listener: () => void) => {
      if (query === DARK_QUERY) themeListeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => themeListeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
}

function switchSystemTheme(dark: boolean) {
  systemDark = dark;
  act(() => themeListeners.forEach((listener) => listener()));
}

/* The app --------------------------------------------------------------------------- */

let container: HTMLDivElement;
let root: Root;

async function mount({ theme, systemTheme }: { theme: "system" | "light" | "dark"; systemTheme: "light" | "dark" }) {
  localStorage.setItem("writingTool.viewSettings.v1", JSON.stringify({ theme }));
  systemDark = systemTheme === "dark";
  await act(async () => root.render(createElement(App)));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** What the app was last told: whether the page is dark. */
const lastTold = () => setSystemBarsDark.mock.lastCall?.[0];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  localStorage.clear();
  setSystemBarsDark.mockClear();
  themeListeners.clear();
  useSystemTheme();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("Android's system bars", () => {
  it("follow a light system theme", async () => {
    await mount({ theme: "system", systemTheme: "light" });
    expect(lastTold()).toBe(false);
  });

  it("follow a dark system theme, and the system when it changes", async () => {
    await mount({ theme: "system", systemTheme: "dark" });
    expect(lastTold()).toBe(true);
    switchSystemTheme(false);
    expect(lastTold()).toBe(false);
  });

  it("follow Dark chosen in Settings on a light system, and keep it when the system changes", async () => {
    await mount({ theme: "dark", systemTheme: "light" });
    expect(lastTold()).toBe(true);
    switchSystemTheme(true);
    switchSystemTheme(false);
    expect(lastTold()).toBe(true);
  });

  it("follow Light chosen in Settings on a dark system", async () => {
    await mount({ theme: "light", systemTheme: "dark" });
    expect(lastTold()).toBe(false);
  });
});
