extends Show
## A stage for games whose rules live somewhere else, such as the tested core of an idle RPG. It knows no damage and no
## reward. It is told what happened, one event after another, and shows it with living bodies; when a blow has really
## landed it tells the page, which then draws the number. Make it the main scene in project.godot for such a game.
##   godot --path . -- --lineup <file.png>   the cast side by side, for the owner's yes
##   godot --path . -- --likeness <dir>      each character alone as the game draws it, for check-likeness.mjs
##   godot --path . -- --demo                a rehearsal in which everyone in the design appears
## The page says, through Page:
##   {"do": "battle", "allies": [{"uid", "id"}], "foes": [...], "pets": [...]}     id is a name in cast
##   {"do": "events", "events": [...]}      attack, skill, damage, heal, shield, buff, death, wave (with "foes"), end
##   {"do": "gather", "team": [id, ...]}    nobody fights: the team walks about
##   {"do": "speed", "x": 2}
##   {"do": "rest"}                        a menu covers the stage: stop drawing until the next command

var troupe := {}                # uid -> Actor
var script_: Array = []         # what is told and not yet begun
var bolts: Array = []
var pace := 1.0
var hold := 0.0                 # nothing new begins before this runs out
var _open := {}                 # the strike that is being told: an attack or a skill, then what it did
var _aim := Vector3.ZERO
var _far := 0.0

func _ready() -> void:
	if not raise(): return
	_place(); Page.here.ready_ = false; Page.here.told.connect(_told); await _warm(); Page.here.mode = "battle"; Page.here.ready_ = true
	if demo: _rehearse()

## Everyone stands before the camera once, with a spark and a bolt, while the page still shows its loading bar. What is
## drawn for the first time has to be built for the graphics card, and in a browser that would freeze the first fight.
func _warm() -> void:
	var all: Array = design.cast.keys()
	for i in range(0, all.size(), 4):
		_gather(all.slice(i, i + 4)); _frame(1.0)
		for tint in [look.color("fire"), look.color("hero")]: _sparks(Vector3(0, 0.6, 0), tint, 2, 4.0)
		for n in all.slice(i, i + 4): _tail(self, Color(design.cast[n].trail)).position = Vector3(0, 0.6, 0)
		for k in 3: await get_tree().process_frame
		_clear()
	for p in find_children("*", "CPUParticles3D", false, false): if p.name.begins_with("tail"): p.queue_free()
	_aim = Vector3.ZERO; _far = 0.0

# ---- what the page says ----------------------------------------------------------------------------
func _told(what: Dictionary) -> void:
	var resting: bool = what.get("do", "") == "rest"; get_tree().paused = resting; RenderingServer.render_loop_enabled = not resting
	if OS.has_feature("web") and not demo: AudioServer.set_bus_mute(0, true)      # the page has the sounds and the music
	match what.get("do", ""):
		"rest": Page.here.mode = "rest"
		"battle": _clear(); _enter(what.allies, 1.0, false); _enter(what.foes, -1.0, false); _enter(what.get("pets", []), 1.0, false, true); hold = 0.4
		"gather": _clear(); Page.here.mode = "gather"; _gather(what.team)
		"events": script_.append_array(what.events)
		"speed": pace = clampf(float(what.x), 0.25, 4.0)

func _clear() -> void:
	for a: Actor in troupe.values(): a.queue_free()
	for b in bolts: b.node.queue_free()
	troupe.clear(); bolts.clear(); script_.clear(); _open = {}; Page.here.mode = "battle"

func _enter(units: Array, side: float, late: bool, friend := false) -> void:
	for i in units.size():
		var u: Dictionary = units[i]
		if not design.cast.has(u.id): push_error("%s is not in the cast of design.json" % u.id); continue
		var a := Actor.new().setup(u.uid, u.id, design.cast[u.id].duplicate(true), look); a.side = side; a.name = u.id if not has_node(NodePath(u.id)) else "%s_%s" % [u.id, String(u.uid).validate_node_name()]
		var far: bool = a.kit.get("ranged", 0.0) > 0.0; a.home = Vector3(-side * ((2.9 if far else 1.1) + (i % 2) * 0.85), 0, (i - (units.size() - 1) / 2.0) * (1.0 if units.size() > 2 else 1.4) + 0.2)
		if friend: a.friend = true; a.home = Vector3(-3.4 + i * 0.5, 0, -1.5 + i * 0.9)
		a.position = a.home - Vector3(side * (4.5 if late else 2.4), 0, 0); a.rotation.y = side * PI / 2; add_child(a); troupe[u.uid] = a; if side > 0 and not friend: a.add_to_group("player")
		a.landed.connect(_seen); a.loosed.connect(_loose); a.swung.connect(func(by: Actor) -> void: Page.here.tell([{"type": "swing", "source": by.uid}]); _sound(_own(by.kit, "swing", "whoosh"), by.global_position, -8))

