// Bends a stiff hanging mesh: the lower a point is, the more it lags behind the body and the more the wind moves it.
// body.gd sets every value; drop 0 means this mesh does not hang.
uniform vec3 up = vec3(0.0, 1.0, 0.0);
uniform vec3 back = vec3(0.0, 0.0, -1.0);
uniform vec3 side = vec3(1.0, 0.0, 0.0);
uniform vec3 flow = vec3(0.0);
uniform float top = 0.0;
uniform float drop = 0.0;

vec3 hang(vec3 v) {
	if (drop <= 0.0) return v;
	float low = clamp((top - dot(v, up)) / drop, 0.0, 1.0);
	float give = low * low * drop;
	float run = clamp(length(flow.xz) / 4.0, 0.0, 1.6);
	float wave = sin(TIME * (2.2 + run * 7.0) - low * 4.0 + dot(v, side) * 3.0);
	v += back * give * (clamp(flow.z, -0.6, 6.0) * 0.15 + 0.045 + wave * (0.03 + run * 0.055));
	v -= side * give * (flow.x * 0.09 + sin(TIME * 1.7 + low * 3.0) * 0.027);
	return v + up * give * run * 0.2;
}
