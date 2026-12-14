extends SceneTree
## Runs inside the owner's project for check-godot.mjs and prints facts; check-godot.mjs judges them.
##   -- --check cast                     the models: skeleton, clips, how many heads tall
##   -- --check motion --demo            plays the demo: do the bones turn, do the feet hold, does a pose jump
##   -- --check keys                     presses every key of the game
##   -- --check shots <folder> --demo    real renderer: pictures, and how long a frame takes
## A character is every node in the group "living"; the one the player moves is in the group "player".

const HEAD := ["head", "jbipchead", "defspine006"]
const HIPS := ["hips", "pelvis", "jbipchips", "defspine", "hip"]
const FEET := [["toesl", "lefttoebase", "lefttoes", "balll", "jbipltoebase", "deftoel", "leftfoot", "footl"], ["toesr", "righttoebase", "righttoes", "ballr", "jbiprtoebase", "deftoer", "rightfoot", "footr"]]
var mode := ""
var tick := 0
var seen := {}
var steps: Array = []
var step := {}
var calm: Array = []
var quiet := 0
var waited := 0
var shots: Array = []
var gpu := 0.0

func _initialize() -> void:
	var a := OS.get_cmdline_user_args(); mode = a[a.find("--check") + 1]
	if mode != "cast": change_scene_to_file(ProjectSettings.get_setting("application/run/main_scene"))
	if mode == "shots": RenderingServer.viewport_set_measure_render_time(root.get_viewport_rid(), true)

func fact(kind: String, d: Dictionary) -> void: print("FACT ", kind, " ", JSON.stringify(d))
func plain(n: String) -> String: return n.to_lower().replace("mixamorig", "").replace(".", "").replace("_", "").replace("-", "").replace(":", "").replace(" ", "")
func find(s: Skeleton3D, names: Array) -> int:
	for n in names: for i in s.get_bone_count(): if plain(s.get_bone_name(i)) == n: return i
	return -1
## Bone names the design gives for a rig with names of its own.
func _named(role: String) -> Array:
	var design = JSON.parse_string(FileAccess.get_file_as_string("res://design.json")); var out := []
	for c in design.cast.values(): if c.get("bones", {}).has(role): out.append(plain(c.bones[role]))
	return out

func kids(n: Node, type: String) -> Array: return n.find_children("*", type, true, false)

func _process(_dt: float) -> bool:
	if mode == "cast": _cast(); return true
	return false

func _physics_process(_dt: float) -> bool:
	if current_scene == null: return false
	tick += 1
	match mode:
		"motion":
			for n in get_nodes_in_group("living"): _watch(n)
			if tick > 3600: return true
		"keys": return _keys()
		"shots":
			gpu += RenderingServer.viewport_get_measured_render_time_gpu(root.get_viewport_rid())
			if tick % 150 == 60 and shots.size() < 12: var i := root.get_texture().get_image(); i.resize(640, 360, Image.INTERPOLATE_LANCZOS); i.convert(Image.FORMAT_RGB8); shots.append(i)
			if shots.size() == 12: return true
	return false

func _finalize() -> void:
	if mode == "motion": _motion_report()
	if mode == "shots": _sheet()

# ---- the models -----------------------------------------------------------------------------------
func _cast() -> void:
	var design = JSON.parse_string(FileAccess.get_file_as_string("res://design.json")); var fonts: Array = design.look.get("font", [])
	var first: String = fonts[0] if fonts.size() else ""; var here := Array(OS.get_system_fonts())      # Godot's names: "Cooper Black" is listed as "Cooper"
	fact("font", {"first": first, "here": here.has(first), "near": here.filter(func(f: String) -> bool: return first != "" and f.begins_with(first.get_slice(" ", 0)))})
	for who in design.cast:
		var c: Dictionary = design.cast[who]; var d := {"who": who, "skeleton": false, "clips": [], "heads": 0.0, "missing": ""}
		var scene: PackedScene = load(c.model) if ResourceLoader.exists(c.model) else null
		if scene == null: d.missing = c.model; fact("cast", d); continue
		var m := scene.instantiate(); root.add_child(m); var bones := kids(m, "Skeleton3D")
		for p in kids(m, "AnimationPlayer"): d.clips.append_array(Array(p.get_animation_list()))
		if c.has("clips_from"):
			if not ResourceLoader.exists(c.clips_from): d.missing = c.clips_from; fact("cast", d); continue
			var l: Node = load(c.clips_from).instantiate(); root.add_child(l); for p in kids(l, "AnimationPlayer"): d.clips.append_array(Array(p.get_animation_list()))
		var held := []; for x in kids(m, "MeshInstance3D"): if x.get_parent() is BoneAttachment3D: held.append(String(x.name))
		d.held = held
		if bones.size(): d.skeleton = true; d.heads = _heads(m, bones[0], c.get("bones", {}).get("head", ""))
		fact("cast", d)

