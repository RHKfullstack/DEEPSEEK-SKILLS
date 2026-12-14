class_name LivingBody
extends Node3D
## Any rigged model, alive. It finds the bones by name, measures the clips the design names, blends them in one
## graph, plants the feet, turns the hips where the body travels, follows with the head and moves what hangs.
## It knows nothing about rules: the game sets `travel`, `guarding` and `watch`, and calls act, react, release, fall.

const NAMES := {   # normalised bone names of the usual rigs: KayKit, Mixamo, Godot humanoid, Unreal, VRM, Rigify
	"hips": ["hips", "pelvis", "jbipchips", "defspine", "hip"], "spine": ["spine", "spine01", "spine1", "jbipcspine", "defspine001"],
	"head": ["head", "jbipchead", "defspine006"], "hand": ["handslotr", "righthand", "handr", "jbiprhand", "defhandr"],
	"foot_l": ["toesl", "lefttoebase", "lefttoes", "balll", "jbipltoebase", "deftoel", "leftfoot", "footl"], "foot_r": ["toesr", "righttoebase", "righttoes", "ballr", "jbiprtoebase", "deftoer", "rightfoot", "footr"]}
const STEPS := 96
const SLOTS := ["act_a", "act_b", "hit_a", "hit_b"]

var spec: Dictionary
var look: Look
var travel := Vector3.ZERO      # real velocity of the body, metres per second, world space
var guarding := false
var walking := true              # false while an action owns the legs
var attention := 0.0            # 0 looks where the clip looks, 1 follows `watch`
var skeleton: Skeleton3D
var bone := {}
var facts := {}                 # clip -> {length, move, strike}, measured at the size this body has
var model: Node3D

var _player: AnimationPlayer
var _tree := AnimationTree.new()
var _graph := AnimationNodeBlendTree.new()
var _ways: Array = []           # {angle, speed, at}: the directions the clips really travel
var _weapon: MeshInstance3D
var _gaze: LookAtModifier3D
var _flash := StandardMaterial3D.new()
var _glare := 0.0
var _cloth: Array = []
var _size := 1.0
var _turn := {"act": false, "hit": false}
var _way := 0
var _twist := 0.0
var _gait := Vector2.ZERO
var _guard := 0.0
var _flow := Vector3.ZERO
var _wings: Array = []           # [mesh, rest transform, side]: what beats by itself, named in "flap"
var _sore := -1.0               # when the last blow was felt
var _beat := randf() * 9.0
var _yaw := 0.0

static var _known := {}         # what was learned about a model and its clips: the second body of a kind enters at once

func setup(entry: Dictionary, style: Look) -> LivingBody:
	spec = entry; look = style
	return self

func _ready() -> void:
	model = _once(spec.model, func() -> PackedScene: return load(spec.model)).instantiate(); add_child(model); add_to_group("living")
	skeleton = model.find_children("*", "Skeleton3D", true, false)[0]
	var players := model.find_children("*", "AnimationPlayer", true, false)
	if players.is_empty(): _player = AnimationPlayer.new(); model.add_child(_player); _player.add_animation_library("", AnimationLibrary.new())
	else: _player = players[0]
	_find_bones()
	if spec.has("clips_from"): ClipLoan.lend(load(spec.clips_from), spec.get("loan", _clip_names()), skeleton, _player, bone)
	_size = float(spec.height) / _standing_height(); model.scale = Vector3.ONE * _size
	_dress(); _measure_all(); _build_graph(); _build_gaze(); _yaw = global_rotation.y

static func _once(key: String, make: Callable) -> Variant:
	if not _known.has(key): _known[key] = make.call()
	return _known[key]

# ---- reading the model ----------------------------------------------------------------------------
static func plain(n: String) -> String:
	var s := n.to_lower().replace("mixamorig", "")
	return s.replace(".", "").replace("_", "").replace("-", "").replace(":", "").replace(" ", "")

func _find_bones() -> void:
	var known := {}
	for i in skeleton.get_bone_count(): known.get_or_add(plain(skeleton.get_bone_name(i)), i)
	for part in NAMES:
		var asked: String = spec.get("bones", {}).get(part, "")
		bone[part] = skeleton.find_bone(asked) if asked != "" else -1
		for n in NAMES[part]: if bone[part] < 0 and known.has(n): bone[part] = known[n]
		if bone[part] < 0: push_error("%s: no %s bone found; name it in design.json under \"bones\"" % [spec.model, part])

