shader_type spatial;
render_mode unshaded, cull_front, shadows_disabled;
// A dark shell a little larger than the body. The same width on screen near and far.
#include "res://shaders/hang.gdshaderinc"
uniform vec4 ink : source_color = vec4(0.06, 0.04, 0.10, 1.0);
uniform float width = 2.0;
void vertex() {
	VERTEX = hang(VERTEX);
	vec4 at = PROJECTION_MATRIX * MODELVIEW_MATRIX * vec4(VERTEX, 1.0);
	vec2 out_ = normalize((PROJECTION_MATRIX * vec4(MODELVIEW_NORMAL_MATRIX * NORMAL, 0.0)).xy + vec2(1e-6));
	at.xy += out_ * width * 2.0 / VIEWPORT_SIZE * at.w;
	POSITION = at;
}
void fragment() { ALBEDO = ink.rgb; }
