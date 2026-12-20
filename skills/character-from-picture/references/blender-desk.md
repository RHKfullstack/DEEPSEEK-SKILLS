# The sheet behind the model in Blender

Part of the `character-from-picture` skill.

Put the four views of `refs/<id>/turnaround/` behind the model as reference pictures, the same size as the model is
filmed at, so that tracing over them is building to the sheet. Run this in Blender with your height `H` in Blender
units:

```python
import bpy, math
H = 1.8                         # the height of the character in Blender units
s = 576 / H                     # canvas pixels per unit: the body is 576 px tall on the 768 x 640 canvas
for view, rot_z, at in (("front", 0, (0, 2, 0)), ("left", 90, (-2, 0, 0)), ("right", -90, (2, 0, 0)), ("back", 180, (0, -2, 0))):
    img = bpy.data.images.load(bpy.path.abspath(f"//../refs/<id>/turnaround/{view}.png"))
    e = bpy.data.objects.new(f"ref_{view}", None)
    e.empty_display_type = "IMAGE"; e.data = img
    e.empty_display_size = 768 / s
    e.location = (at[0], at[1], (320 - 32) / s)          # the canvas middle row sits 288 px above the feet
    e.rotation_euler = (math.radians(90), 0, math.radians(rot_z))
    e.empty_image_depth = "BACK"; e.use_empty_image_alpha = True; e.color[3] = 0.5
    e.show_empty_image_perspective = False; e.show_empty_image_only_axis_aligned = True
    bpy.context.scene.collection.objects.link(e)
```

Blender's own "Right" view (numpad 3) looks from +X, so it shows the character's **left** side. Its "Left" view
(ctrl numpad 3) shows the right side.
