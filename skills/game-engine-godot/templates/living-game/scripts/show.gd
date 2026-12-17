class_name Show
extends Node3D
## What every scene of the game needs: the owner's design, the light, the place, sparks, fire, sound, and the line-up.

var design: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://design.json"))
var look := Look.new(design.look)
var demo := OS.get_cmdline_user_args().has("--demo")
var camera := Camera3D.new()
var shake := 0.0
var fires: Array = []
var sounds := {}
var soft := GradientTexture2D.new()
var _made := {}                  # one grain of light of each size, kept: the last one that goes takes its built shader along, and a browser freezes on the next

## Lights the scene. False when only the line-up picture was asked for.
func raise() -> bool:
	soft.fill = GradientTexture2D.FILL_RADIAL; soft.fill_from = Vector2(0.5, 0.5); soft.fill_to = Vector2(0.5, 0.0); soft.gradient = Gradient.new(); soft.gradient.offsets = PackedFloat32Array([0.0, 0.45, 1.0]); soft.gradient.colors = PackedColorArray([Color.WHITE, Color(0.45, 0.45, 0.45), Color.BLACK])
	if look.plain: soft.gradient.offsets = PackedFloat32Array([0.0, 0.3, 0.75]); soft.gradient.colors = PackedColorArray([Color.WHITE, Color(0.1, 0.1, 0.1), Color.BLACK])      # added after the conversion for the screen, faint light looks strong
	look.light(self); camera.fov = 42; add_child(camera); camera.make_current(); add_child(Page.new())
	var shot := OS.get_cmdline_user_args().find("--likeness")
	if shot >= 0: _likeness(OS.get_cmdline_user_args().slice(shot + 1)); return false
	var spot := OS.get_cmdline_user_args().find("--place")
	if spot >= 0: _place_shot(OS.get_cmdline_user_args().slice(spot + 1)); return false
	var at := OS.get_cmdline_user_args().find("--lineup")
	if at >= 0: _line_up(OS.get_cmdline_user_args()[at + 1]); return false
	if demo: seed(11)
	return true

# ---- the line-up: the cast side by side, so the owner judges the design before the game is built -------
func _line_up(file: String) -> void:
	_cast_light()
	var names: Array = design.cast.keys(); var tall := 0.0; var at := 0.0
	for n in names: tall = maxf(tall, design.cast[n].height)
	for n in names:
		var kit: Dictionary = design.cast[n]; var half: float = kit.height * 0.5; at += half; var b := LivingBody.new().setup(kit, look); b.position = Vector3(at, 0, 0); b.rotation.y = 0.35; add_child(b); at += half
		for i in 20 + names.find(n) * 9: b.advance(1.0 / 60.0)
	var floor_ := MeshInstance3D.new(); floor_.mesh = PlaneMesh.new(); floor_.mesh.size = Vector2(80, 80); var m := StandardMaterial3D.new(); m.albedo_color = look.color("sky_low").darkened(0.35); m.roughness = 1.0; floor_.material_override = m; add_child(floor_)
	var seen := get_viewport().get_visible_rect().size; var slope := tan(deg_to_rad(camera.fov / 2)); var far := maxf(at * 0.53 / (slope * seen.x / seen.y), tall * 0.66 / slope) + 0.5; camera.position = Vector3(at / 2, tall * 0.62, far); camera.look_at(Vector3(at / 2, tall * 0.5, 0))
	for i in 12: await get_tree().process_frame
	DirAccess.make_dir_recursive_absolute(file.get_base_dir()); get_viewport().get_texture().get_image().save_png(file); print("LINEUP %s cast=%s" % [file, names]); get_tree().quit()

