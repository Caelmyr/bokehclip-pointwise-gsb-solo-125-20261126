"""Serve raw light-spot measurements and photographic preparation."""

from io import BytesIO
import os
from pathlib import Path

from flask import Blueprint, jsonify, render_template, request, send_file, url_for

from image_lab import create_app as preparation_app
from image_lab.validation import Invalid, integer, object_value

from . import exports, spot
from .store import Cards


def download(data, mime, filename):
    return send_file(BytesIO(data), mimetype=mime, max_age=0, download_name=filename, as_attachment=True)


def create_app(directory=None):
    root = Path(directory or os.environ.get("BOKEHCLIP_DATA", ".bokehclip-data")).resolve()
    desk = preparation_app(root / "prepare")
    cards = Cards(root / "cards")
    api = Blueprint("bokehclip", __name__, url_prefix="/bokehclip")

    @desk.get("/")
    def home():
        return render_template("bokehclip.html")

    @api.get("/health")
    def health():
        return jsonify(status="ok", app="bokehclip")

    @api.get("/cards")
    def listing():
        return jsonify(cards=cards.list())

    @api.post("/cards")
    def create():
        request.max_content_length = 20 * 1024 * 1024
        upload = request.files.get("photo")
        if not upload or not upload.filename:
            raise Invalid("请选择灯点原照")
        size, image = spot.decode(upload.stream.read(spot.MAX_IMAGE_BYTES + 1))
        return jsonify(cards.create(request.form.get("name", ""), Path(upload.filename).name[:140],
                                    size, image, spot.defaults(size))), 201

    @api.post("/practice")
    def practice():
        return jsonify(cards.demo()), 201

    @api.route("/cards/<key>", methods=["GET", "PATCH"])
    def card(key):
        return jsonify(cards.update(key, object_value(request.get_json(silent=True), "灯点卡设置"))
                       if request.method == "PATCH" else cards.read(key))

    @api.get("/cards/<key>/capture.png")
    def capture(key):
        return send_file(cards.photo(key), mimetype="image/png", conditional=True)

    def measurement(key):
        card = cards.read(key, request.args.get("revision"))
        image = spot.pixels(cards.photo(key))
        return card, image, spot.report(image, card["settings"])

    @api.get("/cards/<key>/measurement")
    def measurement_json(key):
        card, image, result = measurement(key)
        distance = request.args.get("distance", request.args.get("d"))
        if distance is not None:
            rows = spot.pair_rows_at_distance(image, card["settings"], distance)
            result["distance_lookup"] = {
                "distance": int(distance), "pairs": rows, "count": len(rows),
            }
        return jsonify(revision=card["revision"], **result)

    @api.get("/cards/<key>/probe")
    def probe(key):
        card = cards.read(key, request.args.get("revision"))
        x = integer(request.args.get("x"), "X", 0, card["width"] - 1)
        y = integer(request.args.get("y"), "Y", 0, card["height"] - 1)
        return jsonify(spot.probe(spot.pixels(cards.photo(key)), x, y, card["settings"]))

    def axis_distance_json(key):
        card = cards.read(key, request.args.get("revision"))
        image = spot.pixels(cards.photo(key))
        distance = request.args.get("distance", request.args.get("d"))
        if distance is None:
            raise Invalid("请填写离轴原距离")
        axis_x = request.args.get("axis_x", request.args.get("axis"))
        if axis_x is not None:
            axis_x = integer(axis_x, "竖轴 X", 0, card["width"] - 1)
        rows = spot.pair_rows_at_distance(image, card["settings"], distance, axis_x)
        y = request.args.get("y")
        if y is not None:
            y = integer(y, "Y", 0, card["height"] - 1)
            rows = [row for row in rows if row["y"] == y]
        adopted = spot.axis_analysis(image, card["settings"])
        pair = rows[0] if len(rows) == 1 else None
        return jsonify(axis_x=axis_x if axis_x is not None else adopted["selected_axis_x"],
                       distance=integer(distance, "离轴距离", 1, 2000),
                       y=y if y is not None else None,
                       count=len(rows), pairs=rows, rows=rows,
                       pair=pair, left=pair["left"] if pair else None,
                       right=pair["right"] if pair else None)

    api.add_url_rule("/cards/<key>/axis-distance", "axis_distance", axis_distance_json)
    api.add_url_rule("/cards/<key>/axis-lookup", "axis_lookup", axis_distance_json,
                     methods=["GET"])
    api.add_url_rule("/cards/<key>/distance", "distance_lookup", axis_distance_json,
                     methods=["GET"])
    api.add_url_rule("/cards/<key>/pairs-at-distance", "pairs_at_distance",
                     axis_distance_json, methods=["GET"])
    api.add_url_rule("/cards/<key>/pair-lookup", "pair_lookup",
                     axis_distance_json, methods=["GET"])

    @api.get("/cards/<key>/axis")
    @api.get("/cards/<key>/symmetry")
    def axis_report(key):
        card = cards.read(key, request.args.get("revision"))
        image = spot.pixels(cards.photo(key))
        result = spot.axis_analysis(image, card["settings"])
        distance = request.args.get("distance", request.args.get("d"))
        if distance is not None:
            rows = spot.pair_rows_at_distance(image, card["settings"], distance)
            lookup = {"distance": int(distance), "count": len(rows), "pairs": rows, "rows": rows}
            result["distance_lookup"] = lookup
            result["lookup"] = lookup
        return jsonify(result)

    @api.get("/cards/<key>/export/profile.csv")
    def profile(key):
        _, _, result = measurement(key)
        return download(exports.trace_table(result), "text/csv", "bokeh-profile.csv")

    @api.get("/cards/<key>/export/axis-pairs.csv")
    def axis_pairs_csv(key):
        card, image, _ = measurement(key)
        rows = spot.all_pair_rows(image, card["settings"])
        return download(exports.axis_pair_table(rows), "text/csv", "bokeh-axis-pairs.csv")

    @api.get("/cards/<key>/export/proof.png")
    def proof(key):
        card, image, result = measurement(key)
        return download(exports.proof(image, card, result), "image/png", "bokeh-proof.png")

    @api.get("/cards/<key>/export/observation.zip")
    def bundle(key):
        card, image, result = measurement(key)
        package = exports.package(card, cards.photo(key).read_bytes(), image, result)
        return download(package, "application/zip", f"bokehclip-r{card['revision']}.zip")

    @api.post("/cards/<key>/prepare")
    def prepare(key):
        card = cards.read(key, request.args.get("revision"))
        image = spot.pixels(cards.photo(key)).astype("float32") / 255
        services = desk.extensions
        asset = services["assets"].put(image, card["photo_name"])
        project = services["store"].create(f'{card["name"]} · 原片准备')
        services["frames"].add(project["id"], project["revision"], [asset["id"]])
        return jsonify(url=url_for("index", project=project["id"])), 201

    desk.register_blueprint(api)
    return desk
