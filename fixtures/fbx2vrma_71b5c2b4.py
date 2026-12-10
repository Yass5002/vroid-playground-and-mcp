#!/usr/bin/env python3
"""
fbx2vrma.py - Smart Mixamo/FBX to VRMA (VRMC_vrm_animation 1.0) Converter
Supports:
  - Pure-Python Binary FBX (v7100-v7700+) parsing (no Blender or FBX2glTF required)
  - Full PreRotation, PostRotation, RotationOrder, and GlobalSettings axis/unit scaling
  - Automatic A-pose to T-pose limb alignment
  - Optional target .vrm adaptation (--vrm): folds upperChest -> chest if missing & scales hips height
  - Uniform FPS resampling (--fps), seamless loop blending (--loop), and keyframe compression (--compress)
  - Single file or batch directory conversion (.vrma or .glb output)

Requirements: Python 3.8+, numpy, scipy
Usage:
  python3 fbx2vrma.py input.fbx output.vrma
  python3 fbx2vrma.py input.fbx output.glb --vrm avatar.vrm --fps 30 --loop --compress 0.0005
  python3 fbx2vrma.py ./fbx_dir/ ./vrma_dir/
"""

import argparse
import json
import os
import struct
import sys
import zlib
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation

FBX_TIME_SECOND = 46186158000.0

ROT_ORDER_MAP = {
    0: "xyz",
    1: "xzy",
    2: "yzx",
    3: "yxz",
    4: "zxy",
    5: "zyx",
}

MIXAMO_TO_VRM = {
    "mixamorig:Hips": "hips",
    "mixamorig:Spine": "spine",
    "mixamorig:Spine1": "chest",
    "mixamorig:Spine2": "upperChest",
    "mixamorig:Neck": "neck",
    "mixamorig:Head": "head",
    "mixamorig:LeftShoulder": "leftShoulder",
    "mixamorig:LeftArm": "leftUpperArm",
    "mixamorig:LeftForeArm": "leftLowerArm",
    "mixamorig:LeftHand": "leftHand",
    "mixamorig:RightShoulder": "rightShoulder",
    "mixamorig:RightArm": "rightUpperArm",
    "mixamorig:RightForeArm": "rightLowerArm",
    "mixamorig:RightHand": "rightHand",
    "mixamorig:LeftUpLeg": "leftUpperLeg",
    "mixamorig:LeftLeg": "leftLowerLeg",
    "mixamorig:LeftFoot": "leftFoot",
    "mixamorig:LeftToeBase": "leftToes",
    "mixamorig:RightUpLeg": "rightUpperLeg",
    "mixamorig:RightLeg": "rightLowerLeg",
    "mixamorig:RightFoot": "rightFoot",
    "mixamorig:RightToeBase": "rightToes",
    "mixamorig:LeftHandThumb1": "leftThumbMetacarpal",
    "mixamorig:LeftHandThumb2": "leftThumbProximal",
    "mixamorig:LeftHandThumb3": "leftThumbDistal",
    "mixamorig:LeftHandIndex1": "leftIndexProximal",
    "mixamorig:LeftHandIndex2": "leftIndexIntermediate",
    "mixamorig:LeftHandIndex3": "leftIndexDistal",
    "mixamorig:LeftHandMiddle1": "leftMiddleProximal",
    "mixamorig:LeftHandMiddle2": "leftMiddleIntermediate",
    "mixamorig:LeftHandMiddle3": "leftMiddleDistal",
    "mixamorig:LeftHandRing1": "leftRingProximal",
    "mixamorig:LeftHandRing2": "leftRingIntermediate",
    "mixamorig:LeftHandRing3": "leftRingDistal",
    "mixamorig:LeftHandPinky1": "leftLittleProximal",
    "mixamorig:LeftHandPinky2": "leftLittleIntermediate",
    "mixamorig:LeftHandPinky3": "leftLittleDistal",
    "mixamorig:RightHandThumb1": "rightThumbMetacarpal",
    "mixamorig:RightHandThumb2": "rightThumbProximal",
    "mixamorig:RightHandThumb3": "rightThumbDistal",
    "mixamorig:RightHandIndex1": "rightIndexProximal",
    "mixamorig:RightHandIndex2": "rightIndexIntermediate",
    "mixamorig:RightHandIndex3": "rightIndexDistal",
    "mixamorig:RightHandMiddle1": "rightMiddleProximal",
    "mixamorig:RightHandMiddle2": "rightMiddleIntermediate",
    "mixamorig:RightHandMiddle3": "rightMiddleDistal",
    "mixamorig:RightHandRing1": "rightRingProximal",
    "mixamorig:RightHandRing2": "rightRingIntermediate",
    "mixamorig:RightHandRing3": "rightRingDistal",
    "mixamorig:RightHandPinky1": "rightLittleProximal",
    "mixamorig:RightHandPinky2": "rightLittleIntermediate",
    "mixamorig:RightHandPinky3": "rightLittleDistal",
}

