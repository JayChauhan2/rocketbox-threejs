# React Three Fiber

A minimal [React Three Fiber](https://r3f.docs.pmnd.rs/) project: two avatar files loaded once with the library's `loadAvatar` inside a `useEffect`, three people cloned from them, each playing a clip through an `AvatarAnimator` updated in `useFrame`, face shapes set from React state (two sliders), a blink, and a checkbox that unmounts everything to show the clean-up.

![Screenshot](screenshot.jpg)

## Run it

From this folder, fetch the two avatars from the project site, then start the dev server:

```bash
node ../fetch-avatars.mjs react-three-fiber
npm install
npm run dev                # or: npm run build && npm run preview
```

`npm install` takes `rocketbox-threejs` from npm, at the version pinned in `package.json`, as your own app would (`npm install rocketbox-threejs three`). Nothing has to be built at the repository root.

The avatars are not in git. To skip the download, add `?base=https://ch-bas.github.io/rocketbox-threejs/` to the page URL, which loads them from the [demo site](https://ch-bas.github.io/rocketbox-threejs/). A build's `out/` folder or an unzipped [release zip](https://github.com/ch-bas/rocketbox-threejs/releases) also works: copy `Female_Adult_01.mid.glb` and `Male_Adult_01.mid.glb` into `public/avatars/`.

The clips the people play come from the two clip sets, `animations/rocketbox-anims-female.glb` and `animations/rocketbox-anims-male.glb` beside the avatars. The fetch command above brings the avatars only: with `?base=` the clip sets load from the site too, or unzip a release's animations zip into `public/avatars/animations/`. Without them the people stand in the rest pose, arms out, and the console names the file that is missing.

### Against the loader in this repository

When you work on the loader (`src/`), run the example on its source instead of the npm package:

```bash
npm run dev:source         # or: npm run build:source
```

That is Vite's `--mode source`: `vite.config.js` then points `rocketbox-threejs` at `../../src/lib/index.ts`, so a change in `src/lib/` shows at once, with no `npm run build:lib` and no install at the repository root. `resolve.dedupe: ['three']` makes the loader's source use this project's copy of three.js. The project's site (the Pages workflow) builds the examples this way.

## The pattern

- **Load once, clone per instance.** `useAvatarTemplate(id)` loads a file and keeps the `Avatar` as a template that is never shown. Each `<Person>` makes its own `template.clone()`: own bones and face weights, shared geometry and textures.
- **Create and dispose in the same effect.** The clone is made in a `useEffect` whose cleanup disposes it, not in `useMemo`, so React's StrictMode (which runs effects twice in development) never leaves a disposed copy on screen.
- **`dispose={null}` on the `<primitive>`.** The `Avatar` frees its own resources, reference counted across clones; React Three Fiber must not.
- **One `AvatarAnimator` per person, updated in `useFrame`.** Each clone has its own bones, so each gets its own animator, made in an effect and disposed in its cleanup. `loadClipSet` shares one download and one set between every caller of a URL: three people, two files (one per skeleton).
- **State for settings, `useFrame` for motion.** Slider values go through React state into `setMorph`; per-frame changes (the clip, the blink) do not.

Unchecking "Show the people" drops the renderer's geometry count to 0, and checking it again brings back the same counts, with the clips playing (checked headless through `renderer.info.memory`).

## Playing a clip

In `src/App.jsx`, each `<Person>` does this with its own copy of the avatar (shortened here: the example also stops a load that is still running when the person unmounts):

```jsx
const animator = useRef(null);

useEffect(() => {
  if (!avatar) return;
  const made = new AvatarAnimator(avatar);
  animator.current = made;
  let alive = true;
  // The set of the avatar's skeleton, from animations/ beside the avatars.
  loadClipSet(clipSetUrl(clipSkeletonFor(avatar) ?? 'female', ANIM_BASE)).then((clips) => {
    const found = clips.clipFor(clip, avatar); // 'idle', 'wave', … fitted to this body
    if (alive && found) made.play(found);
  });
  return () => {
    alive = false;
    made.dispose();
    animator.current = null;
  };
}, [avatar, clip]);

useFrame((_, delta) => animator.current?.update(delta));
```

`useFrame` hands over the seconds since the last frame, which is what `update` takes. To play one clip and go back to another, `made.play(wave, { then: idle })`.

## With drei's `useGLTF` instead

`useGLTF(url, false, true)` loads with drei's meshopt decoder. drei caches the result and shares it between components, so clone it with `SkeletonUtils.clone(gltf.scene)` per instance and do not dispose the cached original yourself; wrapping it with the library's `avatarFromGltf` would make the `Avatar` the owner and free resources drei still holds.

Clips play on such a clone as they do on an `Avatar`: `AvatarAnimator`, `clipSkeletonFor` and `clipFor` take any object whose descendants are the bones. This example does not depend on drei, so the component below is not part of it. It was run in a copy of this example with `@react-three/drei` 10.7.9, under StrictMode and Suspense: two people from one cached file played different clips.

```jsx
import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import { AvatarAnimator, clipSetUrl, clipSkeletonFor, loadClipSet } from 'rocketbox-threejs';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

// Inside a <Suspense>: useGLTF suspends while the file loads.
function DreiPerson({ url, clip, ...props }) {
  const gltf = useGLTF(url, false, true); // no Draco, meshopt on; cached and shared by drei
  const [scene, setScene] = useState(null);
  const animator = useRef(null);

  useEffect(() => {
    // Own bones for this person; geometry, materials and textures stay shared with drei's cache.
    const copy = clone(gltf.scene);
    // What loadAvatar's `hair` option does. The materials are shared, so this reaches every copy.
    copy.traverse((object) => {
      if (!object.isMesh || !object.material.transparent) return;
      object.material.alphaTest = 0.02;
      object.renderOrder = 1;
    });
    const made = new AvatarAnimator(copy);
    animator.current = made;
    setScene(copy);
    let alive = true;
    loadClipSet(clipSetUrl(clipSkeletonFor(copy) ?? 'female', '/avatars/animations/')).then((clips) => {
      const found = clips.clipFor(clip, copy);
      if (alive && found) made.play(found);
    });
    return () => {
      alive = false;
      made.dispose();
      animator.current = null;
      // Each clone has its own skeleton, and with it a bone texture on the GPU: free it.
      // Everything else belongs to drei's cache.
      copy.traverse((object) => object.skeleton?.dispose());
    };
  }, [gltf, clip]);

  useFrame((_, delta) => animator.current?.update(delta));
  return scene ? <primitive object={scene} dispose={null} {...props} /> : null;
}
```

Do not leave out `skeleton.dispose()`: without it, hiding and showing three people added 9 textures to `renderer.info.memory` each time (28, 37, 46); with it the count came back to 28 every time. The geometry and the image textures stay loaded while the people are hidden, because drei's cache keeps them.

## Where the files come from

The base URL is, in order: `?base=<url>` on the page URL, the `VITE_AVATAR_BASE` environment variable at build time, or `./avatars/` (`public/avatars/` in development, `dist/avatars/` after a build).

The `.glb` files are in the [release zips](https://github.com/ch-bas/rocketbox-threejs/releases) and on the project's site: `https://ch-bas.github.io/rocketbox-threejs/` works as the base URL, from any origin.

## Versions

React 19.3.1, React Three Fiber 9.8.2, three.js 0.188.0, Vite 8.4.5. React Three Fiber 9.8 still uses `THREE.Clock` internally, so three 0.188 logs a deprecation warning once; it is harmless.
