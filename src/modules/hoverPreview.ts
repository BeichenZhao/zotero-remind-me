import { config } from "../../package.json";
import { getString } from "../utils/locale";
import {
  SECTIONS,
  Section,
  getDescriptions,
  isListSection,
  setDescription,
} from "./descStore";
import {
  AIConfigError,
  generateAll,
  generateDescription,
  rephraseDescription,
} from "./aiSummary";
import { refreshInfoRow } from "./infoRow";

/**
 * Hover over a row in the items tree -> show a floating card with the item's
 * notes in three tabs: Brief (one sentence), Novelty and Limitation (one
 * entry per line). Each tab shows the user's text read-only with an "Edit"
 * button that opens a multi-line editor, and an AI draft can be generated
 * below it and appended to the text with one click.
 *
 * The items tree is a virtualized table, so listeners are delegated on the
 * tree container and the hovered row index is parsed from the row element id
 * (e.g. "item-tree-main-default-row-42"). This id format is not a stable
 * public API and must be re-verified on Zotero major upgrades.
 *
 * Because the card is interactive it must survive the cursor travelling from
 * the row into the card: leaving a row never hides immediately, it schedules
 * a hide that entering the card cancels. While the editor is open or a
 * generation is running the card never auto-hides.
 */

const SHOW_DELAY = 500;
const HIDE_GRACE = 250;
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const CARD_ID = `${config.addonRef}-hover-card`;
const STYLE_ID = `${config.addonRef}-hover-style`;
const ROW_ID_RE = /-row-(\d+)$/;

/** Tab the user looked at last; reused for the next card. */
let lastSection: Section = "brief";

interface WindowState {
  tree: Element;
  card: HTMLDivElement;
  /** Row currently under the cursor (null when the cursor is off the rows). */
  hoveredRowId: string | null;
  /** Row the card is currently showing, null when hidden. */
  shownRowId: string | null;
  overCard: boolean;
  /** Editor open or generation running: keep the card pinned. */
  pinned: boolean;
  /** Persists unsaved editor text; set while a card is shown. */
  flush: (() => void) | null;
  /** Commits and closes the editor if open (click on card background). */
  commit: (() => void) | null;
  showTimer: number | null;
  hideTimer: number | null;
  lastMouse: { x: number; y: number };
  listeners: Array<[EventTarget, string, EventListener, any?]>;
}

const states = new WeakMap<Window, WindowState>();

export class HoverPreview {
  static register(win: _ZoteroTypes.MainWindow) {
    const doc = win.document;
    const tree = doc.querySelector("#zotero-items-tree");
    if (!tree || states.has(win as Window)) {
      return;
    }

    injectStyle(doc);
    const card = createCard(doc);
    const state: WindowState = {
      tree,
      card,
      hoveredRowId: null,
      shownRowId: null,
      overCard: false,
      pinned: false,
      flush: null,
      commit: null,
      showTimer: null,
      hideTimer: null,
      lastMouse: { x: 0, y: 0 },
      listeners: [],
    };
    states.set(win as Window, state);

    const on = (
      target: EventTarget,
      type: string,
      handler: EventListener,
      options?: any,
    ) => {
      target.addEventListener(type, handler, options);
      state.listeners.push([target, type, handler, options]);
    };

    on(tree, "mouseover", (e) => onTreeMouseOver(win, e as MouseEvent));
    on(tree, "mousemove", (e) => {
      const m = e as MouseEvent;
      state.lastMouse = { x: m.clientX, y: m.clientY };
    });
    on(tree, "mouseleave", () => {
      state.hoveredRowId = null;
      cancelShow(state, win);
      scheduleHide(state, win);
    });
    on(tree, "mousedown", () => hideNow(state, win));
    on(tree, "wheel", () => hideNow(state, win), { passive: true });
    on(
      tree,
      "scroll",
      () => {
        // Saving an item makes Zotero refresh the tree, which can nudge its
        // scroll position. With the pointer on the card (or the editor /
        // generation active) the user cannot be scrolling the tree, so such
        // programmatic scrolls must not dismiss the card.
        if (state.overCard || state.pinned) {
          return;
        }
        hideNow(state, win);
      },
      { capture: true, passive: true },
    );
    on(card, "mouseenter", () => {
      state.overCard = true;
      cancelHide(state, win);
    });
    on(card, "mouseleave", () => {
      state.overCard = false;
      scheduleHide(state, win);
    });
    on(card, "mousedown", (e) => {
      // Click on the card background (not a control) commits an open editor
      const target = e.target as Element | null;
      if (!target?.closest?.("textarea, button")) {
        state.commit?.();
      }
    });
  }

