shader_type spatial;
render_mode cull_disabled, specular_disabled, ambient_light_disabled;
// Drawn-cartoon light: a lit side, a shade side with its own colour, and a thin bright rim.
#include "res://shaders/hang.gdshaderinc"
uniform sampler2D skin : source_color, filter_linear_mipmap, hint_default_white;
uniform vec4 tint : source_color = vec4(1.0);
uniform vec4 shade : source_color = vec4(0.35, 0.38, 0.62, 1.0);
uniform float edge = 0.03;
uniform float rim = 0.35;
void vertex() { VERTEX = hang(VERTEX); }
void fragment() {
	ALBEDO = texture(skin, UV).rgb * tint.rgb;
	float away = 1.0 - max(dot(NORMAL, VIEW), 0.0);
	EMISSION = ALBEDO * shade.rgb * 0.55 + ALBEDO * rim * smoothstep(0.68, 0.74, away) * max(NORMAL.y * 0.5 + 0.5, 0.0);
}
void light() {
	float facing = smoothstep(0.02 - edge, 0.02 + edge, dot(NORMAL, LIGHT));
	float reach = LIGHT_IS_DIRECTIONAL ? smoothstep(0.45, 0.55, ATTENUATION) : smoothstep(0.10, 0.14, ATTENUATION) * 0.45 + smoothstep(0.35, 0.40, ATTENUATION) * 0.4;
	DIFFUSE_LIGHT += LIGHT_COLOR / PI * facing * reach;
}
