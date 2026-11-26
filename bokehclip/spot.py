"""Measure the original photographed light spot relative to a fixed background."""
import re

import numpy as np
from PIL import Image,ImageDraw,ImageFont

from image_lab.validation import integer

from .photo import decode, pixels, png, MAX_IMAGE_BYTES


LUMA=np.array([0.2126,0.7152,0.0722])

_AXIS_KEYS=("axis_xs","candidate_axes","axis_candidates","candidate_xs","axes",
            "axis_choices","vertical_axes","symmetry_axes","axis_options",
            "axis_x","vertical_axis_x","axis")
_MIN_PAIR_KEYS=("min_pairs","minimum_pairs","pair_min","min_pair_count",
                "minimum_pair_count","required_pairs","min_real_pairs","pair_limit",
                "min_pair","minimum_pair")


def _first(value,keys,default=None):
    for key in keys:
        if key in value and value[key] is not None:
            return value[key]
    return default


def parse_axis_xs(raw,size):
    """Parse the user's original-X candidate vertical axes."""
    width,height=size
    if raw is None or raw=="":
        return []
    if isinstance(raw,str):
        tokens=[token for token in re.split(r"[\s,，;；|/]+",raw.strip()) if token]
        values=[integer(token,"备选竖轴 X",0,width-1) for token in tokens]
    elif isinstance(raw,(int,np.integer)) and not isinstance(raw,bool):
        values=[integer(raw,"备选竖轴 X",0,width-1)]
    elif isinstance(raw,(list,tuple,set)):
        if len(raw)>100:
            from image_lab.validation import Invalid
            raise Invalid("备选竖轴最多100个")
        values=[integer(item,"备选竖轴 X",0,width-1) for item in raw]
    else:
        from image_lab.validation import Invalid
        raise Invalid("备选竖轴 X 要用逗号或空格分隔的原片整数 X")
    if len(values)>100:
        from image_lab.validation import Invalid
        raise Invalid("备选竖轴最多100个")
    # Duplicate axes would only repeat the same evidence.
    return list(dict.fromkeys(int(x) for x in values))


def canonical_input(raw):
    """Map external setting spellings to the canonical persisted keys."""
    data=dict(raw)
    if data.get("axis_xs") is None:
        for key in _AXIS_KEYS:
            if key in data and data[key] is not None:
                data["axis_xs"]=data[key]
                break
    if data.get("min_pairs") is None:
        for key in _MIN_PAIR_KEYS:
            if key in data and data[key] is not None:
                data["min_pairs"]=data[key]
                break
    return data


def settings(value,size):
    width,height=size
    center_x=integer(value.get("center_x"),"光点 X",0,width-1)
    center_y=integer(value.get("center_y"),"光点 Y",0,height-1)
    radius=integer(value.get("radius"),"取样半宽",1,320)
    cutoff=integer(value.get("cutoff"),"背景亮度",0,254)
    axis_xs=parse_axis_xs(_first(value,_AXIS_KEYS,[]),size)
    min_pairs=integer(_first(value,_MIN_PAIR_KEYS,1),"最少实对数",1)
    config={
        "center_x":center_x,
        "center_y":center_y,
        "radius":radius,
        "cutoff":cutoff,
        "axis_xs":axis_xs,
        "min_pairs":min_pairs,
        # Read-only compatibility spellings for API/UI callers.
        "candidate_axes":axis_xs,
        "axis_candidates":axis_xs,
        "minimum_pairs":min_pairs,
    }
    return config


