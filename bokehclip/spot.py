"""Measure the original photographed light spot relative to a fixed background."""
import numpy as np
from PIL import Image,ImageDraw,ImageFont

from image_lab.validation import integer

from .photo import decode, pixels, png, MAX_IMAGE_BYTES


LUMA=np.array([0.2126,0.7152,0.0722])


def settings(value,size):
    width,height=size
    return {
        "center_x":integer(value.get("center_x"),"光点 X",0,width-1),
        "center_y":integer(value.get("center_y"),"光点 Y",0,height-1),
        "radius":integer(value.get("radius"),"取样半宽",1,320),
        "cutoff":integer(value.get("cutoff"),"背景亮度",0,254),
    }


def defaults(size):
    width,height=size
    return settings({"center_x":width//2,"center_y":height//2,"radius":max(1,min(320,min(width,height)//5)),
                     "cutoff":22},size)


def source_bounds(image,config):
    height,width=image.shape[:2]
    x,y,r=(config[key] for key in ("center_x","center_y","radius"))
    return max(0,x-r), min(width-1,x+r), max(0,y-r), min(height-1,y+r)


def point(image,x,y,config):
    rgb=image[y,x]
    luma=float(rgb@LUMA)
    x0,x1,y0,y1=source_bounds(image,config)
    active=x0<=x<=x1 and y0<=y<=y1
    return {"x":x,"y":y,"rgb":rgb.tolist(),"brightness":luma,
            "energy":max(0,luma-config["cutoff"]) if active else None}


def profile(image,config):
    x0,x1,_,_=source_bounds(image,config)
    y=config["center_y"]
    return [point(image,x,y,config) for x in range(x0,x1+1)]


def report(image,config):
    x0,x1,y0,y1=source_bounds(image,config)
    cx,cy=config["center_x"],config["center_y"]
    light=image[y0:y1+1,x0:x1+1] @ LUMA
    weights=np.maximum(0,light-config["cutoff"])
    ys,xs=np.ogrid[y0:y1+1,x0:x1+1]
    radii=np.ceil(np.hypot(xs-cx,ys-cy)).astype(int)
    energy=np.bincount(radii.ravel(),weights=weights.ravel())
    total=float(weights.sum())
    cumulative=np.cumsum(energy)
    radial=[{"r":r,"energy":float(part),"fraction":float(part)/total if total else None}
            for r,part in enumerate(cumulative)]
    reading=None
    if total:
        peak_y,peak_x=np.unravel_index(light.argmax(),light.shape)
        reading={"half_radius":int(np.searchsorted(cumulative,total/2)),"total_energy":total,
                 "centroid_x":float((weights*xs).sum())/total,
                 "centroid_y":float((weights*ys).sum())/total,
                 "peak_x":x0+int(peak_x),"peak_y":y0+int(peak_y),
                 "peak_luma":float(light[peak_y,peak_x])}
    return {"reading":reading,"profile":profile(image,config),"radial":radial,
            "bounds":[x0,x1,y0,y1],"samples":int(weights.size)}


def practice():
    width,height=786,468
    cfg=settings({"center_x":267,"center_y":227,"radius":65,"cutoff":23},(width,height))
    y,x=np.indices((height,width))
    dark=2.7*np.sin(x*.047+y*.12)+1.3*np.sin(x*.46-y*.18)
    first=np.exp(-((x-267)/30)**2-((y-227)/24)**2)
    second=np.exp(-((x-513)/43)**2-((y-244)/34)**2)
    spill=.32*np.exp(-((x-536)/36)**2-((y-252)/19)**2)
    color=np.array([15,22,35])+dark[...,None]+first[...,None]*np.array([102,177,188])
    color+=(second+.48*spill)[...,None]*np.array([189,133,86])
    image=Image.fromarray(color.clip(0,255).astype("uint8"),"RGB")
    draw=ImageDraw.Draw(image)
    draw.text((100,37),"DEFOCUSED LAMPS / SOURCE PROFILE",fill="#9fb7d4",font=ImageFont.load_default(size=14))
    draw.text((100,425),"SIMULATED LAMP PHOTO",fill="#a4b4c8",font=ImageFont.load_default(size=12))
    return image.size,png(image),cfg
