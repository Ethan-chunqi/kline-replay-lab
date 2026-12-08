import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {asBinanceHistory,cachedHistory,overviewHistory,overviewState,storeHistory} from '../binance-overview-history.js';

const symbol='BTCUSDT',width=900000;
const raw=JSON.parse(await readFile(new URL('../snapshot.json',import.meta.url),'utf8'));
const saved=asBinanceHistory(raw,symbol);
assert.ok(saved);
assert.equal(asBinanceHistory({...raw,sourceId:'bybit-linear'},symbol),null);
assert.equal(asBinanceHistory({...raw,symbol:'SOLUSDT'},symbol),null);
assert.equal(asBinanceHistory({...raw,candles:raw.candles.filter((_,i)=>i!==4)},symbol),null);

const old=saved.candles.at(-1),now=old.time+10*width+100;
const current={...old,time:now-100};
const desk={candles:[current],chartAt:now,price:current.close,lastAt:now,dayTicker:{asOf:now}};
assert.equal(overviewHistory(saved,desk),saved);
const split=overviewState(symbol,desk,saved,now,true);
assert.equal(split.status,'stale');
assert.equal(split.asOf,saved.asOf);
assert.equal(split.price,old.close);
assert.deepEqual(split.liveQuote,{price:current.close,asOf:now,dayTicker:desk.dayTicker});
assert.equal(overviewState(symbol,desk,saved,now+17000,true).liveQuote,null);
assert.equal(overviewState(symbol,desk,saved,now,false).liveQuote,null);
assert.equal(overviewState(symbol,{},saved,now,false).price,old.close);

const next={...old,time:old.time+width};
const adjacent={candles:[next],chartAt:next.time+50};
assert.equal(overviewHistory(saved,adjacent),saved); // cached open candle was unfinished
const archived={...saved,asOf:next.time-1};
const joined=overviewHistory(archived,adjacent);
assert.equal(joined.candles.length,saved.candles.length);
assert.deepEqual(joined.candles.at(-2),old);
assert.deepEqual(joined.candles.at(-1),next);
const finalBar={...old,volume:old.volume+10};
const repaired=overviewHistory(saved,{candles:[finalBar,next],chartAt:next.time+50});
assert.equal(repaired.candles.length,saved.candles.length);
assert.equal(repaired.candles.at(-2),finalBar);
assert.equal(overviewHistory(saved,{candles:[{...old,volume:old.volume-1}],chartAt:saved.asOf+10}),saved);

const recovered=Array.from({length:100},(_,i)=>({...current,time:current.time+i*width}));
const recoveredAt=recovered.at(-1).time+100;
const healthy={...desk,chartAt:recoveredAt,lastAt:recoveredAt,candles:recovered};
const history=overviewHistory(saved,healthy);
assert.equal(history.candles,recovered);
assert.equal(overviewState(symbol,healthy,history,recoveredAt,true).status,'live');
assert.equal(overviewState(symbol,healthy,history,recoveredAt,true).dayTicker,desk.dayTicker);

const storage=new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),
}});
storage.set('btc-usdt-linear-perpetual-15m-v1',JSON.stringify(raw));
assert.equal(cachedHistory(symbol).asOf,saved.asOf);
storeHistory(symbol,joined);
storeHistory(symbol,saved);
assert.equal(cachedHistory(symbol).asOf,joined.asOf);
console.log('Binance overview snapshot, continuity, quote freshness and local-cache checks passed.');
