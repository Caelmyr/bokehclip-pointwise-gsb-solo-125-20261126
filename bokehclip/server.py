"""Serve raw light-spot measurements and photographic preparation."""

from io import BytesIO
import os
from pathlib import Path

from flask import Blueprint, jsonify, render_template, request, send_file, url_for

from image_lab import create_app as preparation_app
from image_lab.validation import Invalid, integer, object_value

from . import exports, spot
from .store import Cards, Orders


def download(data, mime, filename):
    return send_file(BytesIO(data), mimetype=mime, max_age=0, download_name=filename, as_attachment=True)


def create_app(directory=None):
    root = Path(directory or os.environ.get("BOKEHCLIP_DATA", ".bokehclip-data")).resolve()
    desk = preparation_app(root / "prepare")
    cards = Cards(root / "cards")
    orders = Orders(root / "orders", cards)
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
        card, _, result = measurement(key)
        return jsonify(revision=card["revision"], **result)

    @api.get("/cards/<key>/probe")
    def probe(key):
        card = cards.read(key, request.args.get("revision"))
        x = integer(request.args.get("x"), "X", 0, card["width"] - 1)
        y = integer(request.args.get("y"), "Y", 0, card["height"] - 1)
        return jsonify(spot.point(spot.pixels(cards.photo(key)), x, y, card["settings"]))

    @api.get("/cards/<key>/export/profile.csv")
    def profile(key):
        _, _, result = measurement(key)
        return download(exports.trace_table(result), "text/csv", "bokeh-profile.csv")

    @api.post("/cards/<key>/aperture")
    def open_aperture(key):
        return jsonify(cards.aperture(key, object_value(request.get_json(silent=True), "开单设置"))), 201

    @api.get("/orders")
    def order_listing():
        return jsonify(orders=orders.list())

    @api.post("/cards/<key>/orders")
    def open_order(key):
        return jsonify(orders.create(cards.read(key, request.args.get("revision")))), 201

    @api.route("/orders/<key>", methods=["GET", "PATCH"])
    def order(key):
        return jsonify(orders.confirm(key, object_value(request.get_json(silent=True), "确认设置"))
                       if request.method == "PATCH" else orders.read(key))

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
