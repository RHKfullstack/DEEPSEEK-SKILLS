shader_type spatial;
render_mode cull_disabled, diffuse_burley;
// Cloth, and faceted low-poly bodies, under ordinary lights.
#include "res://shaders/hang.gdshaderinc"
uniform sampler2D skin : source_color, filter_linear_mipmap, hint_default_white;
uniform vec4 tint : source_color = vec4(1.0);
uniform float rough = 0.9;
uniform bool facets = false;
void vertex() { VERTEX = hang(VERTEX); }
void fragment() {
	ALBEDO = texture(skin, UV).rgb * tint.rgb;
	ROUGHNESS = rough;
	if (facets) { // one normal for each face, turned to the viewer whichever way the renderer counts its rows
		vec3 n = normalize(cross(dFdx(VERTEX), dFdy(VERTEX)));
		NORMAL = dot(n, VIEW) < 0.0 ? -n : n;
	}
	if (drop > 0.0) BACKLIGHT = ALBEDO * 0.25;
}