## Total height over the height of the head, hats not counted, in the rest pose.
func _heads(m: Node, s: Skeleton3D, asked: String) -> float:
	var head := s.find_bone(asked) if asked != "" else find(s, HEAD)
	if head < 0: return 0.0
	var low := INF; var high := -INF; var chin := INF; var crown := -INF
	for x: MeshInstance3D in kids(m, "MeshInstance3D"):
		if x.skin == null: continue
		var pose := []; var on_head := []
		for i in x.skin.get_bind_count():
			var b := x.skin.get_bind_bone(i); if b < 0 or x.skin.get_bind_name(i) != &"": b = s.find_bone(x.skin.get_bind_name(i))
			pose.append(s.get_bone_global_rest(b) * x.skin.get_bind_pose(i)); var up := b; while up >= 0 and up != head: up = s.get_bone_parent(up)
			on_head.append(up == head)
		for f in x.mesh.get_surface_count():
			var a := x.mesh.surface_get_arrays(f); var v: PackedVector3Array = a[Mesh.ARRAY_VERTEX]; var bi: PackedInt32Array = a[Mesh.ARRAY_BONES]; var bw: PackedFloat32Array = a[Mesh.ARRAY_WEIGHTS]; var per := bi.size() / v.size()
			for i in v.size():
				var y := 0.0; var h := 0.0
				for k in per: var w := bw[i * per + k]; if w > 0.0: y += (pose[bi[i * per + k]] * v[i]).y * w; h += w if on_head[bi[i * per + k]] else 0.0
				low = minf(low, y); high = maxf(high, y)
				if h > 0.6: chin = minf(chin, y); crown = maxf(crown, y)
	return (high - low) / (crown - chin) if crown > chin else 0.0

