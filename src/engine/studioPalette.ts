export const DEFAULT_STUDIO_COLOR = '#6d8094';
export const DEFAULT_STUDIO_GLOSS = 0.78;

export interface StudioPalette {
  hex: string;
  gloss: number;
  luminance: number;
  background: number;
  floorBase: number;
  floorGlow: number;
  floorEdge: number;
  backdropHorizon: number;
  backdropZenith: number;
  backdropHalo: number;
  contactTint: number;
  contactCreaseStrength: number;
  reflectBaseStrength: number;
  reflectGrazingStrength: number;
  reflectSharpEndM: number;
  reflectMidEndM: number;
  reflectFarEndM: number;
  reflectFadeRate: number;
  reflectMaxHeightM: number;
  softboxSpecPower: number;
  softboxSpecGain: number;
  horizonContrast: number;
  // Sculpted studio lighting calibrated dynamically to backdrop luminance & hue
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  rimColor: number;
  rimIntensity: number;
  envIntensity: number;
}

interface LinearRgb {
  r: number;
  g: number;
  b: number;
}

const HEX_COLOR_RE = /^#?[0-9a-fA-F]{6}$/;

export function normalizeStudioColor(input: string | undefined | null): string {
  if (typeof input !== 'string') return DEFAULT_STUDIO_COLOR;
  const trimmed = input.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return DEFAULT_STUDIO_COLOR;
  const clean = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  return `#${clean.toLowerCase()}`;
}

export function clampStudioGloss(input: number | undefined | null): number {
  if (typeof input !== 'number' || !Number.isFinite(input)) return DEFAULT_STUDIO_GLOSS;
  return Math.max(0, Math.min(1, Math.round(input * 100) / 100));
}

export interface HsvColor {
  /** Hue in degrees [0, 360) */
  h: number;
  /** Saturation [0, 1] */
  s: number;
  /** Value / brightness [0, 1] */
  v: number;
}

