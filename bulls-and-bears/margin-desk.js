import {createAccount, preview, open, close, tick} from './margin-engine.js?v=20261204';
import {createMarginAccounts} from './margin-accounts.js?v=20261205-accounts';
import {createMarginTicket} from './margin-ticket.js?v=20261208-history';
import {listenBinance,supportedBinance} from './binance-subscriptions.js?v=20261208-history';
import {perpetualSources} from './perpetuals.js?v=20261122-market-v3';

const intervalKey='bb-margin/live-interval', venue='binance-usdm';
const intervals=['1m','5m','15m','1h'], keyOf=symbol=>symbol+'/'+venue;
const fresh=(ms,now=Date.now())=>Number.isSafeInteger(ms)&&ms<=now+1500&&now-ms<=16000;
const positive=n=>Number.isFinite(n)&&n>0;
const available=()=>navigator.onLine!==false&&!document.hidden;

export function createMarginDesk(host,{venueMark}) {
  const accounts=createMarginAccounts();
  let asset,lang='zh',interval='1m',active=null,message='',disposed=false;
  let currentStream='',stopActive=null,frame=0;
  const prices=new Map(),otherStreams=new Map(),legacyWatches=new Map();
  try{const v=localStorage.getItem(intervalKey);if(intervals.includes(v))interval=v;}catch{}
  function paint(){
    if(!disposed&&asset?.region==='crypto')ticket.update(model());
  }
  function schedule(){
    if(disposed||frame||document.hidden)return;
    frame=requestAnimationFrame(()=>{frame=0;paint();});
  }
  async function transaction(id,apply) {
    await accounts.change(id,wallet=>!disposed&&apply(wallet));
    reconcile();schedule();
  }
  function selectAccount(id) {
    accounts.select(id);
    message='';
    paint();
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
    if(!updateMark || (s.markPrice===prev.markPrice && s.markAt===prev.markAt))return;
    const needsMark=p=>p.key===key&&(p.markedAt<s.markAt||(p.markedAt===s.markAt&&p.mark!==s.markPrice));
    for(const [id,wallet] of accounts.wallets){
      if(!wallet.account.positions.some(needsMark))continue;
      void transaction(id,({account})=>{
        if(!account.positions.some(needsMark))return false;
        const events=tick(account,{key,price:s.markPrice,time:s.markAt});
        if(events.length&&accounts.selected===id)message='liquidated';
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
    const accountId=accounts.selected, {account}=accounts.wallets.get(accountId);
    const choices=Array.from(accounts.wallets,([id,wallet])=>({id,name:wallet.name})).sort((a,b)=>Number(a.id)-Number(b.id));
    const key=keyOf(asset.symbol),snap=activeFill(),tFresh=fresh(active?.lastAt)&&positive(active?.price);
    const mFresh=fresh(active?.markAt)&&positive(active?.markPrice),cFresh=fresh(active?.chartAt)&&!!active?.candles?.length;
    const feedStatus=!supportedBinance(asset.symbol)||active?.status==='unsupported'?'unsupported':
      !available()?'offline':snap?'live':tFresh&&cFresh&&!mFresh?'markWait':
      active?.status==='offline'?'offline':(active?.status==='stale'||active?.lastAt||active?.chartAt)?'stale':'connecting';
    return {symbol:asset.symbol,interval,chartInterval:interval,lang,mode:'live',key,source:'Binance',
      price:tFresh?active.price:null,markPrice:mFresh?active.markPrice:null,time:active?.chartAt||active?.lastAt||null,
      tradeTime:active?.lastAt,markTime:active?.markAt,chartStale:!cFresh,feedStatus,priceDigits:asset.digits,
      bars:active?.candles||[],archiveBars:active?.archiveCandles||[],account,accountId,browserCode:accounts.browserCode,accounts:choices,canTrade:!!snap,preview:order=>snap?preview(account,{...order,...snap,symbol:asset.symbol}):{error:'quote'},
      canClose:id=>{const p=account.positions.find(p=>p.id===id);const q=p&&(p.key===key?activeFill():fill(p.key));return !!q&&q.time>=p.markedAt;},
      message:accounts.persistent?message:'storage'};
  }
  function action(kind,arg,id){
    if(asset?.region!=='crypto'||id!==accounts.selected)return;
    const symbol=asset.symbol,stream=currentStream;
    const original=kind==='close'?accounts.wallets.get(id).account.positions.find(p=>p.id===arg):null;
    const report=value=>{if(accounts.selected===id)message=value;};
    void transaction(id,wallet=>{
      if(asset.symbol!==symbol||currentStream!==stream)return false;
      const {account}=wallet;
      if(kind==='reset'){wallet.account=createAccount();report('reset');return true;}
      if(kind==='open'){
        const q=activeFill();
        if(!q){report('unavailable');return false;}
        const r=open(account,{...arg,...q,symbol});
        report(r.error==='funds'?'insufficient':r.error?'invalid':'opened');return !r.error;
      }
      const p=account.positions.find(p=>p.id===arg),q=p&&(p.key===keyOf(symbol)?activeFill():fill(p.key));
      if(!p||!q||p.openedAt!==original?.openedAt||p.key!==original.key){report('unavailable');return false;}
      const r=close(account,arg,q);
      report(r.error?'unavailable':r.position.reason==='liquidation'?'liquidated':'closed');return !r.error;
    });
  }
  const ticket=createMarginTicket(host,{
    onReset:id=>action('reset',null,id),onOpen:(o,id)=>action('open',o,id),onClose:(position,id)=>action('close',position,id),
    onSelectAccount:selectAccount,onCreateAccount:async name=>{
      const id=await accounts.create(name);
      if(!disposed)selectAccount(id);
    },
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
    const positions=new Set();
    for(const {account} of accounts.wallets.values())for(const p of account.positions)positions.add(p.key);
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
  void accounts.ready.then(schedule);
  const timer=setInterval(heartbeat,1000);
  const sync=e=>{if(e.storageArea===localStorage&&accounts.sync(e.key)){reconcile();schedule();}};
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
