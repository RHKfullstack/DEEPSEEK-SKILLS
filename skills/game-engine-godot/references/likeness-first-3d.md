# Likeness-first 3D hero path (owner-approved preview 2026-12-16)

Use this path when the owner already has a drawn/Dola Seedream character and wants the game model to
look like that picture (intact body, anime/cartoon reading, no sliced 2D cutout). The first approved
reference case is **Lumi, the Aether Squire**, built from the owner's `01_guard_stance.jpg`.

## What the owner approved

- The **v6 look**, not the earlier procedural low-poly KayKit restyle and not the raw glossy PBR render.
- v6 means: source likeness from the Dola drawing, warm porcelain-peach cleaned skin, hand-drawn-looking
  painted detail retained, thick dark-navy outer silhouette ink, restrained interior lines, pale blue
  painted-paper background, and a gentle boneless Idle preview.
- Approval covers the **look/preview**. Do not call the final model rigged, retopologised, hand-painted,
  or production-ready until those steps are actually done and re-approved.

## Working pipeline

1. **One clean concept**: generate/choose a single full-body reference with the whole character visible
   (silver-lilac bob and ahoge, large blue eyes, silver-blue armor, royal-blue cape, one ornate crystal
   sword). The pose should be usable for the first idle: sword held up-left, feet planted.
2. **Real image-to-3D, never a restyled unrelated base**: send that raster to an image-to-3D model the
   owner has agreed to use. For the approved case: `mcp__imgen__generate_3d`, model
   `hyper3d-gen2-260112`, provider `byteplus`, `detail: high`, `format: glb`, with the reference as a
   `data:image/jpeg;base64,...` URL. The call returned a 46.8MB GLB, one posed surface with 803,439
   vertices and diffuse/normal/metallic-roughness maps embedded. Record provider usage; that run
   reported 30,000 tokens. Keep the raw GLB untouched and hash it.
3. **Do not ship raw mesh**: it is a static fused high-poly posed sculpt with baked texture noise. Preserve
   it as likeness/sculpt source for retopology, clean UVs, hand-painted maps and real rigging.
4. **Cleaned skin is a real asset edit**: extract the 2048x2048 diffuse atlas and its bufferView, detect
   warm skin islands in HSV, denoise only those (bilateral + smooth + warm ivory-peach lift + highlight
   compression), preserve normal/ORM and geometry, and append the new PNG as a new bufferView in a new
   GLB. The approved case produced `LumiCleanSkin_rawmesh_v5.glb` (49.99MB). Verify by rendering the new
   GLB itself, not a 2D overlay. Say “cleaned skin texture embedded”; it is not full retexturing.
5. **Cel presentation**: in Godot use an unshaded `ShaderMaterial` sampling the diffuse atlas, with soft
   geometric-normal shading, saturation/contrast lift, cool rim tint and no blown PBR highlights.
   PBR lights/tonemap on the raw model made skin/greaves look plastic and washed out.
6. **Ink hierarchy**
   - Outer silhouette: render RGBA with transparent background; take foreground alpha > 0.25, keep the
     largest connected component, Euclidean dilate ~3.1px at 1024 (anti-aliased distance falloff), draw
     dark navy-indigo ink behind the character. This is the clean outer outline.
   - Interior: do NOT run Canny/Sobel on every colour/luma gradient. On a dense generated mesh it makes
     scratchy grey doodles over armor highlights, gems and skin. Do NOT use an inverted-hull `next_pass`
     on high-poly noisy normals: it produces speckles and misaligns when vertices are deformed. If subtle
     interior ink is wanted, black-hat only narrow dark strokes already painted on the texture (armor
     seams, hair separations, fuller), keep opacity low (~0.24), and suppress added ink inside face and
     skin islands. The original painted lashes, iris detail and mouth should remain.
   - Zoom crops of face, hands, armor and hair are mandatory review. If they look dirty, reject the pass.
7. **Compositing**: put rendered RGBA over pale cool painted-paper gradient; in preview post-process keep
   cleaned foreground alpha on top of outer ink. For production/game runtime, bake or port these effects
   into real materials; an offline composite is only a preview.
8. **Idle before rig**: when only the preview is required, a custom Godot vertex shader can add subtle
   secondary motion by region weights: breath rise from anchored feet, tiny chest expansion, gentle
   head yaw/pitch around the neck, ahoge/hair-tip lag, cape wave stronger toward the hem on back-facing
   vertices. Keep amplitudes small. This is **boneless vertex deformation**, not skeletal animation.
   Do not attach an undeformed outline `next_pass` to a deformed mesh; it z-fights/ghosts.
9. **Review and approval**: show a short MP4/GIF and zoomed stills. Record the owner's actual approval in
   their own words. Only then update installed plugins/repositories. Never push just because a script
   exited 0.

## Motion tools installed on the owner's workstation

- `vid2anim 0.1.1` at `C:\Users\admin\GameTools\venvs\vid2anim\Scripts\vid2anim.exe`: verified with
  upstream `ybot.glb` + `dance_urban.mp4` on MediaPipe CPU: 281 frames, 63 animated tracks, 25.02s.
  DWPose/GVHMR and GPU extras were not verified; do not claim them.
- `blender-mcp-cli 1.6.2` at `C:\Users\admin\GameTools\venvs\blender-mcp-cli\Scripts\blender-mcp-cli.exe`:
  matching add-on installed/enabled in Blender 5.3.1; localhost port 9876 connected; scene info and
  `code exec` returned `DSH_BLENDER_OK 5.3.1 3`. Localhost socket has no TLS/auth; never expose it.
  Requires Blender GUI running with the add-on; optional external integrations were disabled.
- These tools move/retarget an existing rig; they do not create a clean rigged anime mesh from one
  picture, clean baked texture noise, or replace retopology/texture painting.

## Known limits to tell the owner up front

- Single-view Hyper3D gives strong silhouette/likeness but noisy painted internal detail, soft face,
  unclear fingers, and one fused posed mesh. Image-to-3D fidelity is not hand-drawn line quality.
- Automatic filters/outliners reach a ceiling. Further quality requires manual retopology, clean UV,
  hand-painted skin/armor/cape maps, deliberate line layers, rigging and animation. Never present a
  procedural sphere/cone substitute or unrelated low-poly restyle as the drawn character.
- No GitHub push until the owner explicitly approves the result; approval of v6 is for the look, not
  automatic approval of every future asset or production-ready claim.
