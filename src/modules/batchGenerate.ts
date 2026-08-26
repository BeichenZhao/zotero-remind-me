import { getString } from "../utils/locale";
import { SECTIONS, getDescriptions, setDescription } from "./descStore";
import { AIConfigError, generateAll } from "./aiSummary";

/**
 * Item context menu: generate AI drafts for every selected item. Only the
 * sections that are still empty (no user text, no AI draft) are filled in,
 * so re-running on a selection never overwrites anything.
 */

const CONCURRENCY = 2;

const MENU_ID = "remindme-generate-selected";

export function registerBatchMenu(win: _ZoteroTypes.MainWindow) {
  const icon = `chrome://${addon.data.config.addonRef}/content/icons/menu.png`;
  ztoolkit.Menu.register("item", {
    tag: "menuitem",
    id: MENU_ID,
    label: getString("menu-generate-selected"),
    icon,
    commandListener: () => {
      batchGenerate(win).catch((e) => ztoolkit.log(e));
    },
  });
  // The toolkit only sets `list-style-image`; Zotero's menu styling reads
  // the icon from the XUL `image` attribute, so set that too.
  const el = win.document.getElementById(MENU_ID);
  el?.setAttribute("image", icon);
  el?.classList.add("menuitem-iconic");
}

async function batchGenerate(win: _ZoteroTypes.MainWindow) {
  const items = (win.ZoteroPane.getSelectedItems() as Zotero.Item[]).filter(
    (it) => it.isRegularItem(),
  );
  if (!items.length) {
    return;
  }

  const progress = new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeOnClick: true,
    closeTime: -1,
  })
    .createLine({
      text: getString("batch-progress", {
        args: { done: 0, total: items.length },
      }),
      type: "default",
      progress: 0,
    })
    .show();

  let done = 0;
  let skipped = 0;
  let failed = 0;
  let aborted: string | null = null;

  const worker = async () => {
    while (items.length && !aborted) {
      const item = items.shift()!;
      try {
        const missing = SECTIONS.filter((s) => {
          const d = getDescriptions(item, s);
          return !d.user && !d.ai;
        });
        if (!missing.length) {
          skipped++;
        } else {
          const results = await generateAll(item);
          let ok = false;
          for (const s of missing) {
            const r = results[s];
            if (r.text) {
              await setDescription(item, s, "ai", r.text);
              ok = true;
            } else if (r.error instanceof AIConfigError) {
              aborted = r.error.message;
            }
          }
          if (!ok) {
            failed++;
          }
        }
      } catch (e: any) {
        ztoolkit.log(e);
        if (e instanceof AIConfigError) {
          aborted = e.message;
        }
        failed++;
      }
      done++;
      const total = done + items.length;
      progress.changeLine({
        text: getString("batch-progress", { args: { done, total } }),
        progress: Math.round((done / total) * 100),
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker),
  );

  progress.changeLine({
    text:
      aborted ?? getString("batch-done", { args: { done, skipped, failed } }),
    progress: 100,
    type: aborted || failed ? "fail" : "success",
  });
  progress.startCloseTimer(aborted ? 8000 : 5000);
}