  static unregister(win: Window) {
    const state = states.get(win);
    if (!state) {
      return;
    }
    hideNow(state, win);
    for (const [target, type, handler, options] of state.listeners) {
      target.removeEventListener(type, handler, options);
    }
    state.card.remove();
    win.document.getElementById(STYLE_ID)?.remove();
    states.delete(win);
  }
}

function onTreeMouseOver(win: _ZoteroTypes.MainWindow, event: MouseEvent) {
  const state = states.get(win as Window);
  if (!state) {
    return;
  }
  const row = (event.target as Element | null)?.closest?.(".row[id]");
  const rowId = row && ROW_ID_RE.test(row.id) ? row.id : null;
  state.hoveredRowId = rowId;

  if (rowId && rowId === state.shownRowId) {
    cancelHide(state, win);
    return;
  }
  cancelShow(state, win);
  if (state.shownRowId) {
    // Card showing for another row: give the cursor a chance to reach it
    scheduleHide(state, win);
  } else if (rowId) {
    state.showTimer = win.setTimeout(() => {
      state.showTimer = null;
      showCard(win, rowId);
    }, SHOW_DELAY);
  }
}

function scheduleHide(state: WindowState, win: Window) {
  if (state.hideTimer !== null || !state.shownRowId) {
    return;
  }
  state.hideTimer = win.setTimeout(() => {
    state.hideTimer = null;
    if (state.overCard || state.pinned) {
      return;
    }
    hideNow(state, win);
    // Cursor settled on a different row meanwhile: start its own show delay
    const next = state.hoveredRowId;
    if (next) {
      state.showTimer = win.setTimeout(() => {
        state.showTimer = null;
        showCard(win as _ZoteroTypes.MainWindow, next);
      }, SHOW_DELAY);
    }
  }, HIDE_GRACE);
}

function hideNow(state: WindowState, win: Window) {
  cancelShow(state, win);
  cancelHide(state, win);
  state.flush?.();
  state.flush = null;
  state.commit = null;
  state.shownRowId = null;
  state.overCard = false;
  state.pinned = false;
  state.card.style.display = "none";
}

function cancelShow(state: WindowState, win: Window) {
  if (state.showTimer !== null) {
    win.clearTimeout(state.showTimer);
    state.showTimer = null;
  }
}

function cancelHide(state: WindowState, win: Window) {
  if (state.hideTimer !== null) {
    win.clearTimeout(state.hideTimer);
    state.hideTimer = null;
  }
}

