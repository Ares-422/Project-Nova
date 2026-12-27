// src/vfx/avatar/catalog.js
//
// Builds the avatar FX catalog from the local content manifest
// (client/vfx/avatar/catalog.json). Purely offline: all descriptors
// (`<stem>/<stem>.json`) and images are local.
//
// Matches animama (`lib/runtime-content/AnimaRuntimeMediaCatalog.ts`), which
// builds a catalog from the included content at build time - here at runtime
// via fetch. Each entry is converted through `effectSourceEntry` into a parsed
// effect (AvatarVFXParsedEntry), exactly like in animama.
//
// The returned provider implements the interface expected by AvatarVFXController
// (listAvatarVFX/resolveAvatarVFX/loadAvatarVFX) and additionally exposes the
// full list for the debug menu.

import { effectSourceEntry } from './effectSource.js';
import { isAttachmentVFXEntry } from './types.js';

const CATALOG_URL = new URL('../../../vfx/avatar/catalog.json', import.meta.url);

export class AvatarVFXProvider {
  constructor(records) {
    this._records = records;
    this._byId = new Map(records.map((record) => [record.id, record]));
  }

  /** All effects (incl. attachment effects) for the debug menu. */
  listAll() {
    return this._records;
  }

  getById(id) {
    return this._byId.get(id) ?? null;
  }

  /** Controller interface: only material-/face-bound effects. */
  listAvatarVFX() {
    return this._records
      .filter((record) => !isAttachmentVFXEntry(record.entry))
      .map((record) => record.entry);
  }

  resolveAvatarVFX(runtimeId) {
    return this._byId.get(runtimeId)?.entry ?? null;
  }

  async loadAvatarVFX(runtimeId, override) {
    const record = this._byId.get(runtimeId);
    if (!record) return null;
    if (!override) return record.entry;
    try {
      return effectSourceEntry(record.source, runtimeId, override);
    } catch (error) {
      console.warn(`[AvatarVFX] Override for '${runtimeId}' failed`, error);
      return null;
    }
  }
}

export async function loadAvatarVFVCatalog() {
  const response = await fetch(CATALOG_URL);
  if (!response.ok) {
    throw new Error(`avatar catalog HTTP ${response.status}`);
  }
  const manifest = await response.json();
  const stems = Array.isArray(manifest.effects) ? manifest.effects : [];

  const records = [];
  for (const stem of stems) {
    try {
      const folderUrl = new URL(`${stem}/`, CATALOG_URL);
      const descriptorUrl = new URL(`${stem}/${stem}.json`, CATALOG_URL);
      const descriptorResponse = await fetch(descriptorUrl);
      if (!descriptorResponse.ok) {
        throw new Error(`HTTP ${descriptorResponse.status}`);
      }
      const descriptor = await descriptorResponse.json();
      if (descriptor?.content_type !== 'avatar_effect' || !descriptor.definition) {
        throw new Error('not an avatar_effect descriptor');
      }
      const art = descriptor.definition.art ?? {};
      const imageUrl = art.image ? new URL(art.image, folderUrl).href : null;
      const otherImageUrl = art.otherEyeImage
        ? new URL(art.otherEyeImage, folderUrl).href
        : null;
      const source = {
        contentId: stem,
        name: descriptor.name ?? stem,
        description: descriptor.description ?? '',
        definition: descriptor.definition,
        imageUrl,
        otherImageUrl,
      };
      const entry = effectSourceEntry(source, stem);
      records.push({
        id: stem,
        label: descriptor.name ?? stem,
        description: descriptor.description ?? '',
        kind: entry.kind,
        source,
        entry,
      });
    } catch (error) {
      console.warn(`[AvatarVFX] Effect '${stem}' could not be loaded`, error);
    }
  }

  records.sort((a, b) => a.id.localeCompare(b.id));
  return new AvatarVFXProvider(records);
}
