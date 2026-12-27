// Portiert 1:1 aus animama (lib/scene-vfx/sceneDefinition.ts), ohne TypeScript-Typen.
//
// Wandelt eine gespeicherte `animama/scene-effect/1`-Definition in den
// Laufzeit-Eintrag um, den die Layer zeichnen. Marquee-/Scatter-Items und Tile
// benennen ihr Bild per logischem Namen (`{ kind: "image", image }`); `imageUrl`
// bildet jeden Namen auf eine ladbare URL ab (im Client: lokal im Effekt-Ordner).

export function sceneEntryFromDefinition(definition, identity, imageUrl, extra = {}) {
  const projected = structuredClone(definition);
  const referencedImages = new Set();
  const imageSrc = (logicalName) => {
    const src = typeof logicalName === "string" ? imageUrl(logicalName) : null;
    if (typeof logicalName !== "string" || !src)
      throw new Error("scene_vfx_resource_invalid");
    referencedImages.add(logicalName);
    return src;
  };
  const projectItems = (items) => {
    if (!Array.isArray(items)) throw new Error("scene_vfx_definition_invalid");
    return items.map((rawItem) => {
      const item = record(rawItem);
      if (!item) throw new Error("scene_vfx_definition_invalid");
      if (item.kind !== "image") return item;
      return {
        id: item.id,
        kind: "png",
        label: item.label,
        src: imageSrc(item.image),
      };
    });
  };
  if (projected.kind === "background_layers") {
    const marquee = record(projected.marquee);
    if (!marquee) throw new Error("scene_vfx_definition_invalid");
    marquee.items = projectItems(marquee.items);
    if (projected.tile !== undefined) {
      const tile = record(projected.tile);
      if (!tile) throw new Error("scene_vfx_definition_invalid");
      const { image, ...rest } = tile;
      projected.tile = { ...rest, src: imageSrc(image) };
    }
    if (projected.scatters !== undefined) {
      if (!Array.isArray(projected.scatters))
        throw new Error("scene_vfx_definition_invalid");
      projected.scatters = projected.scatters.map((rawLayer) => {
        const layer = record(rawLayer);
        if (!layer) throw new Error("scene_vfx_definition_invalid");
        return { ...layer, items: projectItems(layer.items) };
      });
    }
  }
  return {
    entry: {
      ...projected,
      ...extra,
      id: identity.id,
      label: identity.label,
      enabled: true,
    },
    referencedImages,
  };
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : null;
}
