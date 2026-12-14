class_name ClipLoan
extends RefCounted
## Lends the clips of one rigged model to another that has none. Each bone copies how far the lender's bone turned
## from its rest, seen from the body, so arms and legs of another length still make the same movement.
## Both models should rest in a T or A pose; a difference between the two is measured and taken out.

const LIMBS := {"chest": ["chest", "spine2", "upperchest", "spine02", "spine03", "jbipcupperchest"], "neck": ["neck", "neck01", "jbipcneck"],
	"arm_l": ["upperarml", "leftarm", "leftupperarm", "jbiplupperarm"], "fore_l": ["lowerarml", "leftforearm", "leftlowerarm", "jbipllowerarm"], "hand_l": ["handl", "lefthand", "jbiplhand"],
	"arm_r": ["upperarmr", "rightarm", "rightupperarm", "jbiprupperarm"], "fore_r": ["lowerarmr", "rightforearm", "rightlowerarm", "jbiprlowerarm"], "hand_r": ["handr", "righthand", "jbiprhand"],
	"thigh_l": ["upperlegl", "leftupleg", "leftupperleg", "thighl", "jbiplupperleg"], "shin_l": ["lowerlegl", "leftleg", "leftlowerleg", "calfl", "jbipllowerleg"], "ankle_l": ["footl", "leftfoot", "jbiplfoot"],
	"thigh_r": ["upperlegr", "rightupleg", "rightupperleg", "thighr", "jbiprupperleg"], "shin_r": ["lowerlegr", "rightleg", "rightlowerleg", "calfr", "jbiprlowerleg"], "ankle_r": ["footr", "rightfoot", "jbiprfoot"]}
const NEXT := {"arm_l": "fore_l", "fore_l": "hand_l", "arm_r": "fore_r", "fore_r": "hand_r", "thigh_l": "shin_l", "shin_l": "ankle_l", "thigh_r": "shin_r", "shin_r": "ankle_r"}
const RATE := 30.0

static func _map(s: Skeleton3D) -> Dictionary:
	var known := {}; var out := {}
	for i in s.get_bone_count(): known.get_or_add(LivingBody.plain(s.get_bone_name(i)), i)
	for part in LIMBS: for n in LIMBS[part]: if known.has(n) and not out.has(part): out[part] = known[n]
	for part in ["hips", "spine", "head", "foot_l", "foot_r"]: for n in LivingBody.NAMES[part]: if known.has(n) and not out.has(part): out[part] = known[n]
	return out

static func lend(lender: PackedScene, clips: Array, to: Skeleton3D, player: AnimationPlayer, _bone: Dictionary) -> void:
	var host := Node3D.new(); to.add_child(host)
	var model := lender.instantiate(); host.add_child(model); host.visible = false
	var from: Skeleton3D = model.find_children("*", "Skeleton3D", true, false)[0]; var source: AnimationPlayer = model.find_children("*", "AnimationPlayer", true, false)[0]
	var a := _map(from); var b := _map(to); var library := player.get_animation_library(""); var path := String(player.get_node(player.root_node).get_path_to(to))
	var order := []; for i in to.get_bone_count(): for part in b: if b[part] == i and a.has(part): order.append(part)
	# How each limb must turn so that both bodies start from the same pose.
	var fix := {}
	for part in order:
		fix[part] = Quaternion.IDENTITY
		if NEXT.has(part) and b.has(NEXT[part]) and a.has(NEXT[part]):
			var da := (from.get_bone_global_rest(a[NEXT[part]]).origin - from.get_bone_global_rest(a[part]).origin).normalized(); var db := (to.get_bone_global_rest(b[NEXT[part]]).origin - to.get_bone_global_rest(b[part]).origin).normalized()
			fix[part] = Quaternion(db, da)
	for part in order: if part.begins_with("hand_") and fix.has("fore_" + part.right(1)): fix[part] = fix["fore_" + part.right(1)]
	var reach := _leg(to, b); var ratio: float = reach / _leg(from, a)
	for clip in clips:
		if not source.has_animation(clip) or library.has_animation(clip): continue
		var old := source.get_animation(clip); var made := Animation.new(); made.length = old.length; var tracks := {}
		for part in order:
			tracks[part] = made.add_track(Animation.TYPE_ROTATION_3D); made.track_set_path(tracks[part], NodePath(path + ":" + to.get_bone_name(b[part])))
		var sway := made.add_track(Animation.TYPE_POSITION_3D); made.track_set_path(sway, NodePath(path + ":" + to.get_bone_name(b.hips)))
		for k in int(ceilf(old.length * RATE)) + 1:
			var t := minf(k / RATE, old.length); source.play(clip); source.seek(t, true); var done := {}
			for part in order:
				var turned := from.get_bone_global_pose(a[part]).basis.get_rotation_quaternion() * from.get_bone_global_rest(a[part]).basis.get_rotation_quaternion().inverse()
				var now: Quaternion = turned * fix[part] * to.get_bone_global_rest(b[part]).basis.get_rotation_quaternion(); done[b[part]] = now
				made.rotation_track_insert_key(tracks[part], t, _parent_turn(to, b[part], done).inverse() * now)
			var moved: Vector3 = from.get_bone_global_pose(a.hips).origin - from.get_bone_global_rest(a.hips).origin; var over := to.get_bone_parent(b.hips); var base := to.get_bone_global_rest(over).basis if over >= 0 else Basis.IDENTITY
			var at := to.get_bone_global_rest(b.hips).origin + moved * ratio
			# Thigh and shin divide the leg differently in every body: lift or lower the hips until the lower foot is as far from the ground as the lender's.
			var gap := INF; var want := INF
			for part in ["foot_l", "foot_r", "ankle_l", "ankle_r"]:
				gap = minf(gap, _spot(to, b[part], b.hips, at, done).y - to.get_bone_global_rest(b[part]).origin.y); want = minf(want, from.get_bone_global_pose(a[part]).origin.y - from.get_bone_global_rest(a[part]).origin.y)
			at.y += clampf(want * ratio - gap, -0.3 * reach, 0.3 * reach)
			made.position_track_insert_key(sway, t, to.get_bone_rest(b.hips).origin + base.inverse() * (at - to.get_bone_global_rest(b.hips).origin))
		library.add_animation(clip, made)
	host.free()      # now, not at the end of the frame: its meshes must not be measured as part of this body

## The turn of everything above this bone, through bones that have no counterpart too.
static func _parent_turn(s: Skeleton3D, i: int, done: Dictionary) -> Quaternion:
	var up := s.get_bone_parent(i)
	if up < 0: return Quaternion.IDENTITY
	if done.has(up): return done[up]
	return _parent_turn(s, up, done) * s.get_bone_rest(up).basis.get_rotation_quaternion()

## Where a bone below the hips stands while the body holds the turns in done.
static func _spot(s: Skeleton3D, i: int, hips: int, at: Vector3, done: Dictionary) -> Vector3:
	if i == hips: return at
	return _spot(s, s.get_bone_parent(i), hips, at, done) + Basis(_parent_turn(s, i, done)) * s.get_bone_rest(i).origin

static func _leg(s: Skeleton3D, m: Dictionary) -> float:
	var h := s.get_bone_global_rest(m.thigh_l).origin; var k := s.get_bone_global_rest(m.shin_l).origin; var f := s.get_bone_global_rest(m.ankle_l).origin
	return h.distance_to(k) + k.distance_to(f)