def defaults(size):
    width,height=size
    cx,cy=width//2,height//2
    radius=max(1,min(320,min(width,height)//5))
    offsets=(-8,-4,-2,0,2,4,8)
    axis_xs=[]
    for offset in offsets:
        x=cx+offset
        if 0 <= x < width and x not in axis_xs:
            axis_xs.append(x)
    return settings({"center_x":cx,"center_y":cy,"radius":radius,
                     "cutoff":22,"axis_xs":axis_xs,"min_pairs":20},size)


def source_bounds(image,config):
    height,width=image.shape[:2]
    x,y,r=(config[key] for key in ("center_x","center_y","radius"))
    return max(0,x-r), min(width-1,x+r), max(0,y-r), min(height-1,y+r)


def point(image,x,y,config):
    rgb=image[y,x]
    luma=float(rgb@LUMA)
    x0,x1,y0,y1=source_bounds(image,config)
    active=x0<=x<=x1 and y0<=y<=y1
    return {"x":int(x),"y":int(y),"rgb":[int(v) for v in rgb.tolist()],"brightness":luma,
            "energy":max(0,luma-config["cutoff"]) if active else None}


def profile(image,config):
    x0,x1,_,_=source_bounds(image,config)
    y=config["center_y"]
    return [point(image,x,y,config) for x in range(x0,x1+1)]


def _empty_axis_candidate(axis_x,center_x,min_pairs):
    distance=abs(int(axis_x)-int(center_x))
    return {
        "axis_x":int(axis_x),"x":int(axis_x),
        "distance_to_center":int(distance),"center_distance":int(distance),
        "pair_count":0,"pairs":0,"count":0,
        "eligible":False,"qualified":False,
        "left_energy":0.0,"right_energy":0.0,"total_energy":0.0,
        "left":0.0,"right":0.0,"left_total":0.0,"right_total":0.0,
        "bias":None,"balance":None,"direction":"none",
        "min_pairs":int(min_pairs),
        "score":None,
    }


def axis_candidate(image,config,axis_x,*,distances=False):
    """Collect exact equal-distance pixel pairs for one vertical original-X axis."""
    x0,x1,y0,y1=source_bounds(image,config)
    axis_x=int(axis_x)
    min_pairs=int(config.get("min_pairs",_first(config,_MIN_PAIR_KEYS,1)))
    result=_empty_axis_candidate(axis_x,config["center_x"],min_pairs)

    max_distance=max(0,min(axis_x-x0,x1-axis_x)) if x0 <= axis_x <= x1 else 0
    result["max_distance"]=int(max_distance)
    if max_distance <= 0:
        result["distances"]=[]
        return result

    ys=np.arange(y0,y1+1,dtype=int)
    ds=np.arange(1,max_distance+1,dtype=int)
    left_x=axis_x-ds
    right_x=axis_x+ds
    # Shape: [original Y, original distance]. No interpolation or resampling.
    left_rgb=image[ys[:,None],left_x[None,:],:]
    right_rgb=image[ys[:,None],right_x[None,:],:]
    left_luma=left_rgb@LUMA
    right_luma=right_rgb@LUMA
    cutoff=float(config["cutoff"])
    left_excess=left_luma-cutoff
    right_excess=right_luma-cutoff
    left_energy=np.maximum(0.0,left_excess)
    right_energy=np.maximum(0.0,right_excess)
    left_real=np.all((left_rgb>0)&(left_rgb<255),axis=2)
    right_real=np.all((right_rgb>0)&(right_rgb<255),axis=2)
    brighter=(left_luma>cutoff)|(right_luma>cutoff)
    mask=left_real&right_real&brighter

    count=int(mask.sum())
    left_total=float((left_energy*mask).sum())
    right_total=float((right_energy*mask).sum())
    total=left_total+right_total
    bias=(right_total-left_total)/total if total>0 else None
    center_distance=result["distance_to_center"]
    # A transparent compromise: enough pairs is the gate; after that reward
    # pair yield and penalize displacement from the chosen source light point.
    score=(count/(center_distance+1.0)) if count>=min_pairs else None
    result.update({
        "pair_count":count,"pairs":count,"count":count,
        "eligible":count>=min_pairs,"qualified":count>=min_pairs,
        "left_energy":left_total,"right_energy":right_total,
        "total_energy":total,
        "left":left_total,"right":right_total,
        "left_total":left_total,"right_total":right_total,
        "bias":bias,"balance":bias,
        "direction":_direction(bias),
        "score":score,
    })

    if distances:
        counts=mask.sum(axis=0)
        left_by_d=(left_energy*mask).sum(axis=0)
        right_by_d=(right_energy*mask).sum(axis=0)
        left_cum=np.cumsum(left_by_d)
        right_cum=np.cumsum(right_by_d)
        rows=[]
        for i,d in enumerate(ds):
            rows.append({
                "distance":int(d),"d":int(d),
                "pair_count":int(counts[i]),"pairs":int(counts[i]),
                "left_energy":float(left_by_d[i]),
                "right_energy":float(right_by_d[i]),
                "left":float(left_by_d[i]),
                "right":float(right_by_d[i]),
                "left_total":float(left_cum[i]),
                "right_total":float(right_cum[i]),
                "left_value":float(left_by_d[i]),
                "right_value":float(right_by_d[i]),
                "left_cumulative":float(left_cum[i]),
                "right_cumulative":float(right_cum[i]),
            })
        result["distances"]=rows
    return result


def _direction(bias):
    if bias is None:
        return "none"
    if bias>0:
        return "right"
    if bias<0:
        return "left"
    return "balanced"


def choose_axis(candidates,center_x=None):
    """Adopt an eligible axis, balancing nearness and number of real pairs."""
    eligible=[c for c in candidates if c.get("eligible")]
    if not eligible:
        return None
    max_pairs=max(int(c["pair_count"]) for c in eligible)
    max_distance=max(int(c["distance_to_center"]) for c in eligible)
    # Normalize both considerations to [0,1].  This gives an explicit,
    # deterministic balance; pair count and coordinate break exact ties.
    for candidate in eligible:
        pair_score=int(candidate["pair_count"])/max(1,max_pairs)
        near_score=1.0-int(candidate["distance_to_center"])/(max_distance+1)
        candidate["score"]=pair_score+near_score

    def key(c):
        # Stable sorting preserves the caller's X-list order for a true tie.
        return (-float(c.get("score") or 0.0),-int(c["pair_count"]),
                int(c["distance_to_center"]))
    return sorted(eligible,key=key)[0]


def axis_analysis(image,config):
    raw_axes=_first(config,_AXIS_KEYS,[])
    axes=parse_axis_xs(raw_axes,(image.shape[1],image.shape[0]))
    min_pairs=int(config.get("min_pairs",_first(config,_MIN_PAIR_KEYS,1)))
    candidates=[axis_candidate(image,config,x) for x in axes]
    adopted=choose_axis(candidates,config.get("center_x"))
    selected_x=adopted["axis_x"] if adopted else None

    selected=None
    distances=[]
    by_distance={}
    if selected_x is not None:
        selected=axis_candidate(image,config,selected_x,distances=True)
        distances=selected.pop("distances",[])
        by_distance={str(row["distance"]):row for row in distances}
        # Keep the adopted candidate's ranking fields on the detailed object.
        for key in ("score","eligible","qualified","distance_to_center","center_distance"):
            if adopted and key in adopted:
                selected[key]=adopted[key]

    total_left=selected["left_energy"] if selected else 0.0
    total_right=selected["right_energy"] if selected else 0.0
    pair_count=selected["pair_count"] if selected else 0
    bias=selected["bias"] if selected else None
    return {
        "axis":selected_x,
        "axis_x":selected_x,
        "selected_axis_x":selected_x,
        "adopted_axis_x":selected_x,
        "chosen_axis_x":selected_x,
        "selected_axis":selected_x,
        "adopted_axis":selected_x,
        "chosen_axis":selected_x,
        "min_pairs":min_pairs,
        "minimum_pairs":min_pairs,
        "candidate_xs":axes,
        "axis_xs":axes,
        "candidate_axes":axes,
        "axis_candidates":axes,
        "candidates":candidates,
        "axes":candidates,
        "selected":selected,
        "choice":adopted,
        "distances":distances,
        "axis_distances":distances,
        "distance_values":distances,
        "by_distance":by_distance,
        "distance_index":by_distance,
        "values_by_distance":by_distance,
        "pair_count":selected["pair_count"] if selected else 0,
        "pairs":selected["pair_count"] if selected else 0,
        "count":selected["pair_count"] if selected else 0,
        "left_energy":selected["left_energy"] if selected else 0.0,
        "right_energy":selected["right_energy"] if selected else 0.0,
        "left":selected["left_energy"] if selected else 0.0,
        "right":selected["right_energy"] if selected else 0.0,
        "left_total":selected["left_energy"] if selected else 0.0,
        "right_total":selected["right_energy"] if selected else 0.0,
        "total_energy":selected["total_energy"] if selected else 0.0,
        "bias":selected["bias"] if selected else None,
        "balance":selected["bias"] if selected else None,
        "asymmetry":selected["bias"] if selected else None,
        "direction":selected["direction"] if selected else "none",
    }


def pair_rows_at_distance(image,config,distance,axis_x=None):
    """Return exact valid pixel pairs at one original distance from the axis."""
    x0,x1,y0,y1=source_bounds(image,config)
    if axis_x is None:
        adopted=axis_analysis(image,config)
        axis_x=adopted["selected_axis_x"]
        if axis_x is None:
            return []
    axis_x=int(axis_x)
    distance=integer(distance,"离轴距离",1,max(1,max(abs(axis_x-x0),abs(x1-axis_x),1)))
    left_x=axis_x-distance
    right_x=axis_x+distance
    if not (x0<=left_x<right_x<=x1):
        return []
    rows=[]
    cutoff=float(config["cutoff"])
    for y in range(y0,y1+1):
        left_rgb=image[y,left_x]
        right_rgb=image[y,right_x]
        left_luma=float(left_rgb@LUMA)
        right_luma=float(right_rgb@LUMA)
        left_safe=bool(np.all((left_rgb>0)&(left_rgb<255)))
        right_safe=bool(np.all((right_rgb>0)&(right_rgb<255)))
        if not (left_safe and right_safe and (left_luma>cutoff or right_luma>cutoff)):
            continue
        left=point(image,left_x,y,config)
        right=point(image,right_x,y,config)
        rows.append({
            "axis_x":int(axis_x),"distance":distance,"d":distance,"y":int(y),
            "left":left,"right":right,
            "left_point":left,"right_point":right,
            "left_x":left["x"],"right_x":right["x"],
            "left_y":int(y),"right_y":int(y),
            "left_rgb":left["rgb"],"right_rgb":right["rgb"],
            "left_brightness":left["brightness"],"right_brightness":right["brightness"],
            "left_luma":left["brightness"],"right_luma":right["brightness"],
            "left_value":left["brightness"],"right_value":right["brightness"],
            "left_energy":left["energy"],"right_energy":right["energy"],
            "values":[left,right],"pixels":[left,right],
            "energy_difference":right["energy"]-left["energy"],
        })
    return rows


def all_pair_rows(image,config,axis_x=None):
    """All adopted real pairs, mainly for evidence export."""
    if axis_x is None:
        axis_x=axis_analysis(image,config)["selected_axis_x"]
    if axis_x is None:
        return []
    x0,x1,_,_=source_bounds(image,config)
    axis_x=int(axis_x)
    max_distance=max(0,min(axis_x-x0,x1-axis_x)) if x0<=axis_x<=x1 else 0
    rows=[]
    for distance in range(1,max_distance+1):
        rows.extend(pair_rows_at_distance(image,config,distance,axis_x))
    return rows


def _counterpart(image,x,y,config):
    """Find the adopted-axis real mirror pair containing an original pixel."""
    adopted=axis_analysis(image,config)
    axis_x=adopted["selected_axis_x"]
    false_aliases={"corresponding_point":None,"mirror_point":None,"partner":None,"match":None}
    if axis_x is None:
        return {"paired":False,"has_counterpart":False,"counterpart":None,
                "real_counterpart":None,"axis_x":None,"reason":"no_adopted_axis",**false_aliases}
    x,y=int(x),int(y)
    x0,x1,y0,y1=source_bounds(image,config)
    if not (x0<=x<=x1 and y0<=y<=y1):
        return {"paired":False,"has_counterpart":False,"counterpart":None,
                "real_counterpart":None,"axis_x":axis_x,"reason":"outside_box",**false_aliases}
    distance=abs(x-axis_x)
    if distance==0:
        return {"paired":False,"has_counterpart":False,"counterpart":None,
                "real_counterpart":None,"axis_x":axis_x,"distance":0,
                "reason":"axis_pixel_excluded",**false_aliases}
    mirror_x=2*axis_x-x
    left_x=min(x,mirror_x)
    right_x=max(x,mirror_x)
    rows=pair_rows_at_distance(image,config,distance,axis_x)
    match=next((row for row in rows if row["y"]==y and
                row["left"]["x"]==left_x and row["right"]["x"]==right_x),None)
    if match is None:
        return {"paired":False,"has_counterpart":False,"counterpart":None,
                "real_counterpart":None,"axis_x":axis_x,"distance":distance,
                "mirror_x":int(mirror_x),"reason":"not_real_pair",**false_aliases}
    side="left" if x==left_x else "right"
    counterpart_point=match["right"] if side=="left" else match["left"]
    return {
        "paired":True,"has_counterpart":True,"has_real_counterpart":True,
        "counterpart":counterpart_point,"real_counterpart":counterpart_point,
        "matched_point":counterpart_point,"mirror":counterpart_point,
        "corresponding_point":counterpart_point,"mirror_point":counterpart_point,
        "partner":counterpart_point,"match":counterpart_point,
        "axis_x":axis_x,"distance":distance,"pair_distance":distance,
        "side":side,"pair_y":y,
        "left":match["left"],"right":match["right"],
        "left_energy":match["left_energy"],"right_energy":match["right_energy"],
    }


def counterpart(image,x,y,config):
    result=_counterpart(image,x,y,config)
    paired=bool(result.get("paired"))
    return {**result,"real_pair":paired,"has_real_pair":paired,
            "is_paired":paired,"has_real_mirror":paired}


def probe(image,x,y,config):
    reading=point(image,x,y,config)
    mirror=counterpart(image,x,y,config)
    paired=bool(mirror.get("paired"))
    return {**reading,**mirror,
            "real_pair":paired,"has_real_pair":paired,
            "is_paired":paired,"has_real_mirror":paired}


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
    axis=axis_analysis(image,config)
    return {"reading":reading,"profile":profile(image,config),"radial":radial,
            "bounds":[x0,x1,y0,y1],"samples":int(weights.size),
            "axis":axis,"symmetry":axis,"axis_report":axis,
            "mirror":axis,"paired_report":axis,
            "axes":axis["candidates"],"axis_candidates":axis["candidates"],
            "selected_axis_x":axis["selected_axis_x"],
            "adopted_axis_x":axis["selected_axis_x"],
            "axis_bias":axis["bias"],"bias":axis["bias"],
            "left_energy":axis["left_energy"],"right_energy":axis["right_energy"],
            "pair_count":axis["pair_count"]}


def practice():
    width,height=786,468
    cfg=settings({"center_x":267,"center_y":227,"radius":65,"cutoff":23,
                  "axis_xs":[255,261,267,273,279],"min_pairs":100},(width,height))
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


# Descriptive aliases for callers/tests using the issue's vocabulary.
select_axis=choose_axis
adopt_axis=choose_axis
symmetry_report=axis_analysis
mirror_report=axis_analysis
paired_report=axis_analysis
axis_pairs=all_pair_rows
find_counterpart=counterpart
get_counterpart=counterpart
mirror_point=counterpart
real_counterpart=counterpart
find_real_pair=counterpart