func _cast_light() -> void:
	for l in find_children("*", "DirectionalLight3D", true, false): l.light_energy *= 0.3
	for a in [[-28, 24, 0.8], [-12, -50, 0.3]]:      # a light from the front and one from the side, whatever hour the game plays in
		var lamp := DirectionalLight3D.new(); lamp.rotation_degrees = Vector3(a[0], a[1], 0); lamp.light_energy = a[2]; lamp.light_color = look.color("key").lerp(Color.WHITE, 0.6); lamp.shadow_enabled = a[2] > 0.5 and not look.plain; add_child(lamp)

# ---- the likeness shots: each character alone, drawn the way the game draws it, held against the owner's picture --
## godot --path . -- --likeness <dir> [width height] writes <dir>/<who>.png for everyone in cast, on clear pixels, with
## the game's shading, outline and light. cast.<who>.view turns and poses it the way the owner's picture shows it:
## {"yaw": degrees towards its own left, "pitch": degrees seen from above, "clip": a clip of its model, "at": seconds into it}.
func _likeness(args: Array) -> void:
	var dir: String = args[0] if args.size() > 0 else ".work/likeness"
	var size := Vector2i(int(args[1]), int(args[2])) if args.size() > 2 else Vector2i(1000, 1300)
	_cast_light()
	var env: Environment = (find_children("*", "WorldEnvironment", true, false)[0] as WorldEnvironment).environment.duplicate()
	env.background_mode = Environment.BG_CLEAR_COLOR; env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY; env.fog_enabled = false; env.volumetric_fog_enabled = false
	var vp := SubViewport.new(); vp.size = size; vp.transparent_bg = true; vp.msaa_3d = Viewport.MSAA_4X; vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS; add_child(vp)
	var eye := Camera3D.new(); eye.projection = Camera3D.PROJECTION_ORTHOGONAL; eye.environment = env; eye.far = 400.0; vp.add_child(eye); eye.current = true
	DirAccess.make_dir_recursive_absolute(dir)
	for who: String in design.cast.keys():
		var kit: Dictionary = design.cast[who]; var view: Dictionary = kit.get("view", {})
		var b := LivingBody.new().setup(kit, look); b.rotation.y = deg_to_rad(float(view.get("yaw", 0.0))); add_child(b)
		if view.has("clip"): b.act(String(view["clip"]))
		var t := 0.0; var until := float(view.get("at", 0.0)) if view.has("clip") else 0.33
		while t < until: b.advance(1.0 / 60.0); t += 1.0 / 60.0
		b.advance(1.0 / 60.0)
		var pitch := deg_to_rad(float(view.get("pitch", 0.0))); var way := Vector3(0, sin(pitch), cos(pitch))
		var box := _bounds(b); var middle := box.get_center(); var tall := maxf(box.size.y, 0.5) * 1.3; var img: Image
		for tries in 5:      # frame it on what was really drawn: a skinned mesh does not know its posed size
			eye.size = tall; eye.look_at_from_position(middle + way * 80.0, middle, Vector3.UP)
			await RenderingServer.frame_post_draw; await RenderingServer.frame_post_draw
			img = vp.get_texture().get_image(); var used := img.get_used_rect()
			if used.size.x == 0: break
			var per := tall / size.y; var off := Vector2(used.position) + Vector2(used.size) / 2.0 - Vector2(size) / 2.0
			var touches := used.position.x <= 0 or used.position.y <= 0 or used.end.x >= size.x or used.end.y >= size.y
			var need := maxf(used.size.y, used.size.x * float(size.y) / size.x) * per * 1.12
			if not touches and absf(need - tall) < tall * 0.04 and off.length() < 3.0: break
			middle += eye.global_basis.x * off.x * per - eye.global_basis.y * off.y * per; tall = need * (1.6 if touches else 1.0)
		var file := dir.path_join(who + ".png"); img.save_png(file); print("LIKENESS-SHOT %s who=%s" % [file, who])
		b.queue_free(); await get_tree().process_frame
	get_tree().quit()

