// Public Binance USDⓈ-M market data only. No API key, user stream or order endpoints.
import {latestBinanceArchive} from './binance-archive.js';
import {marketFetch} from './binance-rest.js';

const day = 86400000;
const rest='https://fapi.binance.com',stream='wss://fstream.binance.com/market/stream?streams=';
const widths={'1m':60000,'5m':300000,'15m':900000,'1h':3600000};
const contracts=new Set(['BTCUSDT','BNBUSDT','SOLUSDT','HYPEUSDT','ZECUSDT']);
const positive=x=>Number.isFinite(x)&&x>0;
const stamp=x=>Number.isSafeInteger(x)&&x>0;
const fresh=(time,now,age=16000)=>stamp(time)&&time<=now+3000&&now-time<=age;
const online=()=>globalThis.navigator?.onLine!==false;
function candle(time,open,high,low,close,vol) {
  const b={time:+time,open:+open,high:+high,low:+low,close:+close,volume:+vol};
  if(!stamp(b.time)||![b.open,b.high,b.low,b.close].every(positive)||b.low>Math.min(b.open,b.close)||
     b.high<Math.max(b.open,b.close)||!Number.isFinite(b.volume)||b.volume<0)return null;
  return b;
}
export function startBinanceDesk(symbol,interval,onUpdate){
  const width=Object.hasOwn(widths,interval)&&widths[interval],limit=interval==='15m'?680:128;
  const supported=Boolean(width)&&contracts.has(symbol);
  let state={symbol,interval,source:'Binance',sourceId:'binance-usdm',market:'perpetual',
    price:null,lastAt:null,markPrice:null,markAt:null,chartAt:null,candles:[],archiveCandles:[],dayTicker:null,status:supported?'loading':'unsupported',transport:null};
  onUpdate({...state});
  if(!supported)return ()=>{};
  const name=symbol.toLowerCase(), kline=name+'@kline_'+interval,mark=name+'@markPrice@1s';
  const ticker=name+'@ticker';
  const streamUrl=stream+[kline,mark,...(interval==='15m'?[ticker]:[])].join('/'),params='?symbol='+encodeURIComponent(symbol);
  const acs=new Set(), after={klines:0,last:0,mark:0}, busy=new Set();
  let socket=null,retryAt=0,attempt=0,openedAt=0,lastWire=0,lastWireBar=0,stopped=false,gotHistory=false;
  let archiveBusy=false,nextArchive=Date.now()+2400;
  let lastWsBarTime=0,lastWsEvent=0,lastTradeId=-1,lastTradeBucket=0;
  const emit=()=>{
    if(stopped)return;
    const now=Date.now();
    state.status=!online()?'offline':fresh(state.lastAt,now)&&fresh(state.markAt,now)?'live':
      state.lastAt||state.markAt||state.chartAt||now-started>10000?'stale':'loading';
    onUpdate({...state});
  };
  const started=Date.now();
  function last(price,at,transport) {
    if(!positive(price)||!fresh(at,Date.now())||at<(state.lastAt||0))return false;
    state.price=price;state.lastAt=at;state.transport=transport;return true;
  }
  function marked(price,at) {
    if(!positive(price)||!fresh(at,Date.now())||at<(state.markAt||0))return false;
    state.markPrice=price;state.markAt=at;return true;
  }
  function updateDayTicker(d) {
    const asOf=d.C, open=+d.o, high=+d.h, low=+d.l, close=+d.c, changePercent=Number(d.P);
    if(!fresh(asOf,Date.now()) || asOf<(state.dayTicker?.asOf||0) ||
       ![open,high,low,close].every(positive) || high<Math.max(open,close) ||
       low>Math.min(open,close) || !Number.isFinite(changePercent) || d.P==null || d.P==='')return false;
    state.dayTicker={asOf,open,high,low,close,changePercent};
    return true;
  }
  // These completed candles may end before today's first received trade. Keep
  // them separate from the feed timestamps used to qualify simulated orders.
  async function recoverArchive(now) {
    if(archiveBusy || gotHistory || now<nextArchive)return;
    archiveBusy=true;
    try {
      const bars=await latestBinanceArchive(symbol,interval,limit);
      if(stopped || !bars.length)return;
      const archiveEnd=bars.at(-1).time+width;
      nextArchive=archiveEnd>=Math.floor(now/day)*day ? Math.floor(now/day)*day+day : now+300000;
      if(bars.at(-1).time!==state.archiveCandles.at(-1)?.time){
        state.archiveCandles=bars;
        emit();
      }
    }catch{nextArchive=Date.now()+60000;}
    finally{archiveBusy=false;}
  }
  function validBucket(t,now){return t%width===0&&t<=now+3000&&t+width>=now-16000;}
  function addLiveBar(b,eventTime){
    if(!b||!validBucket(b.time,eventTime)||!fresh(eventTime,Date.now())||eventTime<lastWsEvent)return false;
    const prior=state.candles.at(-1);
    if(prior&&b.time<prior.time)return false;
    if(prior&&b.time===prior.time&&(b.volume<prior.volume||b.high<prior.high||b.low>prior.low))return false;
    if(!prior||b.time>prior.time+width){state.candles=[b];gotHistory=false;}
    else state.candles=(b.time===prior.time?state.candles.slice(0,-1):state.candles.slice(1-limit)).concat(b);
    lastWsEvent=eventTime;lastWsBarTime=b.time;lastWireBar=Date.now();
    state.chartAt=Math.max(state.chartAt||0,eventTime);return true;
  }
  function mergeHistory(rows,requestedAt) {
    const now=Date.now();if(!Array.isArray(rows)||!rows.length)return false;
    const incoming=[];
    for(const row of rows){
      if(!Array.isArray(row)||+row[6]-+row[0]!==width-1)return false;
      const b=candle(...row.slice(0,6));if(!b||b.time%width||incoming.length&&b.time!==incoming.at(-1).time+width)return false;
      incoming.push(b);
    }
    const tail=incoming.at(-1);if(!validBucket(tail.time,now))return false;
    const prior=state.candles, map=new Map(prior.map(b=>[b.time,b]));
    for(const b of incoming){
      const old=map.get(b.time);
      // Never regress a more complete or newer in-flight WebSocket candle.
      if(old&&(old.volume>b.volume||old.high>b.high||old.low<b.low||
         (b.time===lastWsBarTime&&lastWireBar>=requestedAt)))continue;
      map.set(b.time,b);
    }
    // Do not visually connect candles across a gap after a disconnect.
    const merged=[...map.values()].sort((a,b)=>a.time-b.time).slice(-limit);
    let cut=merged.length-1;
    while(cut>0&&merged[cut].time-merged[cut-1].time===width)cut--;
    state.candles=merged.slice(cut);
    gotHistory=state.candles.length>=limit-1;
    state.chartAt=Math.max(state.chartAt||0,Math.min(now,tail.time+width-1));
    return true;
  }
  function detach(reconnect=true){
    const ws=socket;socket=null;
    if(ws){ws.onmessage=ws.onopen=ws.onerror=ws.onclose=null;try{ws.close();}catch{}}
    if(reconnect){retryAt=Date.now()+Math.min(20000,1000*2**Math.min(attempt++,4));}
  }
  function connect() {
    if(stopped||!online()||socket||Date.now()<retryAt)return;
    try{socket=new WebSocket(streamUrl);}catch{detach();return;}
    const ws=socket;openedAt=Date.now();lastWire=0;
    ws.onclose=()=>{if(socket===ws)detach();};
    ws.onerror=()=>{if(socket===ws)detach();};
    ws.onmessage=e=>{
      if(stopped||socket!==ws||!online())return;
      let obj;try{obj=JSON.parse(e.data);}catch{return;}
      const d=obj?.data,time=d?.E;
      if(d?.s!==symbol||!fresh(time,Date.now()))return;
      if(obj.stream===mark&&d.e==='markPriceUpdate'&&marked(+d.p,time)){
        lastWire=Date.now();attempt=0;emit();return;
      }
      if(interval==='15m'&&obj.stream===ticker&&d.e==='24hrTicker'&&updateDayTicker(d)){
        lastWire=Date.now();attempt=0;emit();return;
      }
      const k=d.k;
      if(obj.stream!==kline||d.e!=='kline'||k?.s!==symbol||k.i!==interval||+k.T-+k.t!==width-1)return;
      const b=candle(k.t,k.o,k.h,k.l,k.c,k.v);if(!addLiveBar(b,time))return;
      // A repeated OHLC tick cannot extend the lifetime of the last trade. A
      // new trade identifier is evidence of a subsequent matching trade.
      const tradeId=Number.isSafeInteger(k.L)&&k.L>=0?k.L:null;
      if(b.volume>0&&(b.time!==lastTradeBucket||tradeId!==null&&tradeId>lastTradeId||!state.lastAt)){
        if(last(b.close,time,'ws')){lastTradeBucket=b.time;lastTradeId=tradeId??-1;}
      }
      lastWire=Date.now();attempt=0;emit();
    };
  }
  async function poll(type,url,apply,delay){
    if(stopped||busy.has(type)||after[type]>Date.now())return;
    busy.add(type);const ac=new AbortController();acs.add(ac);
    const requestedAt=Date.now(),timer=setTimeout(()=>ac.abort(),6500);
    try{
      const response=await marketFetch(rest+url,{cache:'no-store',credentials:'omit',signal:ac.signal,redirect:'error'});
      if(!response.ok)return;
      const data=await response.json();
      if(!stopped&&online()&&apply(data,requestedAt))emit();
    }catch{}finally{clearTimeout(timer);busy.delete(type);acs.delete(ac);after[type]=Date.now()+delay;}
  }
  function pump(){
    if(stopped)return;
    const now=Date.now();
    if(!online()){if(socket)detach(false);if(state.status!=='offline')emit();return;}
    if(socket&&now-(lastWire||openedAt)>18000)detach();
    connect();
    void recoverArchive(now);
    if(!gotHistory||now-lastWireBar>5000){
      const n=gotHistory?3:limit;
      void poll('klines','/fapi/v1/klines'+params+'&interval='+interval+'&limit='+n,mergeHistory,4000);
    }
    if(!fresh(state.lastAt,now,3200))void poll('last','/fapi/v2/ticker/price'+params,
      d=>d?.symbol===symbol&&last(+d.price,+d.time,'rest'),3000);
    if(!fresh(state.markAt,now,3200))void poll('mark','/fapi/v1/premiumIndex'+params,
      d=>d?.symbol===symbol&&marked(+d.markPrice,+d.time),3000);
    const live=fresh(state.lastAt,now)&&fresh(state.markAt,now);
    if((state.status==='live')!==live||state.status==='offline'||state.status==='loading'&&now-started>10000)emit();
  }
  // Start all four sources independently. A missing history or an unreachable
  // REST service must not prevent a genuine public data stream from working.
  pump();const timer=setInterval(pump,1000);
  globalThis.addEventListener?.('online',pump);globalThis.addEventListener?.('offline',pump);
  return ()=>{stopped=true;clearInterval(timer);detach(false);for(const ac of acs)ac.abort();
    globalThis.removeEventListener?.('online',pump);globalThis.removeEventListener?.('offline',pump);};
}
