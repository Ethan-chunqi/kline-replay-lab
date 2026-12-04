import {createAccount, preview, open, close, tick} from './margin-engine.js?v=20261204';
import {createMarginReplay} from './margin-replay.js?v=20261204';
import {createMarginTicket} from './margin-ticket.js?v=20261204';
import {paperAccess} from './paper-trading.js?v=20261122-share';
import {perpetualSources} from './perpetuals.js?v=20261122-market-v3';

const ns='bb-margin/v1/', liveId='live';
const keyOf=(symbol,venue)=>symbol+'/'+venue;
const fresh=(ms,now)=>Number.isSafeInteger(ms) && ms<=now+3000 && now-ms<=16000;
const pos=n=>Number.isFinite(n)&&n>0;
const available=()=>navigator.onLine!==false && !document.hidden;

export function createMarginDesk(host,{venueMark}) {
  const books=new Map(), marks=new Map(), watches=new Map();
  let asset,quote,lang='zh',message='',mode='replay',disposed=false,storageOK=true;
  try{if(localStorage.getItem(ns+'mode')==='live')mode='live';}catch{}
  function read(book) {
    let raw;
    try{raw=localStorage.getItem(ns+book.id);}catch{storageOK=false;return;}
    if(raw===book.raw)return;
    let saved;
    try{saved=JSON.parse(raw);}catch{}
    book.account=createAccount(saved?.account);
    book.replay=book.symbol?createMarginReplay(book.symbol,saved?.cursor):null;
    book.frame=book.replay?.current();
    book.raw=raw;
  }
  function bookFor(symbol) {
    const id=symbol?'replay/'+symbol:liveId;
    if(!books.has(id)){
      const replay=symbol?createMarginReplay(symbol):null;
      const book={id,symbol,raw:undefined,account:createAccount(),replay,frame:replay?.current()};
      books.set(id,book);read(book);
    }
    return books.get(id);
  }
  const currentBook=()=>mode==='live'?bookFor(null):bookFor(asset.symbol);
  // Account and historical cursor advance in one storage write. On supporting
  // browsers the lock also serializes independent tabs using the same account.
  async function transaction(book,apply) {
    function run() {
      if(disposed)return;
      if(storageOK)read(book);
      if(apply()) {
        const raw=JSON.stringify({account:book.account,cursor:book.frame?.cursor});
        try {localStorage.setItem(ns+book.id,raw);book.raw=raw;}catch{storageOK=false;}
      }
      paint();
    }
    if(navigator.locks)await navigator.locks.request(ns+book.id,run);
    else run();
  }
  function liveQuote(key) {
    const now=Date.now(),m=marks.get(key);
    if(!available() || !m || !fresh(m.asOf,now))return null;
    const matched=asset?.region==='crypto' && quote && key===keyOf(asset.symbol,quote.sourceId);
    const trade=matched && !paperAccess(asset,quote,now,true)?{price:quote.price,time:quote.asOf}:
      pos(m.lastPrice) && fresh(m.lastAt,now)?{price:m.lastPrice,time:m.lastAt}:null;
    return trade && {key,price:trade.price,markPrice:m.price,time:Math.max(trade.time,m.asOf)};
  }
  function getContext() {
    const book=currentBook(),account=book.account,replaying=mode==='replay',f=book.frame;
    const source=replaying?f.venue:quote.source||'',venue=replaying?f.sourceId:quote.sourceId;
    const key=keyOf(asset.symbol,venue);
    const snap=replaying?{key,price:f.price,markPrice:f.price,time:f.asOf}:liveQuote(key);
    return {book,account,key,source,snap,f,replaying};
  }
  function model() {
    const {book,account,key,source,snap,f,replaying}=getContext();
    return {mode,lang,symbol:asset.symbol,key,source,price:snap?.price??(replaying?null:quote.price),
      markPrice:snap?.markPrice??null,time:snap?.time??(replaying?null:quote.asOf),priceDigits:asset.digits,
      account,step:f?f.cursor+1:null,totalSteps:f?.total,hasNext:!!f&&!f.done,
      canTrade:!!snap&&(!replaying||!f.done),chartInterval:'15m',bars:replaying?f.history:(quote.candles||[]).slice(-48),
      preview:order=>snap?preview(account,{...order,...snap,symbol:asset.symbol}):{error:'quote'},
      canClose:id=>{const p=book.account.positions.find(p=>p.id===id);const q=replaying?snap:liveQuote(p?.key);return !!p&&q?.key===p.key&&q.time>=p.markedAt;},
      message:storageOK?message:'storage'};
  }
  function paint(){if(!disposed&&asset?.region==='crypto')ticket.update(model());}
  function action(kind,arg) {
    if(asset?.region!=='crypto')return;
    const initial=getContext(),{book}=initial,at=initial.f?.cursor,initialSymbol=asset.symbol,initialMode=mode;
    return transaction(book,()=>{
      if(asset.symbol!==initialSymbol||mode!==initialMode)return false;
      const {account,snap,f,replaying,key}=getContext();
      if(kind!=='reset' && (key!==initial.key||f?.cursor!==at)){message='unavailable';return false;}
      if(kind==='reset'){
        book.account=createAccount();
        if(book.symbol){book.replay=createMarginReplay(book.symbol);book.frame=book.replay.current();}
        message='reset';return true;
      }
      if(kind==='next'){
        if(!replaying||!f||f.done){message='end';return false;}
        const n=book.frame=book.replay.step(),b=n.bar;
        const events=tick(account,{key,price:n.price,time:n.asOf,barStart:b.time,barEnd:n.asOf,barOpen:b.open,low:b.low,high:b.high});
        message=events.length?'liquidated':n.done?'end':'';
        return true;
      }
      if(kind==='open'){
        if(!snap||replaying&&f.done){message=replaying&&f.done?'end':'unavailable';return false;}
        const result=open(account,{...arg,...snap,symbol:asset.symbol});
        message=result.error==='funds'?'insufficient':result.error?'invalid':'opened';
        return !result.error;
      }
      const p=account.positions.find(p=>p.id===arg),q=replaying?snap:liveQuote(p?.key);
      if(!p||!q){message='unavailable';return false;}
      const result=close(account,arg,q);
      message=result.error?'unavailable':result.position.reason==='liquidation'?'liquidated':'closed';
      return !result.error;
    });
  }
  const ticket=createMarginTicket(host,{onMode(value){
    if(!['replay','live'].includes(value)||mode===value)return;
    mode=value;message='';try{localStorage.setItem(ns+'mode',value);}catch{}
    paint();watch();
  },onNext:()=>action('next'),onReset:()=>action('reset'),onOpen:order=>action('open',order),onClose:id=>action('close',id)});

  // The existing positions panel already polls the selected contract's mark.
  // Continue polling the venue of other open live positions, including after
  // a switch of market, provided the page is visible.
  function receive(mark) {
    if(disposed||!available()||!mark||!perpetualSources[mark.symbol]?.includes(mark.sourceId)||
       !pos(mark.price)||!fresh(mark.asOf,Date.now()))return;
    const key=keyOf(mark.symbol,mark.sourceId),prev=marks.get(key);
    if(prev && mark.asOf<prev.asOf)return;
    const lastPrice=pos(mark.lastPrice)?mark.lastPrice:prev?.lastPrice;
    const lastAt=pos(mark.lastPrice)?mark.lastAt??mark.asOf:prev?.lastAt;
    marks.set(key,{...mark,lastPrice,lastAt});
    const book=bookFor(null);
    if(book.account.positions.some(p=>p.key===key&&p.markedAt<=mark.asOf)) {
      void transaction(book,()=>{
        if(!book.account.positions.some(p=>p.key===key&&p.markedAt<=mark.asOf))return false;
        const events=tick(book.account,{key,price:mark.price,time:mark.asOf});
        if(events.length&&mode==='live')message='liquidated';
        return true;
      });
    }else if(mode==='live')paint();
  }
  async function poll(key) {
    const [symbol,venue]=key.split('/');
    if(!perpetualSources[symbol]?.includes(venue))return;
    const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),6500);
    watches.set(key,{ac,after:Date.now()+5500});
    try{
      const market=await venueMark(symbol,venue,ac.signal);
      if(!market)return;
      // Binance premiumIndex supplies only a mark. Fetch the last transaction
      // separately so a manual close always pays a simulated market fill.
      if(venue==='binance-usdm') {
        receive(market);
        const res=await fetch('https://fapi.binance.com/fapi/v2/ticker/price?symbol='+encodeURIComponent(symbol),{signal:ac.signal,cache:'no-store',credentials:'omit'});
        if(res.ok){
          const r=await res.json();
          if(r.symbol===symbol&&pos(+r.price)&&fresh(+r.time,Date.now())){market.lastPrice=+r.price;market.lastAt=+r.time;}
        }
      }
      if(!ac.signal.aborted)receive(market);
    }catch{}finally{clearTimeout(timer);watches.set(key,{after:Date.now()+4000});}
  }
  function watch(){
    if(disposed||!available())return;
    const now=Date.now();
    for(const key of new Set(bookFor(null).account.positions.map(p=>p.key))) {
      const active=asset?.region==='crypto'&&quote&&key===keyOf(asset.symbol,quote.sourceId)&&!paperAccess(asset,quote,now,true);
      const w=watches.get(key);
      if(!active&&!w?.ac&&!(w?.after>now))void poll(key);
    }
  }
  function heartbeat(){if(!document.hidden){watch();if(mode==='live')paint();}}
  const timer=setInterval(heartbeat,1000);
  const sync=e=>{if(e.key===null||e.key?.startsWith(ns)) {
    for(const b of books.values())if(e.key===null||e.key===ns+b.id)read(b);
    paint();watch();
  }};
  window.addEventListener('storage',sync);
  window.addEventListener('online',heartbeat);window.addEventListener('offline',paint);
  document.addEventListener('visibilitychange',heartbeat);
  return {mark:receive,update(a,q,l){
    if(asset?.symbol!==a.symbol)message='';
    asset=a;quote=q;lang=l;paint();
  },destroy(){disposed=true;ticket.destroy();clearInterval(timer);for(const w of watches.values())w.ac?.abort();
    document.removeEventListener('visibilitychange',heartbeat);window.removeEventListener('online',heartbeat);
    window.removeEventListener('offline',paint);window.removeEventListener('storage',sync);}};
}
