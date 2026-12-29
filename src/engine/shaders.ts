/** GLSL for the compositor. */
import { TRANSITIONS } from '../core/design.ts';
import { MAX_FACES } from '../core/faces.ts';

export const QUAD_VS = `#version 300 es
in vec2 a;
uniform mat3 uMatrix;
out vec2 vUv;
void main() {
  vUv = a;
  vec3 p = uMatrix * vec3(a, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
}`;

export const FULL_VS = `#version 300 es
in vec2 a;
out vec2 vUv;
void main() {
  vUv = a;
  gl_Position = vec4(a * 2.0 - 1.0, 0.0, 1.0);
}`;

/** One source picture: crop, key, grade. Output is premultiplied. */
export const LAYER_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex, uCurves;
uniform sampler3D uLut;
uniform vec4 uCrop;          // left, top, right, bottom
uniform vec2 uFlip, uTexel;
uniform float uOpacity, uWipe, uExposure, uContrast, uSaturation, uTemperature, uTint, uHighlights, uShadows, uVignette, uBlur, uSharpen, uLutSize;
uniform vec3 uLift, uGamma, uGain, uKeyColor;
uniform vec3 uKey;           // similarity, smoothness, spill
uniform bool uUseKey, uUseCurves, uUseLut;
uniform int uFaceCount;
uniform vec4 uFaces[${MAX_FACES}];     // centre, radius

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

// Every read goes through here, so blur and sharpen never see an unhidden face.
vec4 fetch(vec2 uv) {
  for (int i = 0; i < uFaceCount; i++) {
    vec2 centre = uFaces[i].xy, radius = uFaces[i].zw, d = (uv - centre) / radius;
    if (dot(d, d) >= 1.0) continue;
    // 8 blocks across: recognition still matches faces shown in more (UniFace).
    vec2 px = radius / uTexel;
    vec2 cell = max(px.x, px.y) / 4.0 * uTexel;
    vec2 corner = centre + floor((uv - centre) / cell) * cell;
    vec4 sum = vec4(0);
    for (int k = 0; k < 16; k++) sum += texture(uTex, corner + (vec2(k % 4, k / 4) + 0.5) / 4.0 * cell);
    return sum / 16.0;
  }
  return texture(uTex, uv);
}

vec4 blurred(vec2 uv, float radius) {
  vec4 sum = fetch(uv);
  float total = 1.0;
  for (int i = 1; i <= 24; i++) {
    float r = sqrt(float(i) / 24.0) * radius;
    float a = float(i) * 2.39996323;
    sum += fetch(uv + vec2(cos(a), sin(a)) * r * uTexel);
    total += 1.0;
  }
  return sum / total;
}

vec2 chroma(vec3 c) {
  float y = dot(c, LUMA);
  return vec2((c.b - y) / 1.8556, (c.r - y) / 1.5748);
}

void main() {
  vec2 local = vUv;
  if (local.x < uCrop.x || local.x > 1.0 - uCrop.z || local.y < uCrop.y || local.y > 1.0 - uCrop.w || local.x > uWipe) discard;
  vec2 uv = mix(local, 1.0 - local, uFlip);
  vec4 src = uBlur > 0.001 ? blurred(uv, uBlur * 40.0) : fetch(uv);
  if (uSharpen > 0.001) {
    vec4 near = (fetch(uv + vec2(uTexel.x, 0)) + fetch(uv - vec2(uTexel.x, 0)) + fetch(uv + vec2(0, uTexel.y)) + fetch(uv - vec2(0, uTexel.y))) * 0.25;
    src.rgb = clamp(src.rgb + (src.rgb - near.rgb) * uSharpen * 2.0, 0.0, 1.0);
  }
  vec3 c = src.rgb;
  float alpha = src.a;

  if (uUseKey) {
    float d = distance(chroma(c), chroma(uKeyColor));
    float keep = smoothstep(uKey.x * 0.4, uKey.x * 0.4 + uKey.y * 0.4 + 0.001, d);
    alpha *= keep;
    // Pull the key colour's tint out of the edges.
    float spill = (1.0 - smoothstep(uKey.x * 0.4, uKey.x * 0.4 + 0.3, d)) * uKey.z;
    c = mix(c, vec3(dot(c, LUMA)), spill);
  }

  c *= exp2(uExposure * 2.0);
  c *= vec3(1.0 + uTemperature * 0.2 + uTint * 0.08, 1.0 - uTint * 0.16, 1.0 - uTemperature * 0.2 + uTint * 0.08);
  c = (c - 0.5) * (uContrast >= 0.0 ? 1.0 + uContrast * 1.5 : 1.0 + uContrast * 0.8) + 0.5;
  float y = clamp(dot(c, LUMA), 0.0, 1.0);
  c += uHighlights * 0.35 * smoothstep(0.4, 1.0, y);
  c += uShadows * 0.35 * (1.0 - smoothstep(0.0, 0.6, y));
  // Lift moves the blacks, gain the whites, gamma the middle.
  c = c * (1.0 + uGain) + uLift * 0.5 * (1.0 - c);
  c = pow(max(c, 0.0), 1.0 / max(1.0 + uGamma, vec3(0.1)));
  c = mix(vec3(dot(c, LUMA)), c, 1.0 + uSaturation);
  c = clamp(c, 0.0, 1.0);
  if (uUseCurves) {
    c = vec3(
      texture(uCurves, vec2(c.r * 255.0 / 256.0 + 0.5 / 256.0, 0.5)).r,
      texture(uCurves, vec2(c.g * 255.0 / 256.0 + 0.5 / 256.0, 0.5)).g,
      texture(uCurves, vec2(c.b * 255.0 / 256.0 + 0.5 / 256.0, 0.5)).b);
  }
  if (uUseLut) c = texture(uLut, c * (uLutSize - 1.0) / uLutSize + 0.5 / uLutSize).rgb;
  if (uVignette > 0.001) c *= 1.0 - uVignette * smoothstep(0.25, 0.75, distance(local, vec2(0.5)));

  alpha *= uOpacity;
  o = vec4(c * alpha, alpha);
}`;

export const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uBase, uLayer;
uniform int uMode;

vec3 blend(vec3 b, vec3 s) {
  if (uMode == 1) return b * s;
  if (uMode == 2) return 1.0 - (1.0 - b) * (1.0 - s);
  if (uMode == 3) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
  if (uMode == 4) return min(b + s, 1.0);
  if (uMode == 5) return min(b, s);
  if (uMode == 6) return max(b, s);
  if (uMode == 7) return abs(b - s);
  if (uMode == 8) return (1.0 - 2.0 * s) * b * b + 2.0 * s * b;
  return s;
}

void main() {
  vec4 base = texture(uBase, vUv);
  vec4 top = texture(uLayer, vUv);
  vec3 straight = top.a > 0.0 ? top.rgb / top.a : vec3(0.0);
  vec3 mixed = mix(straight, blend(base.rgb, straight), base.a);
  o = vec4(mixed * top.a + base.rgb * (1.0 - top.a), top.a + base.a * (1.0 - top.a));
}`;