func _gather(team: Array) -> void:
	for i in team.size(): var a := Actor.new().setup("a-%d" % i, team[i], design.cast[team[i]].duplicate(true), look); a.name = team[i]; a.wander = true; a.position = Vector3((i - (team.size() - 1) / 2.0) * 1.5, 0, (i % 2) * 1.0 - 0.3); add_child(a); troupe[a.uid] = a

# ---- from events to deeds --------------------------------------------------------------------------
## A strike and what it did come as separate events. They are kept together, because they are seen together.
func _read() -> void:
	while script_.size() and hold <= 0.0:
		var e: Dictionary = script_[0]
		match e.type:
			"attack", "skill": _send(); script_.pop_front(); _open = {"by": e.source, "heavy": e.type == "skill", "events": [e] if e.type == "skill" else []}
			"damage", "heal", "shield", "buff", "death":
				script_.pop_front()
				if _open.is_empty(): _open = {"by": e.get("source", ""), "heavy": false, "events": []}
				_open.events.append(e)
			_:      # a new wave, the end: first everything before it has to be seen
				_send(); if not _calm(): return
				script_.pop_front()
				if e.type == "wave" and int(e.get("wave", 2)) > 1:
					for a: Actor in troupe.values(): if a.side < 0: troupe.erase(a.uid); a.name = "gone"; a.queue_free()
					_enter(e.get("foes", []), -1.0, true); hold = 0.9
				elif e.type == "end": for a: Actor in troupe.values(): if not a.down and (a.side > 0) == bool(e.won): a.watch(null); a.cheer()
				Page.here.tell([e])
	_send()

func _send() -> void:
	if _open.is_empty(): return
	var by: Actor = troupe.get(_open.by); var told: Array = _open.events; var heavy: bool = _open.heavy; _open = {}
	if by == null or by.down: _seen(by, told)
	else: by.strike(told, heavy)

func _calm() -> bool: return bolts.is_empty() and troupe.values().all(func(a: Actor) -> bool: return a.down or a.calm())

## The blow has landed: now the others feel it and the page may show it.
func _seen(by: Actor, events: Array) -> void:
	for e: Dictionary in events:
		var t: Actor = troupe.get(e.get("target", "")); if t == null: continue
		var at := t.global_position + Vector3(0, t.kit.height * 0.55, 0); var crit: bool = e.get("crit", false) or e.get("skill") != null
		match e.type:
			"damage": t.hurt(crit); _sparks(at, look.color("fire"), 26 if crit else 12, 5.5 if crit else 4.0); shake = maxf(shake, 0.1 if crit else 0.025); _sound(_own(by.kit if by else {}, "attack", "hit"), at, -5); _note("%s takes %s" % [t.id, e.amount]); if crit: _sound("crit", at, -5)
			"death": t.fall(); _sound(_own(t.kit, "voice", "death"), at, -4); _note("%s falls" % t.id)
			_: _sparks(at, look.color("hero"), 16, 2.2); _sound("skill", at, -8)
	Page.here.tell(events)

func _loose(by: Actor, events: Array) -> void:
	var t: Actor = null; for e in events: if t == null: t = troupe.get(e.get("target", ""))
	if t == null or t == by or (t.side == by.side): _seen(by, events); return
	var b := Node3D.new(); b.position = by.body.tip(); add_child(b); var core := MeshInstance3D.new(); core.mesh = _dot(0.55); b.add_child(core); _tail(b, Color(by.kit.trail))
	bolts.append({"node": b, "by": by, "to": t, "events": events})

func _tail(to: Node3D, tint: Color) -> CPUParticles3D:
	var p := _burn(to, Vector3.ZERO, 22, 0.35, 0.3, Vector3(0, 0.4, 0), tint, 0.06); p.name = "tail"; p.preprocess = 0; p.local_coords = false
	return p