# ---- the bodies in the running game ----------------------------------------------------------------
func _watch(n: Node3D) -> void:
	var d: Dictionary = seen.get_or_add(n.get_instance_id(), {})
	if d.is_empty():
		var s := kids(n, "Skeleton3D"); d.who = n.get_parent().name if n.get_parent() != current_scene else n.name; d.bones = s.size(); d.ticks = 0
		if s.is_empty(): return
		d.s = s[0]; var used := {}
		for x: MeshInstance3D in kids(n, "MeshInstance3D"):
			if x.skin == null: continue
			for f in x.mesh.get_surface_count():
				var a := x.mesh.surface_get_arrays(f); var bi: PackedInt32Array = a[Mesh.ARRAY_BONES]; var bw: PackedFloat32Array = a[Mesh.ARRAY_WEIGHTS]
				for i in bi.size(): if bw[i] > 0.05: used[bi[i]] = x.skin
		d.used = {}
		for i in used: var b: int = used[i].get_bind_bone(i); if b < 0 or used[i].get_bind_name(i) != &"": b = d.s.find_bone(used[i].get_bind_name(i)); d.used[b] = 0.0
		d.feet = [find(d.s, _named("foot_l") + FEET[0]), find(d.s, _named("foot_r") + FEET[1])]; d.slide = []; d.legs = {}; d.still = 0; d.glide = 0; d.jumps = 0; d.worst = 0.0; d.where = ""; d.last = {}; d.calm = 0; d.travel = 0; d.tall = 0.0; d.high = []
		for foot in d.feet: var b: int = foot; while b >= 0 and d.s.get_bone_parent(b) >= 0: d.legs[b] = true; b = d.s.get_bone_parent(b)      # thighs, shins, feet
		for b in d.legs.keys(): if d.feet.any(func(foot): return foot < 0) or _carries(d.s, b, d.feet): d.legs.erase(b)
		var hips := find(d.s, _named("hips") + HIPS); for i in ([hips] if hips >= 0 else range(d.s.get_bone_count())): d.tall = maxf(d.tall, (d.s.global_transform * d.s.get_bone_global_rest(i)).origin.y - n.global_position.y)      # the leg: a long leg lifts its foot higher
		for k in 2: d.high.append((d.s.global_transform * d.s.get_bone_global_rest(d.feet[k])).origin.y - n.global_position.y if d.feet[k] >= 0 else 0.0)      # how high a standing foot bone is
	if d.bones == 0: return
	d.ticks += 1; var s: Skeleton3D = d.s; var stir := 0.0
	for b in d.used:
		var q := s.get_bone_pose_rotation(b)
		if d.last.has(b) and d.ticks > 6:
			var turn := rad_to_deg(q.angle_to(d.last[b])); d.used[b] += turn
			if d.legs.has(b): stir = maxf(stir, turn)
			if turn > 60.0: d.jumps += 1
			if turn > d.worst: d.worst = turn; d.where = "%s at %.2f s" % [s.get_bone_name(b), tick / 60.0]
		d.last[b] = q
	if d.feet[0] < 0 or d.feet[1] < 0: return
	var at: Vector3 = n.global_position; var v: Vector3 = (at - d.get("at", at)) * 60.0; v.y = 0.0; var was: Vector3 = d.get("v", v); d.at = at; d.v = v
	d.calm = d.calm + 1 if v.length() > 1.2 and v.distance_to(was) < v.length() * 0.06 and n.get("walking") != false else 0
	if v.length() > 1.2: d.travel += 1
	# The body goes on and no bone of either leg turns: it glides.
	d.still = d.still + 1 if v.length() > 1.2 and n.get("walking") != false and stir < 0.6 else 0; d.glide = maxi(d.glide, d.still)
	var foot := []; for k in 2: foot.append((s.global_transform * s.get_bone_global_pose(d.feet[k])).origin)
	var k := 0 if foot[0].y < foot[1].y else 1; var down: bool = foot[k].y - at.y < d.high[k] + d.tall * 0.06
	if d.calm > 10 and down and d.get("k", -1) == k: d.slide.append(Vector2(foot[k].x - d.foot.x, foot[k].z - d.foot.z).length() * 60.0 / v.length())
	d.k = k if down else -1; d.foot = foot[k]

## Is this bone above both feet, such as the hips?
func _carries(s: Skeleton3D, b: int, feet: Array) -> bool:
	return feet.all(func(foot: int) -> bool:
		while foot >= 0 and foot != b: foot = s.get_bone_parent(foot)
		return foot == b)

func _motion_report() -> void:
	for d in seen.values():
		if d.bones == 0: fact("body", {"who": d.who, "bones": 0}); continue
		d.slide.sort(); var alive := 0; for b in d.used: if d.used[b] > 25.0: alive += 1
		fact("body", {"who": d.who, "bones": d.used.size(), "alive": alive, "ticks": d.ticks, "travel": d.travel, "steps": d.slide.size(), "slide": d.slide[d.slide.size() / 2] if d.slide.size() else -1.0, "glide": d.glide / 60.0, "jumps": d.jumps, "worst": d.worst, "where": d.where})
	fact("run", {"ticks": tick, "living": seen.size(), "player": get_nodes_in_group("player").size()})

# ---- the keys --------------------------------------------------------------------------------------
func _pose(p: Node) -> Array:
	var out := []; for s in kids(p, "Skeleton3D"): for i in s.get_bone_count(): out.append(s.get_bone_pose_rotation(i))
	return out

func _turned(a: Array, b: Array) -> float:
	var most := 0.0; for i in mini(a.size(), b.size()): most = maxf(most, rad_to_deg(a[i].angle_to(b[i])))
	return most

func _press(e: InputEvent, down: bool) -> void: var x := e.duplicate(); x.pressed = down; Input.parse_input_event(x)

