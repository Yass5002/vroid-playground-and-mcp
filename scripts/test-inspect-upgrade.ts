import assert from 'node:assert/strict';
import {
  assessModelWeight,
  BONE_MARKER_BY_ID,
  BONE_MARKER_BY_NAME,
  CANONICAL_BONE_MARKERS,
  chooseScaleBarLength,
  COMMAND_SCHEMAS,
  DEFAULT_INSPECT_SETTINGS,
  formatLength,
  getBoneMarkerId,
  maskMcpUrl,
} from '../src/core/index.ts';

// 1. Canonical bone marker registry invariants
assert.ok(CANONICAL_BONE_MARKERS.length >= 20, 'Expected at least 20 canonical bone markers');
const seenIds = new Set<number>();
const seenBones = new Set<string>();
for (let i = 0; i < CANONICAL_BONE_MARKERS.length; i++) {
  const m = CANONICAL_BONE_MARKERS[i];
  assert.equal(m.id, i + 1, `Marker ${m.bone} must have sequential 1-based id`);
  assert.ok(!seenIds.has(m.id), `Duplicate marker id ${m.id}`);
  assert.ok(!seenBones.has(m.bone), `Duplicate marker bone ${m.bone}`);
  seenIds.add(m.id);
  seenBones.add(m.bone);
  assert.equal(BONE_MARKER_BY_ID.get(m.id)?.bone, m.bone);
  assert.equal(BONE_MARKER_BY_NAME.get(m.bone)?.id, m.id);
  assert.equal(getBoneMarkerId(m.bone), m.id);
}
for (const critical of ['hips', 'head', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const) {
  assert.ok(getBoneMarkerId(critical) !== undefined, `Missing critical marker for ${critical}`);
}

// 2. Default Inspect settings invariants (Studio is landing default)
assert.equal(DEFAULT_INSPECT_SETTINGS.canvasMode, 'studio');
assert.equal(DEFAULT_INSPECT_SETTINGS.showGrid, true);
assert.equal(DEFAULT_INSPECT_SETTINGS.showBoneMarkers, true);
assert.equal(DEFAULT_INSPECT_SETTINGS.showHeightRuler, true);
assert.equal(DEFAULT_INSPECT_SETTINGS.showMeasurements, true);
assert.equal(DEFAULT_INSPECT_SETTINGS.showHud, true);
assert.equal(DEFAULT_INSPECT_SETTINGS.wireframe, false);

// 3. Unit formatting
assert.equal(formatLength(1.62, 'm'), '1.62 m');
assert.equal(formatLength(1.62, 'cm'), '162 cm');
assert.equal(formatLength(-0.046, 'mm'), '−46 mm');
assert.equal(formatLength(0.046, 'mm', { signed: true }), '+46 mm');
assert.equal(formatLength(-0.046, 'cm', { signed: true }), '−4.6 cm');

// 4. Scale bar step selection (clean 1-2-5 meter progression)
const barClose = chooseScaleBarLength(0.002, 'cm', 120); // ~0.24m ideal -> 0.25m
assert.ok(barClose.meters === 0.2 || barClose.meters === 0.25);
assert.ok(barClose.pixels > 20 && barClose.pixels < 400);

const barMid = chooseScaleBarLength(0.005, 'm', 110); // ~0.55m ideal -> 0.5m
assert.equal(barMid.meters, 0.5);
assert.equal(Math.round(barMid.pixels), 100);
assert.equal(barMid.label, '50 cm');

// 5. Heavy model warning assessment
assert.equal(
  assessModelWeight({
    sizeBytes: 12 * 1024 * 1024,
    textureMemoryBytes: 32 * 1024 * 1024,
    triangleCount: 35_000,
    drawCalls: 18,
  }),
  null,
);

const warnModel = assessModelWeight({
  sizeBytes: 35 * 1024 * 1024,
  textureMemoryBytes: 150 * 1024 * 1024,
  triangleCount: 85_000,
  drawCalls: 55,
});
assert.ok(warnModel !== null);
assert.equal(warnModel.severity, 'amber');
assert.ok(warnModel.reasons.length >= 2);

const heavyModel = assessModelWeight({
  sizeBytes: 60 * 1024 * 1024,
  textureMemoryBytes: 340 * 1024 * 1024,
  triangleCount: 180_000,
  drawCalls: 105,
});
assert.ok(heavyModel !== null);
assert.equal(heavyModel.severity, 'red');
assert.ok(heavyModel.headline.toLowerCase().includes('heavy'));

// 6. Cloud MCP URL masking
const secretUrl = 'https://vroid.wtf.mom/mcp/a1b2c3d4e5f60718293a4b5c6d7e8f90';
const masked = maskMcpUrl(secretUrl);
assert.ok(masked.startsWith('https://vroid.wtf.mom/mcp/'), `Unexpected prefix: ${masked}`);
assert.ok(!masked.includes('a1b2c3d4e5f60718'), 'Masked URL leaked secret token');
assert.ok(masked.includes('••••••••••••'), 'Masked URL must contain mask bullets');
assert.ok(masked.endsWith('8f90'), 'Masked URL should retain last 4 chars for identification');

// 7. Command schema validation (viewport.screenshot passes, camera.preset, scene.setInspectSettings)
for (const pass of ['beauty', 'wireframe', 'normals', 'skeleton', 'clearance'] as const) {
  const parsed = COMMAND_SCHEMAS['viewport.screenshot'].parse({
    pass,
    includeHud: true,
    includeMarkers: true,
    includeMeasurements: true,
    includeHeightRuler: true,
  });
  assert.equal(parsed.pass, pass);
}
assert.throws(() => COMMAND_SCHEMAS['viewport.screenshot'].parse({ pass: 'albedo_invalid' }));

for (const preset of ['front', 'side', 'top', 'perspective', 'face'] as const) {
  const parsed = COMMAND_SCHEMAS['camera.preset'].parse({ preset, projection: 'orthographic' });
  assert.equal(parsed.preset, preset);
  assert.equal(parsed.projection, 'orthographic');
}

const camSet = COMMAND_SCHEMAS['camera.set'].parse({ projection: 'orthographic', instant: true });
assert.equal(camSet.projection, 'orthographic');

const inspectSet = COMMAND_SCHEMAS['scene.setInspectSettings'].parse({
  canvasMode: 'inspect',
  showGrid: true,
  gridSizeM: 8,
  unit: 'mm',
  showBoneMarkers: true,
  showHeightRuler: true,
  showMeasurements: true,
  wireframe: true,
});
assert.equal(inspectSet.unit, 'mm');
assert.equal(inspectSet.gridSizeM, 8);
assert.equal(inspectSet.wireframe, true);

const frameDefault = COMMAND_SCHEMAS['camera.frame'].parse({});
assert.equal(frameDefault.keepAngle, true);
const frameResetAngle = COMMAND_SCHEMAS['camera.frame'].parse({ instant: false, keepAngle: false });
assert.equal(frameResetAngle.keepAngle, false);

console.log('✓ test-inspect-upgrade passed all assertions');
