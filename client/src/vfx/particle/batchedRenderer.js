// src/vfx/particle/batchedRenderer.js
//
// 1:1 port from animama (avatar/particle-vfx/batchedRenderer.ts).
//
// three.quarks draws each group of compatible emitters through its own shader
// material that works with the chat's tone-mapping curve and so cannot show
// white art at full brightness. A manifest material can disable this with the
// three.js field `toneMapped: false`: this renderer keeps such emitters in their
// own batches whose material has tone mapping off, and leaves all other
// emitters batched and tone-mapped as before.
//
// three.quarks writes each particle's position in world space, so its batches
// must draw with an identity world matrix. The renderer keeps an identity world
// matrix wherever it is attached.

export function createParticleVFXBatchedRenderer(quarks) {
  class ParticleVFXBatchedRenderer extends quarks.BatchedRenderer {
    constructor() {
      super();
      this.matrixAutoUpdate = false;
      this.matrixWorldAutoUpdate = false;
    }

    addSystem(system) {
      const toneMapped = isToneMapped(system.getRendererSettings());
      const batches = this.batches;
      // As long as every emitter is tone-mapped, the batching is three.quarks'
      // own.
      if (toneMapped && batches.every((batch) => isToneMapped(batch.settings))) {
        super.addSystem(system);
        return;
      }
      // three.quarks does not compare tone mapping during batch matching, so
      // only offer it batches that are drawn the same way.
      const sameToneMapping = batches.filter(
        (batch) => isToneMapped(batch.settings) === toneMapped,
      );
      this.batches = sameToneMapping;
      try {
        super.addSystem(system);
      } finally {
        this.batches = batches;
      }
      const batch = sameToneMapping[this.systemToBatchIndex.get(system) ?? -1];
      if (!batch) {
        throw new Error('three.quarks did not batch the particle system.');
      }
      if (!batches.includes(batch)) {
        // A new batch: three.quarks builds its shader material once here.
        for (const material of [batch.material].flat()) {
          material.toneMapped = toneMapped;
        }
        batches.push(batch);
      }
      this.systemToBatchIndex.set(system, batches.indexOf(batch));
    }
  }
  return new ParticleVFXBatchedRenderer();
}

function isToneMapped(settings) {
  return settings.material.toneMapped !== false;
}
