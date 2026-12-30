import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  blendFollowThroughMatrix,
  checkScaleAnomaly,
  clampPointAboveBlockingSurfaces,
  composeLocalMatrix,
  computeSpaceSwitchLocalTransform,
  evaluateTransformTrack,
  inferDefaultAnchorsAndSurfaces,
  inferObjectRole,
  parseAnchorRef,
  parseSceneProjectDocument,
  resolveActiveReverseIkBindings,
  resolveOwnershipAtTime,
  resolveSupportingSurfaceY,
  type WorldContactSurface,
} from './math';
import type {
  SceneObjectOwnershipKeyframe,
  SceneObjectTransformKeyframe,
} from './types';

test('inferObjectRole classifies props, surfaces, environments, and media accurately', () => {
  assert.equal(inferObjectRole([0.12, 0.14, 0.12], 'ceramic_mug.glb', 'glb'), 'prop');
  assert.equal(inferObjectRole([0.5, 0.9, 0.5], 'cafe_chair.glb', 'glb'), 'surface');
  assert.equal(inferObjectRole([6.0, 3.2, 5.5], 'modern_room.glb', 'glb'), 'environment');
  assert.equal(inferObjectRole([1.6, 0.9, 0.02], 'backdrop.png', 'image'), 'media');
  // Size-only heuristics without keyword hints
  assert.equal(inferObjectRole([0.25, 0.3, 0.15], 'asset01.obj', 'obj'), 'prop');
  assert.equal(inferObjectRole([1.2, 0.78, 0.8], 'asset02.obj', 'obj'), 'surface');
  assert.equal(inferObjectRole([4.5, 2.8, 4.0], 'asset03.glb', 'glb'), 'environment');
});

test('checkScaleAnomaly catches CAD millimeter and microscopic exports cleanly', () => {
  const mmExport = checkScaleAnomaly([450, 800, 450]);
  assert.ok(mmExport);
  assert.equal(mmExport.kind, 'too_large');
  assert.equal(mmExport.suggestedScale, 0.001);

  const tinyExport = checkScaleAnomaly([0.002, 0.005, 0.002]);
  assert.ok(tinyExport);
  assert.equal(tinyExport.kind, 'too_small');
  assert.ok(tinyExport.suggestedScale >= 100);

  assert.equal(checkScaleAnomaly([0.8, 1.2, 0.6]), null);
});

test('computeSpaceSwitchLocalTransform preserves exact world matrix across handoff (zero teleport pop)', () => {
  const mugWorld = composeLocalMatrix([0.35, 0.82, 0.25], [15, -40, 22], [1, 1, 1]);
  const handWorld = composeLocalMatrix([0.28, 0.95, 0.18], [-25, 35, -60], [1, 1, 1]);

  const localUnderHand = computeSpaceSwitchLocalTransform(mugWorld, handWorld);
  const recomposedLocal = composeLocalMatrix(
    localUnderHand.position,
    localUnderHand.rotationDeg,
    localUnderHand.scale,
  );
  const recomposedWorld = handWorld.clone().multiply(recomposedLocal);

  const origPos = new THREE.Vector3();
  const origQuat = new THREE.Quaternion();
  const origScale = new THREE.Vector3();
  mugWorld.decompose(origPos, origQuat, origScale);

  const newPos = new THREE.Vector3();
  const newQuat = new THREE.Quaternion();
  const newScale = new THREE.Vector3();
  recomposedWorld.decompose(newPos, newQuat, newScale);

  assert.ok(origPos.distanceTo(newPos) < 1e-3, `World pos drifted: ${origPos.distanceTo(newPos)}`);
  assert.ok(origQuat.angleTo(newQuat) < 1e-2, `World rot drifted: ${origQuat.angleTo(newQuat)}`);
  assert.ok(origScale.distanceTo(newScale) < 1e-3, `World scale drifted`);
});