export function hexToHsv(hex: string): HsvColor {
  const normalized = normalizeStudioColor(hex);
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta > 1e-6) {
    if (max === r) {
      h = 60 * (((g - b) / delta) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / delta + 2);
    } else {
      h = 60 * ((r - g) / delta + 4);
    }
    if (h < 0) h += 360;
  }

  const s = max <= 1e-6 ? 0 : delta / max;
  return { h, s, v: max };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));

  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hue < 60) {
    r1 = c;
    g1 = x;
  } else if (hue < 120) {
    r1 = x;
    g1 = c;
  } else if (hue < 180) {
    g1 = c;
    b1 = x;
  } else if (hue < 240) {
    g1 = x;
    b1 = c;
  } else if (hue < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  const toByte = (ch: number) =>
    Math.max(0, Math.min(255, Math.round((ch + m) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r1)}${toByte(g1)}${toByte(b1)}`;
}

function srgbChannelToLinear(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

function linearChannelToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

function hexToLinearRgb(hex: string): LinearRgb {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return {
    r: srgbChannelToLinear(r),
    g: srgbChannelToLinear(g),
    b: srgbChannelToLinear(b),
  };
}

function linearRgbToHexInt(rgb: LinearRgb): number {
  const r = Math.round(linearChannelToSrgb(rgb.r) * 255);
  const g = Math.round(linearChannelToSrgb(rgb.g) * 255);
  const b = Math.round(linearChannelToSrgb(rgb.b) * 255);
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

function linearLuminance(rgb: LinearRgb): number {
  return 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
}

function mixRgb(a: LinearRgb, b: LinearRgb, t: number): LinearRgb {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

function scaleRgb(rgb: LinearRgb, factor: number): LinearRgb {
  return {
    r: Math.max(0, Math.min(1, rgb.r * factor)),
    g: Math.max(0, Math.min(1, rgb.g * factor)),
    b: Math.max(0, Math.min(1, rgb.b * factor)),
  };
}

function addRgb(rgb: LinearRgb, delta: LinearRgb): LinearRgb {
  return {
    r: Math.max(0, Math.min(1, rgb.r + delta.r)),
    g: Math.max(0, Math.min(1, rgb.g + delta.g)),
    b: Math.max(0, Math.min(1, rgb.b + delta.b)),
  };
}

function desaturateRgb(rgb: LinearRgb, amount: number): LinearRgb {
  const lum = linearLuminance(rgb);
  return mixRgb(rgb, { r: lum, g: lum, b: lum }, amount);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Derive a complete physically balanced glossy studio stage palette from a single base color
 * and floor gloss value (0 = soft matte, 1 = high-gloss acrylic).
 *
 * Works across the full dynamic range from deep obsidian black (#111317) through cool steel-slate
 * (#6d8094) up to bright alabaster pearl (#eef2f6) and custom chromatic hues without washing out
 * reflections or breaking horizon depth.
 */
export function buildStudioPalette(
  rawColor: string | undefined | null = DEFAULT_STUDIO_COLOR,
  rawGloss: number | undefined | null = DEFAULT_STUDIO_GLOSS,
): StudioPalette {
  const hex = normalizeStudioColor(rawColor);
  const gloss = clampStudioGloss(rawGloss);
  const picked = hexToLinearRgb(hex);
  const rawLum = linearLuminance(picked);

  // Preserve tonal headroom near pure white so glossy highlights & reflections never clip/wash out,
  // and keep a subtle floor lift on pitch black so the glossy acrylic plane stays readable.
  const headroomScale = rawLum > 0.72 ? (0.72 + (rawLum - 0.72) * 0.25) / Math.max(rawLum, 1e-4) : 1.0;
  const baseLinear =
    rawLum < 0.004
      ? addRgb(picked, { r: 0.0055, g: 0.006, b: 0.007 })
      : scaleRgb(picked, headroomScale);
  const lum = linearLuminance(baseLinear);

  // Darkness factor: 1.0 on dark obsidian studios, 0.0 on mid-slate & bright studios
  const darkFactor = 1 - smoothstep(0.015, 0.22, lum);
  // Brightness factor: 1.0 on high-key bright studios
  const brightFactor = smoothstep(0.42, 0.78, lum);

  // Floor base: slightly deeper than picked color on mid/bright tones to give specular softbox headroom
  const floorBase = scaleRgb(baseLinear, lerp(0.92, 0.96, darkFactor));

  // Floor edge falloff: calm deeper outer perimeter without creating a dark trough before the horizon
  const edgeMult = lerp(0.76, 0.44, darkFactor);
  const floorEdge = scaleRgb(baseLinear, lerp(edgeMult, 0.80, brightFactor));

  // Focused studio softbox specular reflection on the floor:
  // Real dielectric glossy acrylic reflects neutral white studio softbox light on top of the floor color.
  const softboxLift = lerp(0.24, 0.16, darkFactor) * lerp(0.55, 1.12, gloss);
  const neutralTint = desaturateRgb(baseLinear, 0.68);
  const softboxColor: LinearRgb = {
    r: Math.min(0.96, neutralTint.r * 0.35 + 0.65),
    g: Math.min(0.97, neutralTint.g * 0.35 + 0.66),
    b: Math.min(0.99, neutralTint.b * 0.35 + 0.68),
  };
  const floorGlow = mixRgb(
    addRgb(floorBase, scaleRgb(softboxColor, softboxLift)),
    { r: 0.95, g: 0.965, b: 0.985 },
    brightFactor * 0.55,
  );

  // Subtle shallow-DOF studio backdrop wall:
  // Gentle, natural photographic tonal separation from the glossy floor (never a bright glowing stripe!)
  const horizonBase =
    darkFactor > 0.5
      ? addRgb(scaleRgb(baseLinear, 0.92), { r: 0.009, g: 0.01, b: 0.012 })
      : addRgb(
          scaleRgb(baseLinear, lerp(1.10, 1.04, brightFactor)),
          { r: 0.016 * (1 - brightFactor), g: 0.018 * (1 - brightFactor), b: 0.02 * (1 - brightFactor) },
        );
  const backdropHorizon = {
    r: Math.min(0.91, horizonBase.r),
    g: Math.min(0.925, horizonBase.g),
    b: Math.min(0.945, horizonBase.b),
  };

  // Broad, serene upper studio wall falloff so the backdrop reads as one continuous physical studio space
  const backdropZenith = scaleRgb(baseLinear, lerp(0.90, 0.54, darkFactor));

  // Subtle centered studio backlight wash behind the character
  const backdropHalo = mixRgb(
    backdropHorizon,
    { r: 0.92, g: 0.95, b: 0.98 },
    lerp(0.12, 0.05, darkFactor),
  );

  // Razor-tight sole contact crease tint (zero outward shadow blob — strictly 1-2mm under touching soles)
  const contactTint = scaleRgb(desaturateRgb(baseLinear, 0.5), 0.12);
  const contactCreaseStrength = lerp(0.86, 0.72, darkFactor);

  // Contact-hardening reflection curves driven by Floor Gloss (0 = soft matte, 1 = high-gloss acrylic)
  // Smooth ease so 0.0 cleanly disables reflection while 0.78 delivers crisp high-gloss acrylic soles
  const glossEase = Math.pow(gloss, 0.85);
  const reflectBaseStrength = lerp(0.0, 0.66, glossEase) * lerp(1.0, 1.12, darkFactor);
  const reflectGrazingStrength = lerp(0.0, 0.92, glossEase) * lerp(1.0, 1.05, darkFactor);

  // Height thresholds (meters above y=0):
  // High gloss keeps soles, toes & lower shoes (0..8cm) razor-crisp before progressive satin softening!
  const reflectSharpEndM = lerp(0.008, 0.145, gloss * gloss);
  const reflectMidEndM = lerp(0.14, 0.56, gloss);
  const reflectFarEndM = lerp(0.50, 1.55, gloss);
  const reflectFadeRate = lerp(1.9, 0.62, gloss);
  const reflectMaxHeightM = lerp(1.15, 2.45, gloss);

  // Sculpted overhead softbox specular lobe on floor
  const softboxSpecPower = lerp(2.2, 11.5, gloss);
  const softboxSpecGain = lerp(0.32, 0.96, glossEase);
  const horizonContrast = lerp(0.75, 1.0, glossEase);

  // Sculpted character lighting harmonized to the chosen backdrop color:
  // Darker studio backdrops get crisper editorial key/rim separation and deeper floor bounce;
  // Mid & light backdrops get balanced airy studio fill with authentic tinted upward bounce.
  const hemiGround = mixRgb(baseLinear, { r: 0.18, g: 0.2, b: 0.22 }, 0.15);
  const hemiSky: LinearRgb = { r: 0.88, g: 0.92, b: 0.97 };
  const hemiIntensity = lerp(0.68, 0.54, darkFactor) + brightFactor * 0.08;
  const keyIntensity = lerp(1.94, 2.06, darkFactor) - brightFactor * 0.08;
  const rimIntensity = lerp(0.74, 0.92, darkFactor) - brightFactor * 0.12;
  const envIntensity = lerp(0.46, 0.56, darkFactor) - brightFactor * 0.06;

  return {
    hex,
    gloss,
    luminance: lum,
    background: linearRgbToHexInt(backdropZenith),
    floorBase: linearRgbToHexInt(floorBase),
    floorGlow: linearRgbToHexInt(floorGlow),
    floorEdge: linearRgbToHexInt(floorEdge),
    backdropHorizon: linearRgbToHexInt(backdropHorizon),
    backdropZenith: linearRgbToHexInt(backdropZenith),
    backdropHalo: linearRgbToHexInt(backdropHalo),
    contactTint: linearRgbToHexInt(contactTint),
    contactCreaseStrength,
    reflectBaseStrength: Math.min(0.78, reflectBaseStrength),
    reflectGrazingStrength: Math.min(0.95, reflectGrazingStrength),
    reflectSharpEndM,
    reflectMidEndM,
    reflectFarEndM,
    reflectFadeRate,
    reflectMaxHeightM,
    softboxSpecPower,
    softboxSpecGain,
    horizonContrast,
    hemiSky: linearRgbToHexInt(hemiSky),
    hemiGround: linearRgbToHexInt(hemiGround),
    hemiIntensity,
    keyColor: 0xffffff,
    keyIntensity,
    rimColor: 0xecf4ff,
    rimIntensity,
    envIntensity,
  };
}