function showCard(win: _ZoteroTypes.MainWindow, rowId: string) {
  const state = states.get(win as Window);
  if (!state || state.hoveredRowId !== rowId) {
    return;
  }
  const item = resolveItem(win, rowId);
  if (!item || !item.isRegularItem()) {
    return;
  }

  const doc = win.document;
  const card = state.card;
  const ref = config.addonRef;
  const el = (tag: string, className: string) => {
    const node = doc.createElementNS(XHTML_NS, tag) as HTMLElement;
    node.className = className
      .split(" ")
      .map((c) => `${ref}-hover-${c}`)
      .join(" ");
    return node;
  };
  card.textContent = "";

  // --- Title -------------------------------------------------------------
  const titleEl = el("div", "title");
  titleEl.textContent = String(item.getField("title") || "");

  // --- Tabs --------------------------------------------------------------
  const tabsEl = el("div", "tabs");
  const tabButtons = {} as Record<Section, HTMLButtonElement>;
  for (const section of SECTIONS) {
    const tab = el("button", "tab") as HTMLButtonElement;
    tab.textContent = getString(`hover-tab-${section}`);
    tab.addEventListener("click", (e) => {
      e.stopPropagation();
      if (section === lastSection) {
        return;
      }
      state.commit?.();
      renderSection(section);
    });
    tabButtons[section] = tab;
    tabsEl.appendChild(tab);
  }

  const host = el("div", "section");
  card.append(titleEl, tabsEl, host);

  // Shrinking moves one edge of the card: the top edge for a card above the
  // cursor (where the tabs are), the bottom edge for a card below it (where
  // the AI actions are). Either way the pointer could suddenly be outside.
  // So while a card is shown its height may only grow: lock the current
  // height as the minimum before anything that can reduce the content.
  const lockHeight = () => {
    const h = card.getBoundingClientRect().height;
    const current = parseFloat(card.style.minHeight) || 0;
    if (h > current) {
      card.style.minHeight = `${h}px`;
    }
  };

  // --- Section body (rebuilt on tab switch) ------------------------------
  const renderSection = (section: Section) => {
    lockHeight();
    lastSection = section;
    for (const s of SECTIONS) {
      tabButtons[s].classList.toggle(`${ref}-hover-active`, s === section);
    }
    host.textContent = "";
    host.appendChild(buildSection(section));
  };

  const buildSection = (section: Section) => {
    const root = el("div", "section-body");
    const list = isListSection(section);
    const descriptions = getDescriptions(item, section);
    let savedValue = descriptions.user ?? "";

    // Read-only view
    const viewEl = el("div", "view");
    const renderInto = (target: HTMLElement, text: string) => {
      target.textContent = "";
      if (list) {
        const ul = el("ul", "list");
        for (const line of text.split(/\r?\n/).filter((l) => l.trim())) {
          const li = doc.createElementNS(XHTML_NS, "li");
          li.textContent = line.trim();
          ul.appendChild(li);
        }
        target.appendChild(ul);
      } else {
        target.textContent = text;
      }
    };
    const renderView = () => {
      viewEl.classList.toggle(`${ref}-hover-empty`, !savedValue);
      if (savedValue) {
        renderInto(viewEl, savedValue);
      } else {
        viewEl.textContent = getString(`hover-placeholder-${section}`);
      }
    };
    renderView();

    // Editor
    const editor = el("textarea", "editor") as HTMLTextAreaElement;
    editor.rows = 3;
    editor.style.display = "none";
    if (list) {
      editor.placeholder = getString("hover-list-hint");
    }
    const growToFit = () => {
      if (editor.scrollHeight > editor.clientHeight) {
        editor.style.height = `${editor.scrollHeight + 2}px`;
      }
    };
    editor.addEventListener("input", growToFit);

    const persist = (value: string) => {
      if (value === savedValue) {
        return;
      }
      savedValue = value;
      renderView();
      syncRephrase();
      setDescription(item, section, "user", value)
        .then(() => {
          if (section === "brief") {
            refreshInfoRow();
          }
        })
        .catch((e) => ztoolkit.log(e));
    };

    const hintEl = el("div", "hint");
    hintEl.textContent = getString("hover-edit-hint");
    hintEl.style.display = "none";

    let editing = false;
    const openEditor = () => {
      editing = true;
      state.pinned = true;
      editor.value = savedValue;
      viewEl.style.display = "none";
      editor.style.display = "block";
      footerRight.style.display = "none";
      hintEl.style.display = "";
      editor.style.height = "";
      growToFit();
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    };
    const closeEditor = (commit: boolean) => {
      if (!editing) {
        return;
      }
      lockHeight();
      editing = false;
      state.pinned = false;
      if (commit) {
        persist(editor.value.trim());
      }
      editor.style.display = "none";
      viewEl.style.display = "block";
      footerRight.style.display = "";
      hintEl.style.display = "none";
      if (!state.overCard) {
        scheduleHide(state, win);
      }
    };
    state.flush = () => {
      if (editing) {
        persist(editor.value.trim());
        editing = false;
      }
    };
    state.commit = () => closeEditor(true);
    editor.addEventListener("blur", () => closeEditor(true));
    editor.addEventListener("keydown", (ev) => {
      const e = ev as KeyboardEvent;
      if (e.key === "Escape") {
        e.preventDefault();
        closeEditor(false);
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        // Plain Enter inserts a newline; Ctrl/Cmd+Enter commits
        e.preventDefault();
        closeEditor(true);
      }
    });

    // Footer: edit (left) / AI generate (right)
    const footerEl = el("div", "footer");
    viewEl.title = getString("hover-dblclick-hint");
    viewEl.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      doc.getSelection?.()?.removeAllRanges();
      openEditor();
    });
    const footerRight = el("div", "footer-right");
    const rephraseBtn = el("button", "button secondary") as HTMLButtonElement;
    rephraseBtn.textContent = getString("hover-rephrase");
    const generateBtn = el("button", "button") as HTMLButtonElement;
    generateBtn.textContent = getString("hover-generate", {
      args: { section: getString(`hover-tab-${section}`) },
    });
    const generateAllBtn = el("button", "button") as HTMLButtonElement;
    generateAllBtn.textContent = getString("hover-generate-all");
    footerRight.append(rephraseBtn, generateBtn, generateAllBtn);
    footerEl.append(footerRight);
    const syncRephrase = () => {
      rephraseBtn.disabled = !savedValue;
    };
    syncRephrase();

    // AI section
    const aiEl = el("div", "ai");
    const aiHead = el("div", "ai-head");
    const aiLabel = el("span", "ai-label");
    aiLabel.textContent = getString("hover-ai-label");
    const aiActions = el("div", "ai-actions");
    const clearBtn = el(
      "button",
      "button secondary small",
    ) as HTMLButtonElement;
    clearBtn.textContent = getString("hover-clear");
    const appendBtn = el(
      "button",
      "button secondary small",
    ) as HTMLButtonElement;
    appendBtn.textContent = getString("hover-append");
    aiActions.append(clearBtn, appendBtn);
    aiHead.append(aiLabel, aiActions);
    const aiBody = el("div", "ai-body");
    aiEl.append(aiHead, aiBody);

    let aiText = descriptions.ai;
    /** "generate" drafts are appended; "rephrase" drafts replace the text. */
    let aiMode: "generate" | "rephrase" = "generate";
    const renderAI = (error?: string) => {
      const hasDraft = !!aiText && !error;
      aiEl.style.display = aiText || error ? "block" : "none";
      aiBody.classList.toggle(`${ref}-hover-error`, !!error);
      if (error) {
        aiBody.textContent = error;
      } else {
        renderInto(aiBody, aiText ?? "");
      }
      aiLabel.textContent = getString(
        aiMode === "rephrase" ? "hover-ai-label-rephrase" : "hover-ai-label",
      );
      appendBtn.textContent = getString(
        aiMode === "rephrase" ? "hover-replace" : "hover-append",
      );
      appendBtn.style.display = hasDraft ? "" : "none";
      clearBtn.style.display = hasDraft ? "" : "none";
    };
    renderAI();

    /**
     * Remove the AI draft after a click on one of its action buttons (which
     * sit at the bottom of the card). If the card is above the cursor its
     * bottom edge is anchored and shrinking only moves the far (top) edge,
     * so it may collapse fully. Below the cursor the bottom edge moves: let
     * it shrink, but no further than just past the pointer so the card stays
     * under it.
     */
    const dismissAI = (e: MouseEvent) => {
      if (card.style.bottom) {
        card.style.minHeight = "";
      } else {
        const top = card.getBoundingClientRect().top;
        card.style.minHeight = `${e.clientY - top + 12}px`;
      }
      aiText = null;
      renderAI();
    };
    clearBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismissAI(e as MouseEvent);
      setDescription(item, section, "ai", "").catch((err) => ztoolkit.log(err));
    });

    appendBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!aiText) {
        return;
      }
      const draft = aiText;
      const replace = aiMode === "rephrase";
      if (editing) {
        const current = editor.value.replace(/\s+$/, "");
        editor.value = replace || !current ? draft : `${current}\n${draft}`;
        growToFit();
        editor.focus();
        editor.setSelectionRange(editor.value.length, editor.value.length);
      } else {
        persist(replace || !savedValue ? draft : `${savedValue}\n${draft}`);
      }
      // The draft has been merged into the text: drop it
      dismissAI(e as MouseEvent);
      if (!replace) {
        setDescription(item, section, "ai", "").catch((err) =>
          ztoolkit.log(err),
        );
      }
    });

    const aiButtons = [rephraseBtn, generateBtn, generateAllBtn];
    const errorMessage = (err: any) =>
      err instanceof AIConfigError
        ? err.message
        : `${getString("ai-error")}: ${err?.message ?? err}`;
    const runAI = async (
      button: HTMLButtonElement,
      mode: "generate" | "rephrase",
      task: () => Promise<string>,
    ) => {
      const label = button.textContent;
      aiButtons.forEach((b) => (b.disabled = true));
      button.textContent = getString("hover-generating");
      state.pinned = true;
      try {
        const text = await task();
        aiMode = mode;
        aiText = text;
        renderAI();
        // Generated drafts persist in Extra; rephrased ones are derived from
        // the user's text and stay transient.
        if (mode === "generate") {
          await setDescription(item, section, "ai", text);
        }
      } catch (err: any) {
        ztoolkit.log(err);
        renderAI(errorMessage(err));
      } finally {
        aiButtons.forEach((b) => (b.disabled = false));
        button.textContent = label;
        syncRephrase();
        state.pinned = editing;
        if (!state.overCard && !state.pinned) {
          scheduleHide(state, win);
        }
      }
    };
    generateAllBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const label = generateAllBtn.textContent;
      aiButtons.forEach((b) => (b.disabled = true));
      generateAllBtn.textContent = getString("hover-generating");
      state.pinned = true;
      try {
        const results = await generateAll(item);
        // Persist every successful draft; the other tabs pick them up from
        // the store when they are rendered.
        for (const s of SECTIONS) {
          const r = results[s];
          if (r.text) {
            await setDescription(item, s, "ai", r.text);
          }
        }
        const mine = results[section];
        if (mine.text) {
          aiMode = "generate";
          aiText = mine.text;
          renderAI();
        } else if (mine.error) {
          renderAI(errorMessage(mine.error));
        }
        const failed = SECTIONS.filter((s) => results[s].error);
        if (failed.length && !mine.error) {
          renderAI(
            `${getString("ai-error")}: ${failed
              .map((s) => getString(`hover-tab-${s}`))
              .join(", ")}`,
          );
        }
      } catch (err: any) {
        ztoolkit.log(err);
        renderAI(errorMessage(err));
      } finally {
        aiButtons.forEach((b) => (b.disabled = false));
        generateAllBtn.textContent = label;
        syncRephrase();
        state.pinned = editing;
        if (!state.overCard && !state.pinned) {
          scheduleHide(state, win);
        }
      }
    });
    generateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      runAI(generateBtn, "generate", () => generateDescription(item, section));
    });
    rephraseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!savedValue) {
        return;
      }
      runAI(rephraseBtn, "rephrase", () =>
        rephraseDescription(item, section, savedValue),
      );
    });

    root.append(viewEl, editor, hintEl, footerEl, aiEl);
    return root;
  };

  renderSection(lastSection);
  state.shownRowId = rowId;

  // Measure invisibly first, then place so the card stays inside the viewport
  card.style.minHeight = "";
  card.style.visibility = "hidden";
  card.style.display = "flex";
  placeCard(win, card, { ...state.lastMouse });
  card.style.visibility = "visible";
}

