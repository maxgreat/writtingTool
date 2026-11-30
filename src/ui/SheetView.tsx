import type { ReactNode } from "react";
import type { IgnoredName } from "../core/names";
import { holdsNames, type Sheet, type SheetType } from "../core/project";
import type { SheetTree } from "../core/sheetTree";
import { AppearsIn, type AppearancesSource } from "./AppearsIn";
import { Notes } from "./Notes";
import { IgnoredMentions, TextOccurrence, type IgnoreSource } from "./IgnoreHere";
import { occurrenceKey } from "./occurrence";
import { fieldLabel, looksNumeric, lostParent } from "./sheets";

/** What a sheet's Part of, and its list of the sheets inside it, need from the workspace. */
export interface NestingSource {
  /** The project's sheets, and which is in which (sheetTree, kept with them). */
  sheets: Sheet[];
  tree: SheetTree;
  /** The project's types: the list's heading names the sheets by their type ("Places in Aster"). */
  types: SheetType[];
  onOpenSheet(id: string): void;
}

export interface SheetViewProps {
  sheet: Sheet;
  actions?: ReactNode;
  headingId?: string;
  /** Where the chapters it appears in come from; without it, the sheet has no Appears in list. */
  appearances?: AppearancesSource;
  /**
   * The name in the text the sheet was opened from, if it was: shown under
   * the name with Ignore here. Only for that opening; a sheet opened from a
   * list has none.
   */
  occurrence?: IgnoredName;
  /** For Ignore here and the sheet's ignored mentions; without it, neither shows. */
  ignoring?: IgnoreSource;
  /**
   * For the sheet it is part of, which opens, and the sheets inside it.
   * Without it, Part of shows the name its file gives, and those inside don't show.
   */
  nesting?: NestingSource;
}

/**
 * A sheet, read-only: name, aliases, the sheet it is part of, the name in
 * the text it was opened from, typed fields, the sheets inside it, the
 * chapters it appears in, the mentions left unhighlighted, and notes. A
 * sheet whose header can't be read says why it can't be edited in the app.
 */
export function SheetView({ sheet, actions, headingId, appearances, occurrence, ignoring, nesting }: SheetViewProps) {
  const named = holdsNames(sheet.kind);
  const parent = nesting?.tree.parent.get(sheet.id);
  // Its `in` names no sheet it can find: the name shows as the file gives it, with why.
  const lost = nesting ? lostParent(sheet, nesting.tree) : null;
  const inside = nesting?.tree.children.get(sheet.id) ?? [];
  const typeLabel = nesting?.types.find((t) => t.folder === sheet.kind)?.label ?? sheet.kind;
  const insideLabel = `${typeLabel} in ${sheet.name}`;
  return (
    <article className="sheet" aria-labelledby={headingId}>
      <header className="sheet-header">
        <h2 id={headingId} className="sheet-name">
          {sheet.name}
        </h2>
        {actions}
      </header>

      {!sheet.editable && (
        <p className="sheet-locked muted">
          The header of <span className="path">{sheet.id}</span> can’t be read, so this sheet can’t be edited here. Fix
          the header in the file.
        </p>
      )}

      {sheet.aliases.length > 0 && (
        <p className="sheet-aliases">
          <span className="muted">Also called </span>
          {sheet.aliases.map((alias) => alias.text).join(", ")}
        </p>
      )}

      {sheet.parent !== "" && (
        <p className="sheet-parent">
          <span className="muted">Part of </span>
          {parent && nesting ? (
            <button type="button" className="sheet-link" onClick={() => nesting.onOpenSheet(parent.id)}>
              {parent.name}
            </button>
          ) : (
            sheet.parent
          )}
          {lost !== null && <span className="muted"> ({lost})</span>}
        </p>
      )}

      {occurrence && ignoring && named && (
        <TextOccurrence key={occurrenceKey(occurrence)} occurrence={occurrence} kind={sheet.kind} source={ignoring} />
      )}

      {sheet.fields.length > 0 && (
        <dl className="fields">
          {sheet.fields.map(([key, value]) => (
            <div key={key} className="field">
              <dt>{fieldLabel(key)}</dt>
              <dd className={looksNumeric(value) ? "num" : undefined}>{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {nesting && inside.length > 0 && (
        <section className="sheet-inside" aria-label={insideLabel}>
          <h3 className="section-label">{insideLabel}</h3>
          <ul>
            {inside.map((child) => (
              <li key={child.id}>
                <button type="button" className="list-row" onClick={() => nesting.onOpenSheet(child.id)}>
                  <span className="list-row-title">{child.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {appearances && <AppearsIn sheet={sheet} source={appearances} />}

      {ignoring && named && <IgnoredMentions sheet={sheet} source={ignoring} opened={occurrence} />}

      <section className="sheet-notes" aria-label="Notes">
        <h3 className="section-label">Notes</h3>
        {sheet.body.trim() === "" ? <p className="empty-note">No notes yet.</p> : <Notes markdown={sheet.body} />}
      </section>
    </article>
  );
}