func _standing_height() -> float:
	var top := 0.0
	for m: MeshInstance3D in model.find_children("*", "MeshInstance3D", true, false): if m.skin: top = maxf(top, m.get_aabb().end.y)
	return maxf(top, 0.01)

func _clip_names() -> Array:
	return spec.clips.values() + spec.get("blows", []).map(func(b): return b.clip)

func _dress() -> void:
	_flash.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; _flash.blend_mode = BaseMaterial3D.BLEND_MODE_ADD; _flash.albedo_color = Color.BLACK      # added light fades to black, not by alpha: the browser's renderer ignores alpha here
	var worn: Array = spec.get("wear", [])
	for m: MeshInstance3D in model.find_children("*", "MeshInstance3D", true, false):
		var held := m.get_parent() is BoneAttachment3D
		if held and not String(m.name) in worn: m.queue_free(); continue
		m.material_overlay = _flash
		if String(m.name) == spec.get("weapon", ""): _weapon = m
		var hangs: bool = String(m.name) in spec.get("hang", [])
		var coat := look.coat(m, hangs)
		if hangs: _hang(m, coat)
		if String(m.name) in spec.get("flap", []): _wings.append([m, m.transform, 1.0 if _wings.size() % 2 == 0 else -1.0])

## A cape is a stiff mesh. These axes let the shader bend it: which way is down, back and sideways for this mesh.
func _hang(m: MeshInstance3D, coat: Array) -> void:
	var to_mesh := (global_transform.affine_inverse() * m.global_transform).basis.orthonormalized().inverse()
	var up := to_mesh * Vector3.UP; var box := m.get_aabb(); var high := -INF; var low := INF
	for i in 8: high = maxf(high, box.get_endpoint(i).dot(up)); low = minf(low, box.get_endpoint(i).dot(up))
	for c: ShaderMaterial in coat:
		c.set_shader_parameter("up", up); c.set_shader_parameter("back", to_mesh * Vector3.BACK * -1.0); c.set_shader_parameter("side", to_mesh * Vector3.RIGHT)
		c.set_shader_parameter("top", high); c.set_shader_parameter("drop", high - low)
	m.extra_cull_margin = 2.0; _cloth.append_array(coat)

# ---- measuring the clips --------------------------------------------------------------------------
func _measure_all() -> void:
	for clip in _clip_names():
		if not facts.has(clip): facts[clip] = _once("%s %s %s %s" % [spec.model, clip, spec.height, spec.get("weapon", "")], _measure.bind(clip)).duplicate()
	if facts[spec.clips.run].move.y < -0.1:      # the model looks the other way: turn it, and everything measured on it
		model.rotation.y = PI
		for f in facts.values(): f.move = -f.move

func _measure(clip: String) -> Dictionary:
	if not _player.has_animation(clip): push_error("%s has no clip %s" % [spec.model, clip]); return {"length": 1.0, "move": Vector2.ZERO, "strike": 0.5}
	var length := _player.get_animation(clip).length; var step := length / STEPS; var feet := [bone.foot_l, bone.foot_r]; var path := [[], []]; var tips := []; var lows := INF
	for i in STEPS + 1:
		_player.play(clip); _player.seek(i * step, true)
		for k in 2: path[k].append(skeleton.get_bone_global_pose(feet[k]).origin); lows = minf(lows, path[k][i].y)
		tips.append(_tip_local())
	var xs := []; var zs := []; var best := 0.0; var strike := 0.0; var tall := _standing_height()
	for k in 2:
		for i in STEPS:
			if maxf(path[k][i].y, path[k][i + 1].y) < lows + tall * 0.02: xs.append((path[k][i].x - path[k][i + 1].x) / step); zs.append((path[k][i].z - path[k][i + 1].z) / step)
	for i in STEPS: if tips[i].distance_to(tips[i + 1]) > best: best = tips[i].distance_to(tips[i + 1]); strike = (i + 0.5) * step
	# The middle of the time the left foot stands, on the circle of the loop: there every direction starts, so all keep step.
	var mid := Vector2.ZERO
	for i in STEPS: if path[0][i].y < lows + tall * 0.02: mid += Vector2.from_angle(TAU * i / STEPS)
	xs.sort(); zs.sort(); _player.stop()
	return {"length": length, "strike": strike, "stand": fposmod(mid.angle(), TAU) / TAU * length, "move": Vector2(xs[xs.size() / 2], zs[zs.size() / 2]) * _size if xs.size() else Vector2.ZERO}

