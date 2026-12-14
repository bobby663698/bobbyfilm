/**
 * The canvas's menus, all drawn alike and as every popup menu in Editor is (globals.css .bf-menu): the add menu, the
 * libraries, the zoom, the text's styles and alignment, a note's colors. A line's icon goes in an `.bf-menu-icon` box,
 * what is on its right in `.bf-menu-hint`.
 */
export const MENU = 'cv-pop bf-menu';
export const MENU_ROW = 'bf-menu-item';
export const MENU_TITLE = 'bf-menu-header';
export const MENU_ICON = 17;
/** a search across a picker's top: its icon and words in line with the lines', a hairline under it (the card unpadded) */
export const MENU_SEARCH = 'flex shrink-0 items-center gap-[var(--menu-gap)] border-b !border-[var(--menu-line)] px-[calc(var(--menu-pad)+var(--menu-row-px))] py-2 text-[var(--menu-muted)]';
export const MENU_SEARCH_INPUT = 'min-w-0 flex-1 bg-transparent text-[var(--menu-text)] outline-none placeholder:text-[var(--menu-muted)]';
