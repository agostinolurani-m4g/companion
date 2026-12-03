/*
 * Shader di alberi / arbusti / massi + pass delle ombre proiettate.
 * Istanza: a_ipos (x, y, quota terreno), a_idim (altezza, raggio, rotazione, specie), a_iseed, a_ielev (quota reale).
 * La comparsa con lo zoom e' per istanza (gli alberi "crescono" in base al seme): niente dithering a schermo.
 */

const COMMON = `
float grow(float seed, float fade) {
  return clamp((fade - seed * 0.8) / 0.2, 0.0, 1.0);
}
// affondamento della base sotto il terreno (m): evita fessure su pendii; massi mezzi interrati
float sinkOf(float species, float h) {
  return species > 4.5 ? h * 0.3 : (species > 3.5 ? 0.3 : 2.5);
}
`;

export const VERT = `#version 300 es
precision highp float;
in vec3 a_pos;
in vec3 a_nrm;
in float a_part;
in vec3 a_ipos;
in vec4 a_idim;
in float a_iseed;
in float a_ielev;
uniform mat4 u_mvp;
uniform float u_k;
uniform float u_scale;
uniform float u_wScale;
uniform float u_fade;
out vec3 v_nrm;
out float v_part;
out float v_ao;
out float v_species;
out float v_seed;
out float v_z;
out vec3 v_lp;
out float v_elev;
out float v_wm;
${COMMON}
void main() {
  float g = grow(a_iseed, u_fade);
  if (g <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float c = cos(a_idim.z);
  float s = sin(a_idim.z);
  float ar = 1.0 + 0.32 * (a_iseed - 0.5);
  float h = a_idim.x * g;
  vec2 xy = vec2(a_pos.x * ar, a_pos.y / ar) * a_idim.y * u_scale * g;
  vec2 r = vec2(c * xy.x - s * xy.y, s * xy.x + c * xy.y);
  float up = a_pos.z * h;
  float zb = a_ipos.z - sinkOf(a_idim.w, a_idim.x);
  vec3 local = vec3(a_ipos.xy + r * u_k, (zb + up) * u_k);
  gl_Position = u_mvp * vec4(local, 1.0);
  v_nrm = vec3(c * a_nrm.x - s * a_nrm.y, s * a_nrm.x + c * a_nrm.y, a_nrm.z);
  v_part = floor(a_part);
  v_ao = fract(a_part) / 0.99;
  v_species = a_idim.w;
  v_seed = a_iseed;
  v_z = a_pos.z;
  v_lp = a_pos;
  v_elev = a_ielev + up;
  v_wm = gl_Position.w * u_wScale;
}`;

export const FRAG = `#version 300 es
precision mediump float;
in vec3 v_nrm;
in float v_part;
in float v_ao;
in float v_species;
in float v_seed;
in float v_z;
in vec3 v_lp;
in float v_elev;
in float v_wm;
uniform vec3 u_pal[7];
uniform vec3 u_sun;
uniform vec3 u_sunCol;
uniform vec3 u_skyAmb;
uniform vec3 u_gndAmb;
uniform vec3 u_fogCol;
uniform vec2 u_fogRange;
uniform float u_fogMax;
uniform float u_broadLeaf;
uniform float u_larchLeaf;
uniform float u_snow;
uniform float u_snowOn;
out vec4 fragColor;

// pattern stabile nello spazio dell'oggetto (non dello schermo): niente sfarfallio durante il pan
float hash3(vec3 p) {
  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}

void main() {
  int sp = int(v_species + 0.5);
  bool trunk = v_part > 0.5 && v_part < 1.5;
  bool rock = v_part > 1.5;
  if (!trunk && !rock) {
    float leaf = sp == 3 ? u_broadLeaf : (sp == 1 ? u_larchLeaf : 1.0);
    // chioma spoglia: ~62% di copertura (rametti fitti), a celle fisse sulla chioma
    if (leaf < 0.999) {
      float cover = mix(0.62, 1.0, leaf);
      if (hash3(floor(v_lp * 11.0 + v_seed * 53.0)) > cover) discard;
    }
  }
  vec3 base = trunk ? u_pal[6] : u_pal[min(sp, 5)];
  base *= 0.8 + 0.4 * v_seed;
  base += (v_seed - 0.5) * vec3(0.05, 0.025, -0.02);
  if (!trunk && !rock) {
    // grana fine della chioma
    base *= 0.92 + 0.16 * hash3(floor(v_lp * 14.0 + v_seed * 17.0));
  }

  vec3 n = normalize(v_nrm);
  // luce morbida (wrap): visto dall'alto le falde dei coni sono quasi verticali, senza wrap sarebbero nere
  float ndl = clamp((dot(n, u_sun) + 0.06) / 1.06, 0.0, 1.0);
  vec3 amb = mix(u_gndAmb, u_skyAmb, clamp(n.z * 0.5 + 0.62, 0.0, 1.0));
  float ao = rock ? mix(0.7, 1.0, smoothstep(-0.05, 0.5, v_z)) : mix(0.44, 1.0, v_ao * v_ao);
  if (trunk) ao = 0.75;
  vec3 col = base * (amb + u_sunCol * ndl) * ao;

  if (u_snowOn > 0.5 && !trunk) {
    float line = u_snow + (v_seed - 0.5) * 220.0;
    float above = smoothstep(line - 60.0, line + 70.0, v_elev);
    float facing = smoothstep(0.1, 0.6, n.z);
    float sf = above * facing * (rock ? 0.85 : 0.95);
    vec3 snowCol = vec3(0.93, 0.95, 1.0) * (amb * 0.7 + u_sunCol * ndl * 0.55 + 0.25);
    col = mix(col, snowCol, sf);
  }

  float fog = u_fogMax * smoothstep(u_fogRange.x, u_fogRange.y, v_wm);
  col = mix(col, u_fogCol, fog);
  fragColor = vec4(col, 1.0);
}`;