# ---- the place shot: the stage alone, seen from where the owner's picture of it was seen, held against that picture --
## godot --resolution WxH --path . -- --place <file.png> draws the stage with the game's own light, sky and fog and no
## cast, from stage.view: {"from": [x, y, z], "at": [x, y, z], "fov": degrees}.
func _place_shot(args: Array) -> void:
	var file: String = args[0] if args.size() > 0 else ".work/place.png"
	var view: Dictionary = design.stage.get("view", {})
	var stage: Node3D = load(design.stage.model).instantiate(); add_child(stage); look.paint(stage)
	for f in stage.find_children("Fire_*", "", true, false):
		var lamp := OmniLight3D.new(); lamp.light_color = look.color("fire"); lamp.omni_range = 12.0; lamp.omni_attenuation = 1.3; lamp.light_energy = 3.4; lamp.position = f.global_position + Vector3(0, 0.55, 0); add_child(lamp)
	var from: Array = view.get("from", [0, 6, 14]); var at: Array = view.get("at", [0, 1, 0])
	camera.fov = float(view.get("fov", 42.0)); camera.position = Vector3(from[0], from[1], from[2]); camera.look_at(Vector3(at[0], at[1], at[2]))
	for i in 20: await get_tree().process_frame
	DirAccess.make_dir_recursive_absolute(file.get_base_dir()); get_viewport().get_texture().get_image().save_png(file); print("PLACE-SHOT %s" % file); get_tree().quit()

func _bounds(n: Node3D) -> AABB:
	var box := AABB(); var first := true
	for m: MeshInstance3D in n.find_children("*", "MeshInstance3D", true, false):
		if not m.is_visible_in_tree() or m.mesh == null: continue
		var b := m.global_transform * m.get_aabb(); box = b if first else box.merge(b); first = false
	return AABB(n.global_position - Vector3(0.5, 0, 0.5), Vector3(1, 2, 1)) if first else box

# ---- the place --------------------------------------------------------------------------------------
func _place() -> void:
	if AudioServer.get_bus_effect_count(0) == 0: var lid := AudioEffectHardLimiter.new(); lid.ceiling_db = -1.5; AudioServer.add_bus_effect(0, lid)
	for f in (DirAccess.get_files_at("res://audio") if DirAccess.dir_exists_absolute("res://audio") else PackedStringArray()):
		var plain := f.trim_suffix(".import").trim_suffix(".remap")
		if plain.ends_with(".wav"): sounds[plain.get_basename()] = load("res://audio/" + plain)
	var stage: Node3D = load(design.stage.model).instantiate(); add_child(stage); look.paint(stage)
	for f in stage.find_children("Fire_*", "", true, false):
		var lamp := OmniLight3D.new(); lamp.light_color = look.color("fire"); lamp.omni_range = 12.0; lamp.omni_attenuation = 1.3; lamp.shadow_enabled = not look.plain; lamp.position = f.global_position + Vector3(0, 0.55, 0); add_child(lamp); fires.append([lamp, randf() * 9.0])
		_burn(self, f.global_position, 70, 0.62, 0.36, Vector3(0, 2.3, 0), Color(look.color("fire"), 0.5), 0.17); _burn(self, f.global_position, 12, 2.6, 0.045, Vector3(0.2, 1.6, 0.1), look.color("fire"), 0.3)
	if design.get("music", "") != "":
		var music := AudioStreamPlayer.new(); music.stream = load(design.music); music.volume_db = -15; if music.stream is AudioStreamOggVorbis: music.stream.loop = true      # without a gap
		music.finished.connect(music.play); add_child(music); music.play()

func _flicker(dt: float) -> void:
	for f in fires: f[1] += dt; f[0].light_energy = 3.4 + sin(f[1] * 11.0) * 0.35 + sin(f[1] * 23.7) * 0.3 + sin(f[1] * 5.3) * 0.3

