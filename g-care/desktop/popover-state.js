'use strict';

// The menu bar popover's decisions (the v0.5 item popovers spec), kept
// apart from Electron so popover-state.test.js can check them.
//
// There is one popover window. In the "item" mode (the default) a click on
// a menu bar item opens that item's popover under it; the same item again
// closes it; another item while it is open switches its content to that
// item and moves it under that one. In the "all" mode (settings.popoverMode
// === 'all', the v0.4 popover) every item opens the one full popover: the
// item it is under again closes it, another item moves it there.
//
// main.js describes what is on screen now as a state:
//   { open, item, anchor, hiddenAt }
//     open      the popover is visible
//     item      what its page shows: one of POPOVER_ITEMS (null before the first open)
//     anchor    the menu bar item it is (or was last) under (null before the first open)
//     hiddenAt  when it last hid (ms; 0 never)
// and asks next(state, event) what to do. The events:
//   { type: 'click', anchor, mode, now }  a left click on a menu bar item
//   { type: 'blur' }                       the popover lost focus
//   { type: 'mode', mode }                 the popoverMode setting was read
//   { type: 'items', items }               the menu bar items were made again
// The answer is { action: 'open' | 'close' | 'switch', item, anchor }:
//   open    show the popover with `item` under `anchor`
//   close   hide it (nothing to do when it is already hidden)
//   switch  it stays open: show `item` and place it under `anchor` again
// `item` and `anchor` are what the popover shows and is under afterwards.

// The menu bar items (strings.MENU_BAR_ITEMS): the only values the
// 'tray-item' message and the ?item= of tray.html carry (the spec: one of
// the 7 ids; gpu since v0.6). POPOVER_ITEMS adds "all", what the popover may show: the
// full popover is tray.html without ?item=, loaded again to get to it
// (main.js showInPage), never a 'tray-item'.
const MENU_ITEMS = ['storage', 'cpu', 'gpu', 'memory', 'network', 'diskio', 'battery'];
const POPOVER_ITEMS = [...MENU_ITEMS, 'all'];

// The window: 320 wide, 260–680 high as its content says ('tray-height').
const POPOVER_W = 320;
const POPOVER_MIN_H = 260;
const POPOVER_MAX_H = 680;
const POPOVER_START_H = 420; // before the page has said how tall it is

// A click on the item the popover is under, this soon after it hid, is the
// click that hid it (the popover loses focus to the menu bar first): it
// must not open it again.
const REOPEN_GUARD_MS = 300;

const isMenuItem = (v) => typeof v === 'string' && MENU_ITEMS.includes(v);
const isPopoverItem = (v) => typeof v === 'string' && POPOVER_ITEMS.includes(v);

// modeOf reads the popoverMode setting: "all" or else "item" (the default,
// also for an older engine without the key or a value it does not know).
function modeOf(settings) {
  return settings && typeof settings === 'object' && settings.popoverMode === 'all' ? 'all' : 'item';
}

// contentFor is what the popover shows under a menu bar item in a mode.
const contentFor = (mode, anchor) => (mode === 'all' ? 'all' : anchor);

function initial() {
  return { open: false, item: null, anchor: null, hiddenAt: 0 };
}

function next(state, ev) {
  const s = state && typeof state === 'object' ? state : initial();
  const e = ev && typeof ev === 'object' ? ev : {};
  const stay = { item: s.item, anchor: s.anchor };
  const close = () => ({ action: 'close', ...stay });

  switch (e.type) {
    case 'click': {
      if (!isMenuItem(e.anchor)) return close();
      const mode = e.mode === 'all' ? 'all' : 'item';
      const item = contentFor(mode, e.anchor);
      if (s.open) {
        if (e.anchor === s.anchor) return close();
        return { action: 'switch', item, anchor: e.anchor };
      }
      const now = Number(e.now);
      const since = Number.isFinite(now) ? now - (Number(s.hiddenAt) || 0) : Infinity;
      if (e.anchor === s.anchor && since >= 0 && since < REOPEN_GUARD_MS) return close();
      return { action: 'open', item, anchor: e.anchor };
    }
    case 'blur':
      return close();
    case 'mode': {
      // Only an open popover follows at once; a hidden one is given the
      // mode's content when it next opens.
      if (!s.open || !isMenuItem(s.anchor)) return close();
      const mode = e.mode === 'all' ? 'all' : 'item';
      return { action: 'switch', item: contentFor(mode, s.anchor), anchor: s.anchor };
    }
    case 'items': {
      // The menu bar was made again (the menuBarItems setting changed): an
      // open popover is placed again under its item, which may have moved.
      // Its item gone, an item popover closes; the full one moves under
      // the storage item, or the first, as the v0.4 popover did.
      if (!s.open) return close();
      const items = Array.isArray(e.items) ? e.items.filter(isMenuItem) : [];
      if (items.includes(s.anchor)) return { action: 'switch', ...stay };
      if (s.item !== 'all' || !items.length) return close();
      return { action: 'switch', item: 'all', anchor: items.includes('storage') ? 'storage' : items[0] };
    }
    default:
      return close();
  }
}

// clampHeight takes the height the page reports and keeps it within
// 260–680 (whole pixels); null for anything that is not a number.
function clampHeight(h) {
  if (h === null || h === undefined || h === '' || typeof h === 'boolean') return null;
  const n = Number(h);
  if (!Number.isFinite(n)) return null;
  return Math.max(POPOVER_MIN_H, Math.min(POPOVER_MAX_H, Math.round(n)));
}

// place works out the popover's bounds under a menu bar item: centred
// under it and 4 px below when the bar is at the top of the screen (macOS),
// above it when the bar is at the bottom, and in the top right corner when
// the bar did not say where the item is (empty bounds). It always stays
// within the display's work area.
function place(itemBounds, workArea, width, height) {
  const b = itemBounds && typeof itemBounds === 'object' ? itemBounds : { x: 0, y: 0, width: 0, height: 0 };
  const wa = workArea;
  const w = width, h = height;
  let x, y;
  if (b.width || b.height) {
    x = Math.round(b.x + b.width / 2 - w / 2);
    y = b.y + b.height / 2 < wa.y + wa.height / 2 ? Math.round(b.y + b.height + 4) : Math.round(b.y - h - 4);
  } else {
    x = wa.x + wa.width - w - 8;
    y = wa.y + 8;
  }
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - w));
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - h));
  return { x, y, width: w, height: h };
}

// pageQuery is the query string of tray.html's load: ?item=<id> for a menu
// bar item, none for "all" (and anything else).
function pageQuery(item) {
  return isMenuItem(item) ? '?item=' + item : '';
}

// heightReport reads a 'tray-height' report against what the page should
// show now (`item`). The page names the mode it measured (`echo`):
//   'answer'  it is `item`: the page shows what it was told; an open waiting
//             for it may show the window, and the height applies
//   'stale'   another mode: a report of the item before, sent before the
//             page took the change in; it neither sizes the window nor
//             lets it show (the page's own answer comes after it)
//   'unnamed' no mode named: the height applies, but it is no answer
function heightReport(echo, item) {
  if (!isPopoverItem(echo)) return 'unnamed';
  return echo === item ? 'answer' : 'stale';
}

module.exports = {
  MENU_ITEMS, POPOVER_ITEMS, POPOVER_W, POPOVER_MIN_H, POPOVER_MAX_H, POPOVER_START_H, REOPEN_GUARD_MS,
  isMenuItem, isPopoverItem, modeOf, contentFor, initial, next, clampHeight, place, pageQuery, heightReport,
};
