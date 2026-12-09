extends Node
## Polls actions once per frame into a state snapshot. Gameplay reads this, never raw input.
## Action names come from input/input-map.json; no engine key constants appear in this file.

const BUFFER_MS := {
	"jump": 120,
	"attack_light": 100,
}

var _held: Dictionary = {}
var _pressed_frame: Dictionary = {}
var _released_frame: Dictionary = {}
var frame: int = 0


func _process(_delta: float) -> void:
	frame += 1
	for action in BUFFER_MS.keys():
		if Input.is_action_just_pressed(action):
			_pressed_frame[action] = frame
			_held[action] = true
		elif Input.is_action_just_released(action):
			_released_frame[action] = frame
			_held[action] = false


## True while the press is still inside the buffered window, counted in whole frames.
func buffered(action: String, buffer_ms: int, frame_ms: float) -> bool:
	if not _pressed_frame.has(action):
		return false
	var age_frames := frame - int(_pressed_frame[action])
	var window_frames := int(ceil(float(buffer_ms) / frame_ms))
	return age_frames <= window_frames


func consume(action: String) -> void:
	_pressed_frame.erase(action)
