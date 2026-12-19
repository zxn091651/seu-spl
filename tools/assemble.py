"""Copy only finished exports, create sized previews and check the common timeline."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
ASSETS = ROOT / ".work" / "assets"
GROUPS = {
    "data": ("grounds.json", "track.geojson", "chapters.json", "campus.json"),
    "model": ("stage.js", "shaders.json", "stage.json", "sprays.png", "signs.png", "horizon.png",
              "courtyards.spl", "grounds.spl", "grove.spl", "landscape.spl", "masonry.spl", "ride.spl", "student.spl", "walkground.spl"),
    "media": ("cover.webp", "vertical.webp", "cover-small.webp", "preview.jpg", "cover-4k.jpg", "route.png",
              "score.mp3", "ride.mp3"),
}
FILMS = ("sipailou-1080p.mp4", "sipailou-720p.mp4", "sipailou.srt")
ALBUM = "plane-trees gate avenue library zhongda great-hall fountain dome chapel aerial west south cheng ginkgo river dusk depart ride loop water tram aboard new-library ding gymnasium museum qunying huicui".split()
SOUNDS = [
    (.25,4.48,"［钢琴圆舞曲响起，树间传来几声鸟鸣］"),
    (5.3,9.4,"［车轮碾过轨道接缝，风声渐强］"),
    (23.85,25.98,"［鸟鸣］"),
    (42.55,46.2,"［轮轨的节奏随车速变化］"),
    (87.5,93.9,"［风声变轻，几声清脆的鸟叫］"),
    (121.6,125.75,"［列车爬升，风声又起］"),
    (144.5,149.0,"［近处传来喷泉的水声］"),
    (150.8,153.45,"［轮轨声渐渐消失］"),
    (154.0,158.1,"［石板上的脚步声，远处有鸟鸣］"),
    (158.4,163.28,"［踩在干叶上的沙沙声］"),
    (164.0,167.82,"［脚步和音乐渐弱］"),
]

def stamp(t):
    ms=round(t*1000)
    return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}"

def timed_text(data, draft):
    media=SITE/"media"
    def cues(name,rows):
        s="WEBVTT\n\n"+"\n\n".join(f"{stamp(a)} --> {stamp(b)}\n{label}" for a,b,label in rows)+"\n"
        (media/name).write_text(s,encoding="utf-8")
    chapters=data["chapters"]
    ends=[c["t"] for c in chapters[1:]]+[data["duration"]]
    cues("chapters.vtt",[(r["t"],end,r["name"]) for r,end in zip(chapters,ends)])
    cues("sounds.vtt",SOUNDS)
    if not draft:
        body=(media/"sipailou.srt").read_text(encoding="utf-8-sig")
        (media/"sipailou.vtt").write_text("WEBVTT\n\n"+re.sub(r'(\d\d:\d\d:\d\d),(\d\d\d)',r'\1.\2',body),encoding="utf-8")
    parts=["梧桐之下 · 影片文字版\nBeneath the Plane Trees\n东南大学四牌楼校区 · 南京",
           "本片无对白，以第一视角乘车穿越校园。配乐为圆舞曲，片尾回到步行视角。"]
    for i,(r,end) in enumerate(zip(chapters,ends),1):
        parts.append(f"{i:02}   {stamp(r['t'])[3:8]}   {r['name']}    {r['en']}\n"+r["note"]+
                     "".join("\n"+s for t,_,s in SOUNDS if r["t"]<=t<end))
    parts.append('片尾\n三维场景均为通过许愿式提示词命令 GPT 6.3 Astra 生成，因此如果出现场景遗漏、场景建模错误，请见谅。')
    (SITE/"data/transcript.txt").write_text("\n\n".join(parts)+"\n",encoding="utf-8-sig")

def read(name):
    return json.loads((ASSETS / name).read_text(encoding="utf8"))

def check():
    data, meta = read("data/campus.json"), read("model/stage.json")
    report = read("data/chapters.json")
    assert data["chapters"] == report["chapters"]
    assert len(data["frames"]) == data["duration"] * data["sampleRate"] + 1
    assert len(data["trees"]) == meta["treeCount"] == report["treeCount"]
    assert len(data["buildings"]) == meta["objects"] == report["buildingCount"]
    assert all(b["rideView"] and b["orbitEye"] and b["railTarget"] for b in data["buildings"])
    assert [r["id"] for r in data["buildings"]] == list(range(1,meta["objects"]+1))
    assert all(v > 0 for v in meta["objectTriangles"])
    assert len(data["stops"]) == report["stopCount"]
    assert len(data["track"]) == len(read("data/track.geojson")["geometry"]["coordinates"])
    assert abs(data["frames"][-1][-1]-data["distance"]) <= .1
    assert data["frames"][0][-1] == 0
    assert all(t[0][-1] <= t[1][-1]+.001 for t in zip(data["frames"], data["frames"][1:]))
    assert all(s["t"] < e["t"] < data["duration"] for c in ("stops","chapters") for s,e in zip(data[c],data[c][1:]))
    for f in meta["files"]:
        assert (ASSETS / "model" / (f["name"]+".spl")).stat().st_size == f["bytes"]
    print(meta["objects"],"buildings",meta["treeCount"],"trees",meta["triangleCount"],"triangles")
    return data, meta

def copy_file(name):
    src, dest = ASSETS / name, SITE / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and dest.stat().st_mtime_ns==src.stat().st_mtime_ns and dest.stat().st_size==src.stat().st_size:
        return
    shutil.copy2(src, dest)

def tag_movie(path):
    """Set BT.709 in both H.264 VUI and MP4. Copy the compressed audio/video."""
    def probe(p):
        result=json.loads(subprocess.check_output(["ffprobe","-v","error","-of","json",
              "-show_streams","-show_chapters","-show_format",str(p)]).decode("utf-8"))
        return next(s for s in result["streams"] if s["codec_type"]=="video"), result
    def correct(v):
        return all(v.get(k)=="bt709" for k in ("color_space","color_transfer","color_primaries"))
    original,before=probe(path)
    credit="Map data © OpenStreetMap contributors · https://www.openstreetmap.org/copyright · Piano: Alexander Holm, Salamander Grand Piano V2 (CC BY 3.0) · https://seu-spl.xnzheng.cv/credits/sources.txt"
    if correct(original) and before["format"].get("tags",{}).get("comment")==credit:
        return
    temp=path.with_suffix(".tagged.mp4")
    subprocess.run(["ffmpeg","-y","-nostdin","-loglevel","error","-i",str(path),
        "-map","0:v:0","-map","0:a:0","-map_metadata","0","-map_chapters","0",
        "-c","copy","-bsf:v","h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0",
        "-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709","-color_range","tv",
        "-metadata","comment="+credit,"-movflags","+faststart",str(temp)],check=True)
    new,after=probe(temp)
    assert correct(new)
    for field in ("width","height","nb_frames","avg_frame_rate","duration"):
        assert original[field]==new[field],(field,original[field],new[field])
    assert [(c["start_time"],c["end_time"],c["tags"]["title"]) for c in before["chapters"]]==[
        (c["start_time"],c["end_time"],c["tags"]["title"]) for c in after["chapters"]]
    os.replace(temp,path)

def thumb(pair):
    from PIL import Image, ImageOps
    original, output, width = pair
    dest = SITE / output
    src = SITE / original
    if dest.is_file() and dest.stat().st_mtime_ns>=src.stat().st_mtime_ns:
        return
    dest.parent.mkdir(exist_ok=True, parents=True)
    with Image.open(src) as im:
        scaled = ImageOps.contain(im, (width,width*2), Image.Resampling.LANCZOS)
        scaled.save(dest,format="WEBP",quality=82,method=5)

def web720(master, dest):
    """Downscale the existing ground-truth video. Never load the 3D renderer."""
    if dest.is_file() and dest.stat().st_mtime_ns >= master.stat().st_mtime_ns:
        return
    tmp = dest.with_suffix(".pending.mp4")
    print("Transcoding 720p from", master.name, flush=True)
    subprocess.run(["ffmpeg","-y","-nostdin","-hide_banner","-loglevel","error",
        "-i",str(master),"-map","0:v:0","-map","0:a:0","-map_metadata","0","-map_chapters","0",
        "-vf","scale=1280:720:flags=lanczos,format=yuv420p","-c:v","libx264","-preset","slow",
        "-threads","8","-profile:v","high","-level:v","3.1","-g","48","-crf","20",
        "-maxrate","4850k","-bufsize","7000k","-c:a","copy","-color_primaries","bt709",
        "-color_trc","bt709","-colorspace","bt709","-color_range","tv","-movflags","+faststart",
        str(tmp)],check=True)
    info = json.loads(subprocess.check_output(["ffprobe","-v","error","-of","json",
        "-show_streams","-show_chapters",str(tmp)]).decode("utf8"))
    v = info["streams"][0]
    assert (v["width"],v["height"],v["nb_frames"],v["avg_frame_rate"]) == (1280,720,"4032","24/1")
    assert len(info["chapters"]) == 16 and info["streams"][1]["codec_name"] == "aac"
    os.replace(tmp, dest)

def assemble(draft=False):
    data, meta = check()
    names = [folder+"/"+f for folder, files in GROUPS.items() for f in files]
    if not draft:
        master, small = [ASSETS/"media"/f for f in FILMS[:2]]
        tag_movie(master)
        web720(master,small)
        tag_movie(small)
        names += ["media/"+s for s in FILMS]
    names += ["media/gallery/"+n+".webp" for n in ALBUM]
    names += [row["image"] for row in data["stops"]]
    for name in names:
        if not (ASSETS/name).is_file() or (ASSETS/name).stat().st_size<=0:
            raise RuntimeError("Missing "+name)
    for name in names:
        copy_file(name)
    timed_text(data,draft)
    todo = [("media/gallery/"+n+".webp","media/thumbs/"+n+".webp",720) for n in ALBUM]
    todo += [(s["image"],"media/thumbs/%02d.webp"%s["id"],336) for s in data["stops"]]
    todo += [("media/vertical.webp", "media/vertical-small.webp", 720),
             ("media/route.png", "media/route.webp", 1400)]
    with ThreadPoolExecutor(max_workers=3) as workers:
        list(workers.map(thumb,todo))
    info = {**read("data/chapters.json"),"triangleCount":meta["triangleCount"],
            "album":ALBUM, "size":{n:(SITE/n).stat().st_size for n in names if not n.startswith(("media/stills/","media/gallery/"))}}
    (SITE / "data" / "summary.json").write_text(json.dumps(info,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    print("Copied",len(names),"files and prepared",len(todo),"thumbnails")

if __name__ == "__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--draft",action="store_true",help="assemble without the movie while rendering")
    assemble(ap.parse_args().draft)
