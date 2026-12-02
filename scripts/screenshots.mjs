#!/usr/bin/env node
// Takes the screenshots in docs/screenshots: the interface on the example
// project, at desktop and phone sizes, in a headless Chromium-based browser.
//   npm run screenshots
// The browser is the first of chromium, google-chrome, brave or
// microsoft-edge found on PATH, or the one named by SCREENSHOT_BROWSER.
// The Android screenshot (android.png) comes from the emulator instead, during
// the Android check described in CLAUDE.md.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "docs", "screenshots");

const DESKTOP = { viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 };
const PHONE = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/**
 * Each scene is one file: a window size, a colour scheme, and what to click first. `keepPointer` leaves the
 * pointer where the scene put it (a drag in progress), instead of moving it out of the way before the shot.
 */
const SCENES = [
  { name: "desktop", ...DESKTOP, colorScheme: "light" },
  { name: "desktop-dark", ...DESKTOP, colorScheme: "dark" },
  {
    name: "desktop-plain",
    ...DESKTOP,
    colorScheme: "light",
    setup: (page) => page.getByRole("radio", { name: "Plain" }).click(),
  },
  {
    name: "desktop-binder-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      await chapterRow(page, "The ferryman").click({ button: "right", position: { x: 96, y: 14 } });
      await page.getByRole("menu").waitFor();
    },
  },
  {
    name: "desktop-binder-trash",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Made through the interface: Upstream goes to the Trash, and the Trash is opened.
      await chapterRow(page, "Upstream").click({ button: "right", position: { x: 96, y: 14 } });
      await page.getByRole("menuitem", { name: "Move to Trash" }).click();
      await page.locator(".trash-row").waitFor({ state: "attached" });
      await page.getByRole("button", { name: "Trash", exact: true }).click();
      await page.getByRole("button", { name: "Restore Upstream" }).waitFor();
    },
  },
  {
    name: "desktop-projects",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      await page.locator(".binder-title-button").click();
      await page.getByRole("dialog", { name: "Projects" }).locator(".project-row.is-open").waitFor();
    },
  },
  {
    name: "desktop-main-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // The menu at the left end of the bar, with each command's shortcut.
      await page.getByRole("button", { name: "Main menu" }).click();
      await page.getByRole("menu", { name: "Main menu" }).waitFor();
    },
  },
  {
    name: "desktop-settings",
    ...DESKTOP,
    colorScheme: "light",
    // Settings, from the main menu: the project's title and language, then checking and typing, as they are at first.
    setup: (page) => openSettings(page),
  },
  {
    name: "desktop-settings-dark",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // On a light system, Dark chosen at the end of the dialog, under Appearance: the whole app turns dark at once.
      await openSettings(page);
      await page.getByRole("dialog", { name: "Settings" }).getByRole("radio", { name: "Dark" }).click();
    },
  },
  {
    name: "desktop-sheet",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Elena Voss's sheet, from the inspector's Characters list: her fields, Appears in, then her notes.
      await openElena(page);
      await page.locator('.inspector section[aria-label="Appears in"] .list-row').first().waitFor();
    },
  },
  {
    name: "desktop-sheet-edit",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Her sheet's form, from Edit: name, other names, fields, notes, and Done.
      await openElena(page);
      await page.locator(".inspector").getByRole("button", { name: "Edit", exact: true }).click();
      await page.locator(".inspector .sheet-form").waitFor();
    },
  },
  {
    name: "desktop-sheet-group",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Merrow Vale, a region: the places inside it, each a link to its sheet, under its fields.
      await openSheet(page, "Places", "Merrow Vale");
      await page.locator('.inspector section[aria-label="Places in Merrow Vale"]').waitFor();
    },
  },
  {
    name: "desktop-sheet-part-of",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Lowmere's form, from Edit: Part of, under Also called, says it is in Merrow Vale.
      await openSheet(page, "Places", "Lowmere");
      await page.locator(".inspector").getByRole("button", { name: "Edit", exact: true }).click();
      await page.locator(".inspector .sheet-form").waitFor();
    },
  },
  {
    name: "desktop-sheet-new-inside",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // New place in Lowmere, from its menu in the binder: the name is typed under it, one level in.
      await sheetRow(page, "Lowmere").first().click({ button: "right", position: { x: 96, y: 14 } });
      await page.getByRole("menuitem", { name: "New place in Lowmere" }).click();
      await page.keyboard.type("Fish Market");
    },
  },
  {
    name: "desktop-ignore-here",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Elena clicked in the text of The arrival: her sheet, with the sentence she was clicked in and Ignore here.
      await openChapter(page, "The arrival");
      await page.locator(".ProseMirror .name-mark", { hasText: "Elena" }).first().click();
      await page.locator('.inspector section[aria-label="Opened from the text"]').waitFor();
    },
  },
  {
    name: "desktop-possible-names",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Upstream, where Mara is found three times with no sheet: This chapter offers her as a possible name.
      await openChapter(page, "Upstream");
      const section = page.locator('.inspector section[aria-label="Possible names"]');
      await section.waitFor();
      await section.scrollIntoViewIfNeeded();
    },
  },
  {
    name: "desktop-possible-name-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Upstream, where each Mara has the dotted mark of a possible name: a click on the first opens its menu.
      await openChapter(page, "Upstream");
      await page.locator('.ProseMirror .possible-name[data-word="Mara"]').first().click();
      await page.getByRole("menu", { name: "Possible name: Mara" }).waitFor();
    },
  },
  {
    name: "desktop-add-name-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // The arrival: "river" is an ordinary word, so it is never offered as a possible name. A right-click on it
      // offers to add it by hand; the browser preview has no native menu, so the page shows its own.
      await openChapter(page, "The arrival");
      await rightClickWord(page, "river");
      await page.getByRole("menu", { name: "Add as name: river" }).waitFor();
    },
  },
  {
    name: "desktop-spelling-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // The example book has no misspellings, so a sentence with two is typed at the end of a paragraph of The
      // arrival. Once typing stops they get the wavy mark, and a right-click on "skif" opens its corrections.
      await openChapter(page, "The arrival");
      await page.locator(".ProseMirror p", { hasText: "Morning came grey over the river." }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" The ferryman’s skif was moored at the jety.");
      await page.locator('.ProseMirror .spelling-mark[data-word="skif"]').waitFor();
      await rightClickWord(page, "skif");
      await page.getByRole("menu", { name: "Spelling: skif" }).locator(".spelling-correction").first().waitFor();
    },
  },
  {
    name: "desktop-grammar-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // A sentence with a grammar problem, typed at the end of a paragraph of The arrival. Once typing stops the
      // dev server checks it (building its copy of the core the first time, hence the long wait), the problem gets
      // the blue wavy mark, and a right-click on it opens what is wrong, its fixes and Ignore.
      await openChapter(page, "The arrival");
      await page.locator(".ProseMirror p", { hasText: "Morning came grey over the river." }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" She have a skiff by the jetty.");
      const problem = page.locator(".ProseMirror p", { hasText: "She have a skiff" }).locator(".grammar-mark").last();
      await problem.waitFor({ timeout: 180_000 });
      await problem.click({ button: "right" });
      await page.getByRole("menu", { name: /^Grammar: / }).waitFor();
    },
  },
  {
    name: "desktop-sheet-new",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // A new character's name, typed in place at the top of the binder's Characters group after New character
      // in the menu of its + (Enter would make the sheet and open its form in the inspector).
      await sheetTypeAdd(page, "New character or group").click();
      await page.getByRole("menuitem", { name: "New character", exact: true }).click();
      await page.keyboard.type("Mira Holt");
    },
  },
  {
    name: "desktop-sheet-add-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // The + at the end of the binder's Characters row, pressed: its menu offers New character and New group,
      // each of which asks for the name in place.
      await sheetTypeAdd(page, "New character or group").click();
      await page.getByRole("menu", { name: "Add to Characters" }).waitFor();
    },
  },
  {
    name: "desktop-sheet-drag",
    ...DESKTOP,
    colorScheme: "light",
    keepPointer: true,
    setup: async (page) => {
      // Elena Voss dragged with the mouse onto the Ferrymen of the Sel, a group, the button still held: the
      // group's row is outlined as where she would go, and her own row stays behind, faded. Letting go would put
      // her inside it; Escape would cancel.
      // The mouse goes by coordinates, so both rows (one above the other) are scrolled into view first.
      await sheetRow(page, "Ferrymen of the Sel").scrollIntoViewIfNeeded();
      const from = await sheetRow(page, "Elena Voss").locator(".binder-row").boundingBox();
      const to = await sheetRow(page, "Ferrymen of the Sel").locator(".binder-row").boundingBox();
      if (!from || !to) throw new Error("Elena Voss or the Ferrymen of the Sel is not in the binder.");
      await page.mouse.move(from.x + from.width / 3, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 3, to.y + to.height / 2, { steps: 8 });
      await page.locator(".binder-item.is-drop-target").waitFor();
    },
  },
  {
    name: "desktop-sheet-menu",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Ferrymen of the Sel, a group, right-clicked in the binder's Characters group: its menu, with Edit, New
      // character in it, and Move to Trash, which says the character inside stays.
      await sheetRow(page, "Ferrymen of the Sel").click({ button: "right", position: { x: 96, y: 14 } });
      await page.getByRole("menu", { name: "Ferrymen of the Sel" }).waitFor();
    },
  },
  {
    name: "desktop-search",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Find in book, from its shortcut, in the inspector's place: Elena in every chapter, listed by chapter and
      // highlighted in the text. The third result is opened: selected in the text, focus left in the panel.
      await page.keyboard.press("Control+Shift+F");
      await page.getByRole("searchbox", { name: "Find" }).fill("Elena");
      await page.locator(".search-panel .search-result").nth(2).click();
      await page.locator(".ProseMirror .search-current").waitFor();
    },
  },
  {
    name: "desktop-search-replace",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Replace in book (Ctrl+H) in this British English project: Harbor to Harbour. Replace all asks first, as Undo
      // only reaches the open chapter.
      await page.keyboard.press("Control+h");
      await page.getByRole("searchbox", { name: "Find" }).fill("Harbor");
      await page.getByRole("textbox", { name: "Replace with" }).fill("Harbour");
      await page.locator(".search-panel .search-replace-all").click();
      await page.locator(".search-panel .search-confirm").waitFor();
    },
  },
  {
    name: "desktop-export",
    ...DESKTOP,
    colorScheme: "light",
    setup: async (page) => {
      // Export…, from the main menu: the first built-in preset, Paperback A5, as a PDF, its settings beside the
      // real pages, which the dev server's copy of the core lays out with Typst (building it the first time, hence
      // the long wait). The Chapters menu goes to the first chapter, which starts on a right-hand page.
      await openExport(page);
      await pagesDrawn(page);
      await goToFirstChapter(page);
    },
  },
  { name: "phone", ...PHONE, colorScheme: "light" },
  {
    name: "phone-binder",
    ...PHONE,
    colorScheme: "light",
    setup: (page) => page.locator('button[aria-controls="binder"]').click(),
  },
  {
    name: "phone-inspector",
    ...PHONE,
    colorScheme: "light",
    setup: (page) => page.locator('button[aria-controls="inspector"]').click(),
  },
  {
    name: "phone-projects",
    ...PHONE,
    colorScheme: "light",
    setup: async (page) => {
      // The Projects view opens from the project title, at the top of the binder.
      await page.locator('button[aria-controls="binder"]').click();
      await page.locator(".binder-title-button").click();
      await page.locator(".bottom-sheet.is-open .project-row.is-open").waitFor();
    },
  },
  {
    name: "phone-main-menu",
    ...PHONE,
    colorScheme: "light",
    setup: async (page) => {
      // On a touch screen: larger rows, no shortcuts, and no focus mode, which the pointer brings back from.
      await page.getByRole("button", { name: "Main menu" }).click();
      await page.getByRole("menu", { name: "Main menu" }).waitFor();
    },
  },
  {
    name: "phone-settings",
    ...PHONE,
    colorScheme: "light",
    // The same settings in a sheet from the bottom, as tall as a sheet goes, with a close button for Done.
    setup: (page) => openSettings(page),
  },
  {
    name: "phone-search",
    ...PHONE,
    colorScheme: "light",
    setup: async (page) => {
      // Find in book from the main menu, in the inspector's overlay. A tap on a result slides it away to show it.
      await page.getByRole("button", { name: "Main menu" }).click();
      await page.getByRole("menuitem", { name: "Find in book…" }).click();
      await page.getByRole("searchbox", { name: "Find" }).fill("Elena");
      await page.locator(".search-panel .search-result").first().waitFor();
    },
  },
  {
    name: "phone-export",
    ...PHONE,
    colorScheme: "light",
    setup: async (page) => {
      // On a phone the Export window fills the screen, its settings and the pages as two tabs; Preview shows one
      // page at a time, here the first chapter's.
      await openExport(page);
      await page.getByRole("tab", { name: "Preview" }).click();
      await pagesDrawn(page);
      await goToFirstChapter(page);
    },
  },
];

