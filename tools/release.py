"""Produce the two download editions and an exact, audited static release."""
from __future__ import annotations

import argparse
import base64
from hashlib import sha256
from pathlib import Path
import json
import os
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
DOWNLOADS = SITE / "downloads"
WORK = ROOT / ".work"
DOCUMENTS = {"index.html", "explore/index.html", "guide/index.html"}
CODE_FILES = {"assemble.py", "fonts.py", "local.py", "release.py", "offline.js", "verify.py", "stream.py", "camera-test.cjs"}
PACKED = {".webp", ".jpg", ".jpeg", ".png", ".mp4", ".mp3", ".woff2", ".zip", ".spl", ".ico"}
SOURCE = {".html", ".css", ".js", ".svg", ".md", ".txt", ".woff2", ".ico", ".webmanifest"}
TEXT = {".js", ".cjs", ".css", ".html", ".md", ".py", ".txt", ".json", ".geojson", ".vert", ".frag", ".glsl", ".svg", ".srt", ".webmanifest"}
ALLOWED = TEXT | PACKED | {".xml", ".vtt"}
CATEGORIES = {"media", "fonts", "guide", "explore", "credits", "data", "model", "assets", "styles", "scripts", "icons", "css", "js"}
OFFLINE_NOTE = """梧桐之下 · 东南大学四牌楼校区
Beneath the Plane Trees

请先完整解压到本地文件夹，双击 index.html 打开。无需安装软件。
首页、路线导览、三维校园、地图、配乐、选景和 1920 × 1080 原片均可离线使用。
另含从原片转码的 720p 省流版。在路线导览中选择「内置影片」即可播放。
ZIP 下载与外部资料链接需要联网。点「另选文件」也可以打开已下载的
本地影片，浏览器只在您的设备上读取该视频。

建议使用近期版本的 Edge、Chrome、Firefox 或 Safari 并启用硬件加速。
点「步行」或按 G 开始走路。电脑端点击三维画面锁定鼠标，移动鼠标转头，按 Esc 释放。WASD 行走，Shift 跑步，V 切换人眼。
手机用摇杆行走，另一只手在场景中滑动转头。
三维画面支持键盘操作按钮。释放鼠标后可用 Tab 和 Enter 选择按钮，再次点击画面即可锁定鼠标。
三维漫游需要 WebGL 2 和 gzip 解压流支持，较慢的设备建议选用轻量模式。
在三维漫游中点轨道按钮或按 R 显示、隐藏轨道与支撑柱。列车可在图层里单独开关。
部分浏览器会限制本地页面访问文件。如果页面打不开，可在本目录用 Python 3.10+
运行 python local.py . --open 并在打开的本机页面中浏览。关闭终端即停止服务。

资料与署名见 credits/sources.txt，空间数据说明见 data/readme.txt。
地图数据 © OpenStreetMap contributors · ODbL 1.0
https://www.openstreetmap.org/copyright

在线版 https://seu-spl.xnzheng.cv/
"""

def rel(path: Path) -> str:
    return path.relative_to(SITE).as_posix()

def is_private(name: str) -> bool:
    return any(p.startswith(".") or p in {"__pycache__", "node_modules", "temp", "test", "tests", "drafts", "dist"} for p in Path(name).parts)

def safe(path: Path) -> None:
    if path.is_symlink() or not path.resolve().is_relative_to(ROOT) or not path.is_file():
        raise ValueError(f"Not a regular project file: {path}")
    if path.suffix.lower() in TEXT:
        data = path.read_text(encoding="utf-8-sig")
        if re.search(r"(?i)(?:[a-z]:[/\\](?:users|documents and settings)[/\\]|-----BEGIN [^-]*PRIVATE KEY|gmail\.com|(?:\broot@|\bid_ed25519)|(?:127\.0\.0\.1|localhost):84\d\d/)", data):
            raise ValueError(f"Local-only data in {path}")

def public_files():
    seen = set()
    for p in sorted(SITE.rglob("*"),key=rel):
        name = rel(p)
        if p.is_dir() or is_private(name) or name.startswith("downloads/"):
            continue
        if len(p.relative_to(SITE).parts)>1 and name.split("/",1)[0] not in CATEGORIES:
            raise ValueError(f"Unexpected public directory: {name}")
        if p.suffix.lower() not in ALLOWED or ".pending." in name or p.stat().st_size==0:
            raise ValueError(f"Inspect {name}")
        safe(p)
        seen.add(name)
        yield p
    for name in DOCUMENTS | {"media/sipailou-720p.mp4", "media/sipailou-1080p.mp4", "media/stream/av1.mp4", "media/stream/avc.mp4", "data/campus.json", "credits/sources.txt", "model/stage.js", "model/student.spl", "model/walkground.spl", "js/explore-walk.js", "js/signature.js"}:
        if name not in seen:
            raise ValueError(f"Missing {name}")

def sources(public):
    yield ROOT / "README.md"
    yield ROOT / ".gitignore"
    for p in sorted((ROOT / "film").rglob("*")):
        if not p.is_file() or is_private(p.relative_to(ROOT).as_posix()):
            continue
        if p.suffix in {".py",".glsl",".vert",".frag",".js"} or p.name in {"grounds.json","requirements.txt"}:
            yield p
    for filename in sorted(CODE_FILES):
        p=ROOT / "tools" / filename
        if p.is_file():
            yield p
    for p in public:
        if p.suffix in SOURCE and (rel(p).split("/")[0] not in {"media","model","data"} or rel(p)=="data/readme.txt"):
            yield p

