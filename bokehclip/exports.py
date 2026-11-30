"""Export true source pixels and current light-spot evidence."""
from io import BytesIO,StringIO
from zipfile import ZIP_DEFLATED,ZipFile
import csv
import json

from PIL import Image,ImageDraw

from .photo import png


def trace_table(result):
    target=StringIO()
    writer=csv.writer(target)
    writer.writerow(("x_px","y_px","red","green","blue","luma","above_background"))
    for point in result["profile"]:
        writer.writerow((point["x"],point["y"],*point["rgb"],f'{point["brightness"]:.3f}',f'{point["energy"]:.3f}'))
    return target.getvalue().encode()


def proof(image,card,result):
    height,width=image.shape[:2]
    output=Image.new("RGB",(max(430,width),height+84),"#212b48")
    output.paste(Image.fromarray(image),(0,0))
    draw=ImageDraw.Draw(output)
    x0,x1,y0,y1=result["bounds"]
    cfg=card["settings"]
    cx,cy=cfg["center_x"],cfg["center_y"]
    draw.rectangle((x0,y0,x1,y1),outline="#9ed0d9",width=2)
    draw.line((x0,cy,x1,cy),fill="#9ec5d9",width=1)
    signed=card.get("aperture") or {}
    if signed.get("adopted"):
        draw.ellipse((cx-signed["inner_radius"],cy-signed["inner_radius"],
                      cx+signed["inner_radius"],cy+signed["inner_radius"]),outline="#a9c476",width=2)
        draw.ellipse((cx-signed["outer_radius"],cy-signed["outer_radius"],
                      cx+signed["outer_radius"],cy+signed["outer_radius"]),outline="#d9c470",width=2)
    reading=result["reading"]
    if reading:
        r=reading["half_radius"]
        draw.ellipse((cx-r,cy-r,cx+r,cy+r),outline="#f0b68b",width=2)
        x,y=reading["peak_x"],reading["peak_y"]
        draw.ellipse((x-4,y-4,x+4,y+4),outline="#e4efd9",width=2)
        detail=f'Half-energy radius {r} px / summed excess {reading["total_energy"]:.2f}'
    else:
        detail="No light above the chosen background"
    draw.text((14,height+13),f'Source ({cx}, {cy}) / background {cfg["cutoff"]}',fill="#e4eef0")
    draw.text((14,height+35),detail,fill="#e8b284")
    if signed.get("adopted"):
        draw.text((14,height+55),f'Aperture {signed["adopted"]}: {signed["inner_radius"]}/{signed["outer_radius"]} px'
                  f' / forwarded {signed["transmitted_energy"]:.2f} ({100*signed["ratio"]:.1f}%)',fill="#b9d492")
    return png(output)


def package(card,original,image,result):
    memory=BytesIO()
    with ZipFile(memory,"w",ZIP_DEFLATED) as stream:
        stream.writestr("lamp.png",original)
        stream.writestr("reading.json",json.dumps({"card":card,"reading":result["reading"],"radial":result["radial"]},
                                                  ensure_ascii=False,indent=2))
        stream.writestr("bokeh-profile.csv",trace_table(result))
        stream.writestr("bokeh-proof.png",proof(image,card,result))
    return memory.getvalue()
