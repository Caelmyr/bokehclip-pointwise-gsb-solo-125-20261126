"""Measure the original photographed light spot relative to a fixed background."""
import numpy as np
from PIL import Image,ImageDraw,ImageFont

from image_lab.validation import integer

from .photo import decode, pixels, png, MAX_IMAGE_BYTES


LUMA=np.array([0.2126,0.7152,0.0722])


def settings(value,size):
    width,height=size
    shift=value.get("peak_offset",value.get("radius",width-1))
    return {
        "center_x":integer(value.get("center_x"),"光点 X",0,width-1),
        "center_y":integer(value.get("center_y"),"光点 Y",0,height-1),
        "radius":integer(value.get("radius"),"取样半宽",1,320),
        "cutoff":integer(value.get("cutoff"),"背景亮度",0,254),
        "peak_offset":integer(shift,"峰位最大偏移",0,width-1),
    }


def defaults(size):
    width,height=size
    radius=max(1,min(320,min(width,height)//5))
    return settings({"center_x":width//2,"center_y":height//2,"radius":radius,
                     "peak_offset":radius,"cutoff":22},size)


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


def channel_band(line,values,background,start,stop,peak):
    half=(values[peak]+background)/2
    left=peak
    while left-1>=start and values[left-1]>=half:
        left-=1
    right=peak
    while right+1<=stop and values[right+1]>=half:
        right+=1
    if left==start or right==stop:
        return None
    around=line[left-1:right+2]
    if ((around<=0)|(around>=255)).any():
        return None
    edge=min(int(values[left]-values[left-1]),int(values[right]-values[right+1]))
    return {"peak":int(peak),"left":int(left),"right":int(right),
            "width":int(right-left+1),"half":float(half),"edge":edge,
            "peak_value":int(values[peak]),
            "left_rgb":line[left].tolist(),"right_rgb":line[right].tolist()}


def select_peak(line,values,background,start,stop,center,candidates):
    scored=[]
    for x in candidates:
        band=channel_band(line,values,background,start,stop,x)
        if band is not None:
            scored.append(((abs(x-center),-band["edge"],-band["peak_value"],x),band))
    return min(scored,key=lambda item:item[0])[1] if scored else None


def line_bands(image,config):
    x0,x1,_,_=source_bounds(image,config)
    y=config["center_y"]
    limit=config.get("peak_offset",config["radius"])
    line=image[y]
    background=float(config["cutoff"])
    columns={"red":line[:,0].astype(int),"blue":line[:,2].astype(int)}
    channels={}
    for name,values in columns.items():
        near=[x for x in range(x0+1,x1)
              if values[x]>background and values[x]>values[x-1] and values[x]>values[x+1]
              and abs(x-config["center_x"])<=limit]
        channels[name]=select_peak(line,values,background,x0,x1,config["center_x"],near)
    return {"x0":x0,"x1":x1,"y":y,"channels":channels}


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
            "bands":line_bands(image,config),"bounds":[x0,x1,y0,y1],"samples":int(weights.size)}


def practice():
    width,height=786,468
    cfg=settings({"center_x":267,"center_y":227,"radius":65,"cutoff":23,"peak_offset":65},(width,height))
    y,x=np.indices((height,width))
    dark=2.7*np.sin(x*.047+y*.12)+1.3*np.sin(x*.46-y*.18)
    red=np.exp(-((x-267)/30)**2-((y-227)/24)**2)
    cool=np.exp(-((x-267.5)/26)**2-((y-227)/24)**2)
    second=np.exp(-((x-513)/43)**2-((y-244)/34)**2)
    spill=.32*np.exp(-((x-536)/36)**2-((y-252)/19)**2)
    color=np.array([15,22,35])+dark[...,None]+red[...,None]*np.array([102,0,0])
    color+=cool[...,None]*np.array([0,177,188])
    color+=(second+.48*spill)[...,None]*np.array([189,133,86])
    image=Image.fromarray(color.clip(0,255).astype("uint8"),"RGB")
    draw=ImageDraw.Draw(image)
    draw.text((100,37),"DEFOCUSED LAMPS / SOURCE PROFILE",fill="#9fb7d4",font=ImageFont.load_default(size=14))
    draw.text((100,425),"SIMULATED LAMP PHOTO",fill="#a4b4c8",font=ImageFont.load_default(size=12))
    return image.size,png(image),cfg
