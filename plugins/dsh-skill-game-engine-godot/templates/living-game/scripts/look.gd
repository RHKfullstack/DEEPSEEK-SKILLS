class_name Look
extends RefCounted
## The owner's look, read from design.json: how surfaces take light, the colours, the sky, the words on the screen.
## shading: "toon" drawn light with outlines, "soft" painted toy, "flat" faceted low-poly, "real" the model's own materials.

var d: Dictionary
var title: Font
var body: Font
var _grain: NoiseTexture2D
var _kept := [load("res://shaders/toon.gdshader"), load("res://shaders/body.gdshader"), load("res://shaders/outline.gdshader")]      # a shader nobody holds is thrown away, and a browser needs seconds to build it again
var plain := RenderingServer.get_current_rendering_method() == "gl_compatibility"      # the renderer of a browser and of most phones

func _init(look: Dictionary) -> void:
	d = look; title = _font(look.font, 700); body = _font(look.font, 400)

func color(n: String) -> Color: return Color(d.colors[n])
func number(n: String, usual: float) -> float: return float(d.get(n, usual))

func _font(names: Array, weight: int) -> Font:
	# A browser has no fonts of its own to lend: a game for the web brings its font as a file.
	if d.get("font_file", "") != "": var own := FontVariation.new(); own.base_font = load(d.font_file); own.variation_embolden = 0.4 if weight > 500 else 0.0; return own
	var f := SystemFont.new(); f.font_names = PackedStringArray(names); f.font_weight = weight
	return f

## Gives one mesh the owner's surface. Returns the shader materials, which a hanging mesh drives every tick.
func coat(m: MeshInstance3D, hangs := false, outlined := true) -> Array:
	var out := []
	for i in m.mesh.get_surface_count():
		var src := m.get_active_material(i) as BaseMaterial3D
		if src == null: continue
		if d.shading == "toon" or d.shading == "flat" or hangs:
			var s := ShaderMaterial.new(); s.shader = load("res://shaders/toon.gdshader" if d.shading == "toon" else "res://shaders/body.gdshader")
			s.set_shader_parameter("skin", src.albedo_texture); s.set_shader_parameter("tint", src.albedo_color)
			if d.shading == "toon":
				s.set_shader_parameter("shade", color("ambient")); if not outlined: s.set_shader_parameter("rim", 0.0)      # a rim is for bodies; on the ground it would be a bright ring
				if outlined and number("outline", 2.5) > 0.0:
					var o := ShaderMaterial.new(); o.shader = load("res://shaders/outline.gdshader"); o.set_shader_parameter("width", number("outline", 2.5)); o.set_shader_parameter("ink", color("shade")); s.next_pass = o; out.append(o)
			else: s.set_shader_parameter("facets", d.shading == "flat" and not hangs)
			m.set_surface_override_material(i, s); out.append(s)
		elif d.shading == "soft":
			var c := src.duplicate() as StandardMaterial3D; c.roughness = maxf(c.roughness, 0.7); c.rim_enabled = true; c.rim = 0.35; c.rim_tint = 0.6; m.set_surface_override_material(i, c)
	return out

## The same look on the place. Stone and earth get a fine grain, except where the light is drawn.
func paint(stage: Node3D) -> void:
	for m: MeshInstance3D in stage.find_children("*", "MeshInstance3D", true, false):
		coat(m, false, false)
		if d.shading in ["soft", "real"] and number("grain", 0.6) > 0.0:
			for i in m.mesh.get_surface_count():
				var c := m.get_active_material(i).duplicate() as StandardMaterial3D
				if c == null or c.metallic > 0.5 or c.normal_texture: continue
				c.uv1_triplanar = true; c.uv1_world_triplanar = true; c.uv1_scale = Vector3.ONE * 0.45; c.normal_enabled = true; c.normal_texture = _noise(); c.normal_scale = number("grain", 0.6); m.set_surface_override_material(i, c)

func _noise() -> NoiseTexture2D:
	if _grain == null:
		_grain = NoiseTexture2D.new(); _grain.seamless = true; _grain.as_normal_map = true; _grain.bump_strength = 5.0; _grain.noise = FastNoiseLite.new(); _grain.noise.frequency = 0.03; _grain.noise.fractal_octaves = 5
	return _grain

## The browser's renderer draws a light with shadows in a second pass and adds it to a picture that is already converted
## for the screen, which makes it far too bright. This is the share that gives the brightness the owner's numbers ask for.
func _shadow_share() -> float:
	if not plain: return 1.0
	var under := color("ambient").srgb_to_linear().get_luminance() * (0.55 if d.shading == "toon" else number("ambient_energy", 0.35)); var over := color("key").srgb_to_linear().get_luminance() * number("key_energy", 1.0); var r := under / maxf(over, 0.01); var g := 1.0 / 2.2
	return pow(pow(1.0 + r, g) - pow(r, g), 1.0 / g) * 0.8

## Sky, air and the key light.
func light(world: Node3D) -> void:
	var env := Environment.new(); var sky := ProceduralSkyMaterial.new(); var drawn: bool = d.shading in ["toon", "flat"]      # plain colours, as the owner gave them
	sky.sky_top_color = color("sky_top"); sky.sky_horizon_color = color("sky_low"); sky.ground_horizon_color = color("sky_low"); sky.ground_bottom_color = color("sky_low").darkened(0.5); sky.sky_curve = 0.18; sky.sun_angle_max = 0.0
	env.sky = Sky.new(); env.sky.sky_material = sky; env.background_mode = Environment.BG_SKY; env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR; env.ambient_light_color = color("ambient"); env.ambient_light_energy = number("ambient_energy", 0.35)
	env.tonemap_mode = Environment.TONE_MAPPER_LINEAR if drawn else Environment.TONE_MAPPER_AGX; env.tonemap_exposure = number("exposure", 1.0 if drawn else 1.25)
	env.glow_enabled = number("glow", 0.5) > 0.0; env.glow_intensity = number("glow", 0.5); env.glow_bloom = 0.02; env.glow_hdr_threshold = 1.3
	env.ssao_enabled = d.shading != "toon"; env.ssao_intensity = 2.2; env.ssao_radius = 0.8
	var fog := number("fog_density", 0.0)
	if fog > 0.0 and drawn: env.fog_enabled = true; env.fog_light_color = color("sky_low"); env.fog_density = fog; env.fog_sky_affect = 0.0
	elif fog > 0.0 and plain: env.fog_enabled = true; env.fog_light_color = color("sky_low").lightened(0.15); env.fog_density = fog * 0.6; env.fog_sky_affect = 0.0
	elif fog > 0.0: env.volumetric_fog_enabled = true; env.volumetric_fog_density = fog; env.volumetric_fog_albedo = color("sky_low").lightened(0.45); env.volumetric_fog_length = 60
	env.adjustment_enabled = true; env.adjustment_saturation = number("saturation", 1.0); env.adjustment_contrast = number("contrast", 1.0)
	var we := WorldEnvironment.new(); we.environment = env; world.add_child(we)
	var key := DirectionalLight3D.new(); key.light_color = color("key"); key.light_energy = number("key_energy", 1.0) * _shadow_share(); var a: Array = d.get("key_angle", [-48, 145]); key.rotation_degrees = Vector3(a[0], a[1], 0)
	key.shadow_enabled = true; key.directional_shadow_max_distance = 42; world.add_child(key)
