import type { Object3D } from 'three';

/** A scene or a handle to one, including handles from another package copy. */
export type AvatarTarget = Object3D | { readonly scene: Object3D };

function isObject3D(target: unknown): target is Object3D {
  return (target as Object3D | null | undefined)?.isObject3D === true;
}

/** The scene of a target. `where` names the caller in the error for anything else. */
export function avatarScene(target: AvatarTarget, where = ''): Object3D {
  const scene = isObject3D(target) ? target : (target as { scene?: unknown } | null | undefined)?.scene;
  if (isObject3D(scene)) return scene;
  const got = typeof target === 'string' ? `the string "${target}"` : target === null ? 'null' : typeof target;
  throw new TypeError(`rocketbox-threejs: ${where && where + ' '}expected an Avatar or an Object3D, got ${got}`);
}
