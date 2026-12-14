extends Node3D
## A duel that reads everything the owner decides from design.json: the cast, the look, the place, the words.
##   godot --path . -- --lineup <file.png>   one picture of the whole cast, for the owner's yes before the game is built
##   godot --path . -- --demo                the computer plays both sides and the game ends by itself

var design: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://design.json"))
var look := Look.new(design.look)
var demo := OS.get_cmdline_user_args().has("--demo")
var hero: Fighter
var foe: Fighter
var brains: Array[Brain] = []
var round_no := 0
var busy := 0.0
var over := false
var shake := 0.0
var camera := Camera3D.new()
var hud: Control
var fires: Array = []
var bolts: Array = []
var sounds := {}
var soft := GradientTexture2D.new()
var _aim := Vector3.ZERO
var _from := Vector3.ZERO
var _turned := Vector3.RIGHT

func _ready() -> void:
	soft.fill = GradientTexture2D.FILL_RADIAL; soft.fill_from = Vector2(0.5, 0.5); soft.fill_to = Vector2(0.5, 0.0); soft.gradient = Gradient.new(); soft.gradient.offsets = PackedFloat32Array([0.0, 0.45, 1.0]); soft.gradient.colors = PackedColorArray([Color.WHITE, Color(1, 1, 1, 0.45), Color(1, 1, 1, 0)])
	look.light(self); camera.fov = 42; add_child(camera); camera.make_current()
	var at := OS.get_cmdline_user_args().find("--lineup")
	if at >= 0: _line_up(OS.get_cmdline_user_args()[at + 1]); return
	if demo: seed(11)
	_keys(); _place()
	hero = _enter(design.player, Vector3(0, 0, 3.4), PI); hero.add_to_group("player"); hud.hero = hero
	if demo: brains.append(Brain.new(hero, 0.8))
	_challenge()

# ---- the line-up: the cast side by side, so the owner judges the design before the game is built -------
func _line_up(file: String) -> void:
	for l in find_children("*", "DirectionalLight3D", true, false): l.light_energy *= 0.3
	for a in [[-28, 24, 0.8], [-12, -50, 0.3]]:      # a light from the front and one from the side, whatever hour the game plays in
		var lamp := DirectionalLight3D.new(); lamp.rotation_degrees = Vector3(a[0], a[1], 0); lamp.light_energy = a[2]; lamp.light_color = look.color("key").lerp(Color.WHITE, 0.6); lamp.shadow_enabled = a[2] > 0.5; add_child(lamp)
	var names: Array = design.cast.keys(); var tall := 0.0; var at := 0.0
	for n in names: tall = maxf(tall, design.cast[n].height)
	for n in names:
		var kit: Dictionary = design.cast[n]; var half: float = kit.height * 0.5; at += half; var b := LivingBody.new().setup(kit, look); b.position = Vector3(at, 0, 0); b.rotation.y = 0.35; add_child(b); at += half
		for i in 20 + names.find(n) * 9: b.advance(1.0 / 60.0)
	var floor_ := MeshInstance3D.new(); floor_.mesh = PlaneMesh.new(); floor_.mesh.size = Vector2(80, 80); var m := StandardMaterial3D.new(); m.albedo_color = look.color("sky_low").lightened(0.15); m.roughness = 1.0; floor_.material_override = m; add_child(floor_)
	var far := maxf(at / 1.12, tall * 1.7); camera.position = Vector3(at / 2, tall * 0.62, far); camera.look_at(Vector3(at / 2, tall * 0.5, 0))
	for i in 12: await get_tree().process_frame
	DirAccess.make_dir_recursive_absolute(file.get_base_dir()); get_viewport().get_texture().get_image().save_png(file); print("LINEUP %s cast=%s" % [file, names]); get_tree().quit()

# ---- keys and place -------------------------------------------------------------------------------
func _keys() -> void:
	for action in design.controls:
		if InputMap.has_action(action): InputMap.erase_action(action)
		InputMap.add_action(action)
		for k: String in design.controls[action]:
			if k.begins_with("Mouse "): var e := InputEventMouseButton.new(); e.button_index = {"Mouse Left": MOUSE_BUTTON_LEFT, "Mouse Right": MOUSE_BUTTON_RIGHT, "Mouse Middle": MOUSE_BUTTON_MIDDLE}[k]; InputMap.action_add_event(action, e)
			else: var e := InputEventKey.new(); e.physical_keycode = OS.find_keycode_from_string(k); InputMap.action_add_event(action, e)