/** Settings, from the main menu: a dialog on desktop, a sheet from the bottom on phones. */
async function openSettings(page) {
  await page.getByRole("button", { name: "Main menu" }).click();
  await page.getByRole("menuitem", { name: "Settings…" }).click();
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
}

/** Export…, from the main menu: a window over the app, full screen on phones. */
async function openExport(page) {
  await page.getByRole("button", { name: "Main menu" }).click();
  await page.getByRole("menuitem", { name: "Export…" }).click();
  await page.getByRole("dialog", { name: "Export" }).waitFor();
}

/**
 * Waits until each page in the Export window's view is drawn: its picture loaded, none kept from an earlier
 * layout. The first layout may wait for the dev core to be built.
 */
async function pagesDrawn(page) {
  await page.waitForFunction(
    () => {
      const shown = [...document.querySelectorAll(".export-stage .export-page:not(.is-empty)")];
      return (
        shown.length > 0 &&
        shown.every((slot) => {
          const img = slot.querySelector("img");
          return img !== null && img.dataset.stale === undefined && img.complete && img.naturalWidth > 0;
        })
      );
    },
    null,
    { timeout: 300_000 },
  );
}

/** The Export window's Chapters menu: the first chapter's pages. */
async function goToFirstChapter(page) {
  await page.locator(".export-chapter-trigger").click();
  await page.getByRole("menu", { name: "Go to chapter" }).getByRole("menuitemradio").first().click();
  await pagesDrawn(page);
}

