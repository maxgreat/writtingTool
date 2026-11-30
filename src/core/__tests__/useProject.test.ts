// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend, Version } from "../backend";
import type { Change, Plan } from "../binder";
import type { NewProject, ProjectEntry } from "../projects";
import type { ProjectSnapshot } from "../project";
import { AUTOSAVE_DELAY_MS, useProject } from "../useProject";

const CHAPTER = "manuscript/Part 1/01 One.md";

const snapshot: ProjectSnapshot = {
  root: "/projects/Test",
  folderName: "Test",
  projectJson: null,
  files: [
    { path: CHAPTER, text: "# One\n\nElena waits.\n" },
    { path: "manuscript/Part 1/02 Two.md", text: "# Two\n\nMore.\n" },
    { path: "sheets/characters/Elena.md", text: "---\nname: Elena\n---\n" },
  ],
  skipped: [],
};

const writeFile = vi.fn<(root: string, path: string, text: string) => Promise<string | null>>();
const listProjects = vi.fn<(recent: string[]) => Promise<ProjectEntry[]>>();
const createProject = vi.fn<(project: NewProject) => Promise<ProjectSnapshot>>();
const applyChanges = vi.fn<(root: string, change: Change) => Promise<ProjectSnapshot>>();
const listVersions = vi.fn<(root: string, chapter: string) => Promise<Version[]>>();
const restoreVersion = vi.fn<(root: string, chapter: string, savedAt: number) => Promise<string>>();
const pickProjectFolder = vi.fn<() => Promise<string | null>>();
const openProject = vi.fn<(path: string) => Promise<ProjectSnapshot>>();

// Mutable, so a test can pose as the desktop app or make opening fail.
const fake: { -readonly [K in keyof Backend]: Backend[K] } = {
  kind: "browser",
  canOpenFolders: true,
  canCreateProjects: true,
  listProjects,
  createProject,
  openSampleProject: async () => snapshot,
  openProject,
  pickProjectFolder,
  applyChanges,
  writeFile,
  listVersions,
  restoreVersion,
  onCloseRequested: async () => () => undefined,
};

vi.mock("../backend", () => ({ loadBackend: async () => fake }));

type Api = ReturnType<typeof useProject>;
let api: Api;
let root: Root;
let container: HTMLElement;

function Probe() {
  api = useProject();
  return null;
}

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  writeFile.mockReset().mockResolvedValue(null);
  listVersions.mockReset().mockResolvedValue([]);
  applyChanges.mockReset().mockResolvedValue(snapshot);
  listProjects.mockReset().mockResolvedValue([]);
  createProject.mockReset().mockResolvedValue(snapshot);
  restoreVersion.mockReset().mockResolvedValue("# One\n\nAn older text.\n");
  pickProjectFolder.mockReset().mockResolvedValue(null);
  openProject.mockReset().mockResolvedValue(snapshot);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(createElement(Probe)));
  await settle();
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("useProject", () => {
  it("opens the project and its first chapter", () => {
    expect(api.load.status).toBe("ready");
    expect(api.openChapterId).toBe(CHAPTER);
    expect(api.bookWords).toBe(3);
    expect(api.matcher.size).toBe(1);
  });

  it("saves once, about a second after typing stops, with the latest text", async () => {
    act(() => api.updateChapter(CHAPTER, "# One\n\nElena waits here."));
    await settle(AUTOSAVE_DELAY_MS / 2);
    act(() => api.updateChapter(CHAPTER, "# One\n\nElena waits here now."));
    expect(api.save.status).toBe("pending");
    expect(api.project?.chapters[CHAPTER].wordCount).toBe(4);

    await settle(AUTOSAVE_DELAY_MS - 1);
    expect(writeFile).not.toHaveBeenCalled();
    await settle(1);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledWith("/projects/Test", CHAPTER, "# One\n\nElena waits here now.\n");
    expect(api.save.status).toBe("saved");
  });

  it("does not write when the text did not change", async () => {
    act(() => api.updateChapter(CHAPTER, "# One\n\nElena waits."));
    await settle(AUTOSAVE_DELAY_MS * 2);
    expect(writeFile).not.toHaveBeenCalled();
    expect(api.save.status).toBe("saved");
  });

  it("keeps a failed save and retries it", async () => {
    writeFile.mockRejectedValueOnce(new Error("Disk full"));
    act(() => api.updateChapter(CHAPTER, "Changed."));
    await settle(AUTOSAVE_DELAY_MS);
    expect(api.save).toEqual({ status: "error", message: "Disk full" });

    await act(() => api.saveNow());
    expect(writeFile).toHaveBeenCalledTimes(2);
    expect(writeFile).toHaveBeenLastCalledWith("/projects/Test", CHAPTER, "Changed.\n");
    expect(api.save.status).toBe("saved");
  });

  it("saves pending changes at once when another chapter opens", async () => {
    act(() => api.updateChapter(CHAPTER, "Changed."));
    act(() => api.openChapter("manuscript/Part 1/02 Two.md"));
    await settle();
    expect(writeFile).toHaveBeenCalledWith("/projects/Test", CHAPTER, "Changed.\n");
    expect(api.openChapterId).toBe("manuscript/Part 1/02 Two.md");
  });

  it("refuses to open another project while changes are unsaved", async () => {
    writeFile.mockRejectedValue(new Error("Disk full"));
    pickProjectFolder.mockResolvedValue("/projects/Other");
    act(() => api.updateChapter(CHAPTER, "Changed."));
    let error: unknown = null;
    await act(async () => {
      await api.openFolder().catch((e: unknown) => {
        error = e;
      });
    });
    expect(error).toBeInstanceOf(Error);
    expect(openProject).not.toHaveBeenCalled();
    expect(api.switching).toBe(false);
    expect(api.project?.chapters[CHAPTER].text).toBe("Changed.\n");
  });
});