func _tip_local() -> Vector3:
	var pose := skeleton.get_bone_global_pose(bone.hand)
	return pose * _weapon.transform * Vector3(0, _weapon.get_aabb().end.y, 0) if _weapon else pose.origin

# ---- the graph ------------------------------------------------------------------------------------
func _node(clip: String) -> AnimationNodeAnimation:
	var n := AnimationNodeAnimation.new(); n.animation = clip
	return n

## A travelling clip as the legs need it: it starts on the standing left foot, lasts as long as the others, and may run
## backwards. The body can then turn from any direction to any other without the feet changing places.
func _in_step(clip: String, backward: bool, length: float) -> String:
	var name_ := "step_%s%s" % [clip.get_file(), "_back" if backward else ""]
	if not _player.has_animation_library("steps"): _player.add_animation_library("steps", AnimationLibrary.new())
	_player.get_animation_library("steps").add_animation(name_, _once("%s %s %s" % [spec.model, name_, length], _cut.bind(clip, backward, length)))
	return "steps/" + name_

func _cut(clip: String, backward: bool, length: float) -> Animation:
	var from := _player.get_animation(clip); var made := Animation.new(); made.length = length; made.loop_mode = Animation.LOOP_LINEAR
	var keys := int(ceilf(from.length * 40.0))
	for t in from.get_track_count():
		var type := from.track_get_type(t)
		if not type in [Animation.TYPE_POSITION_3D, Animation.TYPE_ROTATION_3D, Animation.TYPE_SCALE_3D]: continue
		var to := made.add_track(type); made.track_set_path(to, from.track_get_path(t))
		for i in keys + 1:
			var part := float(i) / keys; var at := fposmod(facts[clip].stand + (-part if backward else part) * from.length, from.length)
			match type:
				Animation.TYPE_POSITION_3D: made.position_track_insert_key(to, part * length, from.position_track_interpolate(t, at))
				Animation.TYPE_ROTATION_3D: made.rotation_track_insert_key(to, part * length, from.rotation_track_interpolate(t, at))
				Animation.TYPE_SCALE_3D: made.scale_track_insert_key(to, part * length, from.scale_track_interpolate(t, at))
	return made

func _build_graph() -> void:
	var c: Dictionary = spec.clips
	for role in ["idle", "run", "left", "right", "back", "guard"]: if c.has(role): _player.get_animation(c[role]).loop_mode = Animation.LOOP_LINEAR
	var gait := AnimationNodeBlendSpace2D.new(); gait.min_space = Vector2(-1.2, -1.2); gait.max_space = Vector2(1.2, 1.2); gait.sync = true
	gait.add_blend_point(_node(c.idle), Vector2.ZERO, -1, "stand")
	# Every travelling clip gives two ways: itself, and itself played backwards.
	var beat_length: float = facts[c.run].length
	for role in ["run", "left", "right", "back"]:
		if not c.has(role): continue
		var m: Vector2 = facts[c[role]].move
		if m.length() < 0.2: push_error("%s: clip %s does not travel (%.2f m/s); it cannot carry the body" % [spec.model, c[role], m.length()]); continue
		for s: float in [1.0, -1.0]:
			var at := m.normalized() * s
			if s < 0.0 and role in ["run", "back"] and c.has("back"): continue
			_ways.append({"angle": atan2(at.x, at.y), "speed": m.length() * facts[c[role]].length / beat_length, "at": at}); gait.add_blend_point(_node(_in_step(c[role], s < 0.0, beat_length)), at, -1, role + ("_reversed" if s < 0.0 else ""))
	_graph.add_node("gait", gait); _graph.add_node("pace", AnimationNodeTimeScale.new()); _graph.connect_node("pace", 0, "gait")
	var under := "pace"
	if c.has("guard"):
		var guard := AnimationNodeBlend2.new(); guard.filter_enabled = true; _only_above_waist(guard)
		_graph.add_node("shield", _node(c.guard)); _graph.add_node("guard", guard); _graph.connect_node("guard", 0, "pace"); _graph.connect_node("guard", 1, "shield"); under = "guard"
	# Two slots take turns for actions and two for hits: a second blow, or a second hit, blends in instead of snapping back.
	for s: String in SLOTS:
		var shot := AnimationNodeOneShot.new(); shot.fadein_time = 0.09; shot.fadeout_time = 0.14
		if s.begins_with("hit"): _only_above_waist(shot)
		_graph.add_node("clip_" + s, _node(c.idle)); _graph.add_node("rate_" + s, AnimationNodeTimeScale.new()); _graph.connect_node("rate_" + s, 0, "clip_" + s)
		_graph.add_node(s, shot); _graph.connect_node(s, 0, under); _graph.connect_node(s, 1, "rate_" + s); under = s
	var life := AnimationNodeTransition.new(); life.input_count = 2; life.set_input_name(0, "alive"); life.set_input_name(1, "fallen"); life.xfade_time = 0.12; life.set_input_reset(1, true)
	_graph.add_node("falling", _node(c.fall)); _graph.add_node("life", life); _graph.connect_node("life", 0, under); _graph.connect_node("life", 1, "falling"); _graph.connect_node("output", 0, "life")
	_tree.tree_root = _graph; model.add_child(_tree); _tree.anim_player = _tree.get_path_to(_player); _tree.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL; _tree.active = true

