"""Loopback-only static viewer. Includes standards-based single-range movie seeking."""
import argparse
from email.utils import formatdate
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
import os
from pathlib import Path
import re
from urllib.parse import urlsplit
import webbrowser

class LocalServer(ThreadingHTTPServer):
    # A page may open concurrent requests for code, video, fonts, and model
    # textures. Avoid refused connections while the viewer is starting up.
    request_queue_size=64

class Handler(SimpleHTTPRequestHandler):
    extensions_map={**SimpleHTTPRequestHandler.extensions_map,'.webp':'image/webp','.geojson':'application/geo+json',
        '.mp4':'video/mp4','.srt':'application/x-subrip','.mp3':'audio/mpeg','.js':'application/javascript',
        '.woff2':'font/woff2','.spl':'application/octet-stream','.vtt':'text/vtt','.txt':'text/plain; charset=utf-8'}
    def list_directory(self,path):
        self.send_error(404)
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        super().end_headers()
    def send_head(self):
        self.limit=None
        path=Path(self.translate_path(self.path))
        if not path.resolve().is_relative_to(Path(self.directory).resolve()):
            self.send_error(404);return None
        if path.is_dir() or not path.is_file():return super().send_head()
        total=path.stat().st_size
        sent=self.headers.get('Range')
        if not sent:
            f=super().send_head()
            return f
        match=re.fullmatch(r'bytes=(\d*)-(\d*)',sent.strip())
        if not match or not any(match.groups()):
            self.send_error(400);return None
        left,right=match.groups()
        a=int(left) if left else max(0,total-int(right))
        b=min(total-1,int(right)) if right and left else total-1
        if a<0 or a>b:
            self.send_response(416);self.send_header('Content-Range',f'bytes */{total}')
            self.send_header('Content-Length','0');self.end_headers();return None
        f=path.open('rb');f.seek(a)
        self.limit=b-a+1
        self.send_response(206)
        self.send_header('Content-Type',self.guess_type(str(path)))
        self.send_header('Content-Range',f'bytes {a}-{b}/{total}')
        self.send_header('Accept-Ranges','bytes')
        self.send_header('Content-Length',str(self.limit))
        self.send_header('Last-Modified',formatdate(path.stat().st_mtime,usegmt=True))
        self.end_headers()
        return f
    def copyfile(self,source,outputfile):
        try:
            if self.limit is None:return super().copyfile(source,outputfile)
            left=self.limit
            while left>0:
                data=source.read(min(left,262144))
                if not data:break
                outputfile.write(data);left-=len(data)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass
    def log_request(self,code='-',size='-'):
        if isinstance(code,int) and code>=400:super().log_request(code,size)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('root',nargs='?',default=str(Path(__file__).resolve().parents[1]/'site'))
    ap.add_argument('--port',type=int,default=8474)
    ap.add_argument('--open',action='store_true')
    args=ap.parse_args()
    root=Path(args.root).resolve()
    if not any((root/p).is_file() for p in ('index.html','data/campus.json')):
        raise SystemExit('No Sipailou site in '+str(root))
    with LocalServer(('127.0.0.1',args.port),partial(Handler,directory=str(root))) as server:
        url='http://127.0.0.1:%s/'%server.server_port
        print('Sipailou •',root,url,flush=True)
        if args.open:webbrowser.open(url)
        try:server.serve_forever()
        except KeyboardInterrupt:pass
if __name__=='__main__':main()