const id = (name: (typeof TRANSITIONS)[number]) => TRANSITIONS.indexOf(name);

export const TRANSITION_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uFrom, uTo;
uniform float uP, uAspect;
uniform int uType;

// FBO rows run bottom-up, so "top" is vUv.y == 1.
vec4 A(vec2 u) { return (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) ? vec4(0) : texture(uFrom, u); }
vec4 B(vec2 u) { return (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) ? vec4(0) : texture(uTo, u); }
float rand(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec2 u = vUv;
  float p = clamp(uP, 0.0, 1.0);
  float e = p * p * (3.0 - 2.0 * p);
  int t = uType;
  if (t == ${id('dip-black')} || t == ${id('dip-white')}) {
    vec4 dip = vec4(vec3(t == ${id('dip-white')} ? 1.0 : 0.0), 1.0);
    o = p < 0.5 ? mix(A(u), dip, p * 2.0) : mix(dip, B(u), p * 2.0 - 1.0);
  } else if (t == ${id('wipe-left')}) o = u.x > 1.0 - e ? B(u) : A(u);
  else if (t == ${id('wipe-right')}) o = u.x < e ? B(u) : A(u);
  else if (t == ${id('wipe-up')}) o = u.y < e ? B(u) : A(u);
  else if (t == ${id('wipe-down')}) o = u.y > 1.0 - e ? B(u) : A(u);
  else if (t == ${id('slide-left')}) { vec2 b = u - vec2(1.0 - e, 0.0); o = b.x >= 0.0 ? B(b) : A(u); }
  else if (t == ${id('slide-right')}) { vec2 b = u + vec2(1.0 - e, 0.0); o = b.x <= 1.0 ? B(b) : A(u); }
  else if (t == ${id('push-up')}) o = u.y < e ? B(u + vec2(0.0, 1.0 - e)) : A(u - vec2(0.0, e));
  else if (t == ${id('zoom')}) o = mix(A((u - 0.5) / (1.0 + e * 0.8) + 0.5), B((u - 0.5) / (1.8 - e * 0.8) + 0.5), e);
  else if (t == ${id('circle')}) o = length((u - 0.5) * vec2(uAspect, 1.0)) < e * length(vec2(uAspect, 1.0)) * 0.5 ? B(u) : A(u);
  else if (t == ${id('blinds')}) o = fract(u.x * 10.0) < e ? B(u) : A(u);
  else if (t == ${id('pixelate')}) {
    float n = mix(400.0, 12.0, 1.0 - abs(p - 0.5) * 2.0);
    vec2 g = vec2(n, n / uAspect);
    vec2 q = (floor(u * g) + 0.5) / g;
    o = mix(A(q), B(q), step(0.5, p));
  } else if (t == ${id('glitch')}) {
    float amount = 1.0 - abs(p - 0.5) * 2.0;
    float row = floor(u.y * 24.0);
    vec2 q = u + vec2((rand(vec2(row, floor(p * 12.0))) - 0.5) * amount * 0.25, 0.0);
    vec2 split = vec2(amount * 0.015, 0.0);
    if (p < 0.5) o = vec4(A(q + split).r, A(q).g, A(q - split).b, A(q).a);
    else o = vec4(B(q + split).r, B(q).g, B(q - split).b, B(q).a);
  } else if (t == ${id('clock')}) {
    float angle = fract(atan(u.x - 0.5, u.y - 0.5) / 6.2831853);
    o = angle < p ? B(u) : A(u);
  } else if (t == ${id('blur')}) {
    float radius = (1.0 - abs(p - 0.5) * 2.0) * 0.04;
    vec4 sum = vec4(0);
    for (int i = 0; i < 32; i++) {
      float r = sqrt(float(i) / 32.0) * radius;
      float a = float(i) * 2.39996323;
      vec2 q = clamp(u + vec2(cos(a) / uAspect, sin(a)) * r, 0.0, 1.0);
      sum += mix(A(q), B(q), e);
    }
    o = sum / 32.0;
  } else o = mix(A(u), B(u), p);
}`;

export const COPY_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
void main() { o = texture(uTex, vUv); }`;