describe("closing the window", () => {
  it("stays open once if the edits can't be saved, then closes without them", async () => {
    writeFile.mockRejectedValue(new Error("Disk full"));
    act(() => api.updateChapter(CHAPTER, "Changed."));
    let may: boolean | null = null;
    await act(async () => {
      may = await api.mayClose();
    });
    expect(may).toBe(false);
    expect(api.save).toEqual({ status: "error", message: "Disk full Close the window again to quit without them." });
    await act(async () => {
      may = await api.mayClose();
    });
    expect(may).toBe(true);
  });

  it("gives a close asked for while one is decided the same answer, so it isn't the second", async () => {
    let fail: (error: Error) => void = () => undefined;
    writeFile.mockReturnValueOnce(
      new Promise<string | null>((_, reject) => {
        fail = reject;
      }),
    );
    writeFile.mockRejectedValue(new Error("Disk full"));
    act(() => api.updateChapter(CHAPTER, "Changed."));
    const answers: boolean[] = [];
    await act(async () => {
      const first = api.mayClose();
      const second = api.mayClose();
      fail(new Error("Disk full"));
      answers.push(await first, await second);
    });
    expect(answers).toEqual([false, false]);
    expect(writeFile).toHaveBeenCalledTimes(1);
  });
});

describe("opening another project", () => {
  const other: ProjectSnapshot = {
    ...snapshot,
    root: "/projects/Other",
    folderName: "Other",
    files: [{ path: CHAPTER, text: "# Other\n\nSomeone else's chapter.\n" }],
  };

  it("saves edits to the current project before the core opens the new one", async () => {
    pickProjectFolder.mockResolvedValue("/projects/Other");
    openProject.mockImplementation(async () => {
      expect(writeFile).toHaveBeenCalledWith("/projects/Test", CHAPTER, "Changed.\n");
      return other;
    });
    act(() => api.updateChapter(CHAPTER, "Changed."));
    const loadsBefore = api.loads;
    await act(() => api.openFolder());
    expect(openProject).toHaveBeenCalledWith("/projects/Other");
    expect(api.project?.root).toBe("/projects/Other");
    expect(api.loads).toBe(loadsBefore + 1);
  });

  it("counts reading the same folder again as a new load", async () => {
    pickProjectFolder.mockResolvedValue("/projects/Test");
    const loadsBefore = api.loads;
    await act(() => api.openFolder());
    expect(api.project?.root).toBe("/projects/Test");
    expect(api.loads).toBe(loadsBefore + 1);
  });

  it("refuses edits while the new project opens, and writes nothing for them", async () => {
    let finishOpening: (value: ProjectSnapshot) => void = () => undefined;
    pickProjectFolder.mockResolvedValue("/projects/Other");
    openProject.mockImplementation(() => new Promise((resolve) => (finishOpening = resolve)));
    let opening: Promise<void> = Promise.resolve();
    await act(async () => {
      opening = api.openFolder();
      await Promise.resolve();
    });
    await settle();
    expect(api.switching).toBe(true);

    act(() => api.updateChapter(CHAPTER, "Typed while opening."));
    expect(api.project?.chapters[CHAPTER].text).toBe("# One\n\nElena waits.\n");
    await settle(AUTOSAVE_DELAY_MS * 2);

    await act(async () => {
      finishOpening(other);
      await opening;
    });
    await settle(AUTOSAVE_DELAY_MS * 2);
    expect(writeFile).not.toHaveBeenCalled();
    expect(api.switching).toBe(false);
    expect(api.project?.root).toBe("/projects/Other");
  });
});