test('evaluateTransformTrack produces smooth C1 interpolation and clamps outside range', () => {
  const keyframes: SceneObjectTransformKeyframe[] = [
    { id: 'k1', timeSec: 0, position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1], ease: 'smoothstep' },
    { id: 'k2', timeSec: 1, position: [1, 1, 0], rotationDeg: [0, 90, 0], scale: [1, 1, 1], ease: 'smoothstep' },
    { id: 'k3', timeSec: 2, position: [2, 0, 0], rotationDeg: [0, 180, 0], scale: [1, 1, 1], ease: 'smoothstep' },
  ];
  const fallback = { position: [0, 0, 0] as [number, number, number], rotationDeg: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };

  const mid = evaluateTransformTrack(keyframes, 0.5, fallback);
  assert.ok(mid.position[0] > 0.3 && mid.position[0] < 0.7);
  assert.ok(mid.position[1] > 0.3 && mid.position[1] < 0.9);
  assert.ok(Math.abs(mid.rotationDeg[1] - 45) < 1.5);

  const atEnd = evaluateTransformTrack(keyframes, 3.0, fallback);
  assert.deepEqual(atEnd.position, [2, 0, 0]);
});

test('resolveOwnershipAtTime switches deterministically across Grab -> Pass -> Release', () => {
  const ownership: SceneObjectOwnershipKeyframe[] = [
    {
      id: 'grab',
      timeSec: 0.8,
      parent: { type: 'bone', bone: 'rightHand' },
      localPosition: [0, -0.04, 0.06],
      localRotationDeg: [0, 0, 0],
      localScale: [1, 1, 1],
      inertiaLagSec: 0.06,
    },
    {
      id: 'pass',
      timeSec: 1.6,
      parent: { type: 'bone', bone: 'leftHand' },
      localPosition: [0, -0.04, 0.06],
      localRotationDeg: [0, 0, 0],
      localScale: [1, 1, 1],
    },
    {
      id: 'release',
      timeSec: 2.4,
      parent: { type: 'world' },
      localPosition: [0.4, 0.75, 0.3],
      localRotationDeg: [0, 0, 0],
      localScale: [1, 1, 1],
    },
  ];
  const base = {
    parent: { type: 'world' as const },
    position: [0.2, 0.75, 0.3] as [number, number, number],
    rotationDeg: [0, 0, 0] as [number, number, number],
    scale: [1, 1, 1] as [number, number, number],
  };

  assert.equal(resolveOwnershipAtTime(ownership, base, 0.2).parent.type, 'world');
  const duringGrab = resolveOwnershipAtTime(ownership, base, 1.0);
  assert.equal(duringGrab.parent.type, 'bone');
  if (duringGrab.parent.type === 'bone') assert.equal(duringGrab.parent.bone, 'rightHand');
  assert.equal(duringGrab.inertiaLagSec, 0.06);

  const duringPass = resolveOwnershipAtTime(ownership, base, 2.0);
  assert.equal(duringPass.parent.type, 'bone');
  if (duringPass.parent.type === 'bone') assert.equal(duringPass.parent.bone, 'leftHand');

  const afterRelease = resolveOwnershipAtTime(ownership, base, 2.5);
  assert.equal(afterRelease.parent.type, 'world');
  assert.deepEqual(afterRelease.localPosition, [0.4, 0.75, 0.3]);
});

test('blendFollowThroughMatrix smoothly lags behind rapid motion', () => {
  const cur = composeLocalMatrix([1, 1, 0], [0, 90, 0], [1, 1, 1]);
  const prev = composeLocalMatrix([0, 1, 0], [0, 0, 0], [1, 1, 1]);
  const blended = blendFollowThroughMatrix(cur, prev, 0.5);
  const p = new THREE.Vector3();
  blended.decompose(p, new THREE.Quaternion(), new THREE.Vector3());
  assert.ok(p.x > 0.5 && p.x < 0.99);
});

