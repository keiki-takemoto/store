/* オフラインでも開けるようにする。直したら番号を1つ上げること。 */
const CACHE = "store-v208";
const SHELL = ["./","./index.html","./manifest.webmanifest","./icons/icon-192.png","./icons/icon-512.png",
  "./icons/apple-touch-icon.png","./icons/favicon-32.png",
  "./shift/","./shift/index.html","./shift/setup.html",
  "./settings/","./settings/index.html",
  "./box/","./box/index.html",
  "./den/","./den/index.html","./shared/dengon.js",
  "./reg/","./reg/index.html",
  "./sum/","./sum/index.html","./analyze/","./analyze/index.html",
  "./cash/","./cash/index.html","./cash/admin.html","./shared/asa.js","./pay/","./pay/index.html","./shared/payslip.js","./manual/","./manual/index.html","./manual/faq.js","./shared/faqdb.js","./shared/ordercfg.js","./shared/nozoom.js",
  "./order/","./order/index.html",
  "./stock/","./stock/index.html","./stock/list.html","./stock/count.html","./stock/review.html","./shared/tana.js","./shared/shopmap.js",
  "./visit/","./visit/index.html",
  "./fix/","./fix/index.html",
  "./tag/","./tag/index.html",
  "./cost/","./cost/index.html","./pl/","./pl/index.html","./report/","./report/index.html","./rekihaku/","./rekihaku/index.html","./shared/pdf.js",
  "./shared/theme.css","./shared/shift-format.js","./shared/sync.js","./shared/lock.js","./shared/big.js","./shared/receipt.js","./shared/books.js","./shared/sales.js","./shared/power.js","./shared/photos.js","./shared/laborauto.js"];
self.addEventListener("install",(e)=>{e.waitUntil(caches.open(CACHE)
  /* cache:"reload" で必ずネットから取る（2026-12-02）。
     付けないと、端末が10分ほど持っている古い画面を控えにしてしまい、番号を上げても中身が古いままになっていた
     （発注の直しがiPhoneに届かなかった原因） */
  .then((c)=>Promise.all(SHELL.map((u)=>c.add(new Request(u,{cache:"reload"})).catch(()=>null)))).then(()=>self.skipWaiting()))});
self.addEventListener("activate",(e)=>{e.waitUntil(caches.keys()
  .then((ks)=>Promise.all(ks.filter((k)=>k!==CACHE).map((k)=>caches.delete(k)))).then(()=>self.clients.claim()))});
/* ---- スマホへの通知 ---- */
/* Supabase の Edge Function から届く。中身は {title, body, url}。 */
self.addEventListener("push",(e)=>{
  let d={};
  try{ d=e.data?e.data.json():{} }catch(_){ try{ d={body:e.data.text()} }catch(__){} }
  const title=d.title||"ZIPANG";
  e.waitUntil(self.registration.showNotification(title,{
    body:d.body||"",
    icon:"./icons/icon-192.png",
    badge:"./icons/favicon-32.png",
    tag:d.tag||"zipang",
    renotify:true,
    data:{url:d.url||"./box/"}
  }));
});
self.addEventListener("notificationclick",(e)=>{
  e.notification.close();
  const url=new URL((e.notification.data&&e.notification.data.url)||"./box/",self.location).href;
  e.waitUntil((async()=>{
    const ws=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    for(const w of ws){
      if(w.url.startsWith(self.location.origin)){ await w.focus(); return w.navigate(url) }
    }
    return self.clients.openWindow(url);
  })());
});

self.addEventListener("fetch",(e)=>{
  const req=e.request;
  if(req.method!=="GET") return;
  if(new URL(req.url).origin!==self.location.origin) return;
  /* 画面を開くときは、端末に控えてあるものをすぐ出す（2026-11-29）。
     前はネットから取り直してから出していたので、店の4G回線だと
     レジを押してから数秒、真っ白のままだった。
     新しい版は番号を上げたときに丸ごと入れ替わるので、控えを先に出しても古いままにはならない。 */
  if(req.mode==="navigate"){
    e.respondWith(caches.open(CACHE).then((k)=>k.match(req,{ignoreSearch:true}).then((hit)=>{
      const net=fetch(req.url,{cache:"no-cache",credentials:"same-origin"}).then((res)=>{if(res&&res.status===200) k.put(req,res.clone());return res});
      if(hit){ e.waitUntil(net.catch(()=>null)); return hit }
      return net.catch(()=>caches.match("./index.html"));
    })));
    return;
  }
  e.respondWith(caches.match(req).then((hit)=>{
    const net=fetch(req,{cache:"no-cache"}).then((res)=>{if(res&&res.status===200){const c=res.clone();caches.open(CACHE).then((k)=>k.put(req,c))}return res}).catch(()=>hit);
    return hit||net;
  }));
});
