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


def axis_pair_table(rows):
    target=StringIO()
    writer=csv.writer(target)
    writer.writerow(("axis_x","distance_px","y_px","side","x_px","red","green","blue",
                     "luma","above_background","pair_id"))
    for index,pair in enumerate(rows):
        for side in ("left","right"):
            point=pair[side]
            writer.writerow((pair.get("axis_x",""),pair["distance"],pair["y"],side,
                             point["x"],*point["rgb"],f'{point["brightness"]:.3f}',
                             f'{point["energy"]:.3f}',index))
    return target.getvalue().encode()


def proof(image,card,result):
    height,width=image.shape[:2]
    output=Image.new("RGB",(max(430,width),height+64),"#212b48")
    output.paste(Image.fromarray(image),(0,0))
    draw=ImageDraw.Draw(output)
    x0,x1,y0,y1=result["bounds"]
    cfg=card["settings"]
    cx,cy=cfg["center_x"],cfg["center_y"]
    draw.rectangle((x0,y0,x1,y1),outline="#9ed0d9",width=2)
    draw.line((x0,cy,x1,cy),fill="#9ec5d9",width=1)
    axis=result.get("axis") or {}
    axis_x=axis.get("selected_axis_x")
    if axis_x is not None:
        draw.line((axis_x,y0,axis_x,y1),fill="#f0b68b",width=2)
    reading=result["reading"]
    if reading:
        r=reading["half_radius"]
        draw.ellipse((cx-r,cy-r,cx+r,cy+r),outline="#f0b68b",width=2)
        x,y=reading["peak_x"],reading["peak_y"]
        draw.ellipse((x-4,y-4,x+4,y+4),outline="#e4efd9",width=2)
        detail=f'Half-energy radius {r} px / summed excess {reading["total_energy"]:.2f}'
    else:
        detail="No light above the chosen background"
    if axis_x is not None and axis.get("bias") is not None:
        detail += f' | axis X {axis_x} / pairs {axis.get("pair_count",0)} / R-L bias {axis["bias"]:.4f}'
    draw.text((14,height+13),f'Source ({cx}, {cy}) / background {cfg["cutoff"]}',fill="#e4eef0")
    draw.text((14,height+35),detail,fill="#e8b284")
    return png(output)


def package(card,original,image,result):
    memory=BytesIO()
    with ZipFile(memory,"w",ZIP_DEFLATED) as stream:
        stream.writestr("lamp.png",original)
        stream.writestr("reading.json",json.dumps({"card":card,"reading":result["reading"],
                                                  "radial":result["radial"],"axis":result.get("axis")},
                                                  ensure_ascii=False,indent=2))
        stream.writestr("bokeh-profile.csv",trace_table(result))
        stream.writestr("bokeh-proof.png",proof(image,card,result))
    return memory.getvalue()
