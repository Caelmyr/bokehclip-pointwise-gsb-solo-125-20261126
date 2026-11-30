"""Save immutable light photos, source-relative measurement preferences, and aperture orders."""

import json
from pathlib import Path
from threading import RLock
from uuid import uuid4

from image_lab.validation import Conflict, Invalid, identifier, integer, object_value, text, timestamp

from . import aperture, spot


class Cards:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()

    def folder(self, key):
        folder = self.root / identifier(key)
        if not (folder / "card.json").is_file():
            raise Invalid("没有找到这份灯点卡")
        return folder

    def read(self, key, revision=None):
        with self.lock:
            card = json.loads((self.folder(key) / "card.json").read_text())
            if revision is not None and integer(revision, "工作版本", 1) != card["revision"]:
                raise Conflict("灯点卡已经改动，请重新打开")
            return card

    @staticmethod
    def commit(folder, card):
        stage = folder / (uuid4().hex + ".tmp")
        stage.write_text(json.dumps(card, ensure_ascii=False, allow_nan=False))
        stage.replace(folder / "card.json")

    def list(self):
        with self.lock:
            rows = []
            for path in self.root.glob("*/card.json"):
                card = json.loads(path.read_text())
                rows.append({**{key: card[key] for key in ("id", "name", "synthetic", "revision")},
                             "modified_ns": path.stat().st_mtime_ns})
            return sorted(rows, key=lambda row: (-row["modified_ns"], row["id"]))

    def create(self, name, title, size, data, config, synthetic=False):
        name = text(name, "灯点卡名称", 80, False)
        title = text(title, "原片名称", 140, False)
        with self.lock:
            if len(self.list()) >= 150:
                raise Invalid("灯点卡库已达150份")
            key = uuid4().hex
            folder = self.root / key
            folder.mkdir()
            (folder / "capture.png").write_bytes(data)
            card = {"id": key, "revision": 1, "name": name, "photo_name": title, "synthetic": synthetic,
                    "width": size[0], "height": size[1], "settings": config}
            self.commit(folder, card)
            return card

    def demo(self):
        size, image, config = spot.practice()
        return self.create("练习 · 双灯点散景", "合成灯点.png", size, image, config, synthetic=True)

    def update(self, key, value):
        with self.lock:
            card = self.read(key, integer(value.get("revision"), "工作版本", 1))
            incoming = object_value(value.get("settings", {}), "灯点设置")
            config = spot.settings({**card["settings"], **incoming}, (card["width"], card["height"]))
            changed = config != card["settings"]
            card.update(name=text(value.get("name", card["name"]), "灯点卡名称", 80, False),
                        settings=config, revision=card["revision"] + 1)
            if changed and card.get("aperture"):
                card["aperture"] = {**self.open_aperture(card), "opened_at": timestamp()}
            self.commit(self.folder(key), card)
            return card

    def open_aperture(self, card):
        """Evaluate both station pieces against this card's own light reading."""
        return aperture.evaluate(spot.pixels(self.photo(card["id"])), card["settings"])

    def aperture(self, key, value):
        with self.lock:
            card = self.read(key, integer(value.get("revision"), "工作版本", 1))
            card["aperture"] = {**self.open_aperture(card), "opened_at": timestamp()}
            card["revision"] += 1
            self.commit(self.folder(key), card)
            return card

    def photo(self, key):
        return self.folder(key) / "capture.png"


class Orders:
    """Aperture work orders kept beside the light-spot card they came from."""

    def __init__(self, root, cards):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.cards = cards
        self.lock = RLock()

    def folder(self, key):
        folder = self.root / identifier(key)
        if not (folder / "order.json").is_file():
            raise Invalid("没有找到这张光阑工单")
        return folder

    def read(self, key, revision=None):
        with self.lock:
            order = json.loads((self.folder(key) / "order.json").read_text())
            if revision is not None and integer(revision, "工作版本", 1) != order["revision"]:
                raise Conflict("光阑工单已经改动，请重新打开")
            return order

    @staticmethod
    def commit(folder, order):
        stage = folder / (uuid4().hex + ".tmp")
        stage.write_text(json.dumps(order, ensure_ascii=False, allow_nan=False))
        stage.replace(folder / "order.json")

    def list(self):
        with self.lock:
            rows = []
            for path in self.root.glob("*/order.json"):
                order = json.loads(path.read_text())
                rows.append({key: order.get(key) for key in
                             ("id", "revision", "created_at", "card", "card_name", "state", "piece",
                              "inner_radius", "outer_radius", "signed_energy", "ratio")})
            return sorted(rows, key=lambda row: row["created_at"] or "", reverse=True)

    def create(self, card):
        signed = card.get("aperture")
        if not signed:
            raise Invalid("这张灯点卡还没有开出光阑")
        if not signed.get("adopted"):
            raise Invalid("两副光阑都不够亮（不到原实能量的40%），不开单")
        with self.lock:
            latest = next((row for row in self.list() if row["card"] == card["id"]), None)
            if (latest and latest["piece"] == signed["adopted"]
                    and latest["inner_radius"] == signed["inner_radius"]
                    and latest["outer_radius"] == signed["outer_radius"]
                    and latest["signed_energy"] == signed["transmitted_energy"]):
                return self.read(latest["id"])
            if len(self.list()) >= 150:
                raise Invalid("光阑工单库已达150份")
            key = uuid4().hex
            folder = self.root / key
            folder.mkdir()
            order = {"id": key, "revision": 1, "created_at": timestamp(), "card": card["id"],
                     "card_name": card["name"], "state": "installed", "piece": signed["adopted"],
                     "inner_radius": signed["inner_radius"], "outer_radius": signed["outer_radius"],
                     "signed_energy": signed["transmitted_energy"], "ratio": signed["ratio"],
                     "background": signed["background"], "center": [signed["center_x"], signed["center_y"]],
                     "confirmation": aperture.pending(signed["transmitted_energy"])}
            self.commit(folder, order)
            return order

    def confirm(self, key, value):
        with self.lock:
            order = self.read(key, integer(value.get("revision"), "工作版本", 1))
            return_card = value.get("return_card")
            if not isinstance(return_card, str) or not return_card.strip():
                order["confirmation"] = aperture.pending(order["signed_energy"], note="没有本次回件")
                order["state"] = "pending"
                order["revision"] += 1
                self.commit(self.folder(key), order)
                return order

            returned = self.cards.read(return_card)
            if returned["id"] == order["card"]:
                raise Invalid("回件卡不能是开出这张工单的原灯点卡")
            reading = spot.report(spot.pixels(self.cards.photo(returned["id"])), returned["settings"])["reading"]
            order["confirmation"] = aperture.verification(
                order["signed_energy"], reading["total_energy"] if reading else None,
                return_card, returned["name"])
            order["state"] = order["confirmation"]["conclusion"]
            order["revision"] += 1
            self.commit(self.folder(key), order)
            return order

