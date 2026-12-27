# State Assembly

The homepage loads `public/state-assembly.glb` using Three.js and WebGL 2. Drag or use the arrow keys to orbit. Home resets the view. Each stage selects a central plane. Turn red layer rotates its nine pieces. Rendering stops at rest. Reduced motion applies turns immediately. The SVG fallback also works without WebGL or when loading fails.

The editable Blender file stays local. From `explorer/`, run `blender --background --factory-startup --python-exit-code 1 --python art/build_cube.py` to generate `art/State Assembly.blend` and the published GLB. Back up any manual edits first because this replaces both files. Keep the Module_ names, assembly parent and material names when re-exporting.

Run `npm run build` then `npx playwright test -c playwright.assembly.config.ts` to check the production viewer.
