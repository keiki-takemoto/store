/* レシートを紙に出す。

   Bluetoothのプリンタは、ブラウザのアプリからは繋げない。
   iPad・iPhone の Safari と Chrome には Bluetooth を触る仕組みが無く、
   Apple がこれを入れない方針のため（2026年11月時点）。
   そこで、端末の「プリント」に渡す形にしてある。
   Wi-Fiで繋がっているレシートプリンタ（AirPrint対応のもの）なら、これで出る。
   ふつうのプリンタでも、PDFとして保存するのでも、同じものが出る。

   ガワのアプリ（store-ios）の中で開いているときは、
   `window.ZipangShell` があるので、そちらに渡して Bluetooth のプリンタに出す。
   ふつうのSafariで開いているときは、これまで通り端末の「プリント」に渡す。
   どちらに出るかは、HTML側は気にしなくてよい。

   使い方
     Receipt.print(sale)   … 会計1件を印刷する（Promiseを返す）
     Receipt.printVoid(s)  … 取り消しの控えを印刷する
     Receipt.auto()        … 会計のあと自動で印刷する決めになっているか
     Receipt.sample()      … 見本を印刷する（設定の確認用）
     Receipt.cfg()         … いまの決めごとを読む
     Receipt.ask(sale)     … 宛名・但し書き入りの領収書を作る画面を出す

   店名・紙の幅などは 設定 → レジ → レシート で入れる。
   置き場所は商品やスタッフと同じ store_meta の "reg"（REGSET）の中の rc。
   商品の表に列を足す必要が無いので、SupabaseのSQLは触らなくて済む。 */
