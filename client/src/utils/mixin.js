// src/utils/mixin.js

/**
 * Add the methods of one or more plain objects to a class prototype.
 *
 * Used to spread a large class over several files: each file exports one object
 * of methods, and the class file attaches them here. The methods stay
 * non-enumerable, like methods written inside the class body.
 *
 * @param {Function} target - The class to extend.
 * @param {...object} mixins - Objects holding the methods.
 * @throws {Error} If a method name is already taken.
 */
export function addMethods(target, ...mixins) {
  for (const mixin of mixins) {
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(mixin))) {
      if (Object.hasOwn(target.prototype, name)) {
        throw new Error(`addMethods: ${target.name}.${name} is defined twice`);
      }
      Object.defineProperty(target.prototype, name, { ...descriptor, enumerable: false });
    }
  }
}
