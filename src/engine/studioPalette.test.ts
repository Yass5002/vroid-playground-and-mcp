import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStudioPalette,
  clampStudioGloss,
  DEFAULT_STUDIO_COLOR,
  DEFAULT_STUDIO_GLOSS,
  normalizeStudioColor,
} from './studioPalette';

function hexLum(hexInt: number): number {
  const r = ((hexInt >> 16) & 0xff) / 255;
  const g = ((hexInt >> 8) & 0xff) / 255;
  const b = (hexInt & 0xff) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('normalizeStudioColor accepts valid 6-digit hex with or without # and falls back safely', () => {
  assert.equal(normalizeStudioColor('#1C1F24'), '#1c1f24');
  assert.equal(normalizeStudioColor('6D8094'), '#6d8094');
  assert.equal(normalizeStudioColor('  #AABBCC  '), '#aabbcc');
  assert.equal(normalizeStudioColor('not-a-color'), DEFAULT_STUDIO_COLOR);
  assert.equal(normalizeStudioColor('#fff'), DEFAULT_STUDIO_COLOR);
  assert.equal(normalizeStudioColor(undefined), DEFAULT_STUDIO_COLOR);
});

test('clampStudioGloss clamps to [0, 1] and handles invalid inputs', () => {
  assert.equal(clampStudioGloss(-0.5), 0);
  assert.equal(clampStudioGloss(1.8), 1);
  assert.equal(clampStudioGloss(0.784), 0.78);
  assert.equal(clampStudioGloss(Number.NaN), DEFAULT_STUDIO_GLOSS);
  assert.equal(clampStudioGloss(undefined), DEFAULT_STUDIO_GLOSS);
});

test('dark obsidian palette maintains crisp softbox highlight lift and strong rim lighting', () => {
  const dark = buildStudioPalette('#1a1d22', 0.8);
  const slate = buildStudioPalette('#6d8094', 0.8);

  assert.ok(hexLum(dark.floorGlow) > hexLum(dark.floorBase) + 0.15);
  assert.ok(hexLum(dark.floorEdge) < hexLum(dark.floorBase));
  assert.ok(dark.rimIntensity > slate.rimIntensity);
  assert.ok(dark.hemiIntensity < slate.hemiIntensity);
});

test('pure white input preserves headroom so reflections and highlights never clip out', () => {
  const white = buildStudioPalette('#ffffff', 0.8);
  assert.ok(hexLum(white.floorBase) < 0.94, 'floorBase should keep tonal headroom below pure white');
  assert.ok(hexLum(white.floorGlow) > hexLum(white.floorBase));
  assert.ok(hexLum(white.floorEdge) < hexLum(white.floorBase));
});

test('gloss 0 cleanly disables reflections while higher gloss extends crisp height and strength', () => {
  const matte = buildStudioPalette('#6d8094', 0);
  const mid = buildStudioPalette('#6d8094', 0.5);
  const high = buildStudioPalette('#6d8094', 0.9);

  assert.equal(matte.reflectBaseStrength, 0);
  assert.equal(matte.reflectGrazingStrength, 0);
  assert.ok(high.reflectBaseStrength > mid.reflectBaseStrength);
  assert.ok(high.reflectSharpEndM > mid.reflectSharpEndM);
  assert.ok(high.reflectMidEndM > high.reflectSharpEndM);
  assert.ok(high.reflectFarEndM > high.reflectMidEndM);
  assert.ok(high.softboxSpecPower > matte.softboxSpecPower);
});

test('hexToHsv and hsvToHex round-trip accurately across studio and chromatic colors', async () => {
  const { hexToHsv, hsvToHex } = await import('./studioPalette');
  for (const sample of ['#1c1f24', '#6d8094', '#d8e0e8', '#000000', '#ffffff', '#e84393', '#2e9e66']) {
    const hsv = hexToHsv(sample);
    const back = hsvToHex(hsv.h, hsv.s, hsv.v);
    assert.equal(back, sample, `expected round-trip match for ${sample}, got ${back}`);
  }
});