func _keys() -> bool:
	if tick == 1:
		for a in InputMap.get_actions():
			if String(a).begins_with("ui_") or a in [&"quit", &"pause", &"menu"]: continue
			for e in InputMap.action_get_events(a): steps.append({"action": a, "event": e, "tries": 0})
		steps.sort_custom(func(x, y): return int(x.action == &"restart") < int(y.action == &"restart"))
		if steps.is_empty(): fact("key", {"action": "none", "ok": false, "why": "the game has no input actions"}); return true
	var p := get_first_node_in_group("player")
	if p == null: if tick > 120: fact("key", {"action": "none", "ok": false, "why": "no node is in the group player"}); return true
	if p == null or tick < 20: return false
	# The others stand still, so only the key can move the player.
	for n in get_nodes_in_group("living"):
		var other: Node = n if n.get_parent() == current_scene else n.get_parent()
		if other != p and not other.is_ancestor_of(p) and not p.is_ancestor_of(other): other.process_mode = Node.PROCESS_MODE_DISABLED
	if step.is_empty():
		if steps.is_empty(): return true
		# Wait until the last key's movement is over: half a second in which no bone turns far.
		var now := _pose(p)
		if calm.is_empty() or calm.size() != now.size() or (_turned(calm, now) > 12.0 and waited < 240): calm = now; quiet = 0; waited += 1; return false
		quiet += 1; waited += 1; if quiet < 30: return false
		calm = []; waited = 0; step = steps.pop_front(); step.t = 0; step.at = p.global_position; step.pose = now; step.scene = current_scene.get_instance_id(); step.id = p.get_instance_id()
		_press(step.event, true); return false
	step.t += 1; var ok := false; var how := ""
	if step.action == &"restart": ok = current_scene.get_instance_id() != step.scene; how = "the scene starts again"
	elif p.get_instance_id() != step.id: step = {}; return false
	elif String(step.action).begins_with("move"): ok = p.global_position.distance_to(step.at) > 0.5; how = "%.1f m" % p.global_position.distance_to(step.at)
	else:
		var most := _turned(step.pose, _pose(p)); ok = most > 30.0; how = "a bone turned %d degrees" % most
	if step.t == 6 and step.action != &"restart" and not String(step.action).begins_with("move") and step.action != &"guard": _press(step.event, false)
	if ok or step.t > 36:
		_press(step.event, false)
		if not ok and step.tries < 2: steps.append({"action": step.action, "event": step.event, "tries": step.tries + 1})
		else: fact("key", {"action": step.action, "ok": ok, "why": how, "event": step.event.as_text()})
		step = {}; tick = 0 if ok and how.begins_with("the scene") else tick; if tick == 0: tick = 2
	return false

# ---- the pictures ----------------------------------------------------------------------------------
func _sheet() -> void:
	var a := OS.get_cmdline_user_args(); var to: String = a[a.find("shots") + 1]
	if shots.is_empty(): fact("shots", {"count": 0}); return
	var sheet := Image.create(1920, 360 * int(ceilf(shots.size() / 3.0)), false, Image.FORMAT_RGB8); var spread := INF; var change := 0.0; var light := 0.0; var last: Image
	for i in shots.size():
		sheet.blit_rect(shots[i], Rect2i(0, 0, 640, 360), Vector2i(i % 3 * 640, i / 3 * 360)); var s: Image = shots[i].duplicate(); s.resize(48, 27, Image.INTERPOLATE_BILINEAR); var lum := []
		for y in 27: for x in 48: lum.append(s.get_pixel(x, y).get_luminance()); if last: change += absf(lum[-1] - last.get_pixel(x, y).get_luminance())
		var mean := 0.0; for l in lum: mean += l / lum.size()
		light += mean / shots.size()
		var v := 0.0; for l in lum: v += (l - mean) * (l - mean) / lum.size()
		spread = minf(spread, sqrt(v)); last = s
	sheet.save_png(to.path_join("sheet.png")); fact("shots", {"count": shots.size(), "spread": spread, "mean": light, "change": change / maxf(1.0, (shots.size() - 1) * 48.0 * 27.0), "gpu_ms": gpu / tick})
