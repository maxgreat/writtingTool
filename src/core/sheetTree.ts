import type { Sheet } from "./project";
import type { SheetEdit } from "./sheetFile";

/**
 * Sheets inside other sheets of their type: a city in a country, a soldier
 * in an army. A sheet's `in` field holds the name of the sheet it is part
 * of, as the writer would type it, so files never move and the link reads
 * well in the file. A sheet whose `in` names no sheet of its type (one in
 * the Trash, a typo) stands at the top of its type, and goes back in once
 * that sheet is there again.
 */

/**
 * Why a sheet's `in` finds no sheet: no other sheet of its type has that
 * name (or other name), more than one has it, or the link goes round in a
 * circle (A in B, B in A).
 */
export type LostLink = "missing" | "ambiguous" | "circle";

export interface SheetTree {
  /** The sheet each grouped sheet is in, by id. */
  parent: Map<string, Sheet>;
  /** The sheets in each sheet that has some, in the project's order, by id. */
  children: Map<string, Sheet[]>;
  /** Why each sheet with an `in` that finds no sheet stands at the top, by id. */
  lost: Map<string, LostLink>;
}

export interface NestedSheet {
  sheet: Sheet;
  /** 0 for a sheet at the top of its type, 1 for one in it, and so on. */
  depth: number;
}

const same = (a: string, b: string) => a.normalize("NFC") === b.normalize("NFC");

/**
 * The sheet `in` names among `candidates`: the one called that, else the one
 * that has it as another name. When none does, or more than one does (the
 * link can't say which), why.
 */
function named(candidates: Sheet[], name: string): Sheet | "missing" | "ambiguous" {
  const byName = candidates.filter((s) => same(s.name, name));
  if (byName.length > 0) return byName.length === 1 ? byName[0] : "ambiguous";
  const byAlias = candidates.filter((s) => s.aliases.some((a) => same(a.text, name)));
  if (byAlias.length === 0) return "missing";
  return byAlias.length === 1 ? byAlias[0] : "ambiguous";
}

/**
 * Which sheet each sheet is in. A link that would go round in a circle (A in
 * B, B in A, as a file edited by hand can say) is dropped for every sheet on
 * the circle, so each of them stands at the top of its type.
 */
export function sheetTree(sheets: Sheet[]): SheetTree {
  const byKind = new Map<string, Sheet[]>();
  for (const sheet of sheets) {
    const list = byKind.get(sheet.kind);
    if (list) list.push(sheet);
    else byKind.set(sheet.kind, [sheet]);
  }

  const parent = new Map<string, Sheet>();
  const lost = new Map<string, LostLink>();
  for (const sheet of sheets) {
    if (sheet.parent === "") continue;
    const others = (byKind.get(sheet.kind) ?? []).filter((s) => s.id !== sheet.id);
    const found = named(others, sheet.parent);
    if (typeof found !== "string") parent.set(sheet.id, found);
    // A sheet whose `in` names only itself is a circle of one.
    else if (found === "missing" && named([sheet], sheet.parent) === sheet) lost.set(sheet.id, "circle");
    else lost.set(sheet.id, found);
  }

  const circle = new Set<string>();
  for (const sheet of sheets) {
    const seen = new Set<string>([sheet.id]);
    for (let up = parent.get(sheet.id); up; up = parent.get(up.id)) {
      if (up.id === sheet.id) {
        circle.add(sheet.id);
        break;
      }
      // A circle further up, which this sheet is not on: its own walk finds it.
      if (seen.has(up.id)) break;
      seen.add(up.id);
    }
  }
  for (const id of circle) {
    parent.delete(id);
    lost.set(id, "circle");
  }

  const children = new Map<string, Sheet[]>();
  for (const sheet of sheets) {
    const up = parent.get(sheet.id);
    if (!up) continue;
    const list = children.get(up.id);
    if (list) list.push(sheet);
    else children.set(up.id, [sheet]);
  }
  return { parent, children, lost };
}

/**
 * A type's sheets in the order a list shows them: each sheet at the top of
 * the type, followed by the sheets in it (and theirs), in project order.
 */