VRM_ALIASES = {v: v for v in MIXAMO_TO_VRM.values()}


def normalize_bone_name(raw_name):
    if raw_name in MIXAMO_TO_VRM:
        return MIXAMO_TO_VRM[raw_name]
    # Handle mixamorigHips (without colon) or mixamorig6:Hips
    if "mixamorig" in raw_name:
        suffix = raw_name.split(":")[-1].replace("mixamorig", "")
        candidate = f"mixamorig:{suffix}"
        if candidate in MIXAMO_TO_VRM:
            return MIXAMO_TO_VRM[candidate]
    if raw_name in VRM_ALIASES:
        return raw_name
    return None


def read_fbx_binary(path):
    with open(path, "rb") as f:
        data = f.read()
    if data[:21] != b"Kaydara FBX Binary  \x00":
        raise ValueError(f"{path} is not a binary FBX file (ASCII FBX is not supported).")
    version = struct.unpack_from("<I", data, 23)[0]
    pos = 27

    def read_prop(p):
        t = chr(data[p])
        p += 1
        if t == "Y": return struct.unpack_from("<h", data, p)[0], p + 2
        if t == "C": return bool(data[p]), p + 1
        if t == "I": return struct.unpack_from("<i", data, p)[0], p + 4
        if t == "F": return struct.unpack_from("<f", data, p)[0], p + 4
        if t == "D": return struct.unpack_from("<d", data, p)[0], p + 8
        if t == "L": return struct.unpack_from("<q", data, p)[0], p + 8
        if t in ("S", "R"):
            l = struct.unpack_from("<I", data, p)[0]
            p += 4
            val = data[p:p+l]
            if t == "S":
                val = val.decode("utf-8", errors="replace")
            return val, p + l
        if t in ("f", "d", "l", "i", "b"):
            arr_len, enc, comp_len = struct.unpack_from("<III", data, p)
            p += 12
            raw = data[p:p+comp_len]
            p += comp_len
            if enc == 1:
                raw = zlib.decompress(raw)
            fmt_map = {"f": "f", "d": "d", "l": "q", "i": "i", "b": "B"}
            return list(struct.unpack(f"<{arr_len}{fmt_map[t]}", raw)), p
        raise ValueError(f"Unknown FBX property type {t!r}")

    def read_node(p):
        if version >= 7500:
            end_offset, num_props, _, name_len = struct.unpack_from("<QQQB", data, p)
            p += 25
            null_size = 25
        else:
            end_offset, num_props, _, name_len = struct.unpack_from("<IIIB", data, p)
            p += 13
            null_size = 13
        if end_offset == 0:
            return None, p
        name = data[p:p+name_len].decode("utf-8", errors="replace")
        p += name_len
        props = []
        for _ in range(num_props):
            val, p = read_prop(p)
            props.append(val)
        children = []
        while p < end_offset - null_size:
            child, p = read_node(p)
            if child is None:
                break
            children.append(child)
        return {"name": name, "props": props, "children": children}, end_offset

    nodes = []
    while pos < len(data) - 13:
        n, pos = read_node(pos)
        if n is None:
            break
        nodes.append(n)
    return nodes