/**
 * Anchor the card next to the cursor once. The side (below / above) is
 * chosen here and never changes afterwards: a card below the cursor is
 * top-anchored and grows downward, a card above is bottom-anchored and grows
 * upward. Either way the edge nearest the cursor stays put, so the card can
 * grow (editor opens, AI draft arrives) without sliding out from under the
 * pointer. Growth is capped to the space available on that side; beyond that
 * the card scrolls internally.
 */
function placeCard(
  win: Window,
  card: HTMLElement,
  anchor: { x: number; y: number },
) {
  const margin = 8;
  const offset = 12;
  // Room we would like for the card to grow into before we prefer flipping
  const PREFERRED_ROOM = 320;
  const rect = card.getBoundingClientRect();

  // Horizontal: right of the cursor, else left, then clamp
  let x = anchor.x + offset;
  if (x + rect.width + margin > win.innerWidth) {
    x = anchor.x - rect.width - offset;
  }
  x = Math.max(margin, Math.min(x, win.innerWidth - rect.width - margin));
  card.style.left = `${x}px`;

  // Vertical: pick the side with enough room, preferring below
  const roomBelow = win.innerHeight - (anchor.y + offset) - margin;
  const roomAbove = anchor.y - offset - margin;
  const below =
    roomBelow >= Math.max(rect.height, PREFERRED_ROOM) ||
    roomBelow >= roomAbove;

  if (below) {
    card.style.top = `${anchor.y + offset}px`;
    card.style.bottom = "";
    card.style.maxHeight = `${Math.max(120, roomBelow)}px`;
  } else {
    card.style.top = "";
    card.style.bottom = `${win.innerHeight - (anchor.y - offset)}px`;
    card.style.maxHeight = `${Math.max(120, roomAbove)}px`;
  }
}

