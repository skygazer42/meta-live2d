"""Rebuild MochiStar's continuous knit sleeves and plush ears from its reference.

Run with `py assets/skygazer42-mascot/build_mochistar42_live2d.py`.
The face, torso, atlas size, and Cubism topology stay intact.
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[2]
MODEL = ROOT / "web/public/sentio/characters/free/mochistar-42"
ATLAS = MODEL / "textures/texture_00.png"
SIDES = {
    "left": {
        "shoulder": [510.0, 1260.0], "elbow": [395.0, 1390.0],
        "upper": "ArtMesh", "lower": "ArtMesh6", "box": (220, 1185, 555, 1630),
        "upper_slot": (8, 1380, 408, 1910), "lower_slot": (1730, 8, 2020, 356),
    },
    "right": {
        "shoulder": [1090.0, 1260.0], "elbow": [1205.0, 1390.0],
        "upper": "ArtMesh4", "lower": "ArtMesh7", "box": (1045, 1185, 1380, 1630),
        "upper_slot": (424, 1380, 824, 1910), "lower_slot": (8, 815, 298, 1163),
    },
}
UNUSED_SLOTS = [
    (1218, 815, 1330, 1075), (1346, 815, 1586, 986), (1602, 815, 1842, 984),
    (8, 1179, 268, 1345), (284, 1179, 544, 1345),
    (560, 1179, 688, 1307), (704, 1179, 774, 1249),
]
EARS = {
    "left": {"mesh": "ArtMesh5", "box": (235, 70, 700, 650),
             "slot": (1218, 815, 1586, 1163), "pivot": [421, 440]},
    "right": {"mesh": "JIEMAO", "box": (900, 70, 1370, 650),
              "slot": (1602, 815, 1970, 1163), "pivot": [1180, 440]},
}


def crown_outline():
    # The crown passes beneath the kitten; neither the kitten nor its outline is cut.
    t = np.linspace(0, 1, 180)[:, None]
    left = ((1 - t) ** 3 * [273, 535] + 3 * (1 - t) ** 2 * t * [320, 373]
            + 3 * (1 - t) * t ** 2 * [480, 275] + t ** 3 * [594, 263])
    right = ((1 - t) ** 3 * [1018, 262] + 3 * (1 - t) ** 2 * t * [1160, 274]
             + 3 * (1 - t) * t ** 2 * [1288, 395] + t ** 3 * [1331, 535])
    return [tuple(p) for p in np.concatenate((left, right))]


def ear_art(reference, side, crown):
    rig = EARS[side]
    x0, y0, x1, y1 = rig["box"]
    mask = Image.new("L", reference.size)
    points = [(x, y - 12) for x, y in (crown[:180] if side == "left" else crown[180:])]
    # Retain the complete original ear above the crown, including its soft outer edge.
    polygon = ([(235, 60), (539, 60), (539, 135), (552, 210), (577, 260)]
               + list(reversed(points)) + [(235, 535)]) if side == "left" else (
               [(1043, 60), (1370, 60), (1370, 535)] + list(reversed(points))
               + [(1045, 250), (1048, 210), (1045, 180), (1035, 145)])
    draw = ImageDraw.Draw(mask)
    draw.polygon(polygon, fill=255)
    # Below the ear, the source outline turns into the crown edge; exclude that detached tail.
    draw.rectangle((235, 500, 295, 535) if side == "left" else (1305, 500, 1370, 535), fill=0)
    rgba = np.array(reference)
    rgba[:, :, 3] = np.minimum(rgba[:, :, 3], np.array(mask))
    sprite = Image.fromarray(rgba)
    # Complete the hidden inner edge as well as the downward root, so outward flicks cannot open a gap.
    # Follow the curved crown (shifted inward/upward) so the root meets the sprite seamlessly without
    # leaving a crescent gap or poking past the outer ear contour when perked upward.
    patch = (430, 120, 525, 185) if side == "left" else (1150, 140, 1240, 230)
    root = reference.crop(patch).resize(reference.size, Image.Resampling.BICUBIC)
    crown_arc = [(x, y - 28) for x, y in (crown[:180] if side == "left" else crown[180:])
                 if (295 <= x <= 545 if side == "left" else 1055 <= x <= 1305)]
    extension = (crown_arc + [(552, 210), (680, 285), (675, 500), (500, 640),
                              (335, 560), (295, 535), (278, 500), (275, 485)]
                 if side == "left" else
                 [(1048, 210)] + crown_arc
                 + [(1325, 485), (1322, 500), (1305, 535), (1265, 560),
                    (1100, 640), (925, 500), (920, 285)])
    root_mask = Image.new("L", reference.size)
    ImageDraw.Draw(root_mask).polygon(extension, fill=255)
    root.putalpha(root_mask)
    root.alpha_composite(sprite)
    return root.crop((x0, y0, x1, y1))


def rebuild_crown(reference, atlas):
    crown = crown_outline()
    mask = Image.new("L", reference.size)
    draw = ImageDraw.Draw(mask)
    draw.polygon(crown + [(1390, 600), (210, 600)], fill=255)
    # This tight protection polygon includes every paw, tail and both of the kitten's ears.
    draw.polygon([(546, 142), (542, 103), (551, 81), (577, 72), (641, 86),
                  (676, 64), (725, 59), (763, 21), (801, 10), (826, 25),
                  (845, 69), (904, 70), (965, 95), (1015, 141), (1030, 180),
                  (1035, 210), (1030, 241), (1018, 263), (995, 278), (963, 287),
                  (861, 291), (833, 282),
                  (791, 288), (754, 280), (704, 288), (680, 302), (650, 308),
                  (612, 300), (594, 286), (589, 265), (575, 251), (566, 235),
                  (560, 214), (558, 194), (560, 180), (552, 161)], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(0.65))
    rgba = np.array(reference)
    yy, xx = np.mgrid[:reference.height, :reference.width]
    # The orange ear touches the kitten's dark outline; exclude its warm antialias fringe.
    fringe = (xx < 571) & (yy > 150) & (yy < 260) & (rgba[:, :, 0].astype(int) - rgba[:, :, 1] > 55)
    alpha = np.minimum(rgba[:, :, 3], np.array(mask))
    alpha[fringe] = 0
    head = reference.copy()
    head.putalpha(Image.fromarray(alpha))
    # Repaint only the crown edge. The source knit, beanie brim and kitten stay intact.
    outline = ImageDraw.Draw(head)
    for points in (crown[:180], crown[180:]):
        outline.line(points, fill=(100, 58, 35, 255), width=7)
    sprite = head.crop((210, 10, 1390, 1115)).resize((1040, 791), Image.Resampling.LANCZOS)
    # The lower face has its existing eye/mouth patches; rebuild the upper HEAD from source each run.
    atlas.paste(sprite.crop((0, 0, 1040, 400)), (8, 8))
    return crown


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def arm_art(reference, side):
    # The source's exterior contour and cuff remain intact; only the torso-facing cut is new.
    points = [(220, 1185), (535, 1185), (515, 1260), (493, 1360),
              (468, 1465), (432, 1630), (220, 1630)]
    if side == "right":
        points = [(1600 - x, y) for x, y in points]
    mask = Image.new("L", reference.size)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(1.2))
    rgba = np.array(reference)
    rgba[:, :, 3] = (rgba[:, :, 3].astype(float) * np.array(mask) / 255).astype(np.uint8)
    # Collar pixels belong to the torso, never to a rotating shoulder.
    y, x = np.mgrid[:reference.height, :reference.width]
    collar = (y < 1225) & (rgba[:, :, 0] > 150) & (rgba[:, :, 1] > 100) & (rgba[:, :, 2] < 130)
    rgba[collar, 3] = 0
    return Image.fromarray(rgba)


def remap_mesh(data, box, slot, frame):
    uv = np.array(data["uvs"]).reshape(-1, 2)
    tx = (uv[:, 0] - uv[:, 0].min()) / np.ptp(uv[:, 0])
    ty = (uv[:, 1].max() - uv[:, 1]) / np.ptp(uv[:, 1])
    x0, y0, x1, y1 = box
    sx0, sy0, sx1, sy1 = slot
    positions, uvs = [], []
    for x, y in zip(tx, ty):
        rx, ry = x0 + x * (x1 - x0), y0 + y * (y1 - y0)
        positions.extend([
            round((rx * frame["scale"] + frame["origin"][0] - 515) / 1030, 8),
            round(-(ry * frame["scale"] + frame["origin"][1] - 610) / 1030, 8),
        ])
        uvs.extend([round((sx0 + x * (sx1 - sx0)) / 2048, 8),
                    round(1 - (sy0 + y * (sy1 - sy0)) / 2048, 8)])
    assert len(positions) == len(data["positions"]) == len(uvs)
    return {"positions": positions, "uvs": uvs}


def scale_curve(motion, parameter, factor):
    values = next(c["Segments"] for c in motion["Curves"] if c["Id"] == parameter)
    values[1] = round(values[1] * factor, 6)
    i = 2
    while i < len(values):
        count = 3 if values[i] == 1 else 1
        for offset in range(2, count * 2 + 1, 2):
            values[i + offset] = round(values[i + offset] * factor, 6)
        i += 1 + count * 2
    assert i == len(values)


def main():
    appearance = read_json(MODEL / "appearance.json")
    meshes = read_json(MODEL / "reference-mesh.json")
    reference = Image.open(MODEL / "editable/mochistar-reference.png").convert("RGBA")
    atlas = Image.open(ATLAS).convert("RGBA")
    assert reference.size == (1596, 2052) and atlas.size == (2048, 2048)
    for box in UNUSED_SLOTS:
        atlas.paste((0, 0, 0, 0), box)

    crown = rebuild_crown(reference, atlas)
    for side, rig in EARS.items():
        slot = rig["slot"]
        sx0, sy0, sx1, sy1 = slot
        sprite = ear_art(reference, side, crown).resize((sx1 - sx0, sy1 - sy0), Image.Resampling.LANCZOS)
        atlas.paste(sprite, (sx0, sy0))
        mesh_id = rig["mesh"]
        meshes[mesh_id] = remap_mesh(meshes[mesh_id], rig["box"], slot, appearance["referenceFrame"])
        group = next(g for g in appearance["groups"] if g["mesh"] == mesh_id)
        group.pop("bone", None)
        group.update(name=side + " plush ear / " + mesh_id, follow="HEAD", deformFollow="HEAD",
                     scaleX=1, scaleY=1, offsetX=0, offsetY=0,
                     renderOrder=9 if side == "left" else 10,
                     ear={"side": side, "pivot": rig["pivot"], "height": 350})
    # Removed mechanical pieces must not sample the atlas slots now occupied by ears.
    for group in appearance["groups"]:
        if group.get("bone", {}).get("part") in {"pad", "elbow", "socket", "rest"}:
            mesh = meshes[group["mesh"]]
            mesh["uvs"] = [1611 / 2048, 1 - 1180 / 2048] * (len(mesh["positions"]) // 2)

    for side, rig in SIDES.items():
        art = arm_art(reference, side).crop(rig["box"])
        x0, y0, x1, y1 = rig["box"]
        yy, xx = np.mgrid[y0:y1, x0:x1]
        shoulder, elbow = np.array(rig["shoulder"]), np.array(rig["elbow"])
        axis = (elbow - shoulder) / np.linalg.norm(elbow - shoulder)
        along = (xx - elbow[0]) * axis[0] + (yy - elbow[1]) * axis[1]
        upper_mask = np.clip((55 - along) / 20, 0, 1)
        lower_mask = np.clip((along + 55) / 20, 0, 1)
        assert np.all((upper_mask == 1) | (lower_mask == 1))
        for part, mask in [("upper", upper_mask), ("lower", lower_mask)]:
            rgba = np.array(art)
            rgba[:, :, 3] = (rgba[:, :, 3] * mask).astype(np.uint8)
            slot = rig[part + "_slot"]
            sx0, sy0, sx1, sy1 = slot
            sprite = Image.fromarray(rgba).resize((sx1 - sx0, sy1 - sy0), Image.Resampling.LANCZOS)
            atlas.paste(sprite, (sx0, sy0))
            mesh_id = rig[part]
            meshes[mesh_id] = remap_mesh(meshes[mesh_id], rig["box"], slot, appearance["referenceFrame"])
            group = next(g for g in appearance["groups"] if g["mesh"] == mesh_id)
            group["bone"] = {"side": side, "part": "sleeve", "bendRadius": 85}
            group["renderOrder"] = (-4 if side == "left" else -3) if part == "upper" else (22 if side == "left" else 23)
        arm = appearance["rig"]["arms"][side]
        arm["shoulder"], arm["elbow"] = rig["shoulder"], rig["elbow"]

    atlas.save(ATLAS)
    write_json(MODEL / "reference-mesh.json", meshes)
    write_json(MODEL / "appearance.json", appearance)
    print("Rebuilt knit sleeves, independent plush ears and crown.")


if __name__ == "__main__":
    main()