def inspect_target_vrm(vrm_path):
    with open(vrm_path, "rb") as f:
        magic, ver, length = struct.unpack_from("<III", f.read(12), 0)
        if magic != 0x46546C67:
            raise ValueError(f"{vrm_path} is not a valid GLB/VRM file.")
        jlen, _ = struct.unpack_from("<II", f.read(8), 0)
        gltf = json.loads(f.read(jlen).decode("utf-8"))
    exts = gltf.get("extensions", {})
    nodes = gltf.get("nodes", [])
    has_upper_chest = False
    hips_node_idx = None
    if "VRMC_vrm" in exts:
        hb = exts["VRMC_vrm"].get("humanoid", {}).get("humanBones", {})
        has_upper_chest = "upperChest" in hb
        if "hips" in hb:
            hips_node_idx = hb["hips"].get("node")
    elif "VRM" in exts:
        hb = exts["VRM"].get("humanoid", {}).get("humanBones", [])
        bones = {b.get("bone"): b.get("node") for b in hb}
        has_upper_chest = "upperChest" in bones
        hips_node_idx = bones.get("hips")
    hips_y = None
    if hips_node_idx is not None and hips_node_idx < len(nodes):
        t = nodes[hips_node_idx].get("translation")
        if t and len(t) == 3:
            hips_y = float(t[1])
    return {"has_upper_chest": has_upper_chest, "hips_y": hips_y}