func _above_waist(i: int) -> bool:
	while i >= 0:
		if i == bone.spine: return true
		i = skeleton.get_bone_parent(i)
	return false

func _build_gaze() -> void:
	var rest := (global_transform.affine_inverse() * skeleton.global_transform).basis.orthonormalized() * skeleton.get_bone_global_rest(bone.head).basis.orthonormalized()
	var front := 4; var best := -1.0; var axes := [rest.x, -rest.x, rest.y, -rest.y, rest.z, -rest.z]; var up := 1; var most := -1.0
	for i in 6: if axes[i].dot(Vector3.BACK) > best: best = axes[i].dot(Vector3.BACK); front = i
	for i in 3: if absf(axes[i * 2].dot(Vector3.UP)) > most and i != front / 2: most = absf(axes[i * 2].dot(Vector3.UP)); up = i
	_gaze = LookAtModifier3D.new(); _gaze.bone_name = skeleton.get_bone_name(bone.head); _gaze.forward_axis = front as SkeletonModifier3D.BoneAxis; _gaze.primary_rotation_axis = up as Vector3.Axis
	_gaze.use_secondary_rotation = true; _gaze.use_angle_limitation = true; _gaze.symmetry_limitation = true; _gaze.primary_limit_angle = deg_to_rad(130); _gaze.secondary_limit_angle = deg_to_rad(50); _gaze.duration = 0.18; _gaze.influence = 0.0
	skeleton.add_child(_gaze)

# ---- what the game calls --------------------------------------------------------------------------
## The point other people look at: the middle of this head.
func eye() -> Node3D:
	var a := skeleton.get_node_or_null("Eye") as BoneAttachment3D
	if a == null:
		a = BoneAttachment3D.new(); a.name = "Eye"; skeleton.add_child(a); a.bone_idx = bone.head
		var m := Marker3D.new(); a.add_child(m); m.global_position = a.global_position + Vector3.UP * (_standing_height() - skeleton.get_bone_global_rest(bone.head).origin.y) * 0.4 * _size
	return a.get_child(0)

func watch(other: LivingBody) -> void: _gaze.target_node = _gaze.get_path_to(other.eye())

func act(clip: String, rate := 1.0) -> void:
	_fire("act", clip, rate)

## legs false: the body keeps walking and only the part above the waist takes the hit.
func react(role: String, rate := 1.25, legs := true) -> void:
	if not spec.clips.has(role) or _beat - _sore < 0.18: return      # two slots need this long to blend; three blows at once are one jolt
	_sore = _beat; _fire("hit", spec.clips[role], rate); (_graph.get_node("hit_a" if _turn.hit else "hit_b") as AnimationNodeOneShot).filter_enabled = not legs

func _only_above_waist(n: AnimationNode) -> void:
	var path := String(_player.get_node(_player.root_node).get_path_to(skeleton))
	for i in skeleton.get_bone_count(): if _above_waist(i): n.set_filter_path(NodePath(path + ":" + skeleton.get_bone_name(i)), true)

func _fire(pair: String, clip: String, rate: float) -> void:
	var now: String = pair + ("_b" if _turn[pair] else "_a"); var before: String = pair + ("_a" if _turn[pair] else "_b"); _turn[pair] = not _turn[pair]
	(_graph.get_node("clip_" + now) as AnimationNodeAnimation).animation = clip; _tree["parameters/rate_%s/scale" % now] = rate
	_tree["parameters/%s/request" % now] = AnimationNodeOneShot.ONE_SHOT_REQUEST_FIRE; _tree["parameters/%s/request" % before] = AnimationNodeOneShot.ONE_SHOT_REQUEST_FADE_OUT

