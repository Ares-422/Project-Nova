// src/vfx/particle/quarksClone.js
//
// 1:1 port from animama (avatar/particle-vfx/quarksClone.ts).
//
// Clones a loaded three.quarks prefab for a playing instance.
//
// three.quarks' `OrbitOverLife.clone()` rebuilds the behavior from the orbit
// speed alone, so a cloned emitter orbits its local Y axis regardless of what
// the manifest says in `axis`. `Object3D.clone` keeps the prefab's traversal
// order, so each cloned system is paired with its source and the axis copied
// back. `ParticleSystem.clone()` also drops `prewarm` - that is copied back too.

export function cloneParticleVFXPrefab(prefab) {
  const clone = prefab.clone(true);
  const sources = particleSystems(prefab);
  const copies = particleSystems(clone);
  sources.forEach((source, systemIndex) => {
    const copy = copies[systemIndex];
    if (copy && source.prewarm !== undefined) copy.prewarm = source.prewarm;
    source.behaviors.forEach((behavior, behaviorIndex) => {
      const copied = copy?.behaviors[behaviorIndex];
      if (
        behavior.type === 'OrbitOverLife' &&
        copied?.type === 'OrbitOverLife' &&
        behavior.axis
      ) {
        copied.axis = behavior.axis.clone();
      }
    });
  });
  return clone;
}

function particleSystems(object) {
  const systems = [];
  object.traverse((child) => {
    const system = child.system;
    if (child.type === 'ParticleEmitter' && Array.isArray(system?.behaviors)) {
      systems.push(system);
    }
  });
  return systems;
}