func _place() -> void:
	if AudioServer.get_bus_effect_count(0) == 0: var lid := AudioEffectHardLimiter.new(); lid.ceiling_db = -1.5; AudioServer.add_bus_effect(0, lid)
	for f in (DirAccess.get_files_at("res://audio") if DirAccess.dir_exists_absolute("res://audio") else PackedStringArray()):
		var plain := f.trim_suffix(".import").trim_suffix(".remap")
		if plain.ends_with(".wav"): sounds[plain.get_basename()] = load("res://audio/" + plain)
	var stage: Node3D = load(design.stage.model).instantiate(); add_child(stage); look.paint(stage)
	for f in stage.find_children("Fire_*", "", true, false):
		var lamp := OmniLight3D.new(); lamp.light_color = look.color("fire"); lamp.omni_range = 12.0; lamp.omni_attenuation = 1.3; lamp.shadow_enabled = true; lamp.position = f.global_position + Vector3(0, 0.55, 0); add_child(lamp); fires.append([lamp, randf() * 9.0])
		_burn(self, f.global_position, 70, 0.62, 0.36, Vector3(0, 2.3, 0), Color(look.color("fire"), 0.5), 0.17); _burn(self, f.global_position, 12, 2.6, 0.045, Vector3(0.2, 1.6, 0.1), look.color("fire"), 0.3)
	if design.get("music", "") != "":
		var music := AudioStreamPlayer.new(); music.stream = load(design.music); music.volume_db = -15; music.finished.connect(music.play); add_child(music); music.play()
	var layer := CanvasLayer.new(); add_child(layer); hud = preload("res://scripts/hud.gd").new(); hud.look = look; hud.set_anchors_preset(Control.PRESET_FULL_RECT); hud.mouse_filter = Control.MOUSE_FILTER_IGNORE; layer.add_child(hud)
	if not demo: hud.help = "     ".join(design.controls.keys().map(func(a): return "%s  %s" % [design.controls[a][0], a.replace("move_", "").replace("_", " ")]))

func _dot(size: float) -> QuadMesh:
	var q := QuadMesh.new(); q.size = Vector2(size, size); var s := StandardMaterial3D.new(); s.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; s.blend_mode = BaseMaterial3D.BLEND_MODE_ADD; s.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	s.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES; s.billboard_keep_scale = true; s.vertex_color_use_as_albedo = true; s.albedo_texture = soft; s.albedo_color = Color(1.5, 1.5, 1.5); q.material = s
	return q

func _curve(points: Array) -> CurveTexture:
	var c := Curve.new(); for p in points: c.add_point(p)
	var t := CurveTexture.new(); t.curve = c
	return t

func _burn(to: Node3D, at: Vector3, count: int, life: float, size: float, drift: Vector3, tint: Color, spread: float) -> GPUParticles3D:
	var p := GPUParticles3D.new(); p.amount = count; p.lifetime = life; p.preprocess = life; p.position = at; var m := ParticleProcessMaterial.new(); m.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE; m.emission_sphere_radius = spread
	m.direction = drift.normalized(); m.spread = 14; m.initial_velocity_min = drift.length() * 0.6; m.initial_velocity_max = drift.length(); m.gravity = Vector3.ZERO; m.scale_min = 0.6; m.scale_max = 1.2; m.turbulence_enabled = true; m.turbulence_noise_strength = 0.5; m.turbulence_influence_min = 0.03; m.turbulence_influence_max = 0.12
	var fade := Gradient.new(); fade.offsets = PackedFloat32Array([0, 0.15, 0.6, 1]); fade.colors = PackedColorArray([Color(tint, 0), tint, Color(tint.r * 0.8, tint.g * 0.5, tint.b * 0.4, tint.a * 0.6), Color(tint.darkened(0.8), 0)]); var ramp := GradientTexture1D.new(); ramp.gradient = fade; m.color_ramp = ramp
	m.scale_curve = _curve([Vector2(0, 0.7), Vector2(0.2, 1), Vector2(1, 0.15)]); p.process_material = m; p.draw_pass_1 = _dot(size); p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; to.add_child(p)
	return p

