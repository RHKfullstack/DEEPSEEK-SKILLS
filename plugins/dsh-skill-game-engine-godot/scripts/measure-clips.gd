extends SceneTree
## Measures every clip of a rigged model, so speeds and strike times are read, not guessed.
##
##   godot --headless --path <project> --script <this file> -- res://models/Knight.glb [--feet toes.l,toes.r] [--hand handslot.r]
##
## moves  the ground speed at which the planted foot stands still, as side and forward metres per second
##        (side is +X of the model, forward is +Z). "in place" clips show 0.
## strike the moment the hand bone is fastest: the hit belongs there, not at the start of the clip.
## Exit: 0 measured, 1 the model has no skeleton or no clips, 2 usage error.

const STEPS := 160

func _process(_delta: float) -> bool:
	var args := OS.get_cmdline_user_args()
	if args.is_empty() or args[0].begins_with("--"): return _stop(2, "usage: -- res://models/<file>.glb [--feet a,b] [--hand c]")
	var scene := load(args[0]) as PackedScene
	if scene == null: return _stop(2, "cannot load %s (import the project first: godot --headless --path <project> --import)" % args[0])
	var model := scene.instantiate(); root.add_child(model)
	var skeletons := model.find_children("*", "Skeleton3D", true, false); var players := model.find_children("*", "AnimationPlayer", true, false)
	if skeletons.is_empty() or players.is_empty(): return _stop(1, "%s has %d skeletons and %d animation players: it is a statue, not a character" % [args[0], skeletons.size(), players.size()])
	var bones: Skeleton3D = skeletons[0]; var player: AnimationPlayer = players[0]
	var feet := _bones(bones, _option(args, "--feet"), ["toes.l", "toes.r", "foot.l", "foot.r", "LeftToeBase", "RightToeBase", "LeftFoot", "RightFoot"], 2)
	var hand := _bones(bones, _option(args, "--hand"), ["handslot.r", "hand.r", "RightHand"], 1)
	print("MODEL %s bones=%d clips=%d feet=%s hand=%s" % [args[0], bones.get_bone_count(), player.get_animation_list().size(), feet.map(bones.get_bone_name), hand.map(bones.get_bone_name)])
	for clip in player.get_animation_list():
		var length := player.get_animation(clip).length
		if length < 0.1: continue
		var step := length / STEPS; var tracks := {}
		for b in feet + hand: tracks[b] = []
		for i in STEPS + 1:
			player.play(clip); player.seek(i * step, true)
			for b in tracks: tracks[b].append(bones.get_bone_global_pose(b).origin)
		var floor_y := INF
		for b in feet: for p in tracks[b]: floor_y = minf(floor_y, p.y)
		var slide := []
		for b in feet:
			for i in STEPS:
				if maxf(tracks[b][i].y, tracks[b][i + 1].y) < floor_y + 0.045: slide.append((tracks[b][i] - tracks[b][i + 1]) / step)
		var best := 0.0; var strike := 0.0
		for b in hand:
			for i in STEPS:
				var speed: float = tracks[b][i].distance_to(tracks[b][i + 1]) / step
				if speed > best: best = speed; strike = (i + 0.5) * step
		print("CLIP %-34s len=%.2f  moves side=%.2f forward=%.2f  strike=%.2f (hand %.1f m/s)" % [clip, length, _middle(slide, 0), _middle(slide, 2), strike, best])
	return _stop(0, "MEASURED")

func _middle(list: Array, axis: int) -> float:
	if list.is_empty(): return 0.0
	var v := list.map(func(p): return p[axis]); v.sort()
	return v[v.size() / 2]

func _option(args: PackedStringArray, flag: String) -> String:
	var at := args.find(flag)
	return args[at + 1] if at >= 0 and at + 1 < args.size() else ""

func _bones(s: Skeleton3D, asked: String, usual: Array, most: int) -> Array:
	var out := []
	for n in (Array(asked.split(",")) if asked != "" else usual):
		var b := s.find_bone(n)
		if b >= 0 and out.size() < most: out.append(b)
	return out

func _stop(code: int, text: String) -> bool:
	print(text); quit(code)
	return true
