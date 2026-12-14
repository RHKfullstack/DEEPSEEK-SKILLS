extends Control
## Health bars and one line of words, in the owner's font and colours.

var look: Look
var hero: Fighter
var foe: Fighter
var line := ""
var sub := ""
var glow := 0.0
var help := ""
var _late := {}

func say(text: String, under := "") -> void: line = text; sub = under; glow = 1.4

func _process(dt: float) -> void:
	glow = move_toward(glow, 0.0, dt * 0.4)
	for f in [hero, foe]: if f: _late[f] = lerpf(_late.get(f, 1.0), f.hp / f.kit.hp, 1.0 - exp(-3.5 * dt))
	queue_redraw()

func _bar(at: Vector2, box: Vector2, who: Fighter, tint: Color, right: bool) -> void:
	var part: float = who.hp / who.kit.hp; var slant := box.y * 0.8; var ink := look.color("ink")
	var shape := func(amount: float) -> PackedVector2Array:
		var w := box.x * amount; var x := at.x + (box.x - w if right else 0.0)
		return PackedVector2Array([Vector2(x + slant, at.y), Vector2(x + w + slant, at.y), Vector2(x + w, at.y + box.y), Vector2(x, at.y + box.y)])
	var back: PackedVector2Array = shape.call(1.0); var rim := back.duplicate(); rim.append(back[0])
	draw_colored_polygon(back, Color(look.color("shade"), 0.75))
	if _late.get(who, 1.0) > 0.004: draw_colored_polygon(shape.call(_late.get(who, 1.0)), Color(ink, 0.55))
	if part > 0.004: draw_colored_polygon(shape.call(part), tint)
	draw_polyline(rim, Color(ink, 0.8), 2.0, true)
	var w := look.title.get_string_size(who.kit.title, HORIZONTAL_ALIGNMENT_LEFT, -1, 30).x
	_words(look.title, Vector2(at.x + box.x + slant - w if right else at.x, at.y - 14), who.kit.title, 30, ink)

func _words(font: Font, at: Vector2, text: String, px: int, tint: Color) -> void:
	draw_string_outline(font, at, text, HORIZONTAL_ALIGNMENT_LEFT, -1, px, 8, Color(look.color("shade"), tint.a * 0.85)); draw_string(font, at, text, HORIZONTAL_ALIGNMENT_LEFT, -1, px, tint)

func _middle(font: Font, y: float, text: String, px: int, tint: Color) -> void:
	_words(font, Vector2((size.x - font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, px).x) / 2, y), text, px, tint)

func _draw() -> void:
	if hero: _bar(Vector2(64, 84), Vector2(520, 22), hero, look.color("hero"), false)
	if foe: _bar(Vector2(size.x - 602, 84), Vector2(520, 22), foe, look.color("foe"), true)
	if glow > 0.0:
		var a := smoothstep(0.0, 0.35, glow); _middle(look.title, size.y * 0.80, line, 84, Color(look.color("ink"), a)); _middle(look.body, size.y * 0.80 + 52, sub, 34, Color(look.color("accent"), a))
	if help: _middle(look.body, size.y - 36, help, 24, Color(look.color("ink"), 0.85))
