"""Choose a concentric light aperture and verify the first installed piece.

The station owns two fixed pieces.  Both are measured in source pixels with
the light point and background already saved on the light-spot card.  A pixel
passes the aperture only when it lies outside the blocked centre (the blocker
boundary itself is blocked) and inside the outer opening (its boundary is
transparent):

    transmitted = cumulative(outer) - cumulative(inner)

Cumulative energy is the card's existing radial reading, so the whole ring is
evaluated in exactly the same background-subtracted units as the card.
"""

from image_lab.validation import Invalid, timestamp

MINIMUM_RATIO = 0.40
TOLERANCE = 0.05
PIECES = (("A", 10, 25), ("B", 18, 32))
MAX_OUTER = max(piece[2] for piece in PIECES)

CONCLUSIONS = {
    "pending": "待核",
    "accepted": "合格",
    "rejected": "退回",
}


def pending(signed, return_card=None, return_name="", note="待装首件后另拍回件，再按整斑实读核签"):
    """A confirmation record that has not been checked yet."""
    return {
        "return_card": return_card,
        "return_name": return_name,
        "signed_energy": float(signed),
        "actual_energy": None,
        "difference": None,
        "tolerance": abs(float(signed)) * TOLERANCE,
        "conclusion": "pending",
        "label": CONCLUSIONS["pending"],
        "note": note,
        "checked_at": None,
    }


def verification(signed, actual, return_card=None, return_name=""):
    """Compare the return card's whole-spot reading with the signed energy."""
    record = pending(signed, return_card, return_name, note="")
    if actual is None:
        record["note"] = "回件卡没有实读"
        return record
    record["checked_at"] = timestamp()
    actual = float(actual)
    difference = abs(actual - float(signed))
    tolerance = record["tolerance"]
    record["actual_energy"] = actual
    record["difference"] = difference
    accepted = difference <= tolerance + 1e-9 * max(1.0, abs(float(signed)))
    record["conclusion"] = "accepted" if accepted else "rejected"
    record["label"] = CONCLUSIONS[record["conclusion"]]
    record["note"] = "差距在签值的5%以内" if accepted else "实读超出签值5%"
    return record


def select(candidates):
    """Take the piece that clears the 40% floor with the most forwarded light."""
    qualified = [candidate for candidate in candidates if candidate["qualified"]]
    return max(qualified, key=lambda candidate: (candidate["ratio"], candidate["inner_radius"]),
               default=None)


def evaluate(image, config):
    """Measure both station pieces against the card's saved light reading."""
    from . import spot

    result = spot.report(image, config)
    reading = result["reading"]
    total = float(reading["total_energy"]) if reading else 0.0
    radial = result["radial"]
    x0, x1, y0, y1 = result["bounds"]
    cx, cy = config["center_x"], config["center_y"]
    if not (x0 <= cx - MAX_OUTER and x1 >= cx + MAX_OUTER
            and y0 <= cy - MAX_OUTER and y1 >= cy + MAX_OUTER):
        raise Invalid(f"量区没有拍进整个外口（半径{MAX_OUTER}px），请扩大取样半宽")

    candidates = []
    for piece, inner, outer in PIECES:
        if len(radial) <= outer:
            raise Invalid(f"量区没有拍进整个外口（半径{MAX_OUTER}px），请扩大取样半宽")
        transmitted = float(radial[outer]["energy"] - radial[inner]["energy"])
        ratio = transmitted / total if total > 0 else None
        candidates.append({
            "piece": piece,
            "inner_radius": inner,
            "outer_radius": outer,
            "transmitted_energy": transmitted,
            "ratio": ratio,
            "qualified": ratio is not None and ratio >= MINIMUM_RATIO,
        })

    adopted = select(candidates)
    return {
        "candidates": candidates,
        "adopted": adopted["piece"] if adopted else None,
        "inner_radius": adopted["inner_radius"] if adopted else None,
        "outer_radius": adopted["outer_radius"] if adopted else None,
        "transmitted_energy": adopted["transmitted_energy"] if adopted else None,
        "ratio": adopted["ratio"] if adopted else None,
        "total_energy": total,
        "minimum_ratio": MINIMUM_RATIO,
        "background": config["cutoff"],
        "center_x": cx,
        "center_y": cy,
        "sampling_radius": config["radius"],
    }