function resolveItem(
  win: _ZoteroTypes.MainWindow,
  rowId: string,
): Zotero.Item | null {
  const match = rowId.match(ROW_ID_RE);
  if (!match) {
    return null;
  }
  const index = parseInt(match[1], 10);
  try {
    const itemsView = (win as any).ZoteroPane?.itemsView;
    return itemsView?.getRow(index)?.ref ?? null;
  } catch {
    return null;
  }
}

function createCard(doc: Document): HTMLDivElement {
  doc.getElementById(CARD_ID)?.remove();
  const card = doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
  card.id = CARD_ID;
  card.style.display = "none";
  doc.documentElement?.appendChild(card);
  return card;
}

function injectStyle(doc: Document) {
  if (doc.getElementById(STYLE_ID)) {
    return;
  }
  const style = doc.createElementNS(XHTML_NS, "style") as HTMLStyleElement;
  style.id = STYLE_ID;
  const ref = config.addonRef;
  style.textContent = `
    #${CARD_ID} {
      position: fixed;
      z-index: 99999;
      display: flex;
      flex-direction: column;
      width: 400px;
      max-width: calc(100vw - 16px);
      overflow-y: auto;
      box-sizing: border-box;
      padding: 10px 12px;
      border-radius: 8px;
      background: var(--material-toolbar, var(--material-background, #ffffff));
      color: var(--fill-primary, #222222);
      border: 1px solid var(--fill-quinary, rgba(0, 0, 0, 0.15));
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
      font-size: 13px;
      line-height: 1.5;
      user-select: none;
    }
    #${CARD_ID} .${ref}-hover-title {
      font-weight: 600;
      margin-bottom: 6px;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    #${CARD_ID} .${ref}-hover-tabs {
      display: flex;
      gap: 2px;
      margin-bottom: 6px;
      border-bottom: 1px solid var(--fill-quinary, rgba(0, 0, 0, 0.12));
    }
    #${CARD_ID} .${ref}-hover-tab {
      font: inherit;
      font-size: 12px;
      padding: 2px 10px 4px;
      border: none;
      border-bottom: 2px solid transparent;
      margin-bottom: -1px;
      background: transparent;
      color: var(--fill-secondary, #666666);
      cursor: pointer;
    }
    #${CARD_ID} .${ref}-hover-tab.${ref}-hover-active {
      color: var(--fill-primary, #222222);
      border-bottom-color: var(--accent-blue, #2f6fdd);
      font-weight: 600;
    }
    #${CARD_ID} .${ref}-hover-view {
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 160px;
      overflow-y: auto;
      padding: 4px 6px;
      user-select: text;
    }
    #${CARD_ID} .${ref}-hover-list {
      margin: 0;
      padding-left: 18px;
      white-space: normal;
    }
    #${CARD_ID} .${ref}-hover-list li {
      margin: 2px 0;
    }
    #${CARD_ID} .${ref}-hover-empty {
      color: var(--fill-secondary, #888888);
      font-style: italic;
    }
    #${CARD_ID} .${ref}-hover-editor {
      display: block;
      width: 100%;
      box-sizing: border-box;
      resize: vertical;
      min-height: 60px;
      font: inherit;
      line-height: inherit;
      padding: 4px 6px;
      border-radius: 5px;
      border: 1px solid var(--accent-blue, #2f6fdd);
      background: var(--material-background, #ffffff);
      color: inherit;
      user-select: text;
    }
    #${CARD_ID} .${ref}-hover-editor:focus {
      outline: none;
    }
    #${CARD_ID} .${ref}-hover-editor::placeholder {
      color: var(--fill-secondary, #888888);
      font-style: italic;
    }
    #${CARD_ID} .${ref}-hover-hint {
      margin-top: 4px;
      text-align: right;
      font-size: 11px;
      color: var(--fill-secondary, #888888);
    }
    #${CARD_ID} .${ref}-hover-section,
    #${CARD_ID} .${ref}-hover-section-body {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
    }
    #${CARD_ID} .${ref}-hover-footer {
      /* Pushes the buttons to the bottom when the card is taller than its
         content (height lock after a shrink) */
      margin-top: auto;
      padding-top: 6px;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    #${CARD_ID} .${ref}-hover-view {
      cursor: text;
      border-radius: 5px;
    }
    #${CARD_ID} .${ref}-hover-view:hover {
      background: var(--fill-quinary, rgba(0, 0, 0, 0.05));
    }
    #${CARD_ID} .${ref}-hover-button {
      font: inherit;
      font-size: 12px;
      padding: 3px 10px;
      border-radius: 5px;
      border: 1px solid var(--accent-blue, #2f6fdd);
      background: var(--accent-blue, #2f6fdd);
      color: #ffffff;
      cursor: pointer;
    }
    #${CARD_ID} .${ref}-hover-button:disabled {
      opacity: 0.6;
      cursor: default;
    }
    #${CARD_ID} .${ref}-hover-secondary {
      background: transparent;
      color: var(--accent-blue, #2f6fdd);
    }
    #${CARD_ID} .${ref}-hover-small {
      font-size: 11px;
      padding: 1px 8px;
    }
    #${CARD_ID} .${ref}-hover-button:hover:not(:disabled) {
      filter: brightness(1.1);
    }
    #${CARD_ID} .${ref}-hover-ai {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px dashed var(--fill-quinary, rgba(0, 0, 0, 0.15));
    }
    #${CARD_ID} .${ref}-hover-ai-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 2px;
    }
    #${CARD_ID} .${ref}-hover-ai-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--fill-secondary, #666666);
    }
    #${CARD_ID} .${ref}-hover-ai-actions,
    #${CARD_ID} .${ref}-hover-footer-right {
      display: flex;
      gap: 6px;
    }
    #${CARD_ID} .${ref}-hover-ai-body {
      user-select: text;
      word-break: break-word;
      white-space: pre-wrap;
      color: var(--fill-primary, #222222);
    }
    #${CARD_ID} .${ref}-hover-error {
      color: var(--accent-red, #d0342c);
    }
  `;
  doc.documentElement?.appendChild(style);
}
