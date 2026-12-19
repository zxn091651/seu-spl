"""Build and check the Pages tree on the runner; no server access is used."""
from pathlib import Path
import argparse
import json
import os
import shutil
import time
import subprocess
from release import ROOT, SITE, DOWNLOADS, WORK, digest, public_files, offline_zip

FILM="autumn-film-v2"
EDITION="campus-v2"
BASE="https://github.com/zxn091651/seu-spl/releases/download/"
def gh(*args):
    return subprocess.check_output(["gh",*args],text=True,encoding="utf-8").strip()

def checks():
    return {line.split("  ",1)[1]:line[:64] for line in (DOWNLOADS/"sha256.txt").read_text(encoding="utf-8").splitlines()}

def prepare(download=True):
    WORK.mkdir(exist_ok=True)
    hashes=checks()
    if download:
        assets=WORK/"film"
        assets.mkdir(exist_ok=True)
        gh("release","download",FILM,"--dir",str(assets),"--pattern","*.mp4","--clobber")
        for name in hashes:
            if name.endswith(".mp4"):
                dest=SITE/name
                dest.parent.mkdir(exist_ok=True,parents=True)
                os.replace(assets/dest.name,dest)
    files=list(public_files())
    html=(SITE/"index.html").read_text(encoding="utf-8")
    if BASE+EDITION+"/offline.zip" not in html:raise ValueError("Check the ZIP link in the site")
    offline_zip(files)
    paths={p.relative_to(SITE).as_posix() for p in SITE.rglob("*") if p.is_file()}
    if paths!=set(hashes)|{"downloads/sha256.txt"}:raise ValueError("Unexpected static files "+str(paths^set(hashes)))
    for n,h in hashes.items():
        path=SITE/n
        if not path.resolve().is_relative_to(SITE) or digest(path)!=h:raise ValueError("Checksum mismatch "+n)
    shutil.move(DOWNLOADS/"offline.zip",WORK/"offline.zip")
    total=sum(p.stat().st_size for p in SITE.rglob("*") if p.is_file())
    if total>=1000000000:raise ValueError("Pages size limit")
    print("Verified",len(hashes),"SHA-256 digests. Pages site bytes",total,flush=True)

def publish():
    path=WORK/"offline.zip"
    if digest(path)!=checks()["downloads/offline.zip"]:raise ValueError("Offline ZIP changed")
    def edition():
        info=json.loads(gh("api","repos/{owner}/{repo}/releases","--paginate"))
        return next((q for q in info if q["tag_name"]==EDITION),None)
    release=edition()
    if not release:
        gh("release","create",EDITION,"--draft","--target",os.environ["GITHUB_SHA"],
            "--title","梧桐之下 · 校园漫游离线版",
            "--notes","完整解压 offline.zip 后打开 index.html。内含 1080p 有轨原片、路线导览、五片区三维漫游与人物步行。")
        for delay in (1,2,4,8,15):
            time.sleep(delay)
            release=edition()
            if release:break
    if release is None:
        raise RuntimeError("Release draft is not accessible")
    for data in [path,DOWNLOADS/"sha256.txt"]:
        asset=next((q for q in release["assets"] if q["name"]==data.name),None)
        if not asset:
            try:
                gh("release","upload",EDITION,str(data))
            except subprocess.CalledProcessError:
                print("Rechecking GitHub after upload response",data.name,flush=True)
        for delay in (0,2,4,10,15):
            time.sleep(delay)
            release=edition()
            asset=next((q for q in release["assets"] if q["name"]==data.name),None)
            if asset and asset["state"]=="uploaded" and asset.get("digest"):break
        if not asset or asset["state"]!="uploaded" or asset["size"]!=data.stat().st_size or asset["digest"]!="sha256:"+digest(data):
            raise ValueError("Verify offline release and expected checksum for "+data.name)
        print("Validated",data.name,asset["digest"],flush=True)
    if release["draft"]:gh("release","edit",EDITION,"--draft=false")
    if edition()["draft"]:raise ValueError("Offline archive is not public")
    print("Offline download verified",BASE+EDITION+"/offline.zip")

if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--local",action="store_true")
    ap.add_argument("--publish-zip",action="store_true")
    opt=ap.parse_args()
    if opt.publish_zip:publish()
    else:prepare(not opt.local)

