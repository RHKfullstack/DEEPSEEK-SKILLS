# Game feel

For an action that works but feels weak. Adapted from the `game-feel` skill of
[awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills), Copyright 2026 Abhishek Barali and
the contributors, Apache License 2.0 (`LICENSE-APACHE-2.0.txt` beside this file). Changed: shortened, the browser version added.

## Order of work

1. Turn every effect off and try the action. If the input is late or the result is unclear, fix that first. Effects cannot hide it.
2. Hook the effects to a real event of the game, such as `hit`, `landed` or `picked_up`, never to the key press.
3. Give every event a size and send it through one function, `feedback(size, position)`, so the game stays in proportion.
4. Start with two or three effects and stop when the event reads. When everything shakes, nothing is big.

| Size | Shake (0 to 1) | Hit-stop | Particles | Also | For |
|---|---|---|---|---|---|
| small | 0.10 to 0.20 | none | 0 to 4 | a tick | footstep, coin, button |
| medium | 0.30 to 0.50 | 0.04 to 0.06 s | 6 to 12 | flash | a normal hit, landing, pickup |
| large | 0.70 to 1.00 | 0.10 to 0.15 s | 20 to 40 | flash, small zoom, number | critical, boss hit, death |

`game-engine-godot` freezes only the two fighters, for 0.05 to 0.09 s. Keep its way in that template.

## Rules

- **Move the picture, never the collision body.** Squash, shake and lean belong to the sprite or the model under the body.
- **Ease everything.** Overshoot for a pop, ease-out to settle, ease-in only to wind up.
- **Shake** adds up and always dies out: keep one `trauma` from 0 to 1, shake by `trauma * trauma`, and move along smooth waves. A new
  random place every frame buzzes.
- **Hit-stop** has one owner. Two hits at once keep the later end, and the speed goes back to what it was, also in slow motion.
- **Online**, freeze and shake only the player's own picture. Never slow the shared simulation.
- **Give the player three settings:** shake strength, fewer flashes, less camera motion. Never flash a large area more than
  three times in a second. With all three reduced and the sound off, the result must still be clear.

## Godot 4

```gdscript
# On a Camera2D. Follow and look-ahead belong on its parent.
extends Camera2D
@export var decay := 1.2
@export var max_offset := Vector2(12, 8)
@export_range(0.0, 1.0) var strength := 0.7
var trauma := 0.0
var _t := 0.0
var _last := 0

func add_trauma(amount: float) -> void:
	if trauma <= 0.0:
		_last = Time.get_ticks_usec()
	trauma = minf(trauma + maxf(amount, 0.0), 1.0)

func _process(_delta: float) -> void:
	if trauma <= 0.0:
		return
	var now := Time.get_ticks_usec()
	var dt := (now - _last) / 1_000_000.0  # real time, so a hit-stop does not hold the shake
	_last = now
	trauma = maxf(trauma - decay * dt, 0.0)
	_t += dt * 30.0
	offset = max_offset * Vector2(sin(_t * 1.7), sin(_t * 2.3)) * trauma * trauma * strength
```

```gdscript
# Once in the game, not on every fighter.
extends Node
var _until := 0
var _before := 1.0

func hit_stop(seconds := 0.05, slow := 0.05) -> void:
	if _until == 0:
		_before = Engine.time_scale
	_until = maxi(_until, Time.get_ticks_usec() + int(seconds * 1_000_000))
	Engine.time_scale = minf(Engine.time_scale, slow)

func _process(_delta: float) -> void:
	if _until > 0 and Time.get_ticks_usec() >= _until:
		_restore()

func _exit_tree() -> void:
	_restore()

func _restore() -> void:
	if _until > 0:
		Engine.time_scale = _before
		_until = 0
```

## Browser

```js
export function createFeel({ decay = 1.2, maxX = 12, maxY = 8, strength = 0.7 } = {}) {
  let trauma = 0, t = 0, until = 0;
  return {
    hit(amount, stopSeconds = 0, now = performance.now()) {
      trauma = Math.min(1, trauma + Math.max(0, amount));
      until = Math.max(until, now + stopSeconds * 1000);
    },
    // realDt in seconds. Multiply the picture's own time by speed, never the rules' time online.
    step(realDt, now = performance.now()) {
      trauma = Math.max(0, trauma - decay * realDt);
      t += realDt * 30;
      const s = trauma * trauma * strength;
      return { x: maxX * Math.sin(t * 1.7) * s, y: maxY * Math.sin(t * 2.3) * s, speed: now < until ? 0.05 : 1 };
    },
  };
}
```

In Phaser, `this.cameras.main.shake(120, 0.004)` is enough for a medium hit.

## Check it

Fire the event twice, 30 ms apart. The speed must be back to what it was after the longer stop, the shake back at 0 within
`1 / decay` seconds, and every squash back at its own size. Change scene in the middle and check again. Then play it, and ask the
owner whether the hit reads.