(function(){
"use strict";

var K_REGSET="storeregset.v1";

function esc(s){ return String(s==null?"":s).replace(/[&<>"]/g,function(c){
  return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c] }) }
function yen(n){ return "¥"+(Number(n)||0).toLocaleString("ja-JP") }

/* 決めごと。入っていないところは、ふつうの形で埋める。 */
function cfg(){
  var v=null; try{ v=JSON.parse(localStorage.getItem(K_REGSET)) }catch(e){}
  var rc=(v&&v.rc&&typeof v.rc==="object")?v.rc:{};
  return {
    title:(rc.title==null?"領収書":String(rc.title)),      /* いちばん上の見出し */
    shop:String(rc.shop||"")||"ZIPANG",
    addr:String(rc.addr||""),                               /* 住所・電話。空なら出さない */
    inv :String(rc.inv||""),                                /* 登録番号。入れると消費税の行も出る */
    head:(rc.head==null?"ご利用ありがとうございます":String(rc.head)), /* 商品の前のあいさつ */
    foot:(rc.foot==null?"上記正に領収いたしました":String(rc.foot)),
    till:String(rc.till||""),                               /* レジ番号。空なら出さない */
    tax :(typeof rc.tax==="number"?rc.tax:10),              /* ふつうの消費税の率（％） */
    tax2:(typeof rc.tax2==="number"?rc.tax2:8),             /* 軽減税率（飲み物など） */
    w   :(String(rc.w)==="58"?"58":"80"),                  /* 紙の幅 mm */
    /* 会計したあと、押さなくても勝手に出すか。ふつうは出す。
       ブラウザで開いているときは端末の「プリント」が毎回ひらくので、
       そこが邪魔なときだけ 設定 → レジ → レシート で切れるようにしてある。 */
    auto:(rc.auto===false?false:true)
  };
}

function payName(k){
  if(window.Sync&&Sync.payName) return Sync.payName(k)||"";
  return {cash:"現金",card:"カード",paypay:"PayPay"}[k]||"";
}

function when(sale){
  var d=(sale&&sale.at)?new Date(sale.at):new Date();
  if(isNaN(d.getTime())) d=new Date();
  function p(n){ return ("0"+n).slice(-2) }
  return d.getFullYear()+"/"+p(d.getMonth()+1)+"/"+p(d.getDate())+" "+
    p(d.getHours())+":"+p(d.getMinutes())+":"+p(d.getSeconds());
}

/* ---------- 消費税 ---------- */

/* この1行の消費税の率。会計のときに焼きつけた `tx` を使う。
   印を付ける前の古い会計には `tx` が無いので、ふつうの率で見る。 */
function rateOf(l,c){
  var t=Number(l&&l.tx);
  return (isFinite(t)&&t>=0) ? t : c.tax;
}
/* 軽減税率の行か（レシートに ※ を付ける目印） */
function isLow(l,c){ return rateOf(l,c)!==c.tax }

/* 税率ごとに、売上・値引き・消費税を出す。
   値引きは、税率ごとの売上の割合で分ける（端数は最後の率で調整する）。
   返すのは税率の高い順（10% → 8%）。 */
function taxBreak(sale,c){
  var lines=(sale&&sale.lines)||[], by={}, sub=0;
  lines.forEach(function(l){
    var r=rateOf(l,c), amt=(Number(l.price)||0)*(Number(l.qty)||0);
    if(!by[r]) by[r]={rate:Number(r), sub:0};
    by[r].sub+=amt; sub+=amt;
  });
  var keys=Object.keys(by).sort(function(a,b){ return Number(b)-Number(a) });
  var disc=Math.max(0,Math.min(sub,Number(sale&&sale.discount)||0)), used=0;
  keys.forEach(function(k,i){
    var g=by[k];
    var d=(i===keys.length-1) ? (disc-used)
        : (sub>0 ? Math.round(disc*g.sub/sub) : 0);
    g.disc=Math.max(0,Math.min(g.sub,d));
    used+=g.disc;
    g.total=g.sub-g.disc;
    g.tax=Math.floor(g.total*g.rate/(100+g.rate));
  });
  return keys.map(function(k){ return by[k] });
}

/* 税率の呼び名。ふつうの率は「標準」、それ以外は「軽減」。 */
function rateLabel(g,c){ return g.rate+"%"+(g.rate===c.tax?"標準":"軽減")+"対象" }
/* 消費税の合計 */
function taxTotal(gs){ var n=0; gs.forEach(function(g){ n+=g.tax }); return n }

/* 1行ぶん。名前が長くても折り返して、単価・点数・金額は下の行の右に出す。 */
function lineHtml(l,c){
  var q=Number(l&&l.qty)||0, p=Number(l&&l.price)||0;
  return '<div class="rl"><div class="rn">'+esc((l&&l.name)||"")+
    (isLow(l,c)?'<span class="mk">※</span>':"")+'</div>'+
    '<div class="rq"><span>'+yen(p)+'　'+q+'点</span><b>'+yen(p*q)+'</b></div></div>';
}
/* 取り消しの控えでは、売上から引かれたことが紙の上で分かるように − を付ける。
   品物の明細はそのまま（何を戻したかを見るところなので）。2026-11-19 */
function sign(n,v){ return (v&&Number(n)?"-":"")+yen(n) }

function tr(k,v,cls){
  return '<div class="rt'+(cls?" "+cls:"")+'"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>';
}

function html(sale,c,v){
  sale=sale||{};
  var lines=sale.lines||[];
  var sub=Number(sale.subtotal);
  if(isNaN(sub)){ sub=0; lines.forEach(function(l){ sub+=(Number(l.price)||0)*(Number(l.qty)||0) }) }
  var disc=Number(sale.discount)||0;
  var tot=Number(sale.total); if(isNaN(tot)) tot=sub-disc;
  var qty=Number(sale.qty); if(isNaN(qty)){ qty=0; lines.forEach(function(l){ qty+=Number(l.qty)||0 }) }

  var ttl=v?"取 消":c.title;
  var h=ttl?'<div class="ttl">['+esc(ttl)+']</div>':"";
  h+='<div class="rh"><div class="shop">'+esc(c.shop)+'</div>'+
    (c.addr?'<div class="addr">'+esc(c.addr).replace(/\n/g,"<br>")+'</div>':"")+
    (c.inv ?'<div class="addr">登録番号:'+esc(c.inv)+'</div>':"")+'</div>';

  h+='<div class="hr"></div>';
  h+='<div class="meta">'+esc(when(sale))+'</div>';
  var who=[];
  if(c.till)     who.push("レジ:"+c.till);
  if(sale.staff) who.push("担当:"+sale.staff);
  if(who.length) h+='<div class="meta">'+esc(who.join("　"))+'</div>';
  if(sale.id)    h+='<div class="meta">取引No:'+esc(sale.id)+'</div>';
  if(v)          h+='<div class="head"><b>この会計を取り消しました</b></div>';
  else if(c.head)h+='<div class="head">'+esc(c.head)+'</div>';

  h+='<div class="hr"></div>';
  h+=lines.length?lines.map(function(l){ return lineHtml(l,c) }).join("")
                  :'<div class="rl"><div class="rn">—</div></div>';
  h+='<div class="hr"></div>';

  h+=tr("小計　"+qty+"点",sign(sub,v));
  if(disc) h+=tr("値引き","-"+yen(disc));
  h+=tr(v?"取消合計":"合計",sign(tot,v),"big");

  /* 登録番号を入れているときだけ、消費税の内訳を出す（適格簡易請求書の形） */
  if(c.inv){
    var gs=taxBreak(sale,c);
    h+=tr("（内消費税等",sign(taxTotal(gs),v)+"）","sm");
    gs.forEach(function(g){
      h+=tr("（"+rateLabel(g,c),sign(g.total,v)+"）","sm");
      h+=tr("（　内消費税等",sign(g.tax,v)+"）","sm");
    });
  }

  var pn=payName(sale.pay);
  var got=(typeof sale.cash==="number"&&sale.cash>0)?sale.cash:null;
  if(pn) h+=tr("（"+pn,sign((v||got==null)?tot:got,v)+"）","sm");
  /* 取り消しでは お預かり・お釣り を出さない。
     お金を数えて渡すのは人なので、ここに数字が出ていると
     二重に渡す事故のもとになる。 */
  if(!v&&got!=null){
    h+=tr("お預かり",yen(got));
    h+=tr("お釣り",yen(got-tot),"big");
  }

  h+='<div class="hr"></div>';
  if(lines.some(function(l){ return isLow(l,c) }))
    h+='<div class="note">※ は軽減税率（'+c.tax2+'%）対象</div>';
  var ft=v?"取り消しの控えです":c.foot;
  if(ft) h+='<div class="foot">'+esc(ft)+'</div>';
  return h;
}

/* ---------- ガワのアプリ（Bluetoothのプリンタ）に渡すとき ---------- */

/* ガワの中にいるか */
function inShell(){ return !!(window.ZipangShell && window.ZipangShell.print) }

/* 紙の幅ぶんの文字数。ふつうの大きさの字で何文字入るか。 */
function cols(c){ return c.w==="58" ? 32 : 48 }

/* 紙に並べる行。見た目はHTMLのレシートと同じにしてある。 */
function doc(sale,c,v){
  sale=sale||{};
  var lines=sale.lines||[], L=[];
  function tx(v,big,bold){ L.push({t:"l", v:v, big:!!big, bold:!!bold}) }
  function ct(v,big,bold){ L.push({t:"c", v:v, big:!!big, bold:!!bold}) }
  function lr(l,r,big,bold){ L.push({t:"lr", l:l, r:r, big:!!big, bold:!!bold}) }
  function rule(){ L.push({t:"rule"}) }

  var ttl=v?"取 消":c.title;
  if(ttl) ct("["+ttl+"]",false,true);
  ct(c.shop,true,true);
  if(c.addr) c.addr.split("\n").forEach(function(x){ if(x) ct(x) });
  if(c.inv) ct("登録番号:"+c.inv);
  rule();
  tx(when(sale));
  var who=[];
  if(c.till)     who.push("レジ:"+c.till);
  if(sale.staff) who.push("担当:"+sale.staff);
  if(who.length) tx(who.join("　"));
  if(sale.id)    tx("取引No:"+sale.id);
  if(v){ L.push({t:"feed",n:1}); ct("この会計を取り消しました",true,true) }
  else if(c.head){ L.push({t:"feed",n:1}); ct(c.head) }
  rule();

  var sub=Number(sale.subtotal);
  if(isNaN(sub)){ sub=0; lines.forEach(function(l){ sub+=(Number(l.price)||0)*(Number(l.qty)||0) }) }
  var disc=Number(sale.discount)||0;
  var tot=Number(sale.total); if(isNaN(tot)) tot=sub-disc;
  var qty=Number(sale.qty); if(isNaN(qty)){ qty=0; lines.forEach(function(l){ qty+=Number(l.qty)||0 }) }

  if(!lines.length) tx("—");
  lines.forEach(function(l){
    var q=Number(l.qty)||0, pr=Number(l.price)||0;
    tx(String(l.name||"")+(isLow(l,c)?" ※":""));
    lr("  "+yen(pr)+"　"+q+"点", yen(pr*q));
  });
  rule();
  lr("小計　"+qty+"点",sign(sub,v));
  if(disc) lr("値引き","-"+yen(disc));
  lr(v?"取消合計":"合計",sign(tot,v),true,true);
  if(c.inv){
    var gs=taxBreak(sale,c);
    lr("（内消費税等",sign(taxTotal(gs),v)+"）");
    gs.forEach(function(g){
      lr("（"+rateLabel(g,c),sign(g.total,v)+"）");
      lr("（　内消費税等",sign(g.tax,v)+"）");
    });
  }
  var pn=payName(sale.pay);
  var got=(typeof sale.cash==="number"&&sale.cash>0)?sale.cash:null;
  if(pn) lr("（"+pn,sign((v||got==null)?tot:got,v)+"）");
  if(!v&&got!=null){
    lr("お預かり",yen(got));
    lr("お釣り",yen(got-tot),true,true);
  }
  rule();
  if(lines.some(function(l){ return isLow(l,c) })) tx("※ は軽減税率（"+c.tax2+"%）対象");
  var ft=v?"取り消しの控えです":c.foot;
  if(ft) ct(ft);
  L.push({t:"feed", n:2});
  L.push({t:"cut"});
  return { w:cols(c), lines:L };
}

/* 印刷のときだけ、画面のかわりにレシートを出す。
   レジの画面は html,body を overflow:hidden で固めてあるので、ここで戻している。 */
var CSS=
'#__rcpt{display:none}'+
'@media print{'+
  'html,body{background:#fff!important;margin:0!important;padding:0!important;'+
    'height:auto!important;min-height:0!important;overflow:visible!important}'+
  'body>*{display:none!important}'+
  'body>#__rcpt{display:block!important;width:72mm;margin:0 auto;padding:0;'+
    'color:#000;font-size:10pt;line-height:1.45;'+
    '-webkit-print-color-adjust:exact;print-color-adjust:exact}'+
  'body>#__rcpt[data-w="58"]{width:48mm;font-size:9pt}'+
  '#__rcpt .ttl{text-align:center;font-size:11pt;margin:0 0 4px}'+
  '#__rcpt .rh{text-align:center;margin:0 0 6px}'+
  '#__rcpt .shop{font-size:15pt;font-weight:700;letter-spacing:.06em}'+
  '#__rcpt[data-w="58"] .shop{font-size:13pt}'+
  '#__rcpt .addr{font-size:8pt;margin-top:2px}'+
  '#__rcpt .hr{border-top:1px dashed #000;margin:5px 0}'+
  '#__rcpt .meta{font-size:9pt}'+
  '#__rcpt .head{text-align:center;margin:8px 0 0}'+
  '#__rcpt .rl{margin:0 0 3px}'+
  '#__rcpt .rn{word-break:break-all}'+
  '#__rcpt .rn .mk{margin-left:.3em;font-weight:700}'+
  '#__rcpt .note{font-size:8.5pt;margin:4px 0 0}'+
  '#__rcpt .rq{display:flex;justify-content:space-between;gap:6px;font-variant-numeric:tabular-nums}'+
  '#__rcpt .rq span{font-size:9pt;padding-left:1em}'+
  '#__rcpt .rt{display:flex;justify-content:space-between;gap:6px;font-variant-numeric:tabular-nums}'+
  '#__rcpt .rt.big{font-size:13pt;font-weight:700;margin:3px 0}'+
  '#__rcpt .rt.sm{font-size:9pt}'+
  '#__rcpt .foot{text-align:center;margin:7px 0 0}'+
  '#__rcpt .no{text-align:center;font-size:7.5pt;margin-top:4px}'+
  '@page{margin:4mm}'+
'}';

function mount(){
  if(!document.getElementById("__rcptCss")){
    var st=document.createElement("style");
    st.id="__rcptCss"; st.textContent=CSS;
    document.head.appendChild(st);
  }
  var box=document.getElementById("__rcpt");
  if(!box){
    box=document.createElement("div");
    box.id="__rcpt"; box.setAttribute("aria-hidden","true");
    document.body.appendChild(box);
  }
  return box;
}

/* v を true にすると、取り消しの控えになる。 */
function print(sale,v){
  var c=cfg();
  /* ガワの中なら、Bluetoothのプリンタへ。失敗の文句はそのまま呼び元に返す。 */
  if(inShell()) return window.ZipangShell.print(doc(sale,c,v));
  /* ふつうのSafariなら、これまで通り端末の「プリント」へ */
  var box=mount();
  box.setAttribute("data-w",c.w);
  box.innerHTML=html(sale,c,v);
  window.print();
  return Promise.resolve();
}
function printVoid(sale){ return print(sale,true) }
/* 会計のあと、押さなくても出す決めになっているか */
function auto(){ return cfg().auto }

/* 設定の見本。実際の会計とは関係ない中身で、紙の出かただけ確かめる。 */
function sample(){
  return print({ id:"sample", at:new Date().toISOString(), staff:"見本", guest:"日本人", pay:"cash",
    lines:[{name:"手ぬぐい　藍",price:1200,qty:2,tx:cfg().tax},
           {name:"桐の箸置き（五客組）",price:3800,qty:1,tx:cfg().tax},
           {name:"緑茶（ペットボトル）",price:160,qty:2,tx:cfg().tax2}],
    subtotal:6520, discount:200, total:6320, qty:5, cash:10000 });
}

/* ==================== 領収書（宛名・但し書き入り） ====================
   2026-12-21 竹本さんの指示。会社名や但し書きを入れてほしいと言われるため。
     Receipt.ask(sale)        … 宛名と但し書きをたずねて印刷する画面を出す
     Receipt.pick(list,fn)    … 会計の一覧から1つ選んでもらう
     Receipt.issued(id)       … 領収書を出した会計か（取り消しのときに知らせる）
   プリンタへは今までと同じ部品（c / l / lr / rule / feed / cut）だけで渡している。
   ガワのアプリ（store-ios）を作り直さなくて済むように、ここは増やさないこと。
   宛名などの控えはこの端末にだけ残す（置き場所には送らない）。 */

var K_FM="storeformal.v1";
function fmAll(){ try{ var v=JSON.parse(localStorage.getItem(K_FM)); return (v&&typeof v==="object")?v:{} }catch(e){ return {} } }
function issued(id){ return fmAll()[id]||null }
function fmSave(id,o){
  var a=fmAll(), old=a[id];
  a[id]={ n:((old&&old.n)||0)+1, t:Date.now(), to:o.to, suf:o.suf, memo:o.memo };
  Object.keys(a).sort(function(x,y){ return (a[y].t||0)-(a[x].t||0) }).slice(80).forEach(function(k){ delete a[k] });
  try{ localStorage.setItem(K_FM,JSON.stringify(a)) }catch(e){}
}

/* 日付は会計した日。集計から来た行の at は「14:30」だけなので、day を先に見る。 */
function saleDay(s){
  var m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String((s&&s.day)||""));
  if(m) return {y:+m[1],m:+m[2],d:+m[3]};
  var d=new Date((s&&s.at)||Date.now()); if(isNaN(d.getTime())) d=new Date();
  return {y:d.getFullYear(),m:d.getMonth()+1,d:d.getDate()};
}
function saleTime(s){
  var a=String((s&&s.at)||""), m=/^(?:\d{4}-\d{2}-\d{2} )?(\d{1,2}:\d{2})/.exec(a);
  if(m) return m[1];
  var d=new Date(a); if(isNaN(d.getTime())) return "";
  return ("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2);
}

/* 紙に出す中身。プリンタ用と画面用で同じものを使う。 */
function fmParts(sale,o,c){
  var p={}, d=saleDay(sale), to=String(o.to||"").trim(), memo=String(o.memo||"").trim();
  p.no="No."+(sale.id||""); p.day=d.y+"年"+d.m+"月"+d.d+"日";
  p.again=!!o.again;
  p.blankTo=!to;
  p.to=to; p.suf=o.suf||"";
  p.name=to?(to+(to==="上"?"":(p.suf?"　":""))+p.suf):"";
  p.blankMemo=!memo;
  p.memo=memo?("但し　"+memo+(/として$/.test(memo)?"":"として")):"";
  p.total=Number(sale.total)||0;
  p.pay=sale.pay==="card"?"クレジットカード":payName(sale.pay);
  p.tax=c.inv?taxBreak(sale,c).filter(function(g){ return g.total>0 }):[];
  /* 収入印紙：税抜き5万円以上。税額を紙に出していないときは税込みで見る。
     クレジットカード払いは、そう書いてあれば要らない。 */
  var base=p.total-(p.tax.length?taxTotal(p.tax):0);
  p.stamp=(base>=50000&&sale.pay!=="card");
  p.base=base;
  return p;
}
function fmRate(g,c){ return g.rate+"%対象"+(g.rate===c.tax?"":"（軽減税率）") }

function wcol(s){ var n=0; s=String(s);
  for(var i=0;i<s.length;i++){ var k=s.charCodeAt(i); n+=(k>=0x1100&&!(k>=0xff61&&k<=0xff9f))?2:1 } return n }
function wrapCols(s,w){
  var out=[],cur="",n=0;
  String(s).split("").forEach(function(ch){ var k=wcol(ch);
    if(n+k>w){ out.push(cur); cur=""; n=0 } cur+=ch; n+=k });
  if(cur) out.push(cur);
  return out;
}
function rep(s,n){ return new Array(n+1).join(s) }

function formalDoc(sale,o){
  var c=cfg(), W=cols(c), p=fmParts(sale,o,c), L=[];
  function ct(v,big,bold){ L.push({t:"c", v:v, big:!!big, bold:!!bold}) }
  function lr(l,r){ L.push({t:"lr", l:l, r:r, big:false, bold:false}) }
  function rule(){ L.push({t:"rule"}) }
  function feed(n){ L.push({t:"feed", n:n}) }
  ct("領 収 書",true,true);
  if(p.again) ct("（再発行）",false,true);
  feed(1);
  lr(p.no,p.day);
  feed(1);
  if(p.blankTo){ feed(1); ct(rep("_",W-10)+(p.suf?"  "+p.suf:""),false,true) }
  else if(wcol(p.name)<=W/2) ct(p.name,true,true);
  else wrapCols(p.name,W).forEach(function(x){ ct(x,false,true) });
  if(!p.blankTo) rule();
  feed(1);
  ct("金額（税込）");
  ct(yen(p.total)+"-",true,true);
  feed(1);
  if(p.blankMemo){ feed(1); ct("但し "+rep("_",W-16)+" として") }
  else wrapCols(p.memo,W).forEach(function(x){ ct(x,false,true) });
  ct("上記正に領収いたしました");
  rule();
  if(p.pay) lr("お支払い",p.pay);
  p.tax.forEach(function(g){
    lr(fmRate(g,c),yen(g.total));
    lr("　うち消費税等",yen(g.tax));
  });
  rule();
  ct(c.shop,true,true);
  if(c.addr) c.addr.split("\n").forEach(function(x){ if(x) ct(x) });
  if(c.inv) ct("登録番号:"+c.inv);
  if(sale.staff) ct("担当:"+sale.staff);
  if(p.stamp){
    feed(1);
    var side="|"+rep(" ",18)+"|";
    ct("+"+rep("-",18)+"+"); ct(side); ct(side); ct(side);
    ct("|     収入印紙     |"); ct(side); ct(side); ct(side); ct("+"+rep("-",18)+"+");
  }
  feed(2);
  L.push({t:"cut"});
  return { w:W, lines:L };
}

function formalHtml(sale,o){
  var c=cfg(), p=fmParts(sale,o,c);
  return '<div class="f-t">領 収 書</div>'+(p.again?'<div class="f-ag">（再発行）</div>':"")+
    '<div class="f-r"><span>'+esc(p.no)+'</span><span>'+esc(p.day)+'</span></div>'+
    (p.blankTo?'<div class="f-to bl"><i></i>'+esc(p.suf)+'</div>'
      :'<div class="f-to'+(wcol(p.name)>24?" lg":"")+'">'+esc(p.name)+'</div>')+
    '<div class="f-k">金額（税込）</div><div class="f-a">'+yen(p.total)+'-</div>'+
    (p.blankMemo?'<div class="f-m bl">但し<i></i>として</div>':'<div class="f-m">'+esc(p.memo)+'</div>')+
    '<div class="f-c">上記正に領収いたしました</div><div class="f-hr"></div>'+
    (p.pay?'<div class="f-r"><span>お支払い</span><span>'+esc(p.pay)+'</span></div>':"")+
    p.tax.map(function(g){
      return '<div class="f-r"><span>'+esc(fmRate(g,c))+'</span><span>'+yen(g.total)+'</span></div>'+
        '<div class="f-r"><span>　うち消費税等</span><span>'+yen(g.tax)+'</span></div>' }).join("")+
    '<div class="f-hr"></div><div class="f-s">'+esc(c.shop)+'</div>'+
    (c.addr?'<div class="f-c">'+esc(c.addr).replace(/\n/g,"<br>")+'</div>':"")+
    (c.inv?'<div class="f-c">登録番号:'+esc(c.inv)+'</div>':"")+
    (sale.staff?'<div class="f-c">担当:'+esc(sale.staff)+'</div>':"")+
    (p.stamp?'<div class="f-st">収入印紙</div>':"");
}
/* 紙（印刷）と、画面の見本とで、同じ見た目にする */
function fmPaperCss(q){
  return q+' .f-t{text-align:center;font-size:17pt;font-weight:700}'+
    q+' .f-ag{text-align:center;font-weight:700}'+
    q+' .f-r{display:flex;justify-content:space-between;gap:6px;font-size:9pt;font-variant-numeric:tabular-nums}'+
    q+' .f-to{text-align:center;font-size:14pt;font-weight:700;border-bottom:1px solid #000;margin:12px 0 10px;'+
      'padding-bottom:2px;overflow-wrap:anywhere;line-height:1.35}'+
    q+' .f-to.lg{font-size:11pt}'+
    q+' .f-to.bl{text-align:right;font-size:12pt;padding-top:14px}'+
    q+' .f-k{text-align:center;font-size:9pt}'+
    q+' .f-a{text-align:center;font-size:20pt;font-weight:700;line-height:1.3}'+
    q+' .f-m{text-align:center;font-weight:700;margin-top:8px;overflow-wrap:anywhere}'+
    q+' .f-m.bl{display:flex;gap:4px;font-weight:400;padding-top:10px}'+
    q+' .f-m.bl i{flex:1;border-bottom:1px solid #000}'+
    q+' .f-c{text-align:center;font-size:9pt;overflow-wrap:anywhere}'+
    q+' .f-hr{border-top:1px dashed #000;margin:7px 0}'+
    q+' .f-s{text-align:center;font-size:15pt;font-weight:700;letter-spacing:.06em}'+
    q+' .f-st{width:27mm;height:27mm;border:1px dashed #000;margin:10px auto 0;display:flex;'+
      'align-items:center;justify-content:center;font-size:9pt}';
}
function printFormal(sale,o){
  if(inShell()) return Promise.resolve(window.ZipangShell.print(formalDoc(sale,o)));
  var box=mount();
  box.setAttribute("data-w",cfg().w);
  box.innerHTML='<div class="fmp">'+formalHtml(sale,o)+'</div>';
  window.print();
  return Promise.resolve();
}

var UICSS='#__fm{position:fixed;inset:0;z-index:900;background:rgba(20,18,12,.5);overflow:auto;'+
    '-webkit-overflow-scrolling:touch;padding:calc(env(safe-area-inset-top,0px) + 14px) 12px 14px;'+
    'font-family:var(--ui);color:var(--ink);text-align:left}'+
  '#__fm .bx{background:var(--surface);border-radius:16px;max-width:900px;margin:0 auto;padding:14px 18px 18px;'+
    'box-shadow:0 12px 40px rgba(0,0,0,.3)}'+
  '#__fm.pk .bx{max-width:560px}'+
  '#__fm .hd{display:flex;align-items:center;gap:10px;margin-bottom:10px}'+
  '#__fm .hd b{font-size:19px}#__fm .hd button{margin-left:auto;min-height:44px;padding:8px 18px}'+
  '#__fm .co{display:grid;grid-template-columns:1fr 300px;gap:24px;align-items:start}'+
  '#__fm .sa{background:var(--surface-2);border-radius:10px;padding:9px 13px;font-size:14px;color:var(--ink-2)}'+
  '#__fm .sa b{color:var(--ink);font-size:17px;font-family:var(--mono);margin-left:8px}'+
  '#__fm .lb{font-size:15px;font-weight:700;margin:15px 0 6px}'+
  '#__fm input[type=text]{width:100%;font-size:19px;padding:11px 13px;border:1px solid var(--line-2);'+
    'border-radius:11px;background:var(--surface);color:var(--ink)}'+
  '#__fm .ch{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}'+
  '#__fm .ch button{border:1px solid var(--line-2);background:var(--surface);color:var(--ink);border-radius:999px;'+
    'padding:9px 16px;min-height:44px;font-size:15px;font-weight:700;cursor:pointer}'+
  '#__fm .ch button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}'+
  '#__fm .ch .sp{flex:1}'+
  '#__fm .nt{font-size:13px;color:var(--ink-2);line-height:1.7;margin-top:7px}'+
  '#__fm .wn{background:var(--warn-bg);color:var(--warn);border-radius:10px;padding:9px 13px;font-size:14px;'+
    'line-height:1.7;margin-top:12px;font-weight:700}'+
  '#__fm .ag{display:flex;align-items:center;gap:9px;margin-top:14px;font-size:15px;font-weight:700;min-height:44px}'+
  '#__fm .ag input{width:22px;height:22px}'+
  '#__fm .go{width:100%;margin-top:15px;padding:16px 0;font-size:19px}'+
  '#__fm .ms{margin-top:10px;font-size:14px;line-height:1.7;font-weight:700;color:var(--ok)}#__fm .ms.ng{color:var(--ng)}'+
  '#__fm .pv{background:#fff;color:#000;border:1px solid var(--line);padding:16px 14px;font-size:10pt;line-height:1.45;'+
    'box-shadow:var(--shadow)}'+
  '#__fm .ls button{display:grid;grid-template-columns:auto 1fr auto;gap:3px 12px;width:100%;text-align:left;border:none;'+
    'border-bottom:1px solid var(--line);background:transparent;color:var(--ink);padding:12px 4px;cursor:pointer;font-size:16px}'+
  '#__fm .ls .a{font-family:var(--mono);font-weight:800;font-size:18px}'+
  '#__fm .ls small{grid-column:1/-1;font-size:13px;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'+
  '#__fm .ls .dn{color:var(--ok);font-size:13px;font-weight:700}'+
  '@media (max-width:760px){#__fm .co{grid-template-columns:1fr}#__fm .pv{max-width:300px;width:100%;margin:0 auto}}';

function overlay(cls){
  if(!document.getElementById("__fmCss")){
    var st=document.createElement("style"); st.id="__fmCss";
    st.textContent=UICSS+fmPaperCss("#__fm .pv")+'@media print{'+fmPaperCss("#__rcpt .fmp")+'}';
    document.head.appendChild(st);
  }
  var old=document.getElementById("__fm"); if(old) old.remove();
  var el=document.createElement("div"); el.id="__fm"; el.className=cls||"";
  el.setAttribute("role","dialog"); el.setAttribute("aria-modal","true");
  document.body.appendChild(el);
  el.addEventListener("click",function(e){ if(e.target.closest("[data-x]")) el.remove() });
  return el;
}

var MEMOS=["お品代","お土産代","手土産代","雑貨代","飲食代"];
/* 会社や団体らしい名前なら「御中」にしておく（あとから押して変えられる） */
function guessSuf(s){ return /会社|\(株\)|（株）|㈱|\(有\)|（有）|㈲|法人|組合|協会|事務所|銀行|病院|学校|大学|役所/.test(s)?"御中":"様" }

function askFormal(sale){
  if(!sale) return;
  var el=overlay(), c=cfg(), was=issued(sale.id), d=saleDay(sale), busy=false;
  var o={ to:(was&&was.to)||"", suf:(was&&was.suf)||"様", memo:was?(was.memo||""):MEMOS[0], again:!!was }, sufSet=!!was;
  var p0=fmParts(sale,o,c);
  el.innerHTML='<div class="bx"><div class="hd"><b>領収書を作る</b><button type="button" class="btn" data-x>閉じる</button></div>'+
    '<div class="co"><div>'+
    '<div class="sa">'+d.m+'/'+d.d+' '+esc(saleTime(sale))+'　'+esc(payName(sale.pay))+'　'+(Number(sale.qty)||0)+'点<b>'+yen(sale.total)+'</b></div>'+
    '<div class="lb">宛名（会社名・お名前）</div>'+
    '<input type="text" data-f="to" maxlength="60" autocomplete="off" enterkeyhint="done" placeholder="例）株式会社ジパング">'+
    '<div class="ch" data-g="suf"><button type="button" data-s="様">様</button><button type="button" data-s="御中">御中</button>'+
      '<span class="sp"></span><button type="button" data-ue>上様にする</button></div>'+
    '<div class="nt">空のまま印刷すると、手で書ける線が出ます。会社には「御中」、人には「様」です。</div>'+
    '<div class="lb">但し書き</div>'+
    '<input type="text" data-f="memo" maxlength="60" autocomplete="off" enterkeyhint="done" placeholder="例）お品代">'+
    '<div class="ch" data-g="memo">'+MEMOS.map(function(m){ return '<button type="button" data-m="'+m+'">'+m+'</button>' }).join("")+'</div>'+
    '<div class="nt">「として」は自動で付きます。</div>'+
    '<label class="ag" data-ag hidden><input type="checkbox"> 「再発行」と入れる（前に出したことがある会計です）</label>'+
    (p0.stamp?'<div class="wn">5万円以上なので、収入印紙がいります。印刷した紙の枠に貼って、はんこかサインを重ねてください。</div>':"")+
    (!c.addr||!c.inv?'<div class="nt">'+(!c.addr?"お店の住所":"")+(!c.addr&&!c.inv?"と":"")+(!c.inv?"登録番号（インボイス）":"")+
      'が入っていないので、紙に出ません。設定 → レジ → レシート で入れられます。</div>':"")+
    '<button type="button" class="btn primary go" data-go>領収書を印刷する</button>'+
    '<div class="ms" data-ms hidden></div>'+
    '</div><div class="pv" data-pv></div></div></div>';
  function q(s){ return el.querySelector(s) }
  var to=q('[data-f=to]'), memo=q('[data-f=memo]'), ag=q('[data-ag]'), ms=q("[data-ms]");
  to.value=o.to; memo.value=o.memo;
  function draw(){
    el.querySelectorAll("[data-s]").forEach(function(b){ b.setAttribute("aria-pressed",String(b.dataset.s===o.suf)) });
    el.querySelectorAll("[data-m]").forEach(function(b){ b.setAttribute("aria-pressed",String(b.dataset.m===o.memo.trim())) });
    ag.hidden=!issued(sale.id); ag.querySelector("input").checked=o.again;
    q("[data-pv]").innerHTML=formalHtml(sale,o);
  }
  to.addEventListener("input",function(){ o.to=to.value; if(!sufSet) o.suf=guessSuf(o.to); draw() });
  memo.addEventListener("input",function(){ o.memo=memo.value; draw() });
  [to,memo].forEach(function(x){ x.addEventListener("keydown",function(e){
    if(e.key==="Enter"&&!e.isComposing&&e.keyCode!==229) x.blur() }) });
  ag.querySelector("input").addEventListener("change",function(){ o.again=this.checked; draw() });
  el.addEventListener("click",function(e){
    var s=e.target.closest("[data-s]"), m=e.target.closest("[data-m]");
    if(s){ o.suf=s.dataset.s; sufSet=true; draw() }
    else if(m){ o.memo=memo.value=m.dataset.m; draw() }
    else if(e.target.closest("[data-ue]")){ o.to=to.value="上"; o.suf="様"; sufSet=false; draw() }
    else if(e.target.closest("[data-go]")){
      if(busy) return; busy=true;
      var b=q("[data-go]"); b.disabled=true;
      ms.hidden=false; ms.className="ms"; ms.textContent="印刷しています…";
      new Promise(function(ok){ ok(printFormal(sale,o)) }).then(function(){
        fmSave(sale.id,o); o.again=true; draw();
        ms.textContent=(inShell()?"印刷しました。":"")+"先にレシートを渡しているときは、領収書と引き換えに返してもらってください（二重になるため）。";
      }).catch(function(err){ ms.className="ms ng"; ms.textContent=(err&&err.message)||"印刷できませんでした" })
      .then(function(){ busy=false; b.disabled=false });
    }
  });
  draw();
}

/* 会計の一覧から選ぶ。新しいものを上に。 */
function pick(list){
  var el=overlay("pk"), a=(list||[]).filter(function(s){ return s&&!s.voided });
  function key(s){ var d=saleDay(s), t=saleTime(s); return (d.y*10000+d.m*100+d.d)+" "+(t.length<5?"0":"")+t }
  a=a.slice().sort(function(x,y){ return key(x)<key(y)?1:key(x)>key(y)?-1:0 });
  el.innerHTML='<div class="bx"><div class="hd"><b>どのお会計の領収書ですか？</b><button type="button" class="btn" data-x>閉じる</button></div>'+
    '<div class="ls">'+(a.length?a.map(function(s){ var d=saleDay(s);
      return '<button type="button" data-id="'+esc(s.id)+'"><span>'+d.m+'/'+d.d+' '+esc(saleTime(s))+'</span><span>'+
        esc(payName(s.pay))+(issued(s.id)?' <span class="dn">領収書ずみ</span>':"")+'</span><span class="a">'+yen(s.total)+'</span><small>'+
        esc((s.lines||[]).map(function(l){ return l.name }).join("、"))+'</small></button>' }).join("")
      :'<div class="nt">選べるお会計がありません。</div>')+'</div>'+
    '<div class="nt">もっと前のお会計は、「集計」でその日を開いて作れます。</div></div>';
  el.addEventListener("click",function(e){
    var b=e.target.closest("[data-id]"); if(!b) return;
    askFormal(a.filter(function(s){ return String(s.id)===b.dataset.id })[0]);
  });
}

window.Receipt={ ask:askFormal, pick:pick, issued:issued, formalDoc:formalDoc, cfg:cfg, html:html, doc:doc, print:print, printVoid:printVoid,
  auto:auto, sample:sample, inShell:inShell };
})();