/** A chapter's row in the binder, by its title. */
function chapterRow(page, title) {
  return page.locator(".binder-item").filter({ has: page.locator(".binder-row-title", { hasText: title }) });
}

/** Opens a chapter from its row in the binder, and waits for its title at the top of the text. */
async function openChapter(page, title) {
  await chapterRow(page, title).locator(".binder-row--chapter").click();
  await page.locator(".ProseMirror h1", { hasText: title }).waitFor();
}

/** A sheet's row in the binder, by its name. */
function sheetRow(page, name) {
  return page.locator("[data-sheet-row]").filter({ has: page.locator(".binder-row-title", { hasText: name }) });
}

/** The + on a sheet type's row in the binder, by its label ("New character or group"). */
function sheetTypeAdd(page, label) {
  return page.getByRole("navigation", { name: "Binder" }).getByRole("button", { name: label, exact: true });
}

/** One of the inspector's sections: This chapter, or a sheet type. */
function inspectorTab(page, label) {
  return page.getByRole("navigation", { name: "Inspector sections" }).getByRole("button", { name: label });
}

/** Right-clicks the first use of a word in the open chapter, in Formatted mode. */
async function rightClickWord(page, word) {
  const point = await page.evaluate((target) => {
    const pattern = new RegExp(`\\b${target}\\b`, "u");
    const walker = document.createTreeWalker(document.querySelector(".ProseMirror"), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.search(pattern);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + target.length);
      const box = range.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
    return null;
  }, word);
  if (!point) throw new Error(`"${word}" is not in the open chapter.`);
  await page.mouse.click(point.x, point.y, { button: "right" });
}

