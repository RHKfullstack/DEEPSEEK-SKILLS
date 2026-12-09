extends Node
## Player state machine. Every state has a bounded exit: a timer or a condition, never only a
## clip-end signal. The clip is cosmetic; the state owns the exit (see anim/state-machine.json).

const STATE_TIMEOUT_FRAMES := {
	"idle": 600,
	"run": 600,
	"jump": 45,
	"fall": 600,
	"land": 6,
	"attack": 11,
	"hurt": 8,
}

var state: String = "idle"
var state_frames: int = 0


func _physics_process(delta: float) -> void:
	state_frames += 1
	match state:
		"idle":
			if input_state.buffered("jump", 120, 16.667):
				_enter("jump")
			elif absf(input_state.axis("move_x")) > 0.1:
				_enter("run")
		"run":
			if input_state.buffered("jump", 120, 16.667):
				_enter("jump")
			elif absf(input_state.axis("move_x")) < 0.1:
				_enter("idle")
		"jump":
			if velocity.y >= 0.0:
				_enter("fall")
		"fall":
			if is_on_floor():
				_enter("land")
		"attack":
			if state_frames > STATE_TIMEOUT_FRAMES["attack"]:
				_enter("idle")
		_:
			pass

	if state_frames > STATE_TIMEOUT_FRAMES.get(state, 600):
		_enter("idle")


func _enter(next: String) -> void:
	state = next
	state_frames = 0
