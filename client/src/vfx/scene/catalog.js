// Baut den Scene-FX-Katalog aus dem lokalen Content-Manifest
// (client/vfx/scene/catalog.json) auf. Rein offline: alle JSONs und Bilder
// liegen lokal; `import.meta.url` macht die Pfade kontextunabhängig.

import { sceneEntryFromDefinition } from "./sceneDefinition.js";

const CATALOG_URL = new URL("../../../vfx/scene/catalog.json", import.meta.url);

export async function loadSceneVFVCatalog() {
  const response = await fetch(CATALOG_URL);
  if (!response.ok) {
    throw new Error(`scene catalog HTTP ${response.status}`);
  }
  const manifest = await response.json();
  const paths = Array.isArray(manifest.effects) ? manifest.effects : [];

  const entries = [];
  for (const relPath of paths) {
    try {
      const jsonUrl = new URL(relPath, CATALOG_URL);
      const jsonResponse = await fetch(jsonUrl);
      if (!jsonResponse.ok) {
        throw new Error(`HTTP ${jsonResponse.status}`);
      }
      const content = await jsonResponse.json();
      const folder = String(relPath).split("/")[0];
      const baseUrl = new URL(`${folder}/`, CATALOG_URL);
      const imageUrl = (name) => new URL(name, baseUrl).href;
      const id = folder;
      const label = content.name || folder;
      const { entry } = sceneEntryFromDefinition(
        content.definition,
        { id, label },
        imageUrl,
      );
      entries.push({ id, label, kind: entry.kind, entry });
    } catch (error) {
      console.warn(`[SceneVFX] Effekt '${relPath}' konnte nicht geladen werden`, error);
    }
  }

  entries.sort((a, b) => a.label.localeCompare(b.label));
  return entries;
}
