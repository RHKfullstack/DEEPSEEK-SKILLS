class_name Brain
extends RefCounted
## Decides for a fighter that nobody is holding the controls of. The same body, another will.

var me: Fighter
var sharp: float   # 0 dull .. 1 quick
var wait := 0.8
var drift := 1.0
var turn := 0.0
var shield := 0.0
var seen := false
var chain := false

func _init(body: Fighter, skill: float) -> void:
	me = body; sharp = skill

func tick(dt: float) -> void:
	var foe := me.foe
	me.wish.move = Vector3.ZERO; me.wish.guard = false
	if foe == null or not foe.alive() or not me.alive(): return
	var to := (foe.global_position - me.global_position) * Vector3(1, 0, 1); var gap := to.length(); var ahead := to / maxf(gap, 0.01); var side := ahead.cross(Vector3.UP)
	wait -= dt; turn -= dt; shield -= dt
	if me.state == "hurt": wait = minf(wait, 0.35)   # whoever is hit wants to hit back
	if turn <= 0.0: turn = randf_range(0.8, 1.8); drift = [-1.0, 1.0].pick_random()
	# Near the edge of the ring, circle towards the open side.
	var edge := me.global_position * Vector3(1, 0, 1)
	if edge.length() > me.ring - 1.0 and edge.dot(side * drift) > 0.0: drift = -drift; turn = 1.2
	# A blow on its way: one decision per blow, so a fighter can be caught out.
	var coming: bool = foe.state == "attack" and foe.clock < foe.blow.hit and foe.clock > 0.1 and gap < 4.0
	if coming and not seen:
		seen = true
		if randf() < sharp:
			if me.kit.clips.has("guard") and randf() < 0.55: shield = 0.7
			elif me.state in ["free", "attack"]: me.wish.move = (side * drift - ahead * 0.5).normalized(); me.wish.dodge = true; return
	elif not coming: seen = false
	if shield > 0.0: me.wish.guard = true; me.wish.move = side * drift; return
	var ranged: float = me.kit.get("ranged", 0.0); var near: float = me.kit.get("near", me.kit.height)
	if ranged > 0.0:
		if gap > 3.0 and wait <= 0.0: me.wish.blow = 0; me.wish.attack = true; wait = randf_range(1.3, 2.0)
		elif gap < 2.6 and wait < 0.9: me.wish.blow = 1; me.wish.attack = true; wait = 1.5
		var room := clampf((me.ring - edge.length()) / 1.5, 0.0, 1.0)
		me.wish.move = side * drift * 0.8 + ahead * clampf((gap - ranged) * 0.5, -room, 1.0)
		return
	if gap > near + 0.5: me.wish.move = ahead + side * drift * clampf(0.7 - (gap - 3.0) * 0.2, 0.0, 0.6)
	elif me.state == "attack": me.wish.attack = chain
	elif wait <= 0.0:
		me.wish.attack = true; chain = randf() < 0.45 + sharp * 0.4; wait = randf_range(1.3, 2.4 - sharp * 0.6)
	else: me.wish.move = side * drift * 0.75 + ahead * clampf(gap - near, -0.5, 0.5)