# ---- sparks, fire, sound ------------------------------------------------------------------------------
func _dot(size: float) -> QuadMesh:
	if _made.has(size): return _made[size]
	var q := QuadMesh.new(); q.size = Vector2(size, size); var s := StandardMaterial3D.new(); s.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; s.blend_mode = BaseMaterial3D.BLEND_MODE_ADD; s.disable_fog = true      # fog on added light draws the whole square
	s.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES; s.billboard_keep_scale = true; s.vertex_color_use_as_albedo = true; s.albedo_texture = soft; s.albedo_color = Color(1.5, 1.5, 1.5); q.material = s; _made[size] = q
	return q

func _curve(points: Array) -> Curve:
	var c := Curve.new(); for p in points: c.add_point(p)
	return c

## Counted on the processor: a few dozen grains cost nothing there, and a browser needs seconds to build the other kind.
func _burn(to: Node3D, at: Vector3, count: int, life: float, size: float, drift: Vector3, tint: Color, spread: float) -> CPUParticles3D:
	var p := CPUParticles3D.new(); p.amount = count; p.lifetime = life; p.preprocess = life; p.position = at; p.emission_shape = CPUParticles3D.EMISSION_SHAPE_SPHERE; p.emission_sphere_radius = spread
	p.direction = drift.normalized(); p.spread = 14; p.initial_velocity_min = drift.length() * 0.6; p.initial_velocity_max = drift.length(); p.gravity = Vector3.ZERO; p.scale_amount_min = 0.6; p.scale_amount_max = 1.2; p.tangential_accel_min = -2.0 * drift.length(); p.tangential_accel_max = 2.0 * drift.length()
	var fade := Gradient.new(); fade.offsets = PackedFloat32Array([0, 0.15, 0.6, 1]); var lit := tint * tint.a; fade.colors = PackedColorArray([Color.BLACK, lit, Color(lit.r * 0.48, lit.g * 0.3, lit.b * 0.24), Color.BLACK]); p.color_ramp = fade
	p.scale_amount_curve = _curve([Vector2(0, 0.7), Vector2(0.2, 1), Vector2(1, 0.15)]); p.mesh = _dot(size); p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; to.add_child(p)
	return p

func _sparks(at: Vector3, tint: Color, count: int, speed: float) -> void:
	var p := CPUParticles3D.new(); p.one_shot = true; p.explosiveness = 1.0; p.amount = count; p.lifetime = 0.5; p.position = at; p.spread = 180; p.initial_velocity_min = speed * 0.3; p.initial_velocity_max = speed; p.gravity = Vector3(0, -9, 0); p.damping_min = 3; p.damping_max = 6; p.color = tint; p.scale_amount_min = 0.5; p.scale_amount_max = 1.4
	p.scale_amount_curve = _curve([Vector2(0, 1), Vector2(1, 0)]); p.mesh = _dot(0.16); p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(p); p.emitting = true; get_tree().create_timer(1.1).timeout.connect(p.queue_free)
	if look.plain or look.d.shading == "toon": return      # drawn light has hard edges: one spark would paint a disc on the ground
	var lamp := OmniLight3D.new(); lamp.light_color = tint; lamp.light_energy = 5; lamp.omni_range = 4; lamp.position = at; add_child(lamp); var t := create_tween(); t.tween_property(lamp, "light_energy", 0.0, 0.18); t.tween_callback(lamp.queue_free)

## What only this one sounds like, named under "sounds" of its entry in cast, or the sound everyone shares.
func _own(kit: Dictionary, what: String, shared: String) -> String: return kit.get("sounds", {}).get(what, shared)

func _sound(which: String, at: Vector3, db := 0.0) -> void:
	if not sounds.has(which): return
	var s := AudioStreamPlayer3D.new(); s.stream = sounds[which]; s.volume_db = db; s.pitch_scale = randf_range(0.9, 1.12); s.unit_size = 14; s.position = at; add_child(s); s.play(); s.finished.connect(s.queue_free)

func _note(what: String) -> void: if demo: print("DEMO %.2f %s" % [Engine.get_physics_frames() / 60.0, what])
