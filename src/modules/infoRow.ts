import { config } from "../../package.json";
import { getLocaleID } from "../utils/locale";
import { getDescription, setDescription } from "./descStore";

let rowID: string | false = false;

/** Single editable "RemindMe" row in the item pane's Info section. */
export function registerInfoRow() {
  if (rowID) {
    return;
  }
  rowID = Zotero.ItemPaneManager.registerInfoRow({
    rowID: `${config.addonRef}-description`,
    pluginID: config.addonID,
    label: { l10nID: getLocaleID("item-info-row-label") },
    position: "afterCreators",
    multiline: true,
    editable: true,
    onGetData: ({ item }) => getDescription(item, "brief", "user") ?? "",
    onSetData: ({ item, value }) => {
      setDescription(item, "brief", "user", value).catch((e) =>
        ztoolkit.log(e),
      );
    },
    onItemChange: ({ item, setEnabled }) => {
      setEnabled(item.isRegularItem());
    },
  });
}

export function unregisterInfoRow() {
  if (rowID) {
    Zotero.ItemPaneManager.unregisterInfoRow(rowID);
    rowID = false;
  }
}

export function refreshInfoRow() {
  if (rowID) {
    Zotero.ItemPaneManager.refreshInfoRow(rowID);
  }
}
