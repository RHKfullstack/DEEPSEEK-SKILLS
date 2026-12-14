class_name Actor
extends Node3D
## One member of a troupe. It has no rules of its own: the rules of the game say who strikes whom and how hard. The actor
## walks up to the other one, strikes, takes it or falls, and says when a blow has landed, so nothing is shown too early.

signal landed(by: Actor, events: Array)
signal loosed(by: Actor, events: Array)
signal swung(by: Actor)

var uid := ""
var id := ""
var kit: Dictionary
var look: Look
var body: LivingBody
var side := 1.0                 # 1 stands on the left and looks right, -1 the other way
var home := Vector3.ZERO
var target: Actor
var place_at := 0               # where it stands round the one it fights
var down := false
var todo: Array = []            # {blow, events}: strikes the rules have decided and nobody has seen yet
var wander := false
var friend := false             # a pet: it stays behind the line and nobody strikes it

var _now := {}
var _clock := 0.0
var _struck := false
var _speed := Vector3.ZERO
var _goal := Vector3.ZERO
var _rest := 0.0
var _joy := 0.0

func setup(unit: String, who: String, entry: Dictionary, style: Look) -> Actor:
	uid = unit; id = who; kit = entry; look = style
	return self

func _ready() -> void:
	body = LivingBody.new().setup(kit, look); add_child(body); _goal = position
	for b in kit.blows: b.hit = b.get("hit", body.facts[b.clip].strike); b.end = minf(b.get("end", b.hit + 0.45), body.facts[b.clip].length)

func calm() -> bool: return todo.is_empty() and _now.is_empty()
func wide() -> float: return kit.get("wide", kit.height * 0.28)

func strike(events: Array, heavy: bool) -> void:
	var blows: Array = kit.blows; todo.append({"blow": blows[(blows.size() - 1) if heavy else randi() % maxi(1, blows.size() - 1)], "events": events})

func hurt(heavy: bool) -> void:
	if down: return
	body.flash(0.5 if heavy else 0.3); body.react("hit_heavy" if heavy and kit.clips.has("hit_heavy") else "hit", 1.3, false)

func fall() -> void:
	if down: return
	down = true; todo.clear(); _now = {}; _speed = Vector3.ZERO; body.release(); body.fall()
	var t := create_tween(); t.tween_interval(1.9); t.tween_property(self, "position:y", -kit.height * 0.6, 0.9).set_ease(Tween.EASE_IN)

## A cheer owns the legs, so nobody walks until it is over.
func cheer() -> void: if not down and kit.clips.has("cheer"): body.act(kit.clips.cheer); _joy = body.facts[kit.clips.cheer].length

## Is the other one near enough to strike?
func _near() -> bool:
	return target == null or kit.get("ranged", 0.0) > 0.0 or global_position.distance_to(target.global_position) < _reach() * 1.18

func _reach() -> float: return maxf(wide() + target.wide() + 0.25, float(kit.blows[0].reach) * 0.72)

func tick(dt: float, others: Array) -> void:
	if down: body.travel = Vector3.ZERO; body.advance(dt, false); return
	if _now.is_empty() and todo.size() and _near(): _now = todo.pop_front(); _clock = 0.0; _struck = false; _now.rate = _now.blow.rate * (1.0 + 0.5 * todo.size()); body.act(_now.blow.clip, _now.rate); swung.emit(self)
	var want := Vector3.ZERO; var hurry := 1.0 + 0.6 * float(todo.size() > 0)
	if _now.size():
		_clock += dt * _now.rate
		if not _struck and _clock >= _now.blow.hit: _struck = true; (loosed if _now.blow.get("bolt", false) else landed).emit(self, _now.events)
		if _clock >= _now.blow.end: _now = {}; body.release()
	elif _joy > 0.0:
		_joy -= dt
		if _joy <= 0.0 or todo.size(): _joy = 0.0; body.release()
	else: want = _way(dt)
	# Nobody stands inside another: whoever is too near steps aside, on foot.
	for o: Actor in others:
		if o == self or o.down or _now.size() or _joy > 0.0: continue
		var gap := (global_position - o.global_position) * Vector3(1, 0, 1); var room := (wide() + o.wide()) * 1.05
		if gap.length() < room and gap.length() > 0.001: want += gap.normalized() * (1.0 - gap.length() / room) * 1.6
	_speed = _speed.lerp(want.limit_length(1.0) * kit.speed * hurry, 1.0 - exp(-9.0 * dt)); if want == Vector3.ZERO and _speed.length() < 0.15: _speed = Vector3.ZERO
	global_position += _speed * dt
	var to := (target.global_position - global_position) if target and not wander else (_speed if _speed.length() > 0.3 else Vector3(side, 0, 0.35) if not wander else global_basis.z); to.y = 0.0
	if to.length() > 0.05: rotation.y = lerp_angle(rotation.y, atan2(to.x, to.z), 1.0 - exp(-8.0 * dt))
	body.rotation.y = lerp_angle(body.rotation.y, 0.0 if wander else -side * 0.65, 1.0 - exp(-5.0 * dt))      # turned a little to the front, so the player sees faces
	body.travel = _speed; body.attention = 0.25 if target and not target.down else 0.0; body.advance(dt, _now.is_empty() and _joy <= 0.0)

func _way(dt: float) -> Vector3:
	var at := global_position
	if wander:      # nothing to fight: walk about, stand a while, look round
		if at.distance_to(_goal) < 0.25: _rest -= dt
		if _rest <= 0.0:
			_rest = randf_range(0.8, 3.2); _goal = Vector3(randf_range(-3.4, 3.4), 0, randf_range(-1.5, 1.7))
			if randf() < 0.25: cheer(); return Vector3.ZERO
	elif target == null or target.down or kit.get("ranged", 0.0) > 0.0: _goal = home
	elif todo.size():      # a strike is waiting: go to the one it is for
		_rest = 1.1; var turn: float = side * [-0.45, 0.4, -1.0, 0.9, -1.4][place_at % 5]      # more of them behind than in front, so nobody hides the fight
		if not _near(): _goal = target.global_position + Vector3(-side, 0, 0).rotated(Vector3.UP, turn) * _reach() * 0.95
	else: _rest -= dt; if _rest <= 0.0: _goal = home      # back in line, so both sides can be told apart
	var go := (_goal - at) * Vector3(1, 0, 1)
	return go.normalized() * clampf(go.length() / 0.5, 0.35, 1.0) * (0.55 if wander else 1.0) if go.length() > 0.14 else Vector3.ZERO

func watch(other: Actor) -> void:
	if other != target: target = other; if other: body.watch(other.body)
