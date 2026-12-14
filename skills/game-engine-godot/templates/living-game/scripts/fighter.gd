class_name Fighter
extends CharacterBody3D
## The rules of one fighter: what it may do now, when a blow lands, what a hit does. LivingBody shows it.

signal landed(at: Vector3, power: float, blocked: bool)
signal cast(from: Vector3, power: float)
signal swung(heavy: bool)
signal fell(who: Fighter)

var id := ""
var kit: Dictionary
var look: Look
var body: LivingBody
var foe: Fighter
var ring := 8.0
var hp := 1.0
var state := "free"
var clock := 0.0
var blow := {}
var guarding := false
var wish := {"move": Vector3.ZERO, "attack": false, "guard": false, "dodge": false, "blow": -1}

var _combo := 0
var _queued := false
var _struck := false
var _swung := false
var _freeze := 0.0
var _poise := 0.0
var _dash := Vector3.ZERO
var _trail := MeshInstance3D.new()
var _points: Array = []

func setup(who: String, entry: Dictionary, style: Look, edge: float) -> Fighter:
	id = who; kit = entry; look = style; ring = edge; hp = kit.hp
	return self

func _ready() -> void:
	body = LivingBody.new().setup(kit, look); add_child(body)
	var wide: float = kit.get("wide", kit.height * 0.3); var shape := CollisionShape3D.new(); var capsule := CapsuleShape3D.new(); capsule.radius = wide; capsule.height = maxf(kit.height * 0.9, wide * 2.0); shape.shape = capsule; shape.position.y = capsule.height / 2; add_child(shape)
	for b in kit.blows:      # the strike is measured on the clip; the design may move it
		var f: Dictionary = body.facts[b.clip]; b.hit = b.get("hit", f.strike); b.cut = b.get("cut", b.hit + 0.22); b.end = minf(b.get("end", b.hit + 0.5), f.length)
	_trail.mesh = ImmediateMesh.new(); _trail.top_level = true; _trail.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var m := StandardMaterial3D.new(); m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; m.blend_mode = BaseMaterial3D.BLEND_MODE_ADD; m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA; m.cull_mode = BaseMaterial3D.CULL_DISABLED; m.vertex_color_use_as_albedo = true; _trail.material_override = m; add_child(_trail)

func face(other: Fighter) -> void: foe = other; body.watch(other.body)
func alive() -> bool: return state != "dead"
func safe() -> bool: return state == "dodge" and clock < 0.36

func _physics_process(delta: float) -> void:
	_freeze = maxf(0.0, _freeze - delta); _poise = maxf(0.0, _poise - delta * 0.55)
	var dt := 0.0 if _freeze > 0.0 else delta
	clock += dt * (blow.rate if state == "attack" else 1.0)
	_think(); _steer(dt)
	if dt > 0.0: move_and_slide()
	_keep_inside(); _show(dt)

func _think() -> void:
	if state == "dead": return
	guarding = kit.clips.has("guard") and wish.guard and state == "free"
	if wish.attack: _queued = state == "attack" and clock > 0.15
	match state:
		"free":
			if wish.dodge: _dodge()
			elif wish.attack: _combo = 0; _swing()
		"attack":
			if wish.dodge and clock > blow.hit + 0.08: _dodge()
			elif wish.guard and kit.clips.has("guard") and clock > blow.hit + 0.1: _free()
			elif _queued and clock > blow.cut and _combo + 1 < kit.blows.size(): _combo += 1; _swing()
			elif clock > blow.end: _free()
		"dodge", "hurt": if clock > 0.42: _free()
	wish.attack = false; wish.dodge = false

func _free() -> void: state = "free"; body.release()

func _swing() -> void:
	var pick: int = wish.blow if wish.blow >= 0 else _combo
	blow = kit.blows[pick % kit.blows.size()]; wish.blow = -1; state = "attack"; clock = 0.0; _queued = false; _struck = false; _swung = false
	body.act(blow.clip, blow.rate)

func _dodge() -> void:
	state = "dodge"; clock = 0.0; _dash = (wish.move if wish.move.length() > 0.1 else -global_basis.z).normalized(); var local := global_basis.inverse() * _dash
	body.act(kit.clips[("dodge_left" if local.x > 0 else "dodge_right") if absf(local.x) > absf(local.z) else ("dodge_forward" if local.z > 0 else "dodge_back")], 0.95)

