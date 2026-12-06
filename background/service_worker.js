/** Service worker MV3: configura Side Panel ao clicar no ícone e inicializa receita padrão. */

import {
  ALL_STORES,
  DEFAULT_CEP,
  createDefaultMedications,
  enrichMedicationSus,
} from "../src/core/catalog.js";

async function ensureDefaults() {
  const existing = await chrome.storage.local.get(["cep", "medications", "enabledStores"]);
  const updates = {};
  if (!existing.cep) updates.cep = DEFAULT_CEP;

  if (!Array.isArray(existing.medications)) {
    updates.medications = createDefaultMedications();
  } else if (existing.medications.length > 0) {
    updates.medications = existing.medications.map(enrichMedicationSus);
  }

  const defaultStores = Object.fromEntries(ALL_STORES.map((s) => [s.id, s.defaultEnabled]));
  if (!existing.enabledStores || typeof existing.enabledStores !== "object") {
    updates.enabledStores = defaultStores;
  } else {
    updates.enabledStores = { ...defaultStores, ...existing.enabledStores };
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }
}

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  ensureDefaults().catch(() => {});
});

chrome.runtime.onStartup?.addListener(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
});