export function nestedSheets(sheets: Sheet[], kind: string, tree: SheetTree): NestedSheet[] {
  const rows: NestedSheet[] = [];
  const visit = (sheet: Sheet, depth: number) => {
    rows.push({ sheet, depth });
    for (const child of tree.children.get(sheet.id) ?? []) visit(child, depth + 1);
  };
  for (const sheet of sheets) {
    if (sheet.kind === kind && !tree.parent.has(sheet.id)) visit(sheet, 0);
  }
  return rows;
}

/** Every sheet inside `id`, at any depth. */
export function sheetsInside(id: string, tree: SheetTree): Set<string> {
  const inside = new Set<string>();
  const visit = (at: string) => {
    for (const child of tree.children.get(at) ?? []) {
      if (inside.has(child.id)) continue;
      inside.add(child.id);
      visit(child.id);
    }
  };
  visit(id);
  return inside;
}

/** The sheets `sheet` may be put in: those of its type, except itself and the sheets inside it. */
export function possibleParents(sheets: Sheet[], sheet: Sheet, tree: SheetTree): Sheet[] {
  const inside = sheetsInside(sheet.id, tree);
  return sheets.filter((s) => s.kind === sheet.kind && s.id !== sheet.id && !inside.has(s.id));
}

/**
 * The edit that puts sheet `id` in sheet `parentId`, or at the top of its
 * type (null). Throws, with a message for the writer, when it can't be
 * there: another type, itself or a sheet inside it, or a name that another
 * sheet of the type also has, so the link could not say which.
 */
export function parentEdit(sheets: Sheet[], id: string, parentId: string | null): SheetEdit {
  const sheet = sheets.find((s) => s.id === id);
  if (!sheet) throw new Error("That sheet is no longer in the project.");
  if (parentId === null) return { parent: "" };
  const parent = sheets.find((s) => s.id === parentId);
  if (!parent) throw new Error("That sheet is no longer in the project.");
  if (parent.kind !== sheet.kind) throw new Error(`${sheet.name} can only be part of a sheet of its own type.`);
  if (parent.id === sheet.id) throw new Error(`${sheet.name} can’t be part of itself.`);
  if (sheetsInside(sheet.id, sheetTree(sheets)).has(parent.id)) {
    throw new Error(`${parent.name} is already part of ${sheet.name}.`);
  }
  if (!canHoldSheets(sheets, parent)) {
    throw new Error(`More than one sheet is called ${parent.name}. Give them different names first.`);
  }
  return { parent: parent.name };
}

/**
 * Whether dropping sheet `id` on `into` (another sheet, or null for the top
 * of its type) moves it: `into` is of its type, is neither the sheet nor one
 * inside it, can hold sheets, and is not where the sheet already is.
 */
export function canMoveSheet(sheets: Sheet[], tree: SheetTree, id: string, into: string | null): boolean {
  const sheet = sheets.find((s) => s.id === id);
  if (!sheet) return false;
  if (into === (tree.parent.get(id)?.id ?? null)) return false;
  if (into === null) return true;
  const target = sheets.find((s) => s.id === into);
  if (!target || target.kind !== sheet.kind || target.id === id) return false;
  if (sheetsInside(id, tree).has(target.id)) return false;
  return canHoldSheets(sheets, target);
}

/** Whether a link to `parent` by its name finds it: no other sheet of its type is called that. */
export function canHoldSheets(sheets: Sheet[], parent: Sheet): boolean {
  const found = named(
    sheets.filter((s) => s.kind === parent.kind),
    parent.name,
  );
  return typeof found !== "string" && found.id === parent.id;
}

/**
 * After a sheet is renamed or loses another name: the sheets that were in it
 * and would no longer be, each with the edit that keeps it there. `before`
 * and `after` are the project's sheets around the change.
 */
export function keepChildren(before: Sheet[], after: Sheet[], id: string): { id: string; edit: SheetEdit }[] {
  const children = sheetTree(before).children.get(id) ?? [];
  if (children.length === 0) return [];
  const parent = after.find((s) => s.id === id);
  if (!parent) return [];
  const now = sheetTree(after);
  return children
    .filter((child) => now.parent.get(child.id)?.id !== id)
    .map((child) => ({ id: child.id, edit: { parent: parent.name } }));
}