def compression(name):
    return zipfile.ZIP_STORED if Path(name).suffix.lower() in PACKED else zipfile.ZIP_DEFLATED

def offline_html(path: Path):
    # Always use external classic scripts. They work from file URLs with
    # default browser security settings and need no eval or blob scripts.
    s = path.read_text(encoding="utf-8")
    base = "../" * (len(path.relative_to(SITE).parts) - 1)
    if rel(path)=="guide/index.html":
        s=s.replace("在线影片","内置影片").replace("本地影片","另选文件")
    scripts = ["reader", "data"]
    if rel(path)=="explore/index.html":
        scripts.append("scene")
    boot = "".join('<script src="'+base+'local/'+n+'.js"></script>' for n in scripts)
    s, n = re.subn(r"(<head\b[^>]*>)", lambda m:m.group()+ '<meta charset="utf-8">'+boot,
                   re.sub(r'<meta\s+charset=["\x27]?utf-8["\x27]?\s*/?>','',s,flags=re.I),count=1,flags=re.I)
    if n!=1:
        raise ValueError("No document head: "+str(path))
    # Progress links are regenerated by the player. Resolve directories on
    # disk in the link template too, including when JS navigation is disabled.
    s=re.sub(r'(\b(?:data-carry|href)\s*=\s*["\x27])((?:(?:\.\.?/)+(?:guide/|explore/)?|(?:guide/|explore/)))(?=[?#"\x27])',
             r'\1\2index.html',s)
    return s

def bundle(paths):
    obj = {rel(p):base64.b64encode(p.read_bytes()).decode("ascii") for p in paths}
    return "if(window.splFiles)Object.assign(window.splFiles," + json.dumps(obj,separators=(",",":")) + ");\n"

def create_zip(name,build,check=True):
    name.parent.mkdir(exist_ok=True,parents=True)
    temp=WORK/(name.stem+".pending.zip")
    with zipfile.ZipFile(temp,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as z:
        build(z)
    with zipfile.ZipFile(temp) as z:
        assert not any(n.startswith("/") or ".." in Path(n).parts for n in z.namelist())
        assert len(z.namelist()) == len(set(z.namelist()))
        if check:
            bad=z.testzip()
            if bad:
                raise ValueError("CRC error "+bad)
        count=len(z.namelist())
    if name.exists() and digest(name)==digest(temp):
        temp.unlink()
    else:
        os.replace(temp,name)
    print(name.name,count,"entries",round(name.stat().st_size/1048576,2),"MiB",flush=True)

def source_zip(files):
    def add(z):
        for p in sources(files):
            safe(p)
            name=p.relative_to(ROOT).as_posix()
            z.write(p,"Beneath-the-Plane-Trees/"+name,compress_type=compression(name))
    create_zip(DOWNLOADS/"source.zip",add)

def offline_zip(files):
    """The same archive on Windows and GitHub Actions, without recompression.
    A fixed release date and explicit permissions keep its SHA-256 portable.
    """
    from assemble import SOUNDS
    WORK.mkdir(exist_ok=True)
    def add(z):
        def put(name,data):
            entry=zipfile.ZipInfo(name,(2026,12,19,0,0,0))
            entry.create_system=3
            entry.compress_type=zipfile.ZIP_STORED
            entry.external_attr=0o100644<<16
            if isinstance(data,Path):
                import shutil
                entry.file_size=data.stat().st_size
                with z.open(entry,"w") as dest, data.open("rb") as source:
                    shutil.copyfileobj(source,dest,1024*1024)
            else:
                z.writestr(entry,data)
        for p in files:
            name=rel(p)
            if name.startswith("model/") and p.suffix!=".js":continue
            if name.startswith("media/stream/"):continue
            put(name,offline_html(p) if p.suffix==".html" else p)
        put("README.txt",OFFLINE_NOTE.encode("utf-8-sig"))
        put("local.py",ROOT / "tools" / "local.py")
        put("local/reader.js",ROOT / "tools" / "offline.js")
        data=bundle(p for p in files if rel(p).startswith("data/") and p.suffix in {".json",".geojson"})
        put("local/data.js",data+"window.splCaptions="+json.dumps(SOUNDS,ensure_ascii=False)+";\n")
        put("local/scene.js",bundle(p for p in files if rel(p).startswith("model/") and p.suffix!=".js"))
    create_zip(DOWNLOADS/"offline.zip",add)

def digest(path):
    h=sha256()
    with path.open("rb") as f:
        for part in iter(lambda:f.read(1024*1024),b""):
            h.update(part)
    return h.hexdigest()

def release(archive=False):
    WORK.mkdir(exist_ok=True)
    files=list(public_files())
    source_zip(files)
    offline_zip(files)
    files+= [DOWNLOADS / "source.zip", DOWNLOADS / "offline.zip"]
    checksums="".join(digest(p)+"  "+rel(p)+"\n" for p in files)
    sums=DOWNLOADS / "sha256.txt"
    sums.write_text(checksums,encoding="utf-8",newline="\n")
    files.append(sums)
    print("Static site",len(files),"files",round(sum(f.stat().st_size for f in files)/1048576,1),"MiB")
    if archive:
        def add(z):
            for p in files:
                z.write(p,rel(p),compress_type=compression(p.name))
        create_zip(WORK / "release.zip",add)

if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument('--archive',action='store_true',help="also produce .work/release.zip for hosting")
    release(ap.parse_args().archive)
