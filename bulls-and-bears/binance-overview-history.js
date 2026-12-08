// History for the overview only. Order tickets always use the independent live subscription.
import {readSnapshot} from './feed.js?v=20261208-history';

const width=15*60_000;
const historySize=675;
export const dayBars=96;
const instrument=symbol=>({symbol,market:'perpetual',interval:'15m'});
const key=symbol=>'bulls-bears-binance-15m-'+symbol;

export function asBinanceHistory(data,symbol) {
  if(data?.sourceId!=='binance-usdm')return null;
  try {return readSnapshot(data,instrument(symbol));}
  catch {return null;}
}

export function cachedHistory(symbol) {
  const legacy=symbol.slice(0,-4).toLowerCase()+'-usdt-linear-perpetual-15m-v1';
  let newest=null;
  for(const cacheKey of [key(symbol),legacy]) {
    try {
      const entry=asBinanceHistory(JSON.parse(localStorage.getItem(cacheKey)),symbol);
      if(entry && (!newest || entry.asOf>newest.asOf))newest=entry;
    } catch { /* Storage is optional. */ }
  }
  return newest;
}

export function storeHistory(symbol,history) {
  if(history.candles.length<historySize)return;
  try {
    const existing=JSON.parse(localStorage.getItem(key(symbol)));
    if(existing?.asOf>history.asOf && asBinanceHistory(existing,symbol))return;
  } catch { /* A broken cache can be replaced. */ }
  try {
    localStorage.setItem(key(symbol),JSON.stringify({...instrument(symbol),source:'Binance',sourceId:'binance-usdm',
      asOf:history.asOf,candles:history.candles.slice(-historySize)}));
  } catch { /* Storage is optional. */ }
}

// A single post-reconnect tick must never replace a week of history or be
// appended across a gap. An overlapping candle can finish a cached partial bar.
export function overviewHistory(previous,desk) {
  const bars=desk.candles,asOf=desk.chartAt;
  if(!bars?.length || !Number.isSafeInteger(asOf))return previous;
  const current={asOf,candles:bars};
  if(!previous)return current;
  const old=previous.candles,last=old.at(-1),tail=bars.at(-1);
  if(tail.time<last.time || (tail.time===last.time && asOf<previous.asOf))return previous;
  const first=bars[0].time;
  if(first<=old[0].time)return current;
  const overlap=bars[(last.time-first)/width];
  const matches=overlap && overlap.open===last.open && overlap.high>=last.high &&
    overlap.low<=last.low && overlap.volume>=last.volume;
  const followsClosed=first===last.time+width && previous.asOf>=last.time+width-1;
  if(matches || followsClosed) {
    const prefix=old.slice(0,(first-old[0].time)/width);
    return {asOf,candles:prefix.concat(bars).slice(-historySize)};
  }
  return bars.length>=dayBars ? current : previous;
}

export function overviewState(symbol,desk,history,now,online) {
  const valid=Number.isFinite(desk.price)&&desk.price>0&&Number.isSafeInteger(desk.lastAt);
  const offline=!online||desk.status==='offline';
  const recent=valid && !offline && desk.lastAt<=now+1500 && now-desk.lastAt<=16000;
  const tail=history?.candles.at(-1);
  const quoteFits=!tail || (desk.lastAt>=tail.time && desk.lastAt<=tail.time+width+12000 &&
    Math.abs(desk.lastAt-history.asOf)<=16000);
  const base={...instrument(symbol),source:'Binance',sourceId:'binance-usdm',candles:history?.candles||[]};
  if(tail && (!valid || !quoteFits)) {
    const liveQuote=recent?{price:desk.price,asOf:desk.lastAt,dayTicker:desk.dayTicker}:null;
    return {...base,price:tail.close,asOf:history.asOf,status:'stale',liveQuote};
  }
  const status=recent?'live':valid?'stale':offline||desk.status==='stale'||desk.status==='unsupported'?'offline':'loading';
  return {...base,asOf:valid?desk.lastAt:null,price:valid?desk.price:null,status,dayTicker:recent?desk.dayTicker:null};
}
