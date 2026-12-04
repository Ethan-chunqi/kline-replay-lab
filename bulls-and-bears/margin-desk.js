import {createAccount, preview, open, close, tick} from './margin-engine.js?v=20261204';
import {createMarginTicket} from './margin-ticket.js?v=20261204-live';
import {listenBinance,supportedBinance} from './binance-subscriptions.js?v=20261204-live';
import {perpetualSources} from './perpetuals.js?v=20261122-market-v3';

const storageKey='bb-margin/v1/live', intervalKey='bb-margin/live-interval', venue='binance-usdm';
const intervals=['1m','5m','15m','1h'], keyOf=symbol=>symbol+'/'+venue;
const fresh=(ms,now=Date.now())=>Number.isSafeInteger(ms)&&ms<=now+1500&&now-ms<=16000;
const positive=n=>Number.isFinite(n)&&n>0;
const available=()=>navigator.onLine!==false&&!document.hidden;

export function createMarginDesk(host,{venueMark}) {
  let account=createAccount(),raw,storageOK=true,asset,lang='zh',interval='1m',active=null,message='',disposed=false;
  let currentStream='',stopActive=null,frame=0;
  const prices=new Map(),otherStreams=new Map(),legacyWatches=new Map();
  function read() {
    try{
      const value=localStorage.getItem(storageKey);
      if(value!==raw){
        let saved;try{saved=JSON.parse(value);}catch{}
        account=createAccount(saved?.account);raw=value;
      }
    }catch{storageOK=false;}
  }
  read();
  try{const v=localStorage.getItem(intervalKey);if(intervals.includes(v))interval=v;}catch{}
  function paint(){
    if(!disposed&&asset?.region==='crypto')ticket.update(model());
  }
  function schedule(){
    if(disposed||frame||document.hidden)return;
    frame=requestAnimationFrame(()=>{frame=0;paint();});
  }
  async function transaction(apply) {
    function run(){
      if(disposed)return;
      if(storageOK)read();
      if(apply()){
        const value=JSON.stringify({account});
        try{localStorage.setItem(storageKey,value);raw=value;}catch{storageOK=false;}
      }
      reconcile();schedule();
    }
    if(navigator.locks)await navigator.locks.request(storageKey,run);else run();
  }
  function fill(key) {
    const s=prices.get(key);
    if(!s||!available()||!fresh(s.lastAt)||!fresh(s.markAt)||!positive(s.price)||!positive(s.markPrice))return null;
    return {key,price:s.price,markPrice:s.markPrice,time:Math.max(s.lastAt,s.markAt)};
  }
  function receive(key,s) {
    if(disposed||!available())return;
    const prev=prices.get(key)||{},next={...prev};
    if(positive(s.price)&&fresh(s.lastAt)&&!(prev.lastAt>s.lastAt)){next.price=s.price;next.lastAt=s.lastAt;}
    const updateMark=positive(s.markPrice)&&fresh(s.markAt)&&!(prev.markAt>s.markAt);
    if(updateMark){next.markPrice=s.markPrice;next.markAt=s.markAt;}
    prices.set(key,next);
    if(updateMark && (s.markPrice!==prev.markPrice||s.markAt!==prev.markAt)
        && account.positions.some(p=>p.key===key&&p.markedAt<=s.markAt)){
      void transaction(()=>{
        if(!account.positions.some(p=>p.key===key&&p.markedAt<=s.markAt))return false;
        const events=tick(account,{key,price:s.markPrice,time:s.markAt});
        if(events.length)message='liquidated';
        return true;
      });
    }
  }
  function activeFill() {
    // A confirmed tick from an old interval or the page's other venues cannot
    // make a disconnected, newly selected chart executable.
    if(!active||active.status!=='live'||!active.candles?.length||!fresh(active.chartAt)||!fresh(active.lastAt)||!fresh(active.markAt))return null;
    return fill(keyOf(asset.symbol));
  }
  function model(){
    const key=keyOf(asset.symbol),snap=activeFill(),tFresh=fresh(active?.lastAt)&&positive(active?.price);
    const mFresh=fresh(active?.markAt)&&positive(active?.markPrice),cFresh=fresh(active?.chartAt)&&!!active?.candles?.length;
    const feedStatus=!supportedBinance(asset.symbol)||active?.status==='unsupported'?'unsupported':
      !available()?'offline':snap?'live':tFresh&&cFresh&&!mFresh?'markWait':
      active?.status==='offline'?'offline':(active?.status==='stale'||active?.lastAt||active?.chartAt)?'stale':'connecting';
    return {symbol:asset.symbol,interval,chartInterval:interval,lang,mode:'live',key,source:'Binance',
      price:tFresh?active.price:null,markPrice:mFresh?active.markPrice:null,time:active?.chartAt||active?.lastAt||null,
      tradeTime:active?.lastAt,markTime:active?.markAt,chartStale:!cFresh,feedStatus,priceDigits:asset.digits,
      bars:active?.candles||[],account,canTrade:!!snap,preview:order=>snap?preview(account,{...order,...snap,symbol:asset.symbol}):{error:'quote'},
      canClose:id=>{const p=account.positions.find(p=>p.id===id);const q=p&&(p.key===key?activeFill():fill(p.key));return !!q&&q.time>=p.markedAt;},
      message:storageOK?message:'storage'};
  }
  function action(kind,arg){
    if(asset?.region!=='crypto')return;
    const symbol=asset.symbol,stream=currentStream;
    void transaction(()=>{
      if(asset.symbol!==symbol||currentStream!==stream)return false;
      if(kind==='reset'){account=createAccount();message='reset';return true;}
      if(kind==='open'){
        const q=activeFill();
        if(!q){message='unavailable';return false;}
        const r=open(account,{...arg,...q,symbol});
        message=r.error==='funds'?'insufficient':r.error?'invalid':'opened';return !r.error;
      }
      const p=account.positions.find(p=>p.id===arg),q=p&&(p.key===keyOf(symbol)?activeFill():fill(p.key));
      if(!p||!q){message='unavailable';return false;}
      const r=close(account,arg,q);
      message=r.error?'unavailable':r.position.reason==='liquidation'?'liquidated':'closed';return !r.error;
    });
  }
  const ticket=createMarginTicket(host,{onReset:()=>action('reset'),onOpen:o=>action('open',o),onClose:id=>action('close',id),
    onInterval:v=>{if(intervals.includes(v)&&interval!==v){interval=v;message='';try{localStorage.setItem(intervalKey,v);}catch{}
      reconcile();paint();}}});

  // Previous versions allowed other venues in the live wallet. Continue to
  // mark and close those existing legs at their original venue, without ever
  // using these prices in the Binance chart or accepting new orders on them.
  async function watchLegacy(key) {
    const [symbol,source]=key.split('/');
    if(source===venue||!perpetualSources[symbol]?.includes(source))return;
    const w=legacyWatches.get(key);
    if(w?.ac||w?.after>Date.now())return;
    const ac=new AbortController();legacyWatches.set(key,{ac});
    const timer=setTimeout(()=>ac.abort(),6500);
    try{
      const s=await venueMark(symbol,source,ac.signal);
      if(s&&!ac.signal.aborted)receive(key,{price:s.lastPrice,lastAt:s.asOf,markPrice:s.price,markAt:s.asOf});
    }catch{}finally{clearTimeout(timer);legacyWatches.set(key,{after:Date.now()+4000});schedule();}
  }
  function reconcile(){
    if(disposed)return;
    const selected=asset?.region==='crypto'&&supportedBinance(asset.symbol)?asset.symbol:null;
    const id=selected?selected+'/'+interval:'';
    if(id!==currentStream){
      stopActive?.();stopActive=null;currentStream=id;active=null;
      if(selected)stopActive=listenBinance(selected,interval,s=>{
        if(currentStream!==id||s.symbol!==selected||s.sourceId!==venue||s.interval!==interval)return;
        active=s;
        receive(keyOf(selected),s);schedule();
      });
    }
    const positions=new Set(account.positions.map(p=>p.key));
    const wanted=new Set([...positions].filter(k=>k.endsWith('/'+venue)&&k!==keyOf(selected)));
    for(const [k,stop] of otherStreams)if(!wanted.has(k)){stop();otherStreams.delete(k);}
    for(const k of wanted)if(!otherStreams.has(k)){
      const [symbol]=k.split('/');
      if(supportedBinance(symbol))otherStreams.set(k,listenBinance(symbol,'1m',s=>{
        if(s.symbol===symbol&&s.sourceId===venue)receive(k,s);
      }));
    }
    if(available())for(const k of positions)if(!k.endsWith('/'+venue))void watchLegacy(k);
  }
  function heartbeat(){if(available()){reconcile();schedule();}}
  const timer=setInterval(heartbeat,1000);
  const sync=e=>{if(e.key===null||e.key===storageKey){read();reconcile();schedule();}};
  window.addEventListener('storage',sync);
  window.addEventListener('online',heartbeat);window.addEventListener('offline',paint);
  document.addEventListener('visibilitychange',heartbeat);
  return {update(a,q,l){
    const changed=asset?.symbol!==a.symbol||lang!==l;if(changed)message='';
    asset=a;lang=l;reconcile();if(changed)paint();else schedule();
  },destroy(){disposed=true;ticket.destroy();clearInterval(timer);cancelAnimationFrame(frame);stopActive?.();
    for(const stop of otherStreams.values())stop();
    for(const w of legacyWatches.values())w.ac?.abort();
    document.removeEventListener('visibilitychange',heartbeat);window.removeEventListener('online',heartbeat);
    window.removeEventListener('offline',paint);window.removeEventListener('storage',sync);}};
}