func _sparks(at: Vector3, tint: Color, count: int, speed: float) -> void:
	var p := GPUParticles3D.new(); p.one_shot = true; p.explosiveness = 1.0; p.amount = count; p.lifetime = 0.5; p.position = at; var m := ParticleProcessMaterial.new(); m.spread = 180; m.initial_velocity_min = speed * 0.3; m.initial_velocity_max = speed; m.gravity = Vector3(0, -9, 0); m.damping_min = 3; m.damping_max = 6; m.color = tint; m.scale_min = 0.5; m.scale_max = 1.4
	m.scale_curve = _curve([Vector2(0, 1), Vector2(1, 0)]); p.process_material = m; p.draw_pass_1 = _dot(0.16); add_child(p); p.emitting = true
	var lamp := OmniLight3D.new(); lamp.light_color = tint; lamp.light_energy = 5; lamp.omni_range = 4; lamp.position = at; add_child(lamp); var t := create_tween(); t.tween_property(lamp, "light_energy", 0.0, 0.18); t.tween_callback(lamp.queue_free); t.tween_interval(0.6); t.tween_callback(p.queue_free)

func _sound(which: String, at: Vector3, db := 0.0) -> void:
	if not sounds.has(which): return
	var s := AudioStreamPlayer3D.new(); s.stream = sounds[which]; s.volume_db = db; s.pitch_scale = randf_range(0.9, 1.12); s.unit_size = 14; s.position = at; add_child(s); s.play(); s.finished.connect(s.queue_free)

func _note(what: String) -> void: if demo: print("DEMO %.2f %s" % [Engine.get_physics_frames() / 60.0, what])

# ---- the people -----------------------------------------------------------------------------------
func _enter(who: String, at: Vector3, yaw: float) -> Fighter:
	var f := Fighter.new().setup(who, design.cast[who], look, design.stage.ring); f.name = who if hero == null else "%s_%d" % [who, round_no + 1]; f.position = at; f.rotation.y = yaw; add_child(f)
	f.landed.connect(func(p: Vector3, power: float, blocked: bool):
		_note("%s %s %.0f" % [who, "blocks" if blocked else "takes", power]); _sparks(p, look.color("hero") if blocked else look.color("fire"), 18 if blocked else int(14 + power), 6.0 if blocked else 5.0 + power * 0.15); shake = maxf(shake, 0.05 if blocked else power * 0.011); _sound("crit" if power > 18 and not blocked else "hit", p, -4))
	f.swung.connect(func(heavy: bool): _sound("whoosh", f.global_position, -5 if heavy else -9)); f.cast.connect(func(from: Vector3, power: float): _throw(f, from, power)); f.fell.connect(_fallen)
	return f

func _challenge() -> void:
	foe = _enter(design.foes[round_no], Vector3(0, 0, -3.8) if round_no == 0 else hero.global_position * -0.6 + Vector3(0, 0, -2.5), 0.0); hero.face(foe); foe.face(hero); hud.foe = foe
	brains = brains.filter(func(b: Brain): return b.me == hero); var b := Brain.new(foe, foe.kit.get("wit", 0.3)); b.wait = 1.6; brains.append(b)
	_note("%s enters" % foe.id); hud.say(foe.kit.title, design.words.enter % [round_no + 1, design.foes.size()]); hero.hp = minf(hero.kit.hp, hero.hp + hero.kit.hp * 0.35)
	if _aim == Vector3.ZERO: _frame(1.0)

func _fallen(who: Fighter) -> void:
	_note("%s falls, %s at %d hp" % [who.id, hero.id, hero.hp]); _sound("death", who.global_position, -2); shake = 0.3; Engine.time_scale = 0.35; busy = 3.4; get_tree().create_timer(0.9, true, false, true).timeout.connect(func(): Engine.time_scale = 1.0)
	if who == hero: over = true; hud.say(design.words.lose, design.words.lose_sub); return
	round_no += 1; get_tree().create_timer(1.5).timeout.connect(func(): if hero.alive(): hero.cheer())
	if round_no == design.foes.size(): over = true; hud.say(design.words.win, design.words.win_sub); _sound("levelup", hero.global_position)

func _throw(by: Fighter, from: Vector3, power: float) -> void:
	_note("%s throws" % by.id); var b := Node3D.new(); b.position = from; add_child(b); var lamp := OmniLight3D.new(); lamp.light_color = look.color("fire"); lamp.light_energy = 6; lamp.omni_range = 6; b.add_child(lamp)
	var core := MeshInstance3D.new(); core.mesh = _dot(0.9); b.add_child(core); var tail := _burn(b, Vector3.ZERO, 40, 0.45, 0.5, Vector3(0, 0.6, 0), look.color("fire"), 0.1); tail.preprocess = 0; tail.local_coords = false
	bolts.append({"node": b, "go": (by.foe.global_position + Vector3(0, by.foe.kit.height * 0.5, 0) - from).normalized() * 10.5, "by": by, "power": power, "life": 1.6}); _sound("skill", from, -5)

