/* Local file reader for the extracted edition. No local HTTP port is required. */
(function () {
  'use strict';
  // The ZIP stores the model only once in local/scene.js. Serve these
  // same bytes when the extracted folder is opened with local.py.
  const onDisk = location.protocol === 'file:';
  if (!onDisk && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
  const base = new URL('../', document.currentScript.src);
  const online = 'https://seu-spl.xnzheng.cv/';
  const files = window.splFiles = Object.create(null);
  const network = window.fetch.bind(window);
  const mime = {png:'image/png', json:'application/json', spl:'application/octet-stream', geojson:'application/geo+json'};
  window.fetch = (url, opts) => {
    const u = new URL(url.url || url, document.baseURI);
    if (u.href.startsWith(base.href)) {
      const name = decodeURIComponent(u.pathname.slice(base.pathname.length));
      const str = files[name];
      if (str) {
        const data = atob(str);
        const raw = new Uint8Array(data.length);
        for (let i=0;i<raw.length;i++) raw[i] = data.charCodeAt(i);
        return Promise.resolve(new Response(raw, {headers:{'Content-Type':mime[name.split('.').pop()]}}));
      }
    }
    return network(url,opts);
  };
  function fix(a) {
    if (!a || !a.hasAttribute('href')) return;
    const u = new URL(a.href,document.baseURI);
    if (!u.href.startsWith(base.href)) return;
    const path = u.pathname.slice(base.pathname.length);
    if (path.startsWith('downloads/')) {
      a.href = online + path;
      a.target = '_blank';
      a.rel = 'noopener';
    } else if (/^(?:(?:guide|explore)\/?)?$/.test(path)) {
      u.pathname = u.pathname.replace(/\/?$/, '/index.html');
      a.href = u.href;
    }
  }
  function localCaptions() {
    const video=document.getElementById('film');
    const button=document.getElementById('cc');
    // A file: origin cannot use an external WebVTT track in some browsers.
    // Populate the same native TextTrack with the packaged sound cues.
    if (!video || !button?.hidden || !window.VTTCue || !video.addTextTrack || !window.splCaptions) return;
    const track=video.addTextTrack('captions','声音提示','zh');
    let active=false;
    function apply() {
      track.mode='hidden';
      if(!track.cues?.length) {
        for(const [a,b,text] of window.splCaptions)track.addCue(new VTTCue(a,b,text));
      }
      track.mode=active?'showing':'disabled';
      button.setAttribute('aria-pressed',String(active));
    }
    apply();
    button.hidden=false;
    button.addEventListener('click',()=>{active=!active;apply();});
    video.addEventListener('loadedmetadata',apply);
  }
  addEventListener('DOMContentLoaded',()=>{
    if (onDisk) localCaptions();
    document.querySelectorAll('a[href]').forEach(fix);
    // The progress controls update links after every seek and during playback.
    // Keep new-tab, middle-click and long-press navigation working offline too.
    new MutationObserver(records=>{
      for(const record of records){
        if(record.type==='attributes' && record.target.matches('a[href]'))fix(record.target);
        for(const item of record.addedNodes){
          if(item.nodeType!==1)continue;
          if(item.matches('a[href]'))fix(item);
          item.querySelectorAll('a[href]').forEach(fix);
        }
      }
    }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['href']});
  });
  addEventListener('click',ev=>fix(ev.target.closest?.('a[href]')),true);
})();