def rotation_between_vectors(v1, v2):
    v1 = v1 / (np.linalg.norm(v1) + 1e-12)
    v2 = v2 / (np.linalg.norm(v2) + 1e-12)
    dot = np.clip(np.dot(v1, v2), -1.0, 1.0)
    if dot > 0.999999:
        return Rotation.identity()
    if dot < -0.999999:
        ortho = np.array([1.0, 0.0, 0.0]) if abs(v1[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
        axis = np.cross(v1, ortho)
        axis /= np.linalg.norm(axis)
        return Rotation.from_rotvec(np.pi * axis)
    axis = np.cross(v1, v2)
    axis_norm = np.linalg.norm(axis)
    angle = np.arccos(dot)
    return Rotation.from_rotvec(angle * (axis / axis_norm))


def slerp_blend_loop(quats, blend_frames=6):
    n = len(quats)
    if n < blend_frames * 2:
        return quats
    out = quats.copy()
    q_end = out[-1]
    if np.dot(out[0], q_end) < 0:
        q_end = -q_end
    for i in range(blend_frames):
        alpha = (i + 1) / (blend_frames + 1)
        # Blend end toward start
        idx = n - blend_frames + i
        q_src = out[idx]
        q_tgt = out[0] if np.dot(q_src, out[0]) >= 0 else -out[0]
        q_mix = (1.0 - alpha) * q_src + alpha * q_tgt
        out[idx] = q_mix / np.linalg.norm(q_mix)
    out[-1] = out[0] if np.dot(out[-1], out[0]) >= 0 else -out[0]
    return out


def convert_fbx_to_vrma(fbx_path, out_path, target_vrm=None, fps=None, loop=False, compress_tol=0.0):
    nodes = read_fbx_binary(fbx_path)

    # 1. GlobalSettings
    gs = {"UpAxis": 1, "UpAxisSign": 1, "FrontAxis": 2, "FrontAxisSign": 1, "CoordAxis": 0, "CoordAxisSign": 1, "UnitScaleFactor": 1.0}
    for n in nodes:
        if n["name"] == "GlobalSettings":
            for ch in n["children"]:
                if ch["name"] == "Properties70":
                    for p in ch["children"]:
                        if p["props"] and p["props"][0] in gs:
                            gs[p["props"][0]] = p["props"][-1]
    unit_scale = float(gs["UnitScaleFactor"]) * 0.01  # cm -> meters

    # Axis basis matrix from FBX world to glTF (+X left, +Y up, +Z forward)
    fbx_x = np.zeros(3); fbx_x[gs["CoordAxis"]] = gs["CoordAxisSign"]
    fbx_y = np.zeros(3); fbx_y[gs["UpAxis"]] = gs["UpAxisSign"]
    fbx_z = np.zeros(3); fbx_z[gs["FrontAxis"]] = gs["FrontAxisSign"]
    coord_mat = np.column_stack([fbx_x, fbx_y, fbx_z])
    coord_rot = Rotation.from_matrix(coord_mat) if np.linalg.det(coord_mat) > 0 else Rotation.identity()

    objs = [n for n in nodes if n["name"] == "Objects"][0]["children"]
    conns = [n for n in nodes if n["name"] == "Connections"][0]["children"]

    models, curve_nodes, curves = {}, {}, {}
    for o in objs:
        oid = o["props"][0]
        if o["name"] == "Model":
            name = o["props"][1].split("\x00")[0]
            pdict = {}
            for ch in o["children"]:
                if ch["name"] == "Properties70":
                    for p in ch["children"]:
                        if p["props"]:
                            pdict[p["props"][0]] = p["props"][4:]
            models[oid] = {"id": oid, "name": name, "vrm": normalize_bone_name(name), "props": pdict, "children": [], "parent": None, "anim": {}}
        elif o["name"] == "AnimationCurveNode":
            pdict = {}
            for ch in o["children"]:
                if ch["name"] == "Properties70":
                    for p in ch["children"]:
                        if p["props"]:
                            pdict[p["props"][0]] = p["props"][4:]
            curve_nodes[oid] = {"id": oid, "props": pdict, "curves": {}}
        elif o["name"] == "AnimationCurve":
            cdict = {}
            for ch in o["children"]:
                if ch["name"] in ("KeyTime", "KeyValueFloat"):
                    cdict[ch["name"]] = ch["props"][0]
            curves[oid] = cdict

    for c in conns:
        ctype, src, dst = c["props"][0], c["props"][1], c["props"][2]
        prop = c["props"][3] if len(c["props"]) > 3 else None
        if ctype == "OO" and src in models and dst in models:
            models[src]["parent"] = dst
            models[dst]["children"].append(src)
        elif ctype == "OP":
            if src in curve_nodes and dst in models:
                models[dst]["anim"][prop] = curve_nodes[src]
            elif src in curves and dst in curve_nodes:
                curve_nodes[dst]["curves"][prop] = curves[src]

    hips_candidates = [mid for mid, m in models.items() if m["vrm"] == "hips"]
    if not hips_candidates:
        raise RuntimeError(f"Could not find hips bone in {fbx_path}")
    hips_id = hips_candidates[0]

    # Build time grid
    max_len = 0
    ref_times = None
    for c in curves.values():
        kt = c.get("KeyTime", [])
        if len(kt) > max_len:
            max_len = len(kt)
            ref_times = np.array(kt, dtype=np.float64) / FBX_TIME_SECOND
    if ref_times is None or len(ref_times) == 0:
        raise RuntimeError("No animation keyframes found in FBX.")

    t_start = ref_times[0]
    t_end = ref_times[-1] - t_start
    if fps is not None and fps > 0:
        num_frames = max(2, int(round(t_end * fps)) + 1)
        times = np.linspace(0.0, t_end, num_frames)
    else:
        times = ref_times - t_start
        num_frames = len(times)

    def eval_curve_node(cn, default_vec):
        res = np.tile(np.array(default_vec, dtype=np.float64), (num_frames, 1))
        for axis_idx, axis_name in enumerate(["d|X", "d|Y", "d|Z"]):
            if axis_name in cn["curves"]:
                c = cn["curves"][axis_name]
                ct = (np.array(c["KeyTime"], dtype=np.float64) / FBX_TIME_SECOND) - t_start
                cv = np.array(c["KeyValueFloat"], dtype=np.float64)
                res[:, axis_idx] = np.interp(times, ct, cv)
            elif axis_name in cn["props"]:
                res[:, axis_idx] = cn["props"][axis_name][0]
        return res

    def get_rot(pdict, key, order="xyz"):
        if key in pdict:
            return Rotation.from_euler(order, pdict[key], degrees=True)
        return Rotation.identity()

    def get_rot_order(pdict):
        if "RotationOrder" in pdict:
            return ROT_ORDER_MAP.get(int(pdict["RotationOrder"][0]), "xyz")
        return "xyz"

    def compute_rest(mid, p_pos=np.zeros(3), p_rot=Rotation.identity()):
        m = models[mid]
        t = np.array(m["props"].get("Lcl Translation", [0.0, 0.0, 0.0]), dtype=np.float64) * unit_scale
        r_order = get_rot_order(m["props"])
        r_pre = get_rot(m["props"], "PreRotation", "xyz")
        r_lcl = get_rot(m["props"], "Lcl Rotation", r_order)
        r_post = get_rot(m["props"], "PostRotation", "xyz")
        pos = p_pos + p_rot.apply(t)
        rot = p_rot * r_pre * r_lcl * r_post.inv()
        m["rest_world_pos"] = coord_rot.apply(pos)
        m["rest_world_rot"] = coord_rot * rot
        m["rest_parent_rot"] = coord_rot * p_rot
        for cid in m["children"]:
            compute_rest(cid, pos, rot)

    compute_rest(hips_id)

    # Auto A-pose -> T-pose alignment check on arms & legs
    vrm_to_mid = {m["vrm"]: mid for mid, m in models.items() if m["vrm"] is not None}
    ideal_dirs = {
        ("leftUpperArm", "leftLowerArm"): np.array([1.0, 0.0, 0.0]),
        ("leftLowerArm", "leftHand"): np.array([1.0, 0.0, 0.0]),
        ("rightUpperArm", "rightLowerArm"): np.array([-1.0, 0.0, 0.0]),
        ("rightLowerArm", "rightHand"): np.array([-1.0, 0.0, 0.0]),
        ("leftUpperLeg", "leftLowerLeg"): np.array([0.0, -1.0, 0.0]),
        ("rightUpperLeg", "rightLowerLeg"): np.array([0.0, -1.0, 0.0]),
    }
    align_offsets = {}
    for (parent_b, child_b), ideal_v in ideal_dirs.items():
        if parent_b in vrm_to_mid and child_b in vrm_to_mid:
            pm = models[vrm_to_mid[parent_b]]
            cm = models[vrm_to_mid[child_b]]
            actual_v = cm["rest_world_pos"] - pm["rest_world_pos"]
            if np.linalg.norm(actual_v) > 1e-4:
                actual_n = actual_v / np.linalg.norm(actual_v)
                angle_deg = np.degrees(np.arccos(np.clip(np.dot(actual_n, ideal_v), -1.0, 1.0)))
                if 2.0 < angle_deg < 85.0:
                    align_offsets[parent_b] = rotation_between_vectors(actual_n, ideal_v)

    # Target VRM adaptation
    vrm_info = inspect_target_vrm(target_vrm) if target_vrm else {"has_upper_chest": True, "hips_y": None}
    fold_upper_chest = (not vrm_info["has_upper_chest"]) and ("upperChest" in vrm_to_mid) and ("chest" in vrm_to_mid)
    hips_scale = 1.0
    if vrm_info["hips_y"] is not None and models[hips_id]["rest_world_pos"][1] > 0.1:
        hips_scale = vrm_info["hips_y"] / models[hips_id]["rest_world_pos"][1]

    # Collect ordered mapped bones
    ordered_mids = []
    def dfs(mid):
        vname = models[mid]["vrm"]
        if vname is not None and not (fold_upper_chest and vname == "upperChest"):
            ordered_mids.append(mid)
        for cid in models[mid]["children"]:
            dfs(cid)
    dfs(hips_id)

    mid_to_gltf_idx = {mid: idx for idx, mid in enumerate(ordered_mids)}
    gltf_nodes = []
    human_bones = {}

    for idx, mid in enumerate(ordered_mids):
        m = models[mid]
        vname = m["vrm"]
        human_bones[vname] = {"node": idx}
        if m["parent"] is None:
            t_rest = (m["rest_world_pos"] * hips_scale).tolist()
        else:
            t_rest = (m["rest_world_pos"] - models[m["parent"]]["rest_world_pos"]).tolist()
        node_obj = {"name": vname, "translation": [round(float(x), 6) for x in t_rest]}
        # Re-link children if upperChest was folded
        children_indices = []
        for cid in m["children"]:
            if cid in mid_to_gltf_idx:
                children_indices.append(mid_to_gltf_idx[cid])
            elif fold_upper_chest and models[cid]["vrm"] == "upperChest":
                for gcid in models[cid]["children"]:
                    if gcid in mid_to_gltf_idx:
                        children_indices.append(mid_to_gltf_idx[gcid])
        if children_indices:
            node_obj["children"] = children_indices
        gltf_nodes.append(node_obj)

    # Compute per-bone VRMA local rotations
    bone_rotations = {}
    for mid in vrm_to_mid.values():
        m = models[mid]
        r_order = get_rot_order(m["props"])
        r_pre = get_rot(m["props"], "PreRotation", "xyz")
        r_post_inv = get_rot(m["props"], "PostRotation", "xyz").inv()
        w_p = m["rest_parent_rot"]
        w_b_inv = m["rest_world_rot"].inv()
        if "Lcl Rotation" in m["anim"]:
            eul = eval_curve_node(m["anim"]["Lcl Rotation"], m["props"].get("Lcl Rotation", [0, 0, 0]))
            r_anim = Rotation.from_euler(r_order, eul, degrees=True)
            r_vrma = w_p * r_pre * r_anim * r_post_inv * w_b_inv
            if m["vrm"] in align_offsets:
                r_vrma = align_offsets[m["vrm"]] * r_vrma
            quats = r_vrma.as_quat()
        else:
            quats = np.tile(np.array([0.0, 0.0, 0.0, 1.0]), (num_frames, 1))
        for f in range(1, num_frames):
            if np.dot(quats[f], quats[f - 1]) < 0.0:
                quats[f] = -quats[f]
        if loop:
            quats = slerp_blend_loop(quats)
        bone_rotations[m["vrm"]] = quats

    if fold_upper_chest:
        r_chest = Rotation.from_quat(bone_rotations["chest"])
        r_uc = Rotation.from_quat(bone_rotations["upperChest"])
        q_folded = (r_chest * r_uc).as_quat()
        for f in range(1, num_frames):
            if np.dot(q_folded[f], q_folded[f - 1]) < 0.0:
                q_folded[f] = -q_folded[f]
        bone_rotations["chest"] = q_folded

    # Hips translation
    hips_m = models[hips_id]
    if "Lcl Translation" in hips_m["anim"]:
        hips_t = eval_curve_node(hips_m["anim"]["Lcl Translation"], hips_m["props"].get("Lcl Translation", [0, 0, 0])) * unit_scale
        hips_t = coord_rot.apply(hips_t) * hips_scale
    else:
        hips_t = np.tile(hips_m["rest_world_pos"] * hips_scale, (num_frames, 1))
    if loop and num_frames > 12:
        hips_t[-1] = hips_t[0]

    # Keyframe compression (optional uniform-error mask)
    keep_idx = np.arange(num_frames)
    if compress_tol > 0.0 and num_frames > 4:
        keep = [0]
        last = 0
        for i in range(1, num_frames - 1):
            alpha = (times[i] - times[last]) / max(times[i + 1] - times[last], 1e-9)
            t_interp = (1 - alpha) * hips_t[last] + alpha * hips_t[i + 1]
            err = np.linalg.norm(hips_t[i] - t_interp)
            for vname in bone_rotations:
                q = bone_rotations[vname]
                q_interp = (1 - alpha) * q[last] + alpha * q[i + 1]
                q_interp /= (np.linalg.norm(q_interp) + 1e-12)
                err = max(err, 1.0 - abs(np.dot(q[i], q_interp)))
            if err > compress_tol:
                keep.append(i)
                last = i
        keep.append(num_frames - 1)
        keep_idx = np.array(keep, dtype=int)

    times_out = times[keep_idx]
    hips_t_out = hips_t[keep_idx]

    bin_chunks, buffer_views, accessors, channels, samplers = [], [], [], [], []
    byte_offset = 0

    def add_accessor(arr, acc_type, include_minmax=False):
        nonlocal byte_offset
        raw = arr.astype(np.float32).tobytes()
        pad = (4 - (len(raw) % 4)) % 4
        bin_chunks.append(raw + b"\x00" * pad)
        bv_idx = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": byte_offset, "byteLength": len(raw)})
        byte_offset += len(raw) + pad
        acc = {"bufferView": bv_idx, "componentType": 5126, "count": len(arr), "type": acc_type}
        if include_minmax:
            acc["min"] = [float(np.min(arr))]
            acc["max"] = [float(np.max(arr))]
        acc_idx = len(accessors)
        accessors.append(acc)
        return acc_idx

    time_acc = add_accessor(times_out, "SCALAR", include_minmax=True)
    hips_t_acc = add_accessor(hips_t_out, "VEC3")
    samplers.append({"input": time_acc, "interpolation": "LINEAR", "output": hips_t_acc})
    channels.append({"sampler": 0, "target": {"node": 0, "path": "translation"}})

    for idx, mid in enumerate(ordered_mids):
        vname = models[mid]["vrm"]
        quats_out = bone_rotations[vname][keep_idx]
        rot_acc = add_accessor(quats_out, "VEC4")
        samplers.append({"input": time_acc, "interpolation": "LINEAR", "output": rot_acc})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": idx, "path": "rotation"}})

    bin_data = b"".join(bin_chunks)
    anim_name = Path(fbx_path).stem
    gltf = {
        "asset": {"version": "2.0", "generator": "fbx2vrma.py v2.0"},
        "extensionsUsed": ["VRMC_vrm_animation"],
        "extensions": {
            "VRMC_vrm_animation": {
                "specVersion": "1.0",
                "humanoid": {"humanBones": human_bones},
            }
        },
        "scenes": [{"nodes": [0]}],
        "scene": 0,
        "nodes": gltf_nodes,
        "animations": [{"name": anim_name, "channels": channels, "samplers": samplers}],
        "buffers": [{"byteLength": len(bin_data)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_chunk = json_bytes + b" " * json_pad
    bin_pad = (4 - (len(bin_data) % 4)) % 4
    bin_chunk = bin_data + b"\x00" * bin_pad
    total_len = 12 + 8 + len(json_chunk) + 8 + len(bin_chunk)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_chunk), 0x4E4F534A))
        f.write(json_chunk)
        f.write(struct.pack("<II", len(bin_chunk), 0x004E4942))
        f.write(bin_chunk)

    return {
        "out_path": out_path,
        "bytes": total_len,
        "bones": len(ordered_mids),
        "frames_in": num_frames,
        "frames_out": len(times_out),
        "duration": float(times_out[-1]),
        "a_pose_aligned": list(align_offsets.keys()),
        "upper_chest_folded": fold_upper_chest,
        "hips_scale": round(hips_scale, 4),
    }


def main():
    parser = argparse.ArgumentParser(description="Convert Mixamo FBX animations to VRMA 1.0 (.vrma / .glb)")
    parser.add_argument("input", help="Input .fbx file or directory")
    parser.add_argument("output", help="Output .vrma/.glb file or directory")
    parser.add_argument("--vrm", default=None, help="Optional target .vrm to adapt missing upperChest and hips height")
    parser.add_argument("--fps", type=float, default=None, help="Resample to target FPS (e.g. 30 or 60)")
    parser.add_argument("--loop", action="store_true", help="Blend end frames into start for seamless looping")
    parser.add_argument("--compress", type=float, default=0.0, help="Keyframe pruning tolerance (e.g. 0.0005)")
    args = parser.parse_args()

    in_path = Path(args.input)
    out_path = Path(args.output)

    if in_path.is_dir():
        out_path.mkdir(parents=True, exist_ok=True)
        fbx_files = sorted(in_path.glob("*.fbx"))
        if not fbx_files:
            print(f"No .fbx files found in {in_path}", file=sys.stderr)
            sys.exit(1)
        for f in fbx_files:
            target = out_path / f"{f.stem}.vrma"
            info = convert_fbx_to_vrma(str(f), str(target), args.vrm, args.fps, args.loop, args.compress)
            print(f"Converted {f.name} -> {target.name} ({info['frames_out']} frames, {info['duration']:.2f}s, {info['bytes']} bytes)")
    else:
        info = convert_fbx_to_vrma(str(in_path), str(out_path), args.vrm, args.fps, args.loop, args.compress)
        print(json.dumps(info, indent=2))


if __name__ == "__main__":
    main()