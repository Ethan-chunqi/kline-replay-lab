import test from 'node:test';
import assert from 'node:assert/strict';
import {startBinanceDesk} from '../binance-live-desk.js';

function setup(t, interval) {
  let socket, state;
  class Socket {
    constructor(url) { this.url = url; socket = this; }
    close() {}
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  Object.defineProperty(globalThis, 'WebSocket', {value:Socket, configurable:true});
  t.after(() => Object.defineProperty(globalThis, 'WebSocket', original));
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status:503}));
  const stop = startBinanceDesk('BTCUSDT', interval, s => { state = s; });
  t.after(stop);
  return {
    url: socket.url,
    state: () => state,
    send(stream, data) { socket.onmessage({data:JSON.stringify({stream, data})}); },
  };
}

test('native rolling 24h statistics work without REST history or any executable quote', t => {
  const desk = setup(t, '15m'), now = Date.now();
  assert.match(desk.url, /btcusdt@ticker/);
  const packet = {s:'BTCUSDT', e:'24hrTicker', E:now, C:now, o:'100.0', h:'111', l:'90', c:'105', P:'5.0'};
  desk.send('btcusdt@ticker', packet);
  const ticker = {asOf:now, open:100, high:111, low:90, close:105, changePercent:5};
  assert.deepEqual(desk.state().dayTicker, ticker);
  for (const changes of [{C:now-60000}, {s:'SOLUSDT'}, {h:'101'}, {l:'xyz'}, {P:null}]) {
    desk.send('btcusdt@ticker', {...packet, ...changes, o:'104'});
    assert.deepEqual(desk.state().dayTicker, ticker);
  }
  assert.deepEqual(desk.state().candles, []);
  for (const key of ['price','lastAt','markPrice','markAt','chartAt']) assert.equal(desk.state()[key], null);
  assert.notEqual(desk.state().status, 'live');
});

test('a live kline and mark remain available while the REST history request fails', t => {
  const desk = setup(t, '1m'), now = Date.now(), time = Math.floor(now/60000)*60000;
  assert.doesNotMatch(desk.url, /btcusdt@ticker/);
  desk.send('btcusdt@kline_1m', {e:'kline', s:'BTCUSDT', E:now, k:{
    s:'BTCUSDT', i:'1m', t:time, T:time+59999, o:'100', h:'105', l:'99', c:'103', v:'10', L:1,
  }});
  desk.send('btcusdt@markPrice@1s', {s:'BTCUSDT', e:'markPriceUpdate', E:now, p:'102'});
  assert.equal(desk.state().price, 103);
  assert.equal(desk.state().markPrice, 102);
  assert.equal(desk.state().chartAt, now);
  assert.equal(desk.state().status, 'live');
  assert.equal(desk.state().candles.length, 1);
  assert.deepEqual(desk.state().archiveCandles, []);
});