test('resolveSupportingSurfaceY finds elevated stair/platform planes and clamps blocking tabletops', () => {
  const mat = composeLocalMatrix([0, 0, 0.6], [0, 0, 0], [1, 1, 1]);
  const surfaces: WorldContactSurface[] = [
    {
      objectId: 'stairs-1',
      surfaceId: 'step1',
      worldMatrix: mat,
      invWorldMatrix: mat.clone().invert(),
      localY: 0.22,
      minX: -0.5,
      maxX: 0.5,
      minZ: -0.25,
      maxZ: 0.25,
      walkable: true,
      blocking: true,
    },
    {
      objectId: 'table-1',
      surfaceId: 'top',
      worldMatrix: composeLocalMatrix([0, 0, -0.8], [0, 0, 0], [1, 1, 1]),
      invWorldMatrix: composeLocalMatrix([0, 0, -0.8], [0, 0, 0], [1, 1, 1]).invert(),
      localY: 0.75,
      minX: -0.6,
      maxX: 0.6,
      minZ: -0.4,
      maxZ: 0.4,
      walkable: false,
      blocking: true,
    },
  ];

  // Foot on step1 -> resolves 0.22m instead of 0
  const hit = resolveSupportingSurfaceY(0, 0.6, 0.25, surfaces);
  assert.equal(hit.surfaceY, 0.22);
  assert.equal(hit.objectId, 'stairs-1');

  // Foot outside stairs -> falls back to studio floor Y=0
  const miss = resolveSupportingSurfaceY(2.0, 0.6, 0.25, surfaces);
  assert.equal(miss.surfaceY, 0);
  assert.equal(miss.objectId, null);

  // Hand pushing below tabletop -> clamped above table surface
  const clamped = clampPointAboveBlockingSurfaces([0, 0.68, -0.8], surfaces, 0.015);
  assert.ok(clamped[1] >= 0.764);
});

test('resolveActiveReverseIkBindings applies smooth fade-in and fade-out weights', () => {
  const active = resolveActiveReverseIkBindings(
    [
      {
        id: 'wheel-1',
        visible: true,
        track: {
          transformKeyframes: [],
          ownershipKeyframes: [],
          reverseIkBindings: [
            {
              id: 'rik-1',
              startSec: 1.0,
              endSec: 2.0,
              fadeInSec: 0.2,
              fadeOutSec: 0.2,
              effector: 'rightHand',
              anchorId: 'grip',
              weight: 1,
              matchRotation: true,
              enabled: true,
            },
          ],
        },
      },
    ],
    0.9,
  );
  assert.equal(active.length, 1);
  assert.ok(active[0].effectiveWeight > 0.4 && active[0].effectiveWeight < 0.6);
});

test('parseAnchorRef and parseSceneProjectDocument validate cleanly', () => {
  assert.deepEqual(parseAnchorRef('chair-1:seat'), { objectId: 'chair-1', anchorId: 'seat' });
  assert.equal(parseAnchorRef('invalid-ref'), null);

  const inferred = inferDefaultAnchorsAndSurfaces('surface', [-0.25, 0, -0.25], [0.25, 0.9, 0.25]);
  assert.ok(inferred.anchors.some((a) => a.id === 'seat'));
  assert.ok(inferred.surfaces.length >= 1);

  const parsed = parseSceneProjectDocument({
    format: 'vrm-playground-scene',
    version: '1.0.0',
    name: 'Cafe Scene',
    objects: [
      {
        id: 'chair-1',
        name: 'Cafe Chair',
        sourceType: 'file',
        format: 'glb',
        fileName: 'cafe_chair.glb',
        role: 'surface',
        position: [0, 0, -0.4],
      },
    ],
  });
  assert.equal(parsed.objects.length, 1);
  assert.equal(parsed.objects[0].format, 'glb');
  assert.equal(parsed.objects[0].fileName, 'cafe_chair.glb');
  assert.deepEqual(parsed.objects[0].position, [0, 0, -0.4]);
});