# ---- every tick ------------------------------------------------------------------------------------
func _physics_process(delta: float) -> void:
	if troupe.is_empty() and script_.is_empty(): return
	var dt := delta * pace; hold = maxf(0.0, hold - dt); _read(); Page.here.busy = hold > 0.0 or script_.size() > 0 or troupe.values().any(func(a: Actor) -> bool: return a.todo.size() > 1)      # the rules wait for the eyes
	var all := troupe.values(); var count := {}
	for a: Actor in all:      # the one in front is the one everybody fights, as in the rules
		if a.wander or a.down: continue
		var front: Actor = null; for o: Actor in all: if o.side != a.side and not o.down and not o.friend and front == null: front = o
		a.watch(front); if front and not a.friend and a.kit.get("ranged", 0.0) <= 0.0: var key := "%s%d" % [front.uid, a.side]; a.place_at = count.get(key, 0); count[key] = a.place_at + 1
	for a: Actor in all: a.tick(dt, all)
	for b in bolts:
		var to: Vector3 = b.to.global_position + Vector3(0, b.to.kit.height * 0.5, 0); b.node.position = b.node.position.move_toward(to, 13.0 * dt)
		if b.node.position.distance_to(to) < 0.3: b.done = true; _seen(b.by, b.events); b.node.queue_free()
	bolts = bolts.filter(func(b): return not b.has("done")); _flicker(dt); _frame(delta)

## From the side, near enough to see faces and wide enough for everyone, on a wide screen and on a phone held upright.
func _frame(dt: float) -> void:
	var left := INF; var right := -INF; var tall := 1.0; var gather := false
	for a: Actor in troupe.values(): if not a.down and not a.friend: left = minf(left, a.global_position.x - a.wide()); right = maxf(right, a.global_position.x + a.wide()); tall = maxf(tall, a.kit.height); gather = gather or a.wander
	if left > right: return
	if gather: left = -3.6; right = 3.6; tall += 0.5      # they walk about, the camera does not
	var box := get_viewport().get_visible_rect().size; var slope := tan(deg_to_rad(camera.fov / 2)); var span := clampf(right - left + 1.3, 4.8, 9.0); var far := maxf(span / 2 / (slope * box.x / box.y), tall * 0.8 / slope) + 0.6
	var aim := Vector3((left + right) / 2, tall * 0.55, 0); var first := _far == 0.0
	_aim = aim if first else _aim.lerp(aim, 1.0 - exp(-2.2 * dt)); _far = far if first else lerpf(_far, far, 1.0 - exp(-1.6 * dt)); shake = move_toward(shake, 0.0, dt * 0.6)
	camera.position = _aim + Vector3(sin(Time.get_ticks_msec() * 0.00022) * 0.5, _far * 0.3, _far) + Vector3(randf_range(-1, 1), randf_range(-1, 1), 0) * shake * 0.4; camera.look_at(_aim)

# ---- the rehearsal ---------------------------------------------------------------------------------
## Invents the events of a few fights, so that everyone in the design is seen without the rules of the game.
func _rehearse() -> void:
	var team: Array = [design.player] + design.get("allies", []); var pets: Array = design.get("pets", []); var foes: Array = design.foes.duplicate(); var number := 0
	var allies := []; for i in team.size(): allies.append({"uid": "a0-%d" % i, "id": team[i]})
	var friends := []; for i in pets.size(): friends.append({"uid": "p0-%d" % i, "id": pets[i]})
	while foes.size():
		var units := []; for i in mini(3, foes.size()): units.append({"uid": "e%d-%d" % [number, i], "id": foes.pop_front()})
		if number == 0: _told({"do": "battle", "allies": allies, "foes": units, "pets": friends})
		else: script_.append({"type": "wave", "wave": number + 1, "foes": units})
		number += 1; await _fight(allies, units)
	script_.append({"type": "end", "won": true}); await get_tree().create_timer(4.0).timeout; if OS.has_feature("web"): _rehearse()
	else: get_tree().quit()

func _fight(allies: Array, foes: Array) -> void:
	var life := {}; for u in foes: life[u.uid] = 5 + int(design.cast[u.id].height)
	var turn := 0
	while life.size():
		await get_tree().create_timer(0.36 / pace).timeout; turn += 1; if Page.here.busy and hold > 0.0: continue
		var front: String = life.keys()[0]; var by: Dictionary = allies[turn % allies.size()]; var skill := turn % 9 == 0
		script_.append({"type": "skill", "source": by.uid, "skill": "rehearsal"} if skill else {"type": "attack", "source": by.uid, "target": front}); script_.append({"type": "damage", "source": by.uid, "target": front, "amount": 10, "crit": skill}); life[front] -= 1
		if life[front] <= 0: script_.append({"type": "death", "target": front}); life.erase(front)
		if turn % 2 == 0 and life.size(): var hit: String = life.keys()[turn % life.size()]; script_.append({"type": "attack", "source": hit, "target": allies[turn % allies.size()].uid}); script_.append({"type": "damage", "source": hit, "target": allies[turn % allies.size()].uid, "amount": 6, "crit": false})
