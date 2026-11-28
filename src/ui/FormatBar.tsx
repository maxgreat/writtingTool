import {
  AArrowDown,
  AArrowUp,
  Bold,
  Italic,
  Minimize,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { useCallback, useEffect, useState, type MouseEvent, type RefObject } from "react";
import type { BlockStyle, FormatState } from "../core/editor/types";
import {
  FONT_SIZE,
  LINE_SPACINGS,
  MARGIN,
  MARGIN_PRESETS,
  type EditorMode,
  type ViewSettings,
  type WritingFont,
} from "../core/settings";
import { shortcut } from "./dom";
import { PLAIN_ONLY_NOTE_ID } from "./EditorPane";
import { MainMenu, type MainMenuCommands } from "./MainMenu";
import { MenuButton, MenuItem } from "./Popover";

const BLOCK_LABELS: Record<BlockStyle, string> = { body: "Body text", heading: "Heading", quote: "Quote" };
const FONTS: { value: WritingFont; label: string }[] = [
  { value: "serif", label: "Serif" },
  { value: "sans", label: "Sans" },
  { value: "mono", label: "Mono" },
];
const MODES: { value: EditorMode; label: string }[] = [
  { value: "formatted", label: "Formatted" },
  { value: "plain", label: "Plain" },
];

export type BarMenu = "main" | "style" | "size" | "line" | "margins";

/**
 * The bar's open menu, if any. Whatever shows the bar keeps it, so that on
 * phones, where the bar is in two parts, one menu is open at a time across
 * both.
 */
export interface BarMenus {
  open: BarMenu | null;
  /** Opens a menu, which closes any other, or closes it if it is the one open. */
  toggle(menu: BarMenu, open: boolean): void;
  /** Closes whichever menu is open. */
  close(): void;
}

/** The bar's open menu, reported to `onMenuOpenChange` as whether any is open. */
export function useBarMenus(onMenuOpenChange?: (open: boolean) => void): BarMenus {
  const [open, setOpen] = useState<BarMenu | null>(null);
  const toggle = useCallback((menu: BarMenu, opening: boolean) => {
    setOpen((current) => (opening ? menu : current === menu ? null : current));
  }, []);
  const close = useCallback(() => setOpen(null), []);

  useEffect(() => {
    onMenuOpenChange?.(open !== null);
  }, [open, onMenuOpenChange]);

  return { open, toggle, close };
}

/**
 * Which part of the bar to show. "whole": one row, the main menu and the
 * binder's button at the left, the formatting controls in the middle, the
 * inspector's button at the right. Phones split it: "top" holds the main menu
 * and the panel buttons, "bottom" the formatting controls.
 */
export type BarPart = "whole" | "top" | "bottom";

export interface FormatBarProps {
  /** One row, unless given a part: see BarPart. */
  part?: BarPart;
  /** The open menu, shared by the parts of the bar. */
  menus: BarMenus;
  settings: ViewSettings;
  update(patch: Partial<ViewSettings>): void;
  format: FormatState;
  /** False when no chapter is open: the text commands have nothing to act on. */
  hasChapter: boolean;
  onBold(): void;
  onItalic(): void;
  onBlockStyle(style: BlockStyle): void;
  onSceneBreak(): void;
  /** The mode the open chapter is shown in, which can differ from the mode setting. */
  mode: EditorMode;
  /** The open chapter uses Markdown Formatted can't keep: only Plain can be chosen. */
  formattedUnavailable: boolean;
  onModeChange(mode: EditorMode): void;
  binderOpen: boolean;
  inspectorOpen: boolean;
  onToggleBinder(): void;
  onToggleInspector(): void;
  /** In focus mode the panel buttons give way to a way out. */
  focusMode: boolean;
  onLeaveFocus(): void;
  /** The main menu's commands, at the far left of the bar. */
  mainMenu: MainMenuCommands;
  /** The main menu's button, which the Projects view hangs from when opened from the menu or its shortcut. */
  mainMenuRef: RefObject<HTMLButtonElement | null>;
  /** Puts the caret back in the text after a menu choice. */
  onRefocus(): void;
}

/** Keeps the caret in the text when a button is pressed with the mouse. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

export function formatLineSpacing(value: number): string {
  return value.toFixed(1);
}

/**
 * The slim bar of controls: style, bold, italic, text size, line spacing,
 * margins and the mode switch, with the main menu and the binder's button at
 * its left end and the inspector's button at its right. Phones show it in two
 * parts, the formatting at the bottom (see BarPart).
 */
export function FormatBar({ part = "whole", ...props }: FormatBarProps) {
  if (part === "top") {
    // No formatting here, so not the Formatting group: the header around it is the bar's landmark.
    return (
      <div className="format-bar format-bar--top">
        <BarStart {...props} />
        <BarEnd {...props} />
      </div>
    );
  }
  if (part === "bottom") {
    return (
      <div className="format-bar format-bar--bottom" role="group" aria-label="Formatting">
        <FormatControls {...props} />
      </div>
    );
  }
  return (
    <div className="format-bar" role="group" aria-label="Formatting">
      <BarStart {...props} />
      <FormatControls {...props} />
      <BarEnd {...props} />
    </div>
  );
}

type PartProps = Omit<FormatBarProps, "part">;

/** The bar's left end: the main menu, then the binder's button, which focus mode leaves out. */
function BarStart({ menus, focusMode, mainMenu, mainMenuRef, binderOpen, onToggleBinder }: PartProps) {
  const binderLabel = `${binderOpen ? "Hide" : "Show"} binder (${shortcut("mod", "alt", "B")})`;
  return (
    <div className="format-bar-end">
      <MainMenu
        commands={mainMenu}
        focusMode={focusMode}
        open={menus.open === "main"}
        onOpenChange={(open) => menus.toggle("main", open)}
        triggerRef={mainMenuRef}
      />
      {!focusMode && (
        <button
          type="button"
          className="btn btn--icon"
          aria-label={binderLabel}
          title={binderLabel}
          aria-expanded={binderOpen}
          aria-controls="binder"
          onClick={onToggleBinder}
        >
          {binderOpen ? <PanelLeftClose aria-hidden /> : <PanelLeftOpen aria-hidden />}
        </button>
      )}
    </div>
  );
}

/** The bar's right end: the inspector's button, or in focus mode the way out. */
function BarEnd({ focusMode, onLeaveFocus, inspectorOpen, onToggleInspector }: PartProps) {
  const inspectorLabel = `${inspectorOpen ? "Hide" : "Show"} inspector (${shortcut("mod", "alt", "I")})`;
  return (
    <div className="format-bar-end format-bar-end--right">
      {focusMode ? (
        <button
          type="button"
          className="btn btn--icon"
          aria-label="Leave focus mode (Esc)"
          title="Leave focus mode (Esc)"
          onClick={onLeaveFocus}
        >
          <Minimize aria-hidden />
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--icon"
          aria-label={inspectorLabel}
          title={inspectorLabel}
          aria-expanded={inspectorOpen}
          aria-controls="inspector"
          onClick={onToggleInspector}
        >
          {inspectorOpen ? <PanelRightClose aria-hidden /> : <PanelRightOpen aria-hidden />}
        </button>
      )}
    </div>
  );
}

/** The formatting controls: centred, and scrolling sideways when there isn't room for all of them. */
function FormatControls(props: PartProps) {
  const { settings, update, format, hasChapter, menus } = props;
  const toggle = (menu: BarMenu) => (open: boolean) => menus.toggle(menu, open);
  const preset = Object.entries(MARGIN_PRESETS).find(
    ([, value]) => settings.marginLeft === value && settings.marginRight === value,
  )?.[0];

  return (
    <div className="format-bar-scroll">
      <div className="format-bar-controls">
        <div className="format-group">
          <MenuButton
            open={menus.open === "style"}
            onOpenChange={toggle("style")}
            menuLabel="Paragraph style"
            ariaLabel={`Paragraph style: ${BLOCK_LABELS[format.block]}`}
            title="Paragraph style"
            disabled={!hasChapter}
            menu={
              <>
                {(Object.keys(BLOCK_LABELS) as BlockStyle[]).map((style) => (
                  <MenuItem
                    key={style}
                    checked={format.block === style}
                    onSelect={() => {
                      menus.close();
                      props.onBlockStyle(style);
                    }}
                  >
                    {BLOCK_LABELS[style]}
                  </MenuItem>
                ))}
                <div className="popover-gap" role="none" />
                <MenuItem
                  onSelect={() => {
                    menus.close();
                    props.onSceneBreak();
                  }}
                  hint="***"
                >
                  Scene break
                </MenuItem>
              </>
            }
          >
            {/* Every label in one grid cell, so the button is as wide as the longest. */}
            <span className="stacked-label">
              {(Object.keys(BLOCK_LABELS) as BlockStyle[]).map((style) => (
                <span key={style} aria-hidden={style !== format.block} data-active={style === format.block}>
                  {BLOCK_LABELS[style]}
                </span>
              ))}
            </span>
          </MenuButton>
        </div>

        <div className="format-group">
          <button
            type="button"
            className="btn btn--icon"
            aria-label="Bold"
            title={`Bold (${shortcut("mod", "B")})`}
            aria-pressed={hasChapter && format.bold}
            disabled={!hasChapter}
            onMouseDown={keepFocus}
            onClick={props.onBold}
          >
            <Bold aria-hidden />
          </button>
          <button
            type="button"
            className="btn btn--icon"
            aria-label="Italic"
            title={`Italic (${shortcut("mod", "I")})`}
            aria-pressed={hasChapter && format.italic}
            disabled={!hasChapter}
            onMouseDown={keepFocus}
            onClick={props.onItalic}
          >
            <Italic aria-hidden />
          </button>
        </div>

        <div className="format-group format-group--tight">
          <button
            type="button"
            className="btn btn--icon"
            aria-label="Smaller text"
            title={`Smaller text (${shortcut("mod", "−")})`}
            disabled={settings.fontSize <= FONT_SIZE.min}
            onMouseDown={keepFocus}
            onClick={() => update({ fontSize: settings.fontSize - 1 })}
          >
            <AArrowDown aria-hidden />
          </button>
          <MenuButton
            open={menus.open === "size"}
            onOpenChange={toggle("size")}
            menuLabel="Writing font"
            ariaLabel={`Text size ${settings.fontSize} points, ${settings.font} font`}
            title="Text size and writing font"
            className="size-trigger"
            menu={
              <>
                <div className="popover-title" role="none">
                  Writing font
                </div>
                {FONTS.map((font) => (
                  <MenuItem
                    key={font.value}
                    checked={settings.font === font.value}
                    className={`font-sample font-sample--${font.value}`}
                    onSelect={() => {
                      menus.close();
                      update({ font: font.value });
                      props.onRefocus();
                    }}
                  >
                    {font.label}
                  </MenuItem>
                ))}
              </>
            }
          >
            <span className="num">{settings.fontSize}</span>
          </MenuButton>
          <button
            type="button"
            className="btn btn--icon"
            aria-label="Larger text"
            title={`Larger text (${shortcut("mod", "+")})`}
            disabled={settings.fontSize >= FONT_SIZE.max}
            onMouseDown={keepFocus}
            onClick={() => update({ fontSize: settings.fontSize + 1 })}
          >
            <AArrowUp aria-hidden />
          </button>
        </div>

        <div className="format-group">
          <MenuButton
            open={menus.open === "line"}
            onOpenChange={toggle("line")}
            menuLabel="Line spacing"
            ariaLabel={`Line spacing ${formatLineSpacing(settings.lineSpacing)}`}
            title="Line spacing"
            menu={LINE_SPACINGS.map((value) => (
              <MenuItem
                key={value}
                checked={settings.lineSpacing === value}
                onSelect={() => {
                  menus.close();
                  update({ lineSpacing: value });
                  props.onRefocus();
                }}
              >
                <span className="num">{formatLineSpacing(value)}</span>
              </MenuItem>
            ))}
          >
            Line <span className="num muted">{formatLineSpacing(settings.lineSpacing)}</span>
          </MenuButton>

          <MenuButton
            open={menus.open === "margins"}
            onOpenChange={toggle("margins")}
            role="dialog"
            menuLabel="Margins"
            title="Left and right margins"
            popoverClassName="margins-popover"
            menu={
              <div className="margins">
                <MarginSlider
                  label="Left"
                  value={settings.marginLeft}
                  onChange={(marginLeft) => update({ marginLeft })}
                />
                <MarginSlider
                  label="Right"
                  value={settings.marginRight}
                  onChange={(marginRight) => update({ marginRight })}
                />
                <div className="segmented segmented--full" role="group" aria-label="Margin presets">
                  {Object.entries(MARGIN_PRESETS).map(([name, value]) => (
                    <button
                      key={name}
                      type="button"
                      className="segmented-option"
                      aria-pressed={preset === name}
                      onClick={() => update({ marginLeft: value, marginRight: value })}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            }
          >
            Margins
          </MenuButton>
        </div>

        <div className="segmented" role="radiogroup" aria-label="Editing mode">
          {MODES.map((mode) => {
            const unavailable = mode.value === "formatted" && props.formattedUnavailable;
            return (
              <button
                key={mode.value}
                type="button"
                role="radio"
                className="segmented-option"
                aria-checked={props.mode === mode.value}
                disabled={unavailable}
                title={unavailable ? "Formatted isn’t available for this chapter" : undefined}
                aria-describedby={unavailable ? PLAIN_ONLY_NOTE_ID : undefined}
                onClick={() => props.onModeChange(mode.value)}
              >
                {mode.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function MarginSlider({ label, value, onChange }: { label: string; value: number; onChange(value: number): void }) {
  return (
    <label className="margin-slider">
      <span className="margin-slider-label">
        {label}
        <span className="num muted">{value}%</span>
      </span>
      <input
        type="range"
        min={MARGIN.min}
        max={MARGIN.max}
        step={1}
        value={value}
        aria-valuetext={`${value}% of the editor width`}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}