func _steer(dt: float) -> void:
	var target := Vector3.ZERO; var grip := 14.0; var wide: float = kit.get("wide", kit.height * 0.3)
	match state:
		"free": target = wish.move.limit_length(1.0) * kit.speed * (0.45 if guarding else 1.0)
		"dodge": target = _dash * lerpf(9.5, 2.0, clampf(clock / 0.42, 0, 1)); grip = 60.0
		"attack":
			var near: bool = foe != null and global_position.distance_to(foe.global_position) < wide * 2.6 and blow.push > 0
			if clock < blow.hit + 0.04 and not near: target = global_basis.z * blow.push
			grip = 10.0
		"hurt": grip = 5.0
		"dead": grip = 2.6
	velocity = velocity.lerp(target, 1.0 - exp(-grip * dt)); velocity.y = 0.0
	if foe and alive() and foe.alive() and state != "dodge" and not (state == "attack" and clock > blow.hit):
		var to := foe.global_position - global_position; rotation.y = lerp_angle(rotation.y, atan2(to.x, to.z), 1.0 - exp(-(9.0 if state == "free" else 6.0) * dt))

func _keep_inside() -> void:
	var flat := Vector2(global_position.x, global_position.z)
	if flat.length() > ring:
		flat = flat.normalized() * ring; var out := Vector3(flat.x, 0, flat.y).normalized(); velocity -= out * maxf(0.0, velocity.dot(out))      # legs follow the real speed
	global_position = Vector3(flat.x, 0, flat.y)

func _strike() -> void:
	_struck = true
	if foe == null or not foe.alive(): return
	if blow.get("bolt", false): cast.emit(body.tip(), blow.power); return
	var to := foe.global_position - global_position
	if to.length() < blow.reach and global_basis.z.dot(to.normalized()) > 0.35 and foe.take(blow.power, self, blow.get("heavy", false)): _freeze = 0.09 if blow.get("heavy", false) else 0.055

## Returns true when the blow connected, blocked or not.
func take(power: float, from: Node3D, heavy := false) -> bool:
	if not alive() or safe(): return false
	var away := ((global_position - from.global_position) * Vector3(1, 0, 1)).normalized(); var blocked := guarding and global_basis.z.dot(-away) > 0.3
	hp -= power * (0.15 if blocked else 1.0); body.flash(0.12 if blocked else 0.42); velocity = away * (2.2 if blocked else (7.0 if heavy else 4.2)); _freeze = 0.09 if heavy else 0.055
	landed.emit(global_position + Vector3(0, kit.height * 0.5, 0) - away * kit.height * 0.2, power, blocked)
	if hp <= 0.0: hp = 0.0; state = "dead"; clock = 0.0; guarding = false; velocity = away * 9.0; collision_layer = 0; body.fall(); fell.emit(self)
	elif blocked: body.react("guard_hit", 1.5, false)
	else:
		# Twice staggered, a body holds its ground, and a heavy swing ignores a light tap: nobody is locked in place.
		_poise += 1.0; var staggers: bool = (_poise < 2.3 or heavy) and not (state == "attack" and blow.get("heavy", false) and not heavy)
		body.react("hit_heavy" if heavy else "hit", 1.25, staggers)
		if staggers: state = "hurt"; clock = 0.0
	return true

func cheer() -> void: state = "free"; body.act(kit.clips.cheer)

func _show(dt: float) -> void:
	body.travel = velocity; body.guarding = guarding; body.attention = 0.85 if foe and foe.alive() and state in ["free", "dodge"] else 0.0
	# A fast blade moves a metre in one tick, so it is drawn in four small steps.
	var steps := 4 if state == "attack" and clock < blow.hit + 0.2 else 1
	for i in steps:
		body.advance(dt / steps, state == "free")
		if dt > 0.0 and state == "attack" and not blow.get("bolt", false) and absf(clock - blow.hit) < 0.16: _points.append(body.blade() + [0.16])
	if state == "attack":
		if not _swung and clock >= blow.hit - 0.12: _swung = true; swung.emit(blow.get("heavy", false))
		if not _struck and clock >= blow.hit: _strike()
	for p in _points: p[2] -= dt
	_points = _points.filter(func(p): return p[2] > 0.0); var mesh := _trail.mesh as ImmediateMesh; mesh.clear_surfaces(); _trail.global_transform = Transform3D.IDENTITY
	if _points.size() < 3: return
	mesh.surface_begin(Mesh.PRIMITIVE_TRIANGLE_STRIP)
	for p in _points:
		var a: float = clampf(p[2] / 0.16, 0, 1); var c := Color(kit.trail); mesh.surface_set_color(Color(c, 0.0)); mesh.surface_add_vertex(p[0]); mesh.surface_set_color(Color(c, a * a * 0.6)); mesh.surface_add_vertex(p[1])
	mesh.surface_end()