/** A sheet in the inspector, from its type's list. */
async function openSheet(page, type, name) {
  await inspectorTab(page, type).click();
  await page
    .locator(".inspector .list-row")
    .filter({ has: page.locator(".list-row-title", { hasText: name }) })
    .first()
    .click();
}

/** Elena Voss's sheet in the inspector, from its Characters list. */
const openElena = (page) => openSheet(page, "Characters", "Elena Voss");

/** Carets blink and transitions move: hide and stop them so a screenshot only changes when the interface does. */
const STEADY_CSS = `
  *, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }
  .cm-cursor, .cm-dropCursor { display: none !important; }
`;

function findBrowser() {
  if (process.env.SCREENSHOT_BROWSER) return process.env.SCREENSHOT_BROWSER;
  for (const name of ["chromium", "chromium-browser", "google-chrome-stable", "google-chrome", "brave", "brave-browser", "microsoft-edge"]) {
    try {
      return execFileSync("which", [name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      // Not installed; try the next one.
    }
  }
  throw new Error("No Chromium-based browser found. Install one, or set SCREENSHOT_BROWSER to its path.");
}

async function shoot(browser, url, scene) {
  const { name, setup, keepPointer, ...options } = scene;
  const context = await browser.newContext({ ...options, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.goto(url);
    await page.locator(".ProseMirror, .cm-content").first().waitFor();
    await page.addStyleTag({ content: STEADY_CSS });
    if (setup) await setup(page);
    await page.evaluate(() => document.fonts.ready);
    if (!keepPointer) await page.mouse.move(0, options.viewport.height - 1);
    const file = join(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    console.log(`screenshots: ${file.slice(root.length + 1)}`);
  } finally {
    await context.close();
  }
}

const server = await createServer({ root, logLevel: "error", server: { port: 0, strictPort: false } });
let browser;
try {
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("The preview server did not report its address.");
  mkdirSync(outDir, { recursive: true });
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  for (const scene of SCENES) await shoot(browser, url, scene);
} finally {
  await browser?.close();
  await server.close();
}
