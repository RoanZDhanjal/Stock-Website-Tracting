three.galaxy.min.js is a minified bundle of the parts of three.js r188 (https://threejs.org, MIT license, see LICENSE)
that the Galaxy page uses, built with esbuild as a global `THREE`. Loaded only on the Galaxy page and the Home preview.

To rebuild it (for example after adding something to galaxy.js):
  npm install three@0.188.0 esbuild
  # entry.js:  export { Scene, PerspectiveCamera, WebGLRenderer, ... } from "three";   (the names galaxy.js uses)
  npx esbuild entry.js --bundle --minify --format=iife --global-name=THREE --outfile=three.galaxy.min.js