describe("versions", () => {
  it("says so when a save worked but the previous version could not be kept", async () => {
    writeFile.mockResolvedValueOnce("Saved, but the previous version could not be kept: Permission denied");
    act(() => api.updateChapter(CHAPTER, "Changed."));
    await settle(AUTOSAVE_DELAY_MS);
    expect(api.save).toEqual({
      status: "saved",
      warning: "Saved, but the previous version could not be kept: Permission denied",
    });

    act(() => api.updateChapter(CHAPTER, "Changed again."));
    await settle(AUTOSAVE_DELAY_MS);
    expect(api.save).toEqual({ status: "saved" });
  });

  it("lists the versions of a chapter of the open project", async () => {
    listVersions.mockResolvedValue([{ savedAt: 5, text: "# One\n" }]);
    await expect(api.listVersions(CHAPTER)).resolves.toEqual([{ savedAt: 5, text: "# One\n" }]);
    expect(listVersions).toHaveBeenCalledWith("/projects/Test", CHAPTER);
  });

  it("saves pending edits first, then restores and remounts the editors", async () => {
    const loads = api.loads;
    act(() => api.updateChapter(CHAPTER, "Typed just now."));
    await act(() => api.restoreVersion(CHAPTER, 5));
    expect(writeFile).toHaveBeenCalledWith("/projects/Test", CHAPTER, "Typed just now.\n");
    expect(writeFile.mock.invocationCallOrder[0]).toBeLessThan(restoreVersion.mock.invocationCallOrder[0]);
    expect(restoreVersion).toHaveBeenCalledWith("/projects/Test", CHAPTER, 5);
    expect(api.project?.chapters[CHAPTER].text).toBe("# One\n\nAn older text.\n");
    expect(api.project?.chapters[CHAPTER].wordCount).toBe(3);
    expect(api.loads).toBe(loads + 1);
    expect(api.switching).toBe(false);

    await settle(AUTOSAVE_DELAY_MS * 2);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(api.save.status).toBe("saved");
  });

  it("refuses edits while a version is restored", async () => {
    let finish: (text: string) => void = () => undefined;
    restoreVersion.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    let restoring: Promise<void> = Promise.resolve();
    act(() => {
      restoring = api.restoreVersion(CHAPTER, 5);
    });
    await settle();
    expect(api.switching).toBe(true);
    act(() => api.updateChapter(CHAPTER, "Typed while restoring."));
    expect(api.project?.chapters[CHAPTER].text).toBe("# One\n\nElena waits.\n");

    await act(async () => {
      finish("# One\n\nRestored.\n");
      await restoring;
    });
    expect(api.project?.chapters[CHAPTER].text).toBe("# One\n\nRestored.\n");
    await settle(AUTOSAVE_DELAY_MS * 2);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("does not restore over changes that could not be saved", async () => {
    writeFile.mockRejectedValue(new Error("Disk full"));
    act(() => api.updateChapter(CHAPTER, "Changed."));
    let error: unknown = null;
    await act(async () => {
      await api.restoreVersion(CHAPTER, 5).catch((reason: unknown) => {
        error = reason;
      });
    });
    expect(String(error)).toContain("could not be saved");
    expect(restoreVersion).not.toHaveBeenCalled();
    expect(api.project?.chapters[CHAPTER].text).toBe("Changed.\n");
    expect(api.switching).toBe(false);
  });
});

describe("chapter details and the binder", () => {
  const MOVED = "manuscript/Part 2/03 One.md";
  const moved: ProjectSnapshot = {
    ...snapshot,
    files: snapshot.files.map((f) => (f.path === CHAPTER ? { ...f, path: MOVED } : f)),
  };
  const change: Change = { folders: [], moves: [{ from: CHAPTER, to: MOVED }], writes: [] };
  const plan = (changes: Change[]): Plan => ({ changes, renamed: new Map([[CHAPTER, MOVED]]), created: null });

  it("saves chapter details in project.json, like an edit", async () => {
    act(() => api.updateChapterDetails(CHAPTER, { status: "Draft", synopsis: "Elena waits." }));
    expect(api.project?.chapters[CHAPTER]).toMatchObject({ status: "Draft", synopsis: "Elena waits." });
    expect(api.save.status).toBe("pending");
    await settle(AUTOSAVE_DELAY_MS);
    expect(writeFile).toHaveBeenCalledTimes(1);
    const [, path, text] = writeFile.mock.calls[0];
    expect(path).toBe("project.json");
    expect(JSON.parse(text)).toEqual({ chapters: { [CHAPTER]: { status: "Draft", synopsis: "Elena waits." } } });
  });

  it("saves first, makes each step, and keeps the open chapter through a rename", async () => {
    const loads = api.loads;
    act(() => api.updateChapter(CHAPTER, "Typed."));
    applyChanges.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(moved);
    await act(() => api.changeBinder(() => plan([{ folders: [], moves: [], writes: [] }, change])));
    expect(writeFile).toHaveBeenCalledWith("/projects/Test", CHAPTER, "Typed.\n");
    expect(writeFile.mock.invocationCallOrder[0]).toBeLessThan(applyChanges.mock.invocationCallOrder[0]);
    expect(applyChanges).toHaveBeenCalledTimes(2);
    expect(applyChanges).toHaveBeenLastCalledWith("/projects/Test", change);
    expect(api.openChapterId).toBe(MOVED);
    expect(api.project?.chapters[MOVED]).toBeDefined();
    expect(api.loads).toBe(loads + 1);
    expect(api.switching).toBe(false);
  });

  it("plans on the saved project and does nothing for an empty plan", async () => {
    act(() => api.updateChapter(CHAPTER, "Typed."));
    let seen = "";
    await act(() =>
      api.changeBinder((project) => {
        seen = project.chapters[CHAPTER].text;
        return null;
      }),
    );
    expect(seen).toBe("Typed.\n");
    expect(applyChanges).not.toHaveBeenCalled();
  });

  it("shows the steps that were made when a later one fails", async () => {
    applyChanges.mockResolvedValueOnce(moved).mockRejectedValueOnce(new Error("Cannot change the binder: disk full."));
    let error: unknown = null;
    await act(async () => {
      await api.changeBinder(() => plan([change, change])).catch((reason: unknown) => {
        error = reason;
      });
    });
    expect(String(error)).toContain("disk full");
    expect(api.project?.chapters[MOVED]).toBeDefined();
    expect(api.switching).toBe(false);
  });

  it("keeps the open chapter where it is when a later step fails", async () => {
    applyChanges.mockResolvedValueOnce(snapshot).mockRejectedValueOnce(new Error("Cannot change the binder: disk full."));
    await act(async () => {
      await api.changeBinder(() => plan([{ folders: [], moves: [], writes: [] }, change])).catch(() => undefined);
    });
    expect(api.openChapterId).toBe(CHAPTER);
  });

  it("does not change the binder over changes that could not be saved", async () => {
    writeFile.mockRejectedValue(new Error("Disk full"));
    act(() => api.updateChapter(CHAPTER, "Changed."));
    let error: unknown = null;
    await act(async () => {
      await api.changeBinder(() => plan([change])).catch((reason: unknown) => {
        error = reason;
      });
    });
    expect(String(error)).toContain("could not be saved");
    expect(applyChanges).not.toHaveBeenCalled();
  });
});

describe("projects", () => {
  const other: ProjectSnapshot = { ...snapshot, root: "/projects/Other", folderName: "Other" };

  it("creates a project in the app's folder and opens it", async () => {
    createProject.mockResolvedValue(other);
    act(() => api.updateChapter(CHAPTER, "Typed."));
    await act(() => api.createProject("Night Ferry", "fr-FR"));
    expect(writeFile).toHaveBeenCalledWith("/projects/Test", CHAPTER, "Typed.\n");
    const [created] = createProject.mock.calls[0];
    expect(created.name).toBe("Night Ferry");
    expect(JSON.parse(created.files[0].text)).toMatchObject({ title: "Night Ferry", language: "fr-FR" });
    expect(api.project?.root).toBe("/projects/Other");
    expect(api.switching).toBe(false);
  });

  it("opens a project from the list and remembers it among the recent ones", async () => {
    const original = fake.kind;
    fake.kind = "app";
    try {
      openProject.mockResolvedValue(other);
      await act(() => api.openProjectAt("/projects/Other"));
      expect(openProject).toHaveBeenCalledWith("/projects/Other");
      expect(api.project?.root).toBe("/projects/Other");
      listProjects.mockResolvedValue([{ path: "/projects/Other", title: "Other", inAppFolder: false }]);
      await expect(api.listProjects()).resolves.toHaveLength(1);
      expect(listProjects).toHaveBeenCalledWith(["/projects/Other"]);
    } finally {
      fake.kind = original;
    }
  });

  it("stays on the open project when another can't be opened", async () => {
    openProject.mockRejectedValue(new Error("Cannot open /gone: No such file or directory"));
    let error: unknown = null;
    await act(async () => {
      await api.openProjectAt("/gone").catch((reason: unknown) => {
        error = reason;
      });
    });
    expect(String(error)).toContain("No such file");
    expect(api.project?.root).toBe("/projects/Test");
    expect(api.switching).toBe(false);
  });
});

describe("reopening the last project", () => {
  it("falls back to the sample, says why, and keeps the remembered project", async () => {
    act(() => root.unmount());
    localStorage.setItem("writingTool.lastProject", "/media/usb/Novel");
    const original = { kind: fake.kind, openProject: fake.openProject };
    fake.kind = "app";
    fake.openProject = async () => {
      throw new Error("Cannot open /media/usb/Novel: No such file or directory");
    };
    try {
      root = createRoot(container);
      await act(async () => root.render(createElement(Probe)));
      await settle();
      expect(api.project?.root).toBe(snapshot.root);
      expect(api.project?.problems[0]).toContain("No such file or directory");
      expect(localStorage.getItem("writingTool.lastProject")).toBe("/media/usb/Novel");
    } finally {
      Object.assign(fake, original);
    }
  });
});

describe("sheets", () => {
  const ELENA = "sheets/characters/Elena.md";
  const sheet = (id: string) => api.project?.sheets.find((s) => s.id === id);

  it("saves a sheet's changes like an edit, and rebuilds the matcher only for names", async () => {
    const matcher = api.matcher;
    act(() => api.updateSheet(ELENA, { fields: [["role", "Lead"]], body: "Notes." }));
    expect(sheet(ELENA)?.fields).toEqual([["role", "Lead"]]);
    expect(api.matcher).toBe(matcher);
    await settle(AUTOSAVE_DELAY_MS);
    expect(writeFile).toHaveBeenCalledWith(snapshot.root, ELENA, "---\nname: Elena\nrole: Lead\n---\nNotes.\n");

    act(() => api.updateSheet(ELENA, { aliases: [{ text: "Lena", ignoreCase: false }] }));
    expect(api.matcher).not.toBe(matcher);
    expect(api.matcher.find("Lena waits.")).toHaveLength(1);
  });

  it("refuses an empty name, changing nothing", () => {
    expect(() => api.updateSheet(ELENA, { name: " " })).toThrow("A sheet needs a name.");
    expect(sheet(ELENA)?.name).toBe("Elena");
    expect(api.save.status).toBe("saved");
  });

  it("creates a sheet as a new file in its type's folder, without reloading the project", async () => {
    const loads = api.loads;
    let id = "";
    await act(async () => {
      id = await api.createSheet("places", "Old Mill");
    });
    expect(id).toBe("sheets/places/Old Mill.md");
    expect(applyChanges).toHaveBeenCalledWith(snapshot.root, {
      folders: [],
      sheetFolders: ["sheets", "sheets/places"],
      moves: [],
      writes: [{ path: id, text: "---\nname: Old Mill\n---\n", mustBeNew: true }],
    });
    expect(sheet(id)?.name).toBe("Old Mill");
    expect(api.loads).toBe(loads);
    expect(api.matcher.find("By the Old Mill.")).toHaveLength(1);
  });

  it("keeps edits typed while a sheet is created", async () => {
    let finish: (s: ProjectSnapshot) => void = () => undefined;
    applyChanges.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    let created: Promise<string> = Promise.resolve("");
    act(() => {
      created = api.createSheet("characters", "Tomas");
    });
    act(() => api.updateChapter(CHAPTER, "# One\n\nTomas waits.\n"));
    await act(async () => {
      finish(snapshot);
      await created;
    });
    expect(api.project?.chapters[CHAPTER].text).toBe("# One\n\nTomas waits.\n");
    expect(sheet("sheets/characters/Tomas.md")?.name).toBe("Tomas");
  });

  it("creates a sheet inside another, and keeps it there when that one is renamed", async () => {
    const ASTER = "sheets/places/Aster.md";
    const VARN = "sheets/places/Varn.md";
    await act(async () => {
      await api.createSheet("places", "Aster");
      await api.createSheet("places", "Varn", ASTER);
    });
    expect(applyChanges).toHaveBeenLastCalledWith(
      snapshot.root,
      expect.objectContaining({ writes: [{ path: VARN, text: "---\nname: Varn\nin: Aster\n---\n", mustBeNew: true }] }),
    );
    expect(sheet(VARN)?.parent).toBe("Aster");

    act(() => api.updateSheet(ASTER, { name: "Kingdom of Aster" }));
    expect(sheet(VARN)?.parent).toBe("Kingdom of Aster");
    await settle(AUTOSAVE_DELAY_MS);
    expect(writeFile).toHaveBeenCalledWith(snapshot.root, ASTER, "---\nname: Kingdom of Aster\n---\n");
    expect(writeFile).toHaveBeenCalledWith(snapshot.root, VARN, "---\nname: Varn\nin: Kingdom of Aster\n---\n");
  });

  it("creates a group, and moves sheets into it and back out", async () => {
    const ARMY = "sheets/characters/Army.md";
    await act(async () => {
      await api.createSheet("characters", "Army", undefined, true);
    });
    expect(applyChanges).toHaveBeenLastCalledWith(
      snapshot.root,
      expect.objectContaining({ writes: [{ path: ARMY, text: "---\nname: Army\ngroup: true\n---\n", mustBeNew: true }] }),
    );
    expect(sheet(ARMY)?.group).toBe(true);

    act(() => api.moveSheet(ELENA, ARMY));
    expect(sheet(ELENA)?.parent).toBe("Army");
    act(() => api.moveSheet(ELENA, null));
    expect(sheet(ELENA)?.parent).toBe("");
    expect(() => api.moveSheet(ARMY, ARMY)).toThrow("can’t be part of itself");
  });

  it("refuses to create a sheet inside one that is gone or of another type", async () => {
    await act(async () => {
      await expect(api.createSheet("places", "Varn", "sheets/places/Gone.md")).rejects.toThrow("no longer in the project");
      await expect(api.createSheet("places", "Varn", ELENA)).rejects.toThrow("no longer in the project");
    });
    expect(applyChanges).not.toHaveBeenCalled();
  });

  it("passes on the core's refusal and adds nothing", async () => {
    applyChanges.mockRejectedValue(new Error("sheets/characters/Elena.md already exists"));
    await act(async () => {
      await expect(api.createSheet("characters", "Elena 2")).rejects.toThrow("already exists");
    });
    expect(api.project?.sheets).toHaveLength(1);
  });
});

describe("the project's dictionary", () => {
  it("adds a word as dictionary.txt's last line, saved like an edit, once", async () => {
    act(() => api.addToDictionary("Lowmere"));
    act(() => api.addToDictionary("Lowmere"));
    expect(api.project?.dictionary).toEqual(["Lowmere"]);
    await settle(AUTOSAVE_DELAY_MS);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledWith(snapshot.root, "dictionary.txt", "Lowmere\n");
  });

  it("refuses to add a word to a dictionary.txt that couldn't be read, and says why", async () => {
    const problem = "dictionary.txt is not UTF-8 text, so its words aren't used.";
    openProject.mockResolvedValueOnce({ ...snapshot, dictionaryProblem: problem });
    await act(async () => {
      await api.openProjectAt("/elsewhere");
    });
    expect(api.project?.problems).toContain(problem);
    expect(() => api.addToDictionary("Lowmere")).toThrow(problem);
    await settle(AUTOSAVE_DELAY_MS);
    expect(writeFile).not.toHaveBeenCalled();
  });
});
