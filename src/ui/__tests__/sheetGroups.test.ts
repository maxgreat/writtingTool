// @vitest-environment jsdom
import { act, createElement, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "../../core/backend";
import type { Plan } from "../../core/binder";
import { NameIndex } from "../../core/nameIndex";
import { buildNameMatcher, buildProject, withSheetText, type Project } from "../../core/project";
import { editSheetText, newSheetPath, newSheetText, type SheetEdit } from "../../core/sheetFile";
import { BackStack } from "../BackStack";
import { Binder, type BinderProps } from "../Binder";
import { Inspector, type InspectorView } from "../Inspector";
import { SheetView } from "../SheetView";

/*
 * Sheets inside other sheets of their type: a country holds regions, which
 * hold cities; a company holds its members. Each place below is in the one
 * its `in` names.
 */

const CHAPTER = "manuscript/01 One.md";
const ASTER = "sheets/places/Aster.md";
const WESTREACH = "sheets/places/Westreach.md";
const LOWMERE = "sheets/places/Lowmere.md";
const KELL = "sheets/places/Kell.md";
const COMPANY = "sheets/characters/The Grey Company.md";
const MIRA = "sheets/characters/Mira Holt.md";

const FILES: Record<string, string> = {
  [ASTER]: "---\nname: Aster\n---\nA country.\n",
  [WESTREACH]: "---\nname: Westreach\nin: Aster\n---\n",
  [LOWMERE]: "---\nname: Lowmere\nin: Westreach\n---\n",
  [KELL]: "---\nname: Kell\n---\n",
  [COMPANY]: "---\nname: The Grey Company\n---\n",
  [MIRA]: "---\nname: Mira Holt\nin: The Grey Company\nrole: Scout\n---\n",
};

/** The test project, with `changes` (path to text) on top of the sheets above; an empty text leaves a sheet out. */
function makeProject(changes: Record<string, string> = {}): Project {
  const files = { ...FILES, ...changes };
  return buildProject({
    root: "/test",
    folderName: "Test",
    projectJson: null,
    files: [
      { path: CHAPTER, text: "# One\n\nMira rides to Lowmere.\n" },
      ...Object.entries(files)
        .filter(([, text]) => text !== "")
        .map(([path, text]) => ({ path, text })),
    ],
    skipped: [],
  });
}

/** A promise to resolve by hand, to control when the core answers. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/* Finding and using controls ---------------------------------------------- */

const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const menuItems = () => [...(menu()?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
const menuItem = (label: string) => menuItems().find((item) => item.textContent === label);
const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
  );
const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? null;
const labelled = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);

async function click(el: HTMLElement | null | undefined) {
  if (!el) throw new Error("Nothing to click");
  await act(async () => el.click());
}

async function rightClick(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 }));
  });
}

