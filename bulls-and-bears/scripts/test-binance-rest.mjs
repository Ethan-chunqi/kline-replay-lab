import assert from 'node:assert/strict';
import test from 'node:test';
import {marketFetch} from '../binance-rest.js';

test('a USD-M rate limit is shared across endpoints but leaves the archive reachable', async t => {
  const until = Date.now() + 3_600_000;
  const values = new Map();
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem: (key,value) => values.set(key,value),
    getItem: key => values.get(key),
  }});
  const network=t.mock.method(globalThis, 'fetch', async url => {
    if(url.includes('data.binance.vision'))return new Response('archive');
    return Response.json({msg:'IP banned until '+until},{status:418});
  });
  const rest='https://fapi.binance.com/fapi/';
  assert.equal((await marketFetch(rest+'v1/klines')).status,418);
  await assert.rejects(marketFetch(rest+'v1/premiumIndex'), /cooling down/);
  assert.equal(Number([...values.values()][0]), until);
  assert.equal(await (await marketFetch('https://data.binance.vision/test')).text(),'archive');
  assert.equal(network.mock.callCount(),2);
});