/* ───────────── ombre proiettate: un quad a terra per istanza, ellisse morbida verso SE ───────────── */

export const SHADOW_VERT = `#version 300 es
precision highp float;
in vec3 a_ipos;
in vec4 a_idim;
in float a_iseed;
uniform mat4 u_mvp;
uniform float u_k;
uniform float u_scale;
uniform float u_fade;
uniform vec2 u_sdir;   // direzione dell'ombra (x est, y sud), normalizzata
uniform float u_slen;  // 1 / tan(altezza del sole)
uniform float u_lift;  // sollevamento dal suolo (m)
uniform float u_broadLeaf;
uniform float u_larchLeaf;
out vec2 v_uv;
out float v_w;
${COMMON}
void main() {
  float g = grow(a_iseed, u_fade);
  vec2 q = vec2(0.0);
  int id = gl_VertexID;
  // due triangoli: (-1,-1) (1,-1) (1,1)  (-1,-1) (1,1) (-1,1)
  if (id == 0 || id == 3) q = vec2(-1.0, -1.0);
  else if (id == 1) q = vec2(1.0, -1.0);
  else if (id == 2 || id == 4) q = vec2(1.0, 1.0);
  else q = vec2(-1.0, 1.0);
  v_uv = q;
  if (g <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float h = a_idim.x * g;
  float rad = a_idim.y * u_scale * g;
  float L = h * u_slen * 0.85;
  float sp = a_idim.w;
  // ombra da chioma: dalla base fino alla punta; i massi proiettano un'ombra corta
  float along = 0.42 * L + rad * (sp > 4.5 ? 1.0 : 1.15);
  float across = rad * 1.08;
  float centre = 0.46 * L;
  vec2 d = u_sdir;
  vec2 p = vec2(-d.y, d.x);
  vec2 off = d * (centre + q.x * along) + p * (q.y * across);
  vec3 local = vec3(a_ipos.xy + off * u_k, (a_ipos.z + u_lift) * u_k);
  gl_Position = u_mvp * vec4(local, 1.0);
  float w = 1.0;
  if (sp > 2.5 && sp < 3.5) w = mix(0.5, 1.0, u_broadLeaf);
  else if (sp > 0.5 && sp < 1.5) w = mix(0.62, 1.0, u_larchLeaf);
  // alberelli al limite del bosco e arbusti: ombra piu' tenue (altrimenti rimangono macchie senza albero visibile)
  float hs = sp > 4.5 ? smoothstep(0.3, 1.0, h) : (sp > 3.5 ? 0.6 : smoothstep(2.0, 9.0, h));
  v_w = w * hs;
}`;

export const SHADOW_FRAG = `#version 300 es
precision mediump float;
in vec2 v_uv;
in float v_w;
uniform vec3 u_shCol;
uniform float u_shAlpha;
out vec4 fragColor;
void main() {
  float d = length(v_uv);
  if (d >= 1.0) discard;
  // nucleo scuro (zona sotto la chioma) e penombra morbida
  float a = smoothstep(1.0, 0.3, d) * (0.62 + 0.38 * smoothstep(0.65, 0.0, d)) * u_shAlpha * v_w;
  fragColor = vec4(u_shCol * a, a);
}`;