async function type(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(el: HTMLElement, key: string) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

/** Chooses a select's option by value, as the writer would. */
async function choose(select: HTMLSelectElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/** A sheet's level, as its list item gives it to the stylesheet. */
const depthOf = (li: Element | null) => (li as HTMLElement | null)?.style.getPropertyValue("--depth");

/* The binder ----------------------------------------------------------------- */

describe("the binder's sheets", () => {
  let props: BinderProps;
  let plans: (Plan | null)[];

  beforeEach(() => {
    plans = [];
    props = {
      project: makeProject(),
      openChapterId: CHAPTER,
      onOpenChapter: vi.fn(),
      onOpenSheet: vi.fn<(id: string) => void>(),
      onEditSheet: vi.fn<(id: string) => void>(),
      // The Projects view itself is tested in projects.test.ts.
      projects: {
        source: {
          current: "/test",
          loads: 1,
          list: async () => [],
          open: async () => undefined,
          create: async () => undefined,
          canCreate: true,
          busy: false,
          phone: false,
        },
        id: "projects",
        opened: null,
        show: vi.fn(),
        close: vi.fn(),
        view: { intent: "open", openings: 0 },
        setPending: vi.fn(),
        dismiss: vi.fn(),
      },
      onChange: vi.fn(async (makePlan: (p: Project) => Plan | null) => {
        plans.push(makePlan(props.project));
      }),
      onChapterDetails: vi.fn(),
      onCreateSheet: vi.fn(async (kind: string, name: string) => `sheets/${kind}/${name}.md`),
      onSheetCreated: vi.fn<(id: string) => void>(),
      busy: false,
    };
  });

  async function render(patch: Partial<BinderProps> = {}) {
    props = { ...props, ...patch };
    await act(async () => root.render(createElement(Binder, props)));
  }

  const item = (id: string) =>
    [...container.querySelectorAll<HTMLElement>("[data-sheet-row]")].find((r) => r.dataset.sheetRow === id)!;
  const rowButton = (id: string) => item(id).querySelector<HTMLButtonElement>(".binder-row")!;
  const fold = (id: string) => item(id).querySelector<HTMLButtonElement>(".binder-fold");
  const folded = (id: string) => document.getElementById(fold(id)!.getAttribute("aria-controls")!)!;
  const groupContent = (label: string) => document.getElementById(button(label)!.getAttribute("aria-controls")!)!;
  const titles = (el: Element) => [...el.querySelectorAll(".binder-row-title")].map((t) => t.textContent);

  it("shows each type's sheets as a tree, each sheet stepped in by its level", async () => {
    await render();
    expect(titles(groupContent("Places"))).toEqual(["Aster", "Westreach", "Lowmere", "Kell"]);
    expect(titles(groupContent("Characters"))).toEqual(["The Grey Company", "Mira Holt"]);
    expect(depthOf(item(ASTER).closest("li"))).toBe("0");
    expect(depthOf(item(WESTREACH).closest("li"))).toBe("1");
    expect(depthOf(item(LOWMERE).closest("li"))).toBe("2");
    expect(depthOf(item(KELL).closest("li"))).toBe("0");
    // Each is in the list of the sheet it is part of, which its chevron folds.
    expect(folded(ASTER).contains(item(WESTREACH))).toBe(true);
    expect(folded(WESTREACH).contains(item(LOWMERE))).toBe(true);
    expect(folded(ASTER).contains(item(KELL))).toBe(false);
  });

  it("a sheet with sheets inside has a chevron of its own, which folds them; its name still opens it", async () => {
    await render();
    const chevron = fold(ASTER)!;
    expect(chevron.getAttribute("aria-label")).toBe("Places in Aster");
    expect(chevron.getAttribute("aria-expanded")).toBe("true");
    expect(folded(ASTER).hidden).toBe(false);
    // Sheets with nothing inside have none.
    expect(fold(KELL)).toBeNull();
    expect(fold(LOWMERE)).toBeNull();

    await click(chevron);
    expect(chevron.getAttribute("aria-expanded")).toBe("false");
    expect(folded(ASTER).hidden).toBe(true);
    expect(props.onOpenSheet).not.toHaveBeenCalled();
    // Only Aster folds: its type's group stays open.
    expect(button("Places")?.getAttribute("aria-expanded")).toBe("true");

    await click(rowButton(ASTER));
    expect(props.onOpenSheet).toHaveBeenCalledExactlyOnceWith(ASTER);
    expect(chevron.getAttribute("aria-expanded")).toBe("false");

    await click(chevron);
    expect(folded(ASTER).hidden).toBe(false);
  });

  it("New place in Aster asks for the name under it, one level in, unfolding it; Enter makes it there", async () => {
    await render();
    await click(fold(ASTER));
    await rightClick(item(ASTER));
    await click(menuItem("New place in Aster"));
    expect(menu()).toBeNull();
    const input = labelled("Name of the new place in Aster")!;
    expect(document.activeElement).toBe(input);
    expect(fold(ASTER)?.getAttribute("aria-expanded")).toBe("true");
    expect(folded(ASTER).hidden).toBe(false);
    // First in Aster's list, before Westreach, at Westreach's level.
    expect(folded(ASTER).querySelector("li")?.contains(input)).toBe(true);
    expect(depthOf(input.closest("li"))).toBe("1");

    await type(input, " Sel ");
    await press(input, "Enter");
    expect(props.onCreateSheet).toHaveBeenCalledExactlyOnceWith("places", "Sel", ASTER);
    expect(props.onSheetCreated).toHaveBeenCalledExactlyOnceWith("sheets/places/Sel.md");
    expect(labelled("Name of the new place in Aster")).toBeNull();
    expect(plans).toEqual([]);
  });

  it("asks under a sheet with nothing in it yet, and Escape gives focus back to its row", async () => {
    await render();
    await click(button("Actions for Kell"));
    await click(menuItem("New place in Kell"));
    const input = labelled("Name of the new place in Kell")!;
    expect(item(KELL).closest("li")?.contains(input)).toBe(true);
    expect(depthOf(input.closest("li"))).toBe("1");
    // Nothing to fold yet: Kell gets no chevron for the name being typed.
    expect(fold(KELL)).toBeNull();

    await type(input, "Never mind");
    await press(input, "Escape");
    expect(labelled("Name of the new place in Kell")).toBeNull();
    expect(document.activeElement).toBe(rowButton(KELL));
    expect(props.onCreateSheet).not.toHaveBeenCalled();
  });

  it("a type without its own word makes a sheet in a sheet", async () => {
    const project = makeProject({
      "sheets/creatures/Wyrms.md": "---\nname: Wyrms\n---\n",
      "sheets/creatures/Fen wyrm.md": "---\nname: Fen wyrm\nin: Wyrms\n---\n",
    });
    await render({ project });
    expect(fold("sheets/creatures/Wyrms.md")?.getAttribute("aria-label")).toBe("Creatures in Wyrms");
    await rightClick(item("sheets/creatures/Wyrms.md"));
    expect(menuItem("New sheet in Wyrms")).toBeDefined();
  });

  it("shows a refusal below the name, which stays as typed", async () => {
    vi.mocked(props.onCreateSheet).mockRejectedValueOnce(new Error("sheets/characters/Tomas.md already exists"));
    await render();
    await rightClick(item(COMPANY));
    await click(menuItem("New character in The Grey Company"));
    const input = labelled("Name of the new character in The Grey Company")!;
    await type(input, "Tomas");
    await press(input, "Enter");
    expect(props.onCreateSheet).toHaveBeenCalledExactlyOnceWith("characters", "Tomas", COMPANY);
    expect(alertText()).toBe("sheets/characters/Tomas.md already exists");
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe("Tomas");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(props.onSheetCreated).not.toHaveBeenCalled();
  });

  it("waits while the sheet is being made", async () => {
    const answer = deferred<string>();
    vi.mocked(props.onCreateSheet).mockReturnValueOnce(answer.promise);
    await render();
    await rightClick(item(ASTER));
    await click(menuItem("New place in Aster"));
    const input = labelled("Name of the new place in Aster")!;
    await type(input, "Sel");
    await press(input, "Enter");
    expect(input.readOnly).toBe(true);
    expect(button("Actions for Kell")?.disabled).toBe(true);
    await act(async () => answer.resolve("sheets/places/Sel.md"));
    expect(props.onSheetCreated).toHaveBeenCalledExactlyOnceWith("sheets/places/Sel.md");
  });

  it("can't make a sheet in one whose name another of its type shares, and says why by its row", async () => {
    await render({ project: makeProject({ "sheets/places/Aster 2.md": "---\nname: Aster\n---\n" }) });
    await rightClick(item(ASTER));
    await click(menuItem("New place in Aster"));
    expect(menu()).toBeNull();
    expect(labelled("Name of the new place in Aster")).toBeNull();
    expect(alertText()).toBe("More than one sheet is called Aster. Give them different names first.");
    expect(item(ASTER).nextElementSibling?.textContent).toBe(alertText());
    expect(document.activeElement).toBe(rowButton(ASTER));
    expect(props.onCreateSheet).not.toHaveBeenCalled();
  });

  it("Move to Trash says the sheets inside stay", async () => {
    await render();
    await rightClick(item(ASTER));
    expect(menuItem("Move to Trash, leaving its 2 places")).toBeDefined();
    await rightClick(item(WESTREACH));
    expect(menuItem("Move to Trash, leaving its 1 place")).toBeDefined();
    await rightClick(item(KELL));
    expect(menuItem("Move to Trash")).toBeDefined();
  });

  it("when a group is in the Trash, the sheets in it stand at the top of their type", async () => {
    await render({ project: makeProject({ [ASTER]: "" }) });
    expect(titles(groupContent("Places"))).toEqual(["Kell", "Westreach", "Lowmere"]);
    expect(depthOf(item(WESTREACH).closest("li"))).toBe("0");
    expect(fold(WESTREACH)?.getAttribute("aria-label")).toBe("Places in Westreach");
  });
});

/* The inspector -------------------------------------------------------------- */

let latest: Project;
let showProject: (project: Project) => void = () => undefined;

function apply(next: Project) {
  latest = next;
  showProject(next);
}

/** As useProject's updateSheet: throws, changing nothing, when the edit is refused. */
const updateSheet = vi.fn((id: string, edit: SheetEdit) => {
  const sheet = latest.sheets.find((s) => s.id === id)!;
  apply(withSheetText(latest, id, editSheetText(sheet.text, edit)));
});

/** As useProject's createSheet: the sheet joins the project, inside `parentId` if given, and its id comes back. */
const createSheet = vi.fn(async (kind: string, name: string, parentId?: string) => {
  const parent = parentId === undefined ? "" : latest.sheets.find((s) => s.id === parentId)!.name;
  const id = newSheetPath(latest, kind, name);
  apply(withSheetText(latest, id, newSheetText(name, parent)));
  return id;
});

/** As useProject's trashSheet: the sheet leaves the project. */
const trashSheet = vi.fn(async (id: string) => {
  apply({ ...latest, sheets: latest.sheets.filter((s) => s.id !== id) });
});

/** The handler the inspector's BackStack gave for Android's Back, and what Back does with nothing open. */
let back: (() => void) | null = null;
const backend = {
  onBackButton: async (handler: () => void) => {
    back = handler;
    return () => {
      if (back === handler) back = null;
    };
  },
} as unknown as Backend;
const leave = vi.fn(async () => undefined);

async function pressBack() {
  if (!back) throw new Error("Back isn't handled");
  await act(async () => back!());
}

let view: InspectorView;

function Harness({ initialView }: { initialView: InspectorView }) {
  const [project, setProject] = useState(latest);
  const [shown, setShown] = useState(initialView);
  showProject = setProject;
  view = shown;
  const sheetsById = useMemo(() => new Map(project.sheets.map((s) => [s.id, s])), [project.sheets]);
  const matcher = useMemo(() => buildNameMatcher(project.sheets), [project.sheets]);
  const [index] = useState(() => new NameIndex());
  return createElement(Inspector, {
    project,
    chapter: project.chapters[CHAPTER],
    matcher,
    index,
    sheetsById,
    view: shown,
    onViewChange: setShown,
    onOpenSheet: (id: string) => setShown({ kind: "sheet", id }),
    onOpenChapter: () => undefined,
    onChapterDetails: () => undefined,
    onCreateSheet: createSheet,
    onUpdateSheet: updateSheet,
    onTrashSheet: trashSheet,
    ignoring: { ignored: project.ignoredNames, setIgnored: () => undefined, busy: false },
    suggestions: { list: [], words: new Set<string>(), rule: null },
    onMarkNotName: () => undefined,
    busy: false,
    versions: { list: async () => [], restore: async () => undefined, saveStatus: "saved", loads: 1, busy: false },
    visible: true,
  });
}

/** Each showing mounts the inspector anew, on the test project with `changes`. */
let showings = 0;

async function show(initialView: InspectorView, changes: Record<string, string> = {}) {
  latest = makeProject(changes);
  showings += 1;
  const children = createElement(Harness, { initialView });
  await act(async () => root.render(createElement(BackStack, { key: showings, backend, leave, children })));
}

beforeEach(() => {
  updateSheet.mockClear();
  createSheet.mockClear();
  trashSheet.mockClear();
  leave.mockClear();
});

describe("a type's list in the inspector", () => {
  const listRow = (name: string) =>
    [...container.querySelectorAll<HTMLButtonElement>(".sheet-list .list-row")].find(
      (b) => b.querySelector(".list-row-title")?.textContent === name,
    )!;
  const rowTitles = () =>
    [...container.querySelectorAll(".sheet-list .list-row-title")].map((t) => t.textContent);

  it("shows the sheets as a tree, each inside the one it is part of", async () => {
    await show({ kind: "type", folder: "places" });
    expect(rowTitles()).toEqual(["Aster", "Westreach", "Lowmere", "Kell"]);
    expect(depthOf(listRow("Aster").closest("li"))).toBe("0");
    expect(depthOf(listRow("Westreach").closest("li"))).toBe("1");
    expect(depthOf(listRow("Lowmere").closest("li"))).toBe("2");
    expect(listRow("Aster").closest("li")?.contains(listRow("Lowmere"))).toBe(true);
    expect(listRow("Aster").closest("li")?.contains(listRow("Kell"))).toBe(false);
  });

  it("New place in Aster, from a row's menu, asks for the name under it and makes the sheet there", async () => {
    await show({ kind: "type", folder: "places" });
    await rightClick(listRow("Aster"));
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Edit",
      "New place in Aster",
      "Move to Trash, leaving its 2 places",
    ]);
    await click(menuItem("New place in Aster"));
    const input = labelled("Name of the new place in Aster")!;
    expect(document.activeElement).toBe(input);
    expect(listRow("Aster").closest("li")?.contains(input)).toBe(true);
    expect(depthOf(input.closest("li"))).toBe("1");
    // New stays at the top, for a sheet at the top.
    expect(button("New place")).toBeDefined();

    await type(input, "Sel");
    await press(input, "Enter");
    expect(createSheet).toHaveBeenCalledExactlyOnceWith("places", "Sel", ASTER);
    expect(view).toEqual({ kind: "sheet", id: "sheets/places/Sel.md", editing: true, created: true });
    expect(latest.sheets.find((s) => s.id === "sheets/places/Sel.md")?.parent).toBe("Aster");
  });

  it("Escape drops the name and gives focus back to the row it was asked from", async () => {
    await show({ kind: "type", folder: "characters" });
    await rightClick(listRow("The Grey Company"));
    await click(menuItem("New character in The Grey Company"));
    const input = labelled("Name of the new character in The Grey Company")!;
    await press(input, "Escape");
    expect(input.isConnected).toBe(false);
    expect(document.activeElement).toBe(listRow("The Grey Company"));
    expect(createSheet).not.toHaveBeenCalled();
  });

  it("drops the name typed under a sheet that goes to the Trash, so Back, the empty list and a restore don't find it", async () => {
    // Aster is the only place.
    await show({ kind: "type", folder: "places" }, { [WESTREACH]: "", [LOWMERE]: "", [KELL]: "" });
    await rightClick(listRow("Aster"));
    await click(menuItem("New place in Aster"));
    await type(labelled("Name of the new place in Aster")!, "Sel");

    // Without Enter, Aster's own menu moves it to the Trash.
    await rightClick(listRow("Aster"));
    await click(menuItem("Move to Trash"));
    expect(trashSheet).toHaveBeenCalledExactlyOnceWith(ASTER);
    expect(labelled("Name of the new place in Aster")).toBeNull();
    expect(container.querySelector(".sheet-list .empty-note")?.textContent).toBe("No places yet.");
    expect(document.activeElement).toBe(button("New place"));

    // Back has nothing in the list to close: it goes on to the main screen's.
    await pressBack();
    expect(leave).toHaveBeenCalledOnce();

    // Put back, Aster comes without the name.
    await act(async () => apply(withSheetText(latest, ASTER, FILES[ASTER])));
    expect(listRow("Aster")).toBeDefined();
    expect(labelled("Name of the new place in Aster")).toBeNull();
    expect(createSheet).not.toHaveBeenCalled();
  });

  it("drops it too when the sheet goes in a read from disk, and focus in the field goes to New", async () => {
    await show({ kind: "type", folder: "places" });
    await rightClick(listRow("Westreach"));
    await click(menuItem("New place in Westreach"));
    const input = labelled("Name of the new place in Westreach")!;
    await type(input, "Sel");
    expect(document.activeElement).toBe(input);

    await act(async () => apply({ ...latest, sheets: latest.sheets.filter((s) => s.id !== WESTREACH) }));
    expect(input.isConnected).toBe(false);
    expect(document.activeElement).toBe(button("New place"));
    await pressBack();
    expect(leave).toHaveBeenCalledOnce();
  });

  it("says why under the row when the sheet's name is shared", async () => {
    await show({ kind: "type", folder: "places" }, { "sheets/places/Kell 2.md": "---\nname: Kell\n---\n" });
    const kell = listRow("Kell");
    await rightClick(kell);
    await click(menuItem("New place in Kell"));
    expect(labelled("Name of the new place in Kell")).toBeNull();
    expect(kell.nextElementSibling?.textContent).toBe(
      "More than one sheet is called Kell. Give them different names first.",
    );
    expect(kell.getAttribute("aria-describedby")).toBe(kell.nextElementSibling?.id);
  });
});

