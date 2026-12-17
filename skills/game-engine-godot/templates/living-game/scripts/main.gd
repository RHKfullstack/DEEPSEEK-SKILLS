extends Show
## A duel that reads everything the owner decides from design.json: the cast, the look, the place, the words.
##   godot --path . -- --lineup <file.png>   one picture of the whole cast, for the owner's yes before the game is built
##   godot --path . -- --likeness <dir>      each character alone as the game draws it, for check-likeness.mjs
##   godot --path . -- --demo                the computer plays both sides and the game ends by itself

var hero: Fighter
var foe: Fighter
var brains: Array[Brain] = []
var round_no := 0
var busy := 0.0
var over := false
var hud: Control
var bolts: Array = []
var _aim := Vector3.ZERO
var _from := Vector3.ZERO
var _turned := Vector3.RIGHT

func _ready() -> void:
	if not raise(): return      # the line-up was asked for, not the game
	_keys(); _place(); _words()
	hero = _enter(design.player, Vector3(0, 0, 3.4), PI); hero.add_to_group("player"); hud.hero = hero
	if demo: brains.append(Brain.new(hero, 0.8))
	_challenge()

# ---- keys and words -------------------------------------------------------------------------------
func _keys() -> void:
	for action in design.controls:
		if InputMap.has_action(action): InputMap.erase_action(action)
		InputMap.add_action(action)
		for k: String in design.controls[action]:
			if k.begins_with("Mouse "): var e := InputEventMouseButton.new(); e.button_index = {"Mouse Left": MOUSE_BUTTON_LEFT, "Mouse Right": MOUSE_BUTTON_RIGHT, "Mouse Middle": MOUSE_BUTTON_MIDDLE}[k]; InputMap.action_add_event(action, e)
			else: var e := InputEventKey.new(); e.physical_keycode = OS.find_keycode_from_string(k); InputMap.action_add_event(action, e)

func _words() -> void:
	var layer := CanvasLayer.new(); add_child(layer); hud = preload("res://scripts/hud.gd").new(); hud.look = look; hud.set_anchors_preset(Control.PRESET_FULL_RECT); hud.mouse_filter = Control.MOUSE_FILTER_IGNORE; layer.add_child(hud)
	if not demo: hud.help = "     ".join(design.controls.keys().map(func(a): return "%s  %s" % [design.controls[a][0], a.replace("move_", "").replace("_", " ")]))

# ---- the people -----------------------------------------------------------------------------------
func _enter(who: String, at: Vector3, yaw: float) -> Fighter:
	var f := Fighter.new().setup(who, design.cast[who], look, design.stage.ring); f.name = who if hero == null else "%s_%d" % [who, round_no + 1]; f.position = at; f.rotation.y = yaw; add_child(f)
	f.landed.connect(func(p: Vector3, power: float, blocked: bool):
		_note("%s %s %.0f" % [who, "blocks" if blocked else "takes", power]); _sparks(p, look.color("hero") if blocked else look.color("fire"), 18 if blocked else int(14 + power), 6.0 if blocked else 5.0 + power * 0.15); shake = maxf(shake, 0.05 if blocked else power * 0.011); _sound(_own(f.foe.kit if f.foe else {}, "attack", "hit"), p, -4); if power > 18 and not blocked: _sound("crit", p, -4))
	f.swung.connect(func(heavy: bool): _sound(_own(f.kit, "swing", "whoosh"), f.global_position, -5 if heavy else -9)); f.cast.connect(func(from: Vector3, power: float): _throw(f, from, power)); f.fell.connect(_fallen)
	return f

func _challenge() -> void:
	foe = _enter(design.foes[round_no], Vector3(0, 0, -3.8) if round_no == 0 else hero.global_position * -0.6 + Vector3(0, 0, -2.5), 0.0); hero.face(foe); foe.face(hero); hud.foe = foe
	brains = brains.filter(func(b: Brain): return b.me == hero); var b := Brain.new(foe, foe.kit.get("wit", 0.3)); b.wait = 1.6; brains.append(b)
	_note("%s enters" % foe.id); hud.say(foe.kit.title, design.words.enter % [round_no + 1, design.foes.size()]); hero.hp = minf(hero.kit.hp, hero.hp + hero.kit.hp * 0.35)
	if _aim == Vector3.ZERO: _frame(1.0)

func _fallen(who: Fighter) -> void:
	_note("%s falls, %s at %d hp" % [who.id, hero.id, hero.hp]); _sound(_own(who.kit, "voice", "death"), who.global_position, -2); shake = 0.3; Engine.time_scale = 0.35; busy = 3.4; get_tree().create_timer(0.9, true, false, true).timeout.connect(func(): Engine.time_scale = 1.0)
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
	_flicker(dt)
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