## Back on its own legs: what holds the legs lets go, so the feet follow the body again at once. A hit felt only above the
## waist runs out by itself: told to fade out while it still fades in, it would jump to its full pose first.
func release() -> void:
	for s: String in SLOTS:
		if s.begins_with("hit") and (_graph.get_node(s) as AnimationNodeOneShot).filter_enabled: continue
		_tree["parameters/%s/request" % s] = AnimationNodeOneShot.ONE_SHOT_REQUEST_FADE_OUT

func fall() -> void: _tree["parameters/life/transition_request"] = "fallen"

func flash(amount: float) -> void: _glare = amount

func tip() -> Vector3: return skeleton.global_transform * _tip_local()

## The blade from a third of its length to its point, for a trail.
func blade() -> Array:
	var t := skeleton.global_transform * skeleton.get_bone_global_pose(bone.hand)
	if _weapon == null: return [t.origin, t.origin + t.basis.y * 0.1]
	t *= _weapon.transform; var y := _weapon.get_aabb().end.y
	return [t * Vector3(0, y * 0.35, 0), t * Vector3(0, y, 0)]

## One step of life. dt 0 holds the pose: that is the freeze of a hit. on_foot is false while an action owns the legs.
func advance(dt: float, on_foot := true) -> void:
	walking = on_foot
	_glare = move_toward(_glare, 0.0, get_physics_process_delta_time() * 6.0); _flash.albedo_color = Color(_glare, _glare * 0.85, _glare * 0.65)
	if dt <= 0.0: return
	var local := global_basis.orthonormalized().inverse() * travel; var flat := Vector2(local.x, local.z) if walking else Vector2.ZERO; var speed := flat.length(); var turn := 0.0
	if speed > 0.4 and _ways.size():
		var angle := atan2(flat.x, flat.y); var near := _way
		for i in _ways.size(): if absf(wrapf(angle - _ways[i].angle, -PI, PI)) < absf(wrapf(angle - _ways[near].angle, -PI, PI)) - deg_to_rad(8): near = i
		_way = near; turn = clampf(wrapf(angle - _ways[_way].angle, -PI, PI), -1.3, 1.3)
	var ease_in := 1.0 - exp(-14.0 * dt); _twist = lerp_angle(_twist, turn, ease_in)
	if _ways.size():
		# The beat follows the speed, down to the beat of a calm walk. Only slower than that do the steps get shorter:
		# a run with short steps drags both feet over the ground.
		var part: float = speed / _ways[_way].speed; var beat := clampf(part, 0.4, 1.6)
		_gait = _gait.lerp(_ways[_way].at * minf(1.0, part / beat) if speed > 0.25 else Vector2.ZERO, ease_in); _tree["parameters/pace/scale"] = beat if speed > 0.25 else 1.0
	_tree["parameters/gait/blend_position"] = _gait
	if spec.clips.has("guard"): _guard = move_toward(_guard, 1.0 if guarding else 0.0, dt * 8.0); _tree["parameters/guard/blend_amount"] = _guard
	_gaze.influence = move_toward(_gaze.influence, attention, dt * 5.0)
	_tree.advance(dt); _turn_hips()
	var spin := wrapf(global_rotation.y - _yaw, -PI, PI) / dt; _yaw = global_rotation.y
	_flow = _flow.lerp(local + Vector3(clampf(spin, -8, 8) * 0.35, 0, 0), 1.0 - exp(-6.0 * dt))
	for c: ShaderMaterial in _cloth: c.set_shader_parameter("flow", _flow)
	_beat += dt
	for w in _wings:      # a wing turns about the bone that carries it, along the line the body looks
		var ahead: Vector3 = (w[0].get_parent().global_basis.inverse() * global_basis.z).normalized(); w[0].transform = Transform3D(Basis(ahead, w[2] * sin(_beat * 55.0) * 0.45), Vector3.ZERO) * w[1]

## Hips and legs turn to where the body travels; the spine turns back, so chest, shield and eyes stay on the other one.
func _turn_hips() -> void:
	if absf(_twist) < 0.01: return
	var over := skeleton.get_bone_parent(bone.hips); var base := skeleton.get_bone_global_pose(over).basis.get_rotation_quaternion() if over >= 0 else Quaternion.IDENTITY
	var was := skeleton.get_bone_pose_rotation(bone.hips); var now := base.inverse() * Quaternion(Vector3.UP, _twist) * base * was
	skeleton.set_bone_pose_rotation(bone.hips, now); skeleton.set_bone_pose_rotation(bone.spine, now.inverse() * was * skeleton.get_bone_pose_rotation(bone.spine))