describe("Part of, in a sheet's form", () => {
  const select = () => {
    const label = [...container.querySelectorAll("label")].find((l) => l.textContent === "Part of")!;
    return document.getElementById(label.htmlFor) as HTMLSelectElement;
  };
  const options = () => [...select().options].map((o) => o.textContent);
  const selectedText = () => select().selectedOptions[0]?.textContent;
  const INDENT = "\u00A0".repeat(4);

  it("offers None, then the sheets of its type it can be in, in the tree's order, each level stepped in", async () => {
    await show({ kind: "sheet", id: LOWMERE, editing: true });
    expect(options()).toEqual(["None", "Aster", `${INDENT}Westreach`, "Kell"]);
    expect(select().value).toBe(WESTREACH);
    // Not itself, and nothing inside it: Westreach can't be in Lowmere, nor Aster in Westreach.
    await show({ kind: "sheet", id: ASTER, editing: true });
    expect(options()).toEqual(["None", "Kell"]);
    expect(select().value).toBe("");
  });

  it("is saved as it is chosen: None takes the sheet out, another sheet puts it in", async () => {
    await show({ kind: "sheet", id: WESTREACH, editing: true });
    expect(select().value).toBe(ASTER);

    await choose(select(), "");
    expect(updateSheet).toHaveBeenLastCalledWith(WESTREACH, { parent: "" });
    expect(select().value).toBe("");
    expect(latest.sheets.find((s) => s.id === WESTREACH)?.parent).toBe("");

    await choose(select(), KELL);
    expect(updateSheet).toHaveBeenLastCalledWith(WESTREACH, { parent: "Kell" });
    expect(select().value).toBe(KELL);
    expect(alertText()).toBeNull();
  });

  it("shows a refusal by the choice, which stays as the sheet has it", async () => {
    await show({ kind: "sheet", id: WESTREACH, editing: true }, { "sheets/places/Kell 2.md": "---\nname: Kell\n---\n" });
    await choose(select(), KELL);
    expect(updateSheet).not.toHaveBeenCalled();
    expect(alertText()).toBe("More than one sheet is called Kell. Give them different names first.");
    expect(select().getAttribute("aria-invalid")).toBe("true");
    expect(select().value).toBe(ASTER);

    // Another choice that is made clears it.
    await choose(select(), "");
    expect(alertText()).toBeNull();
    expect(select().hasAttribute("aria-invalid")).toBe(false);
  });

  it("shows an `in` that finds no sheet as the file gives it, so None is a real change", async () => {
    await show({ kind: "sheet", id: WESTREACH, editing: true }, { [WESTREACH]: "---\nname: Westreach\nin: Asterr\n---\n" });
    expect(selectedText()).toBe("Asterr (not found)");
    // Lowmere is still inside Westreach, so it isn't offered.
    expect(options()).toEqual(["None", "Aster", "Kell", "Asterr (not found)"]);

    await choose(select(), "");
    expect(updateSheet).toHaveBeenCalledExactlyOnceWith(WESTREACH, { parent: "" });
    expect(selectedText()).toBe("None");
    expect(options()).not.toContain("Asterr (not found)");
  });

  it("says when more than one sheet has the name, or the link goes round in a circle", async () => {
    await show({ kind: "sheet", id: WESTREACH, editing: true }, { "sheets/places/Aster 2.md": "---\nname: Aster\n---\n" });
    expect(selectedText()).toBe("Aster (more than one)");

    await show({ kind: "sheet", id: ASTER, editing: true }, { [ASTER]: "---\nname: Aster\nin: Lowmere\n---\n" });
    expect(selectedText()).toBe("Lowmere (circular)");
  });
});

