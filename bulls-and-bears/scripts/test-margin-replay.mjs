import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createMarginReplay} from '../margin-replay.js';
const intervalMs=900000;
for(const base of ['BTC','BNB','SOL','HYPE','ZEC','OKB','BGB']){
  const symbol=base+'USDT', feed=createMarginReplay(symbol);
  const first=feed.current(), venue=first.sourceId;
  const capture=JSON.parse(readFileSync(new URL('../extreme-windows/'+symbol+'-'+venue+'-low.json',import.meta.url)));
  const rows=new Map(capture.windows['15m'].map(row=>[row[0],row.slice(1,5)]));
  assert.equal(first.symbol,capture.symbol);
  assert.equal(first.sourceId,capture.sourceId);
  assert.equal(first.interval,'15m');
  assert.equal(first.cursor,0);
  const seen=[];
  let snapshot=first;
  while(snapshot){
    const {cursor,total,bar,history,price,asOf,done}=snapshot;
    seen.push(bar);
    assert.equal(history.length,first.history.length+cursor);
    assert.equal(asOf,bar.time+intervalMs-1);
    assert.equal(price,bar.close);
    assert.equal(done,cursor===total-1);
    assert.equal(asOf<=capture.asOf,true);
    assert.deepEqual(history.slice(first.history.length-1),seen);
    for(const [i,b] of history.entries()){
      assert.equal(b.time<=asOf,true);
      assert.deepEqual([b.open,b.high,b.low,b.close],rows.get(b.time));
      if(i)assert.equal(b.time,history[i-1].time+intervalMs);
    }
    assert.deepEqual(createMarginReplay(symbol,cursor).current(),snapshot);
    snapshot=feed.step();
  }
  assert.equal(feed.current().cursor,first.total-1);
  assert.equal(feed.step(),null);
  assert.deepEqual(createMarginReplay(symbol,-1).current(),first);
  assert.deepEqual(createMarginReplay(symbol,Infinity).current(),first);
  assert.deepEqual(createMarginReplay(symbol,first.total).current(),first);
}
assert.equal(createMarginReplay('UNKNOWN'),null);
assert.equal(createMarginReplay('__proto__'),null);
const btc=createMarginReplay('BTCUSDT'),start=btc.current().price,bar=btc.step().bar;
assert.ok((start-bar.low)/start>.02,'BTC scenario includes a >2% adverse excursion in the next real candle');
console.log('Historical practice feed passed for 7 symbols: source OHLC, no lookahead, sequential steps, end and restore.');