func _fly(dt: float) -> void:
	for b in bolts:
		b.node.position += b.go * dt; b.life -= dt; var t: Fighter = b.by.foe if is_instance_valid(b.by) else null
		if t and t.alive() and b.node.position.distance_to(t.global_position + Vector3(0, t.kit.height * 0.5, 0)) < 0.75 and t.take(b.power, b.node): b.life = 0.0
		if b.life <= 0.0: _sparks(b.node.position, look.color("fire"), 26, 6.0); b.node.queue_free()
	bolts = bolts.filter(func(b): return b.life > 0.0)

# ---- every tick -----------------------------------------------------------------------------------
func _physics_process(dt: float) -> void:
	if hero == null: return
	if not demo: _hands()
	for b in brains: b.tick(dt)
	_fly(dt)
	# The demo must show the whole cast. This line in the log also says that the game is hard: the computer needed help.
	if demo and hero.alive() and hero.hp < hero.kit.hp * 0.3: hero.hp = hero.kit.hp * 0.7; _note("%s is healed, so that everyone is seen" % hero.id)
	if busy > 0.0:
		busy -= dt
		if busy <= 0.0:
			if not over: foe.queue_free(); _challenge()
			elif demo: get_tree().quit()
	for f in fires: f[1] += dt; f[0].light_energy = 3.4 + sin(f[1] * 11.0) * 0.35 + sin(f[1] * 23.7) * 0.3 + sin(f[1] * 5.3) * 0.3
	_frame(dt)

func _hands() -> void:
	var f := (-camera.global_basis.z * Vector3(1, 0, 1)).normalized(); var r := (camera.global_basis.x * Vector3(1, 0, 1)).normalized()
	hero.wish.move = f * Input.get_axis("move_back", "move_forward") + r * Input.get_axis("move_left", "move_right"); hero.wish.guard = InputMap.has_action("guard") and Input.is_action_pressed("guard")

func _unhandled_input(e: InputEvent) -> void:
	if demo or hero == null or e.is_echo(): return
	for action: String in design.controls:      # only the keys this game has
		if not e.is_action_pressed(action): continue
		match action:
			"attack": hero.wish.attack = true
			"dodge": hero.wish.dodge = true
			"restart": Engine.time_scale = 1.0; get_tree().reload_current_scene()
			"quit": get_tree().quit()

## Beside the fight and a little behind the player, on the open side, so both faces and both blades stay readable.
func _frame(dt: float) -> void:
	var a := hero.global_position; var b := foe.global_position if is_instance_valid(foe) else a + Vector3(0, 0, -3); var gap := a.distance_to(b); var ahead := (b - a).normalized() if gap > 0.2 else Vector3(0, 0, -1); var side := ahead.cross(Vector3.UP); var mid := a.lerp(b, 0.5) * Vector3(1, 0, 1); var tall: float = hero.kit.height; var ring: float = design.stage.ring
	if side.dot(_turned) < 0.0: side = -side
	if (mid + side * 5.0).length() > (mid - side * 5.0).length() + 2.5: side = -side
	_turned = side; var first := _aim == Vector3.ZERO
	var aim := a.lerp(b, 0.5) + Vector3(0, tall * 0.48, 0); var from := a.lerp(b, 0.42) - ahead * (1.5 + gap * 0.16) + side * (tall * 1.95 + gap * 0.52) + Vector3(0, tall * 0.68 + gap * 0.16, 0)
	var flat := Vector2(from.x, from.z); if flat.length() > ring + 0.2: flat = flat.normalized() * (ring + 0.2); from = Vector3(flat.x, from.y + 0.4, flat.y)
	_aim = aim if first else _aim.lerp(aim, 1.0 - exp(-7.0 * dt)); _from = from if first else _from.lerp(from, 1.0 - exp(-3.2 * dt)); shake = move_toward(shake, 0.0, dt * 0.9)
	camera.position = _from + Vector3(randf_range(-1, 1), randf_range(-1, 1), randf_range(-1, 1)) * shake * 0.5; camera.look_at(_aim)
