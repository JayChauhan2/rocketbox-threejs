# Loader from a CDN

One `index.html`, no install and no build step: three.js (pinned to 0.188.0) and the `rocketbox-threejs` loader (pinned to 0.3.0), both from jsDelivr through one import map. `loadAvatar` loads one avatar, `loadClipSet` its clip set, and `AvatarAnimator` plays `idle`; the button plays `wave` once and goes back to `idle`.

![Screenshot](screenshot.jpg)

## Run it

The page needs a web server (module scripts do not load from `file://`) and the avatar files next to it:

```
cdn-library/
  index.html
  avatars/Female_Adult_01.mid.glb
  avatars/animations/rocketbox-anims-female.glb
```

From this folder, fetch them from the project site and serve the page:

```bash
node ../fetch-avatars.mjs cdn-library
npx serve .                                      # any static server works
```

Then open the URL it prints. Or skip the download and add `?base=https://ch-bas.github.io/rocketbox-threejs/` to that URL.

## Where the files come from

`AVATAR_BASE` defaults to `./avatars/`; the clip sets are in `animations/` under it. Add `?base=<url>` to the page URL to load from another folder or server, for example `?base=http://localhost:8080/` when serving the build's `out/` folder there (that server must allow cross-origin requests).

Download `.glb` files from the project's [GitHub releases](https://github.com/ch-bas/rocketbox-threejs/releases) (or add `?base=https://ch-bas.github.io/rocketbox-threejs/` to the page URL), or build them from source (see the main README).

## What to look at

- The import map: `three`, `three/addons/` and `rocketbox-threejs` are in the same `<script type="importmap">`, so the page has one copy of three.js. Do not use jsDelivr's `+esm` bundle (`rocketbox-threejs@…/+esm`): it brings its own second copy of `three`, and objects from the two copies do not mix.
- Both versions are exact. When you move the `rocketbox-threejs` pin to a newer release, check the three.js version it is tested with.
- `clipSetUrl(clipSkeletonFor(avatar), …)` picks the clip set that fits the avatar's skeleton, and `clips.clipFor('wave', avatar)` the clip in it.
- `animator.play(wave, { then: idle })` plays the wave once and returns to `idle` with no `finished` listener.
- The small classic script before the module script: a module script whose imports cannot be fetched never runs, so that script is what reports a blocked CDN.