describe("a sheet's page", () => {
  const partOf = () => container.querySelector(".sheet-parent");
  const inside = () => container.querySelector<HTMLElement>(".sheet-inside");

  it("shows the sheet it is part of, whose name opens it", async () => {
    await show({ kind: "sheet", id: LOWMERE });
    expect(partOf()?.textContent).toBe("Part of Westreach");
    expect(inside()).toBeNull();

    await click(partOf()?.querySelector("button"));
    expect(view).toEqual({ kind: "sheet", id: WESTREACH });
  });

  it("lists the sheets inside it, under its type's label, each opening its sheet", async () => {
    await show({ kind: "sheet", id: ASTER });
    expect(partOf()).toBeNull();
    expect(inside()?.getAttribute("aria-label")).toBe("Places in Aster");
    expect(inside()?.querySelector("h3")?.textContent).toBe("Places in Aster");
    // Only those right inside it: Lowmere is in Westreach's list.
    expect([...inside()!.querySelectorAll(".list-row-title")].map((t) => t.textContent)).toEqual(["Westreach"]);

    await click(inside()!.querySelector("button"));
    expect(view).toEqual({ kind: "sheet", id: WESTREACH });
    expect(partOf()?.textContent).toBe("Part of Aster");
    expect(inside()?.querySelector("h3")?.textContent).toBe("Places in Westreach");
  });

  it("names the group by its type for characters too", async () => {
    await show({ kind: "sheet", id: COMPANY });
    expect(inside()?.querySelector("h3")?.textContent).toBe("Characters in The Grey Company");
  });

  it("shows an `in` that finds no sheet as the file gives it, with why, and nothing to open", async () => {
    await show({ kind: "sheet", id: WESTREACH }, { [WESTREACH]: "---\nname: Westreach\nin: Asterr\n---\n" });
    expect(partOf()?.textContent).toBe("Part of Asterr (not found)");
    expect(partOf()?.querySelector("button")).toBeNull();
  });

  it("without the project's sheets (the phone's preview), shows the name its file gives, plainly", async () => {
    const sheet = makeProject().sheets.find((s) => s.id === LOWMERE)!;
    await act(async () => root.render(createElement(SheetView, { sheet })));
    expect(partOf()?.textContent).toBe("Part of Westreach");
    expect(partOf()?.querySelector("button")).toBeNull();
    expect(inside()).toBeNull();
  });
});
