import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { getPref, setPref } from "../utils/prefs";
import { PROVIDERS, getProvider } from "./providers";
import { testConnection } from "./aiSummary";

export function registerPrefsPane() {
  Zotero.PreferencePanes.register({
    pluginID: config.addonID,
    src: `${rootURI}content/preferences.xhtml`,
    label: getString("prefs-title"),
    image: `chrome://${config.addonRef}/content/icons/favicon.png`,
  });
}

/** Called when the preference pane loads (see hooks.onPrefsEvent). */
export function onPrefsLoad(win: Window) {
  const doc = win.document;
  const id = (name: string) =>
    doc.getElementById(`zotero-prefpane-${config.addonRef}-${name}`) as any;

  const providerList = id("provider");
  const popup = providerList?.querySelector("menupopup");
  if (popup) {
    popup.textContent = "";
    for (const p of PROVIDERS) {
      const mi = doc.createXULElement("menuitem");
      mi.setAttribute("label", p.label);
      mi.setAttribute("value", p.id);
      popup.appendChild(mi);
    }
    providerList.value = String(getPref("provider") || "anthropic");
    providerList.addEventListener("command", () => {
      const preset = getProvider(providerList.value);
      setPref("provider", preset.id);
      setPref("baseUrl", preset.baseUrl);
      setPref("model", preset.model);
      id("baseUrl").value = preset.baseUrl;
      id("model").value = preset.model;
    });
  }

  const testBtn = id("test");
  const status = id("status");
  testBtn?.addEventListener("command", async () => {
    testBtn.disabled = true;
    status.textContent = getString("prefs-testing");
    try {
      const reply = await testConnection();
      status.textContent = `${getString("prefs-test-ok")} (${reply.slice(0, 40)})`;
    } catch (e: any) {
      status.textContent = `${getString("prefs-test-fail")}: ${e?.message ?? e}`;
    } finally {
      testBtn.disabled = false;
    }
  });
}
