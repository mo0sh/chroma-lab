import {
  BaseToneParams,
  BlendMode,
  BlurMode,
  ChannelSource,
  DitherType,
  EffectLayer,
  HalationMode,
  NoiseMode,
  PixelMode,
} from '../types';

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
out vec2 v_uv;
void main() {
  vec2 p = POS[gl_VertexID];
  v_uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const BASE_FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_hueShift;
uniform float u_warmth;

in vec2 v_uv;
out vec4 outColor;

vec3 hueRotate(vec3 col, float angleDeg) {
  float angle = radians(angleDeg);
  const vec3 k = vec3(0.57735, 0.57735, 0.57735);
  float cosA = cos(angle);
  return col * cosA + cross(k, col) * sin(angle) + k * dot(k, col) * (1.0 - cosA);
}

vec3 applyVibrance(vec3 c, float vib) {
  float mx = max(c.r, max(c.g, c.b));
  float avg = (c.r + c.g + c.b) / 3.0;
  float sat = mx - avg;
  float amt = vib * (1.0 - clamp(sat * 2.2, 0.0, 1.0));
  return clamp(mix(vec3(avg), c, 1.0 + amt), 0.0, 1.0);
}

void main() {
  vec4 tex = texture(u_tex, v_uv);
  vec3 c = tex.rgb;

  c *= pow(2.0, u_exposure);
  c.r = clamp(c.r + u_warmth * 0.14, 0.0, 1.0);
  c.b = clamp(c.b - u_warmth * 0.14, 0.0, 1.0);
  c = clamp((c - 0.5) * u_contrast + 0.5, 0.0, 1.0);

  if (abs(u_hueShift) > 0.01) {
    c = clamp(hueRotate(c, u_hueShift), 0.0, 1.0);
  }
  if (abs(u_vibrance) > 0.001) {
    c = applyVibrance(c, u_vibrance);
  }

  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = clamp(mix(vec3(lum), c, u_saturation), 0.0, 1.0);

  outColor = vec4(c, 1.0);
}
`;

const LAYER_FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_accumTex;
uniform sampler2D u_sourceTex;
uniform sampler2D u_maskTex;
uniform vec2 u_resolution;
uniform vec2 u_sourceResolution;

uniform float u_opacity;
uniform int u_blendMode;
uniform int u_maskEnabled;
uniform int u_invertMask;
uniform float u_maskFeather;

uniform vec2 u_offset;
uniform vec2 u_pivot;
uniform float u_scale;
uniform float u_rotation;
uniform int u_hasOwnSource;
uniform int u_isSolid;
uniform vec3 u_solidColor;

uniform int u_pixelMode;
uniform float u_pixelSize;
uniform int u_ditherType;
uniform float u_ditherStrength;
uniform float u_halation;
uniform int u_halationMode;
uniform vec3 u_halationColor;
uniform int u_blurMode;
uniform float u_blurAmount;
uniform float u_blurFocus;

uniform int u_noiseMode;
uniform float u_noiseAmount;
uniform float u_noiseScale;

uniform vec3 u_invertRGB;
uniform ivec3 u_channelMap;
uniform float u_rgbShift;
uniform float u_rgbShiftAngle;
uniform float u_solarize;
uniform float u_solarizeThreshold;

uniform float u_gradientMapAmount;
uniform vec3 u_colorShadow;
uniform vec3 u_colorMid;
uniform vec3 u_colorHighlight;

uniform float u_exposure;
uniform float u_contrast;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_hueShift;
uniform float u_posterize;
uniform float u_grain;

in vec2 v_uv;
out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmNoise(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p *= 2.02;
    amp *= 0.5;
  }
  return v;
}

float bayer4(vec2 pos) {
  int x = int(mod(floor(pos.x), 4.0));
  int y = int(mod(floor(pos.y), 4.0));
  int idx = y * 4 + x;
  const float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

vec2 hexQuantize(vec2 px, float size) {
  float s = max(size, 2.0);
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 p = px / s;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = p - gv;
  return id * s;
}

float sampleFeatheredMask(vec2 uv) {
  if (u_maskEnabled == 0) return 1.0;
  float m = texture(u_maskTex, uv).r;
  if (u_maskFeather > 0.5) {
    vec2 stepPx = (u_maskFeather / u_resolution);
    float sum = m * 0.24;
    const vec2 dirs[8] = vec2[8](
      vec2( 1.0,  0.0), vec2(-1.0,  0.0),
      vec2( 0.0,  1.0), vec2( 0.0, -1.0),
      vec2( 0.707,  0.707), vec2(-0.707,  0.707),
      vec2( 0.707, -0.707), vec2(-0.707, -0.707)
    );
    for (int i = 0; i < 8; i++) {
      sum += texture(u_maskTex, clamp(uv + dirs[i] * stepPx * 0.55, 0.0, 1.0)).r * 0.055;
      sum += texture(u_maskTex, clamp(uv + dirs[i] * stepPx * 1.15, 0.0, 1.0)).r * 0.04;
    }
    m = clamp(sum, 0.0, 1.0);
  }
  return u_invertMask == 1 ? (1.0 - m) : m;
}

float pickChannel(vec3 c, int src) {
  if (src == 0) return c.r;
  if (src == 1) return c.g;
  if (src == 2) return c.b;
  if (src == 3) return 1.0 - c.r;
  if (src == 4) return 1.0 - c.g;
  if (src == 5) return 1.0 - c.b;
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 hueRotate(vec3 col, float angleDeg) {
  float angle = radians(angleDeg);
  const vec3 k = vec3(0.57735, 0.57735, 0.57735);
  float cosA = cos(angle);
  return col * cosA + cross(k, col) * sin(angle) + k * dot(k, col) * (1.0 - cosA);
}

vec3 applyVibrance(vec3 c, float vib) {
  float mx = max(c.r, max(c.g, c.b));
  float avg = (c.r + c.g + c.b) / 3.0;
  float sat = mx - avg;
  float amt = vib * (1.0 - clamp(sat * 2.2, 0.0, 1.0));
  return clamp(mix(vec3(avg), c, 1.0 + amt), 0.0, 1.0);
}

vec3 applyBlend(vec3 base, vec3 top, int mode) {
  if (mode == 1) return abs(base - top);
  if (mode == 2) return base + top - 2.0 * base * top;
  if (mode == 3) return 1.0 - (1.0 - base) * (1.0 - top);
  if (mode == 4) return base * top;
  if (mode == 5) {
    return mix(2.0 * base * top, 1.0 - 2.0 * (1.0 - base) * (1.0 - top), step(0.5, top));
  }
  if (mode == 6) return clamp(base / max(1.0 - top, vec3(0.001)), 0.0, 1.0);
  if (mode == 7) return clamp(base + top - 1.0, 0.0, 1.0);
  return top;
}

// Pivot-aware transform: supports arbitrary movable pivot (u_pivot in screen 0..1 coords)
vec2 transformToSourceUv(vec2 uv) {
  vec2 px = uv * u_resolution;
  vec2 pivotPx = vec2(u_pivot.x, 1.0 - u_pivot.y) * u_resolution;
  vec2 offsetPx = vec2(u_offset.x, -u_offset.y) * u_resolution;
  vec2 worldPivot = pivotPx + offsetPx;

  vec2 rel = px - worldPivot;

  // Inverse rotation (positive rotation in screen coords is clockwise -> negative angle in GL Y-up)
  float rad = radians(u_rotation);
  float cs = cos(rad);
  float sn = sin(rad);
  vec2 rotRel = vec2(rel.x * cs - rel.y * sn, rel.x * sn + rel.y * cs);

  vec2 scaledRel = rotRel / max(u_scale, 0.05);
  vec2 localCanvasPx = scaledRel + pivotPx;
  vec2 centeredPx = localCanvasPx - u_resolution * 0.5;

  if (u_hasOwnSource == 1) {
    float fitScale = min(u_resolution.x / max(u_sourceResolution.x, 1.0),
                         u_resolution.y / max(u_sourceResolution.y, 1.0));
    vec2 srcPx = centeredPx / max(fitScale, 0.0001);
    return srcPx / max(u_sourceResolution, vec2(1.0)) + 0.5;
  } else {
    return localCanvasPx / u_resolution;
  }
}

vec4 sampleSourceSafe(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec4(0.0);
  }
  return texture(u_sourceTex, uv);
}

vec4 sampleLayerSource(vec2 canvasUv) {
  vec2 srcUv = transformToSourceUv(canvasUv);
  if (srcUv.x < 0.0 || srcUv.x > 1.0 || srcUv.y < 0.0 || srcUv.y > 1.0) {
    return vec4(0.0);
  }
  if (u_isSolid == 1) {
    return vec4(u_solidColor, 1.0);
  }
  return texture(u_sourceTex, srcUv);
}

// Sample transformed source with optional Blur / Blur Gradient (Uniform, Linear Tilt-Shift, Radial)
vec4 sampleWithBlur(vec2 canvasUv) {
  vec4 baseSample = sampleLayerSource(canvasUv);
  if (u_blurMode == 0 || u_blurAmount <= 0.005) {
    return baseSample;
  }

  float blurFactor = 1.0;
  if (u_blurMode == 2) {
    float screenY = 1.0 - canvasUv.y;
    blurFactor = smoothstep(0.06, 0.52, abs(screenY - u_blurFocus));
  } else if (u_blurMode == 3) {
    vec2 d = (canvasUv - vec2(0.5, 1.0 - u_blurFocus));
    d.x *= u_resolution.x / max(u_resolution.y, 1.0);
    blurFactor = smoothstep(0.12, 0.65, length(d));
  }

  float radiusPx = u_blurAmount * 22.0 * blurFactor;
  if (radiusPx < 0.4) {
    return baseSample;
  }

  vec2 stepUv = vec2(radiusPx) / u_resolution;
  vec4 acc = baseSample * 0.20;
  const vec2 dirs[8] = vec2[8](
    vec2( 1.0,  0.0), vec2(-1.0,  0.0),
    vec2( 0.0,  1.0), vec2( 0.0, -1.0),
    vec2( 0.707,  0.707), vec2(-0.707,  0.707),
    vec2( 0.707, -0.707), vec2(-0.707, -0.707)
  );
  for (int i = 0; i < 8; i++) {
    acc += sampleLayerSource(canvasUv + dirs[i] * stepUv * 0.5) * 0.06;
    acc += sampleLayerSource(canvasUv + dirs[i] * stepUv * 1.0) * 0.04;
  }
  return acc;
}

void main() {
  vec4 accum = texture(u_accumTex, v_uv);
  float maskVal = sampleFeatheredMask(v_uv);
  float baseMixAmt = clamp(maskVal * u_opacity, 0.0, 1.0);

  if (baseMixAmt <= 0.0005 && u_halation <= 0.005) {
    outColor = accum;
    return;
  }

  vec2 px = v_uv * u_resolution;
  vec3 finalRgb = accum.rgb;

  if (baseMixAmt > 0.0005) {
    vec2 canvasSampleUv = v_uv;
    float scanShade = 1.0;

    if (u_pixelMode == 1 || (u_pixelMode == 4 && u_ditherType == 0)) {
      float s = max(u_pixelSize, 1.0);
      vec2 q = (floor(px / s) + 0.5) * s;
      canvasSampleUv = clamp(q / u_resolution, 0.0, 1.0);
    } else if (u_pixelMode == 2) {
      vec2 q = hexQuantize(px, u_pixelSize);
      canvasSampleUv = clamp(q / u_resolution, 0.0, 1.0);
    } else if (u_pixelMode == 3) {
      float s = max(u_pixelSize, 2.0);
      float qy = (floor(px.y / s) + 0.5) * s;
      float qx = (floor(px.x / max(s * 0.5, 1.0)) + 0.5) * max(s * 0.5, 1.0);
      canvasSampleUv = clamp(vec2(qx, qy) / u_resolution, 0.0, 1.0);
      float phase = fract(px.y / s);
      scanShade = 0.78 + 0.22 * smoothstep(0.0, 0.25, phase) * smoothstep(1.0, 0.75, phase);
    }

    float rad = radians(u_rgbShiftAngle);
    vec2 shift = vec2(cos(rad), sin(rad)) * (u_rgbShift / u_resolution);

    vec4 sG = sampleWithBlur(canvasSampleUv);
    vec4 sR = u_rgbShift > 0.2 ? sampleWithBlur(canvasSampleUv + shift) : sG;
    vec4 sB = u_rgbShift > 0.2 ? sampleWithBlur(canvasSampleUv - shift) : sG;

    float srcAlpha = max(sG.a, max(sR.a, sB.a) * (u_rgbShift > 0.5 ? 0.85 : 0.0));
    float mixAmt = clamp(baseMixAmt * srcAlpha, 0.0, 1.0);

    if (mixAmt > 0.0005) {
      vec3 c = vec3(sR.r, sG.g, sB.b);

      c = vec3(
        pickChannel(c, u_channelMap.x),
        pickChannel(c, u_channelMap.y),
        pickChannel(c, u_channelMap.z)
      );

      c = mix(c, 1.0 - c, u_invertRGB);

      c *= pow(2.0, u_exposure);
      c = (c - 0.5) * u_contrast + 0.5;
      c = clamp(c, 0.0, 1.0);

      if (abs(u_hueShift) > 0.01) {
        c = clamp(hueRotate(c, u_hueShift), 0.0, 1.0);
      }
      if (abs(u_vibrance) > 0.001) {
        c = applyVibrance(c, u_vibrance);
      }
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = clamp(mix(vec3(lum), c, u_saturation), 0.0, 1.0);

      if (u_solarize > 0.001) {
        vec3 sol = 1.0 - abs(c - vec3(u_solarizeThreshold)) * 2.0;
        vec3 solInv = abs(c - vec3(u_solarizeThreshold)) * 2.0;
        vec3 solarColor = mix(solInv, 1.0 - sol, 0.35);
        c = clamp(mix(c, solarColor, u_solarize), 0.0, 1.0);
      }

      if (u_posterize >= 2.0) {
        c = floor(c * u_posterize + 0.5) / u_posterize;
      }

      // Multi-type Dithering (Bayer 4x4, Halftone Dots, Engraved Lines, Stochastic Noise)
      if (u_pixelMode == 4) {
        float s = max(u_pixelSize, 2.0);
        vec3 dithered = c;
        if (u_ditherType == 0) {
          float b = bayer4(floor(px / s));
          dithered = step(vec3(b), c);
        } else if (u_ditherType == 1) {
          vec2 cell = fract(px / s) - 0.5;
          float dist = length(cell) * 1.4142;
          dithered = vec3(
            step(dist, sqrt(c.r)),
            step(dist, sqrt(c.g)),
            step(dist, sqrt(c.b))
          );
        } else if (u_ditherType == 2) {
          float diag = abs(fract((px.x + px.y) / (s * 1.4)) - 0.5) * 2.0;
          dithered = step(vec3(diag), c);
        } else {
          float rn = hash12(floor(px / max(s * 0.5, 1.0)));
          dithered = step(vec3(rn), c);
        }
        c = mix(c, dithered, u_ditherStrength);
      }

      if (u_gradientMapAmount > 0.001) {
        float t = clamp(dot(c, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
        vec3 mapped = t < 0.5
          ? mix(u_colorShadow, u_colorMid, t * 2.0)
          : mix(u_colorMid, u_colorHighlight, (t - 0.5) * 2.0);
        c = mix(c, mapped, u_gradientMapAmount);
      }

      c *= scanShade;
      if (u_grain > 0.001) {
        float g = (hash12(px) - 0.5) * u_grain * 1.4;
        c = clamp(c + vec3(g), 0.0, 1.0);
      }

      if (u_noiseMode > 0 && u_noiseAmount > 0.001) {
        float sc = max(u_noiseScale, 1.0);
        vec2 nCoord = floor(px / sc);
        if (u_noiseMode == 1) {
          float n = (hash12(nCoord + vec2(13.7, 29.3)) - 0.5) * 2.0;
          c = clamp(c + vec3(n * u_noiseAmount * 0.65), 0.0, 1.0);
        } else if (u_noiseMode == 2) {
          vec3 cn = vec3(
            hash12(nCoord + vec2(1.1, 7.3)),
            hash12(nCoord + vec2(37.2, 19.8)),
            hash12(nCoord + vec2(73.9, 53.1))
          ) - 0.5;
          c = clamp(c + cn * u_noiseAmount * 1.35, 0.0, 1.0);
        } else if (u_noiseMode == 3) {
          float f = fbmNoise(px / (sc * 10.0));
          vec3 cloud = mix(c * 0.55, c * 1.55 + vec3(0.08), f);
          c = clamp(mix(c, cloud, u_noiseAmount), 0.0, 1.0);
        } else if (u_noiseMode == 4) {
          float s = step(0.5, hash12(nCoord + vec2(91.4, 17.2)));
          c = mix(c, vec3(s), u_noiseAmount * 0.85);
        }
      }

      vec3 blended = applyBlend(accum.rgb, c, u_blendMode);
      finalRgb = mix(accum.rgb, blended, mixAmt);
    }
  }

  // Mask-Aware 35mm Film Halation Glow (Object + Spill, Mask Edge Halo, or Whole Image Highlights)
  if (u_halation > 0.005) {
    const vec2 hDirs[8] = vec2[8](
      vec2( 1.0,  0.0), vec2(-1.0,  0.0),
      vec2( 0.0,  1.0), vec2( 0.0, -1.0),
      vec2( 0.707,  0.707), vec2(-0.707,  0.707),
      vec2( 0.707, -0.707), vec2(-0.707, -0.707)
    );
    const float hRings[3] = float[3](0.42, 0.95, 1.55);
    const float hWeights[3] = float[3](0.068, 0.044, 0.024);
    vec2 hRad = vec2(12.0 + u_halation * 34.0) / u_resolution;

    if (u_halationMode == 0) {
      vec3 glow = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        for (int r = 0; r < 3; r++) {
          vec2 tUv = clamp(v_uv + hDirs[i] * hRad * hRings[r], 0.0, 1.0);
          float tm = sampleFeatheredMask(tUv);
          if (tm > 0.001) {
            vec4 ts = sampleLayerSource(tUv);
            float luma = dot(ts.rgb, vec3(0.299, 0.587, 0.114));
            float emit = smoothstep(0.22, 0.92, luma) * 0.85 + 0.15;
            glow += mix(ts.rgb, vec3(1.0), 0.45) * emit * tm * ts.a * hWeights[r];
          }
        }
      }
      vec3 bloom = clamp(glow * u_halationColor * u_halation * 2.1 * u_opacity, 0.0, 0.95);
      finalRgb = 1.0 - (1.0 - finalRgb) * (1.0 - bloom);
    } else if (u_halationMode == 1) {
      float maskBlur = 0.0;
      for (int i = 0; i < 8; i++) {
        for (int r = 0; r < 3; r++) {
          vec2 tUv = clamp(v_uv + hDirs[i] * hRad * hRings[r], 0.0, 1.0);
          float tm = sampleFeatheredMask(tUv);
          float sa = (u_hasOwnSource == 1 || u_isSolid == 1) ? sampleLayerSource(tUv).a : 1.0;
          maskBlur += tm * sa * hWeights[r];
        }
      }
      float centerM = maskVal * ((u_hasOwnSource == 1 || u_isSolid == 1) ? sampleLayerSource(v_uv).a : 1.0);
      float halo = clamp(maskBlur * 1.25 - centerM * 0.42, 0.0, 1.0) + maskBlur * 0.35;
      vec3 bloom = clamp(u_halationColor * halo * u_halation * 1.45 * u_opacity, 0.0, 0.95);
      finalRgb = 1.0 - (1.0 - finalRgb) * (1.0 - bloom);
    } else {
      vec3 glow = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        for (int r = 0; r < 3; r++) {
          vec2 tUv = clamp(v_uv + hDirs[i] * hRad * hRings[r], 0.0, 1.0);
          vec3 sp = texture(u_accumTex, tUv).rgb;
          float l = smoothstep(0.45, 0.96, dot(sp, vec3(0.299, 0.587, 0.114)));
          glow += sp * l * hWeights[r];
        }
      }
      vec3 bloom = clamp(glow * u_halationColor * u_halation * 2.2 * u_opacity, 0.0, 0.95);
      finalRgb = 1.0 - (1.0 - finalRgb) * (1.0 - bloom);
    }
  }

  outColor = vec4(clamp(finalRgb, 0.0, 1.0), 1.0);
}
`;

const DISPLAY_FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_resultTex;
uniform sampler2D u_baseTex;
uniform sampler2D u_activeMaskTex;
uniform vec2 u_resolution;
uniform float u_zoom;
uniform float u_time;
uniform float u_splitX;
uniform int u_compareEnabled;
uniform int u_showMaskOverlay;
uniform int u_showMaskOutline;
uniform int u_activeMaskInvert;

in vec2 v_uv;
out vec4 outColor;

void main() {
  vec4 col = texture(u_resultTex, v_uv);

  if (u_compareEnabled == 1) {
    if (v_uv.x < u_splitX) {
      col = texture(u_baseTex, v_uv);
    }
    float dist = abs(v_uv.x - u_splitX) * u_resolution.x;
    if (dist < 1.5) {
      col = vec4(1.0, 1.0, 1.0, 1.0);
    }
  }

  if (u_showMaskOverlay == 1 || u_showMaskOutline == 1) {
    float m = texture(u_activeMaskTex, v_uv).r;
    if (u_activeMaskInvert == 1) m = 1.0 - m;

    if (u_showMaskOverlay == 1) {
      vec3 tint = vec3(1.0, 0.12, 0.45);
      col.rgb = mix(col.rgb, tint, m * 0.34);
    }

    if (u_showMaskOutline == 1) {
      float stepImgPx = clamp(1.35 / max(u_zoom, 0.2), 1.0, 6.0);
      vec2 px = vec2(stepImgPx) / u_resolution;
      vec2 haloPx = vec2(stepImgPx * 2.1) / u_resolution;

      float c0 = step(0.5, m);
      float cR = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv + vec2(px.x, 0.0), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv + vec2(px.x, 0.0), 0.0, 1.0)).r);
      float cL = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv - vec2(px.x, 0.0), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv - vec2(px.x, 0.0), 0.0, 1.0)).r);
      float cU = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv + vec2(0.0, px.y), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv + vec2(0.0, px.y), 0.0, 1.0)).r);
      float cD = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv - vec2(0.0, px.y), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv - vec2(0.0, px.y), 0.0, 1.0)).r);

      float isEdge = clamp(abs(c0 - cR) + abs(c0 - cL) + abs(c0 - cU) + abs(c0 - cD), 0.0, 1.0);

      float hR = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv + vec2(haloPx.x, 0.0), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv + vec2(haloPx.x, 0.0), 0.0, 1.0)).r);
      float hL = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv - vec2(haloPx.x, 0.0), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv - vec2(haloPx.x, 0.0), 0.0, 1.0)).r);
      float hU = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv + vec2(0.0, haloPx.y), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv + vec2(0.0, haloPx.y), 0.0, 1.0)).r);
      float hD = step(0.5, u_activeMaskInvert == 1 ? 1.0 - texture(u_activeMaskTex, clamp(v_uv - vec2(0.0, haloPx.y), 0.0, 1.0)).r : texture(u_activeMaskTex, clamp(v_uv - vec2(0.0, haloPx.y), 0.0, 1.0)).r);
      float isHalo = clamp(abs(c0 - hR) + abs(c0 - hL) + abs(c0 - hU) + abs(c0 - hD), 0.0, 1.0);

      if (isHalo > 0.5 && isEdge < 0.5) {
        col.rgb = mix(col.rgb, vec3(0.04, 0.05, 0.09), 0.42);
      }

      if (isEdge > 0.5) {
        vec2 screenPx = v_uv * u_resolution * max(u_zoom, 0.2);
        float pattern = mod(screenPx.x + screenPx.y - u_time * 24.0, 12.0);
        float dash = step(6.0, pattern);
        vec3 antCol = mix(vec3(0.06, 0.08, 0.13), vec3(0.96, 1.0, 0.99), dash);
        col.rgb = mix(col.rgb, antCol, 0.95);
      }
    }
  }

  outColor = col;
}
`;

const BLEND_MODE_MAP: Record<BlendMode, number> = {
  normal: 0,
  difference: 1,
  exclusion: 2,
  screen: 3,
  multiply: 4,
  hardLight: 5,
  colorDodge: 6,
  linearBurn: 7,
};

const PIXEL_MODE_MAP: Record<PixelMode, number> = {
  none: 0,
  square: 1,
  hex: 2,
  scanline: 3,
  dither: 4,
};

const DITHER_TYPE_MAP: Record<DitherType, number> = {
  bayer: 0,
  halftone: 1,
  lines: 2,
  noise: 3,
};

const BLUR_MODE_MAP: Record<BlurMode, number> = {
  none: 0,
  uniform: 1,
  linear: 2,
  radial: 3,
};

const NOISE_MODE_MAP: Record<NoiseMode, number> = {
  none: 0,
  film: 1,
  chroma: 2,
  perlin: 3,
  static: 4,
};

const HALATION_MODE_MAP: Record<HalationMode, number> = {
  object: 0,
  mask: 1,
  image: 2,
};

const CHANNEL_MAP: Record<ChannelSource, number> = {
  R: 0,
  G: 1,
  B: 2,
  invR: 3,
  invG: 4,
  invB: 5,
  luma: 6,
};

function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0');
  const n = parseInt(full, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create shader');
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${info}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

export interface CompositeOptions {
  baseImageId: string;
  baseTone: BaseToneParams;
  layers: EffectLayer[];
}

export interface PresentOptions {
  baseImageId: string; // compare view shows the base texture
  activeLayer: EffectLayer | undefined;
  showMaskOverlay: boolean;
  showMaskOutline: boolean;
  compareEnabled: boolean;
  splitX: number;
  zoom: number;
  time: number; // seconds, drives marching ants
  forExport: boolean; // suppresses compare/overlay/outline
}

export class ChromaWebGLEngine {
  private gl: WebGL2RenderingContext;
  private baseProg: WebGLProgram;
  private layerProg: WebGLProgram;
  private displayProg: WebGLProgram;
  private vao: WebGLVertexArrayObject;

  private fbos: [WebGLFramebuffer, WebGLFramebuffer];
  private fboTexs: [WebGLTexture, WebGLTexture];
  private width = 1;
  private height = 1;

  private imageTextures = new Map<string, { tex: WebGLTexture; width: number; height: number }>();
  private maskTextures = new Map<string, WebGLTexture>();
  private fallbackWhiteTex: WebGLTexture;

  private uniformCache = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  /**
   * Called after every uploadImage / uploadMask, so the owner can track which canvases changed
   * (the save pipeline bumps its encode-cache keys here).
   */
  public onUpload: ((kind: 'image' | 'mask', id: string) => void) | null = null;
  /** Which of `fbos` holds the latest composite. */
  private resultIdx: 0 | 1 = 0;
  private composited = false;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      preserveDrawingBuffer: false,
      antialias: false,
      premultipliedAlpha: false,
    });
    if (!gl) {
      throw new Error('WebGL2 is required for ChromaLab');
    }
    this.gl = gl;
    this.baseProg = createProgram(gl, VERT_SRC, BASE_FRAG_SRC);
    this.layerProg = createProgram(gl, VERT_SRC, LAYER_FRAG_SRC);
    this.displayProg = createProgram(gl, VERT_SRC, DISPLAY_FRAG_SRC);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Failed to create VAO');
    this.vao = vao;

    const fbo0 = gl.createFramebuffer()!;
    const fbo1 = gl.createFramebuffer()!;
    const tex0 = this.createEmptyTexture(1, 1);
    const tex1 = this.createEmptyTexture(1, 1);
    this.fbos = [fbo0, fbo1];
    this.fboTexs = [tex0, tex1];

    this.fallbackWhiteTex = this.createSolidTexture(255, 255, 255, 255);
    this.resize(canvas.width || 1280, canvas.height || 860);
  }

  private createEmptyTexture(w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return tex;
  }

  private createSolidTexture(r: number, g: number, b: number, a: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([r, g, b, a])
    );
    return tex;
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (this.width === w && this.height === h) return;
    this.width = w;
    this.height = h;
    // Reallocating the FBO textures discards the stored composite.
    this.composited = false;
    const gl = this.gl;
    gl.canvas.width = w;
    gl.canvas.height = h;

    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, this.fboTexs[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[i]);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        this.fboTexs[i],
        0
      );
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  public uploadImage(id: string, source: HTMLImageElement | HTMLCanvasElement): void {
    const gl = this.gl;
    const w = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
    const h = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
    let entry = this.imageTextures.get(id);
    if (!entry) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      entry = { tex, width: w, height: h };
      this.imageTextures.set(id, entry);
    } else {
      entry.width = w;
      entry.height = h;
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.onUpload?.('image', id);
  }

  /** True if an image texture (base image, asset or paint layer) is uploaded under `id`. */
  public hasImage(id: string): boolean {
    return this.imageTextures.has(id);
  }

  public deleteImage(id: string): void {
    const entry = this.imageTextures.get(id);
    if (entry) {
      this.gl.deleteTexture(entry.tex);
      this.imageTextures.delete(id);
    }
  }

  public uploadMask(layerId: string, maskCanvas: HTMLCanvasElement): void {
    const gl = this.gl;
    let tex = this.maskTextures.get(layerId);
    if (!tex) {
      tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this.maskTextures.set(layerId, tex);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, tex);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
    this.onUpload?.('mask', layerId);
  }

  public deleteMask(layerId: string): void {
    const tex = this.maskTextures.get(layerId);
    if (tex) {
      this.gl.deleteTexture(tex);
      this.maskTextures.delete(layerId);
    }
  }

  /** Cached uniform lookup; locations are stable for a linked program. */
  private uloc(prog: WebGLProgram, name: string): WebGLUniformLocation | null {
    let byName = this.uniformCache.get(prog);
    if (!byName) {
      byName = new Map();
      this.uniformCache.set(prog, byName);
    }
    let loc = byName.get(name);
    if (loc === undefined) {
      loc = this.gl.getUniformLocation(prog, name);
      byName.set(name, loc);
    }
    return loc;
  }

  public hasComposite(): boolean {
    return this.composited;
  }

  /** Base pass + layer passes into an FBO; remembers which FBO holds the result. */
  public composite(o: CompositeOptions): void {
    const gl = this.gl;
    const baseEntry = this.imageTextures.get(o.baseImageId);
    if (!baseEntry) return;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.width, this.height);

    // Pass 0: Base Image with Base Tone & Vibrance
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[0]);
    gl.useProgram(this.baseProg);
    const bloc = (name: string) => this.uloc(this.baseProg, name);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, baseEntry.tex);
    gl.uniform1i(bloc('u_tex'), 0);
    gl.uniform1f(bloc('u_exposure'), o.baseTone.exposure);
    gl.uniform1f(bloc('u_contrast'), o.baseTone.contrast);
    gl.uniform1f(bloc('u_vibrance'), o.baseTone.vibrance);
    gl.uniform1f(bloc('u_saturation'), o.baseTone.saturation);
    gl.uniform1f(bloc('u_hueShift'), o.baseTone.hueShift);
    gl.uniform1f(bloc('u_warmth'), o.baseTone.warmth);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    let readIdx = 0;
    let writeIdx = 1;

    // Pass 1..N: Apply each visible layer bottom-to-top
    gl.useProgram(this.layerProg);
    const loc = (name: string) => this.uloc(this.layerProg, name);

    gl.uniform2f(loc('u_resolution'), this.width, this.height);
    gl.uniform1i(loc('u_accumTex'), 0);
    gl.uniform1i(loc('u_sourceTex'), 1);
    gl.uniform1i(loc('u_maskTex'), 2);

    for (const layer of o.layers) {
      if (!layer.visible || layer.opacity <= 0.001) continue;

      const ownEntry = layer.sourceImageId ? this.imageTextures.get(layer.sourceImageId) : undefined;
      if (layer.sourceImageId && !ownEntry) continue;
      const useOwn = Boolean(ownEntry);
      const sourceTex = ownEntry ? ownEntry.tex : this.fboTexs[readIdx];
      const sourceW = ownEntry ? ownEntry.width : this.width;
      const sourceH = ownEntry ? ownEntry.height : this.height;
      const maskTex = this.maskTextures.get(layer.id) || this.fallbackWhiteTex;
      const fx = layer.effects;
      const tr = layer.transform;

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[writeIdx]);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboTexs[readIdx]);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, maskTex);

      gl.uniform2f(loc('u_sourceResolution'), sourceW, sourceH);
      gl.uniform1i(loc('u_hasOwnSource'), useOwn ? 1 : 0);
      gl.uniform1i(loc('u_isSolid'), layer.kind === 'solid' ? 1 : 0);
      const solidRgb = hexToRgbNorm(layer.solidColor ?? '#ff006e');
      gl.uniform3f(loc('u_solidColor'), solidRgb[0], solidRgb[1], solidRgb[2]);
      gl.uniform2f(loc('u_offset'), tr.offsetX, tr.offsetY);
      gl.uniform2f(loc('u_pivot'), tr.pivotX ?? 0.5, tr.pivotY ?? 0.5);
      gl.uniform1f(loc('u_scale'), tr.scale);
      gl.uniform1f(loc('u_rotation'), tr.rotation);

      gl.uniform1f(loc('u_opacity'), layer.opacity);
      gl.uniform1i(loc('u_blendMode'), BLEND_MODE_MAP[layer.blendMode]);
      gl.uniform1i(loc('u_maskEnabled'), layer.maskEnabled ? 1 : 0);
      gl.uniform1i(loc('u_invertMask'), layer.invertMask ? 1 : 0);
      gl.uniform1f(loc('u_maskFeather'), layer.maskFeather);

      gl.uniform1i(loc('u_pixelMode'), PIXEL_MODE_MAP[fx.pixelMode]);
      gl.uniform1f(loc('u_pixelSize'), fx.pixelSize);
      gl.uniform1i(loc('u_ditherType'), DITHER_TYPE_MAP[fx.ditherType ?? 'bayer']);
      gl.uniform1f(loc('u_ditherStrength'), fx.ditherStrength);
      gl.uniform1f(loc('u_halation'), fx.halation ?? 0);
      gl.uniform1i(loc('u_halationMode'), HALATION_MODE_MAP[fx.halationMode ?? 'object']);
      const halRgb = hexToRgbNorm(fx.halationColor ?? '#ff3d1a');
      gl.uniform3f(loc('u_halationColor'), halRgb[0], halRgb[1], halRgb[2]);
      gl.uniform1i(loc('u_blurMode'), BLUR_MODE_MAP[fx.blurMode ?? 'none']);
      gl.uniform1f(loc('u_blurAmount'), fx.blurAmount ?? 0);
      gl.uniform1f(loc('u_blurFocus'), fx.blurFocus ?? 0.5);

      gl.uniform1i(loc('u_noiseMode'), NOISE_MODE_MAP[fx.noiseMode ?? 'none']);
      gl.uniform1f(loc('u_noiseAmount'), fx.noiseAmount ?? 0);
      gl.uniform1f(loc('u_noiseScale'), fx.noiseScale ?? 2);

      gl.uniform3f(
        loc('u_invertRGB'),
        fx.invertR ? 1 : 0,
        fx.invertG ? 1 : 0,
        fx.invertB ? 1 : 0
      );
      gl.uniform3i(
        loc('u_channelMap'),
        CHANNEL_MAP[fx.channelR],
        CHANNEL_MAP[fx.channelG],
        CHANNEL_MAP[fx.channelB]
      );
      gl.uniform1f(loc('u_rgbShift'), fx.rgbShift);
      gl.uniform1f(loc('u_rgbShiftAngle'), fx.rgbShiftAngle);
      gl.uniform1f(loc('u_solarize'), fx.solarize);
      gl.uniform1f(loc('u_solarizeThreshold'), fx.solarizeThreshold);

      gl.uniform1f(loc('u_gradientMapAmount'), fx.gradientMapAmount);
      const cS = hexToRgbNorm(fx.colorShadow);
      const cM = hexToRgbNorm(fx.colorMid);
      const cH = hexToRgbNorm(fx.colorHighlight);
      gl.uniform3f(loc('u_colorShadow'), cS[0], cS[1], cS[2]);
      gl.uniform3f(loc('u_colorMid'), cM[0], cM[1], cM[2]);
      gl.uniform3f(loc('u_colorHighlight'), cH[0], cH[1], cH[2]);

      gl.uniform1f(loc('u_exposure'), fx.exposure);
      gl.uniform1f(loc('u_contrast'), fx.contrast);
      gl.uniform1f(loc('u_vibrance'), fx.vibrance ?? 0);
      gl.uniform1f(loc('u_saturation'), fx.saturation);
      gl.uniform1f(loc('u_hueShift'), fx.hueShift);
      gl.uniform1f(loc('u_posterize'), fx.posterize);
      gl.uniform1f(loc('u_grain'), fx.grain);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      const tmp = readIdx;
      readIdx = writeIdx;
      writeIdx = tmp;
    }

    this.resultIdx = readIdx as 0 | 1;
    this.composited = true;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Display pass only: samples the stored composite. No-op before the first composite. */
  public present(o: PresentOptions): void {
    if (!this.composited) return;
    const gl = this.gl;
    const baseEntry = this.imageTextures.get(o.baseImageId);
    if (!baseEntry) return;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.width, this.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.displayProg);
    const dloc = (name: string) => this.uloc(this.displayProg, name);

    const activeLayer = o.activeLayer;
    const activeMaskTex =
      (activeLayer && this.maskTextures.get(activeLayer.id)) || this.fallbackWhiteTex;
    const hasActiveMask = Boolean(!o.forExport && activeLayer && activeLayer.maskEnabled);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fboTexs[this.resultIdx]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, baseEntry.tex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, activeMaskTex);

    gl.uniform1i(dloc('u_resultTex'), 0);
    gl.uniform1i(dloc('u_baseTex'), 1);
    gl.uniform1i(dloc('u_activeMaskTex'), 2);
    gl.uniform2f(dloc('u_resolution'), this.width, this.height);
    gl.uniform1f(dloc('u_zoom'), o.zoom);
    gl.uniform1f(dloc('u_time'), o.time);
    gl.uniform1f(dloc('u_splitX'), o.splitX);
    gl.uniform1i(dloc('u_compareEnabled'), !o.forExport && o.compareEnabled ? 1 : 0);
    gl.uniform1i(dloc('u_showMaskOverlay'), hasActiveMask && o.showMaskOverlay ? 1 : 0);
    gl.uniform1i(dloc('u_showMaskOutline'), hasActiveMask && o.showMaskOutline ? 1 : 0);
    gl.uniform1i(dloc('u_activeMaskInvert'), activeLayer?.invertMask ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Reads the composited (pre-display) result; canvas-pixel coords, y down. */
  public sampleCompositeColor(x: number, y: number): {
    r: number;
    g: number;
    b: number;
    hex: string;
  } {
    const gl = this.gl;
    const px = Math.max(0, Math.min(this.width - 1, Math.round(x)));
    const py = Math.max(0, Math.min(this.height - 1, this.height - 1 - Math.round(y)));
    const buf = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[this.resultIdx]);
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const r = buf[0];
    const g = buf[1];
    const b = buf[2];
    const hex =
      '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    return { r, g, b, hex };
  }

  public dispose(): void {
    const gl = this.gl;
    this.imageTextures.forEach((entry) => gl.deleteTexture(entry.tex));
    this.maskTextures.forEach((t) => gl.deleteTexture(t));
    gl.deleteTexture(this.fboTexs[0]);
    gl.deleteTexture(this.fboTexs[1]);
    gl.deleteTexture(this.fallbackWhiteTex);
    gl.deleteFramebuffer(this.fbos[0]);
    gl.deleteFramebuffer(this.fbos[1]);
    gl.deleteProgram(this.baseProg);
    gl.deleteProgram(this.layerProg);
    gl.deleteProgram(this.displayProg);
    gl.deleteVertexArray(this.vao);
  }
}
