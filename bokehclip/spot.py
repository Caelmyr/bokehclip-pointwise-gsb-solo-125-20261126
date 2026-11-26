"""Measure the original photographed light spot relative to a fixed background."""
import math
import numpy as np
from PIL import Image,ImageDraw,ImageFont

from image_lab.validation import integer,list_value,number,object_value

from .photo import decode, pixels, png, MAX_IMAGE_BYTES


LUMA=np.array([0.2126,0.7152,0.0722])
MAX_BACKGROUND_SAMPLES=12
DEFAULT_BACKGROUND_TOLERANCE=6


def settings(value,size):
    width,height=size
    samples=[]
    seen=set()
    for raw in list_value(value.get("background_samples",[]),"暗处取样点",MAX_BACKGROUND_SAMPLES):
        item=object_value(raw,"暗处取样点")
        x=integer(item.get("x"),"暗处 X",0,width-1)
        y=integer(item.get("y"),"暗处 Y",0,height-1)
        if (x,y) not in seen:
            seen.add((x,y))
            samples.append({"x":x,"y":y})
    adopted=value.get("background")
    if adopted is not None:
        adopted=object_value(adopted,"实测背景")
        adopted={"value":number(adopted.get("value"),"实测背景亮度",0,255),
                 "x":integer(adopted.get("x"),"背景 X",0,width-1),
                 "y":integer(adopted.get("y"),"背景 Y",0,height-1)}
    return {
        "center_x":integer(value.get("center_x"),"光点 X",0,width-1),
        "center_y":integer(value.get("center_y"),"光点 Y",0,height-1),
        "radius":integer(value.get("radius"),"取样半宽",1,320),
        "cutoff":integer(value.get("cutoff"),"背景亮度",0,254),
        "background_tolerance":number(value.get("background_tolerance",DEFAULT_BACKGROUND_TOLERANCE),
                                      "九点亮度差上限",0,255),
        "background_samples":samples,
        "background":adopted,
    }


def defaults(size):
    width,height=size
    return settings({"center_x":width//2,"center_y":height//2,"radius":max(1,min(320,min(width,height)//5)),
                     "cutoff":22},size)


def source_bounds(image,config):
    height,width=image.shape[:2]
    x,y,r=(config[key] for key in ("center_x","center_y","radius"))
    return max(0,x-r), min(width-1,x+r), max(0,y-r), min(height-1,y+r)


def background_level(config):
    adopted=config.get("background")
    return float(adopted["value"]) if adopted else float(config["cutoff"])


def point(image,x,y,config):
    rgb=image[y,x]
    luma=float(rgb@LUMA)
    x0,x1,y0,y1=source_bounds(image,config)
    active=x0<=x<=x1 and y0<=y<=y1
    return {"x":x,"y":y,"rgb":rgb.tolist(),"brightness":luma,
            "energy":max(0.0,luma-background_level(config)) if active else None}


def profile(image,config):
    x0,x1,_,_=source_bounds(image,config)
    y=config["center_y"]
    return [point(image,x,y,config) for x in range(x0,x1+1)]


def report(image,config):
    x0,x1,y0,y1=source_bounds(image,config)
    cx,cy=config["center_x"],config["center_y"]
    level=background_level(config)
    adopted=config.get("background")
    light=image[y0:y1+1,x0:x1+1] @ LUMA
    weights=np.maximum(0,light-level)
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
    return {"background":{"level":level,"measured":adopted is not None,
                          "x":adopted["x"] if adopted else None,
                          "y":adopted["y"] if adopted else None},
            "reading":reading,"profile":profile(image,config),"radial":radial,
            "bounds":[x0,x1,y0,y1],"samples":int(weights.size)}


def window(image,sample,config):
    """Locate the nine pixels of one spot and report why they cannot be used."""
    height,width=image.shape[:2]
    sx,sy=sample["x"],sample["y"]
    if sx-1<0 or sx+1>=width or sy-1<0 or sy+1>=height:
        return False,"九点未全在原照内",[]
    x0,x1,y0,y1=source_bounds(image,config)
    if any(x0<=x<=x1 and y0<=y<=y1 for x in range(sx-1,sx+2) for y in range(sy-1,sy+2)):
        return False,"九点未全在取样框外",[]
    return True,"合格",[(x,y) for x in range(sx-1,sx+2) for y in range(sy-1,sy+2)]


def patch(image,sample,config):
    """Judge one clicked dark spot by the three-by-three source pixels around it."""
    sx,sy=sample["x"],sample["y"]
    result={"x":sx,"y":sy,"valid":False,"reason":"合格","median":None,"spread":None,
            "distance":float(math.hypot(sx-config["center_x"],sy-config["center_y"]))}
    ok,reason,nine=window(image,sample,config)
    if not ok:
        result["reason"]=reason
        return result
    values=[]
    for x,y in nine:
        rgb=image[y,x]
        if int(rgb.min())==0 or int(rgb.max())==255:
            result["reason"]="九点中有0或255的RGB通道"
            return result
        values.append(float(rgb@LUMA))
    spread=max(values)-min(values)
    result.update(median=float(np.median(values)),spread=spread)
    if spread>config["background_tolerance"]+1e-9:
        result["reason"]="九点最大亮度差超过上限"
        return result
    result["valid"]=True
    return result


def assess(image,config):
    """Judge every clicked dark spot and rank the qualifying ones."""
    patches=[patch(image,sample,config) for sample in config.get("background_samples",[])]
    usable=[item for item in patches if item["valid"]]
    tolerance=max(config["background_tolerance"],1e-9)
    def cost(item):
        # Distance in source pixels, penalised by how much of the allowed nine-point
        # spread the patch uses, so a steadier spot can be a little farther away.
        return item["distance"]*(1+item["spread"]/tolerance)
    ordered=sorted(usable,key=lambda item:(cost(item),item["distance"],item["spread"],
                                            item["x"],item["y"]))
    ranked=[{"x":item["x"],"y":item["y"],"value":item["median"],"spread":item["spread"],
             "distance":item["distance"],"score":cost(item)} for item in ordered]
    return {"tolerance":config["background_tolerance"],"usable":bool(usable),
            "adopted":ranked[0] if ranked else None,"ranked":ranked,"patches":patches}


def review(image,config):
    """Keep an adopted background only while its spot still qualifies under current settings."""
    adopted=config.get("background")
    if adopted is not None:
        judged=patch(image,{"x":adopted["x"],"y":adopted["y"]},config)
        config["background"]=({"value":judged["median"],"x":adopted["x"],"y":adopted["y"]}
                              if judged["valid"] else None)
    return config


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
