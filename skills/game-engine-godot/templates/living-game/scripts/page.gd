class_name Page
extends Node
## The line between this game and the web page around it. On a computer without a page it does nothing.
## The page calls livingStage.send(json); the game calls livingStage.shown(json) when something has been seen, and writes
## livingStage.state, so the page can hang its bars and numbers on the bodies and a gate can see that they live.

signal told(what: Dictionary)

static var here: Page
var mode := "game"
var busy := false
var ready_ := true              # false while the stage still builds what it will show
var _window: JavaScriptObject
var _ear: JavaScriptObject      # kept, or the page would call a function that is gone
var _seen := {}
var _clock := 0

func _ready() -> void:
	here = self; process_mode = Node.PROCESS_MODE_ALWAYS; set_process(OS.has_feature("web"))
	if not OS.has_feature("web"): return
	JavaScriptBridge.eval("window.livingStage = window.livingStage || {}", true); _window = JavaScriptBridge.get_interface("livingStage")
	_ear = JavaScriptBridge.create_callback(func(a: Array) -> void: var d = JSON.parse_string(a[0]); if d is Dictionary: told.emit(d)); _window.send = _ear

## Two of a kind are Guard and Guard_2; both are the one that cast calls Guard.
func _plain(n: String) -> String: var cut := n.rfind("_"); return n.left(cut) if cut > 0 and n.substr(cut + 1).is_valid_int() else n

func tell(events: Array) -> void:
	if _window and events.size(): _window.inbox = JSON.stringify(events); JavaScriptBridge.eval("window.livingStage.shown && window.livingStage.shown(window.livingStage.inbox)", true)

func _process(_dt: float) -> void:
	_clock += 1; var eye := get_viewport().get_camera_3d(); var box := get_viewport().get_visible_rect().size; var units := []
	for n: Node in get_tree().get_nodes_in_group("living"):
		if n.is_queued_for_deletion(): continue
		var body := n as LivingBody; var owner_ := body.get_parent(); var id := body.get_instance_id()
		var d: Dictionary = _seen.get_or_add(id, {"last": [], "sum": [], "moved": 0}); var s := body.skeleton; var bones := s.get_bone_count()
		if d.last.size() != bones: d.last.resize(bones); d.sum.resize(bones); d.sum.fill(0.0); for i in bones: d.last[i] = s.get_bone_pose_rotation(i)
		if _clock % 4 == 0: for i in bones: var q := s.get_bone_pose_rotation(i); d.sum[i] += rad_to_deg(q.angle_to(d.last[i])); d.last[i] = q
		if _clock % 60 == 0: d.moved = d.sum.reduce(func(a: int, x: float) -> int: return a + int(x > 2.0), 0); d.sum.fill(0.0)
		var top := body.global_position + Vector3.UP * float(body.spec.height) * 1.12; var at := eye.unproject_position(top) / box; var low := eye.unproject_position(body.global_position) / box
		units.append({"uid": owner_.uid if "uid" in owner_ else String(owner_.name), "who": owner_.id if "id" in owner_ else _plain(owner_.name), "x": snappedf(at.x, 0.0001), "y": snappedf(at.y, 0.0001), "foot": snappedf(low.y, 0.0001), "moved": d.moved, "bones": bones})
	_window.state = JSON.stringify({"ready": ready_, "mode": mode, "busy": busy, "fps": Engine.get_frames_per_second(), "units": units})
