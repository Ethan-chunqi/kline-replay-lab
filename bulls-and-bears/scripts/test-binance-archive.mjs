import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';

const day = 86400000;
const width = {'1m':60000,'5m':300000,'15m':900000,'1h':3600000,'1d':day};

function archive(name, start, stop, frame, {skip, truncate, corrupt} = {}) {
  const lines = ['open_time,open,high,low,close,volume,close_time'];
  for (let time = start; time < stop; time += frame) {
    if (time !== skip) lines.push([time,100,102,99,101,3,time + frame - 1].join(','));
  }
  const gzip = gzipSync(lines.join('\n'));
  const body = gzip.subarray(10, -8), filename = Buffer.from(name + '.csv');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(corrupt ? 0 : gzip.readUInt32LE(gzip.length - 8), 14);
  header.writeUInt32LE(body.length, 18);
  header.writeUInt32LE(gzip.readUInt32LE(gzip.length - 4), 22);
  header.writeUInt16LE(filename.length, 26);
  const bytes = Buffer.concat([header,filename,body]);
  return truncate ? bytes.subarray(0,-2) : bytes;
}

let version=0;
async function setup(t, options = {}) {
  t.mock.method(Date, 'now', () => Date.UTC(2026,2,4,1));
  const requests=[];
  t.mock.method(globalThis, 'fetch', async url => {
    const name = url.split('/').at(-1).slice(0,-4);
    const [,interval,date] = name.match(/^BTCUSDT-([^/]+?)-(\d{4}-\d{2}(?:-\d{2})?)$/);
    requests.push(name);
    if (options.missing?.includes(date)) return new Response(null,{status:404});
    const start = Date.parse(date + (date.length===7 ? '-01' : '') + 'T00:00:00Z');
    const d=new Date(start);
    const stop=date.length===7 ? Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1) : start+day;
    return new Response(archive(name,start,stop,width[interval],options));
  });
  const functions = await import('../binance-archive.js?case=' + ++version);
  return {...functions,requests};
}

test('latest history keeps the full contiguous tail across UTC midnight and shares archive downloads', async t => {
  const {latestBinanceArchive,requests}=await setup(t);
  const [a,b]=await Promise.all([
    latestBinanceArchive('BTCUSDT','15m',128),latestBinanceArchive('BTCUSDT','15m',96)
  ]);
  assert.equal(a.length,128);
  assert.deepEqual(a.slice(-96),b);
  assert.equal(new Set(requests).size,2);
  assert.equal(requests.length,2);
  assert.equal(a.at(-1).time + width['15m'], Date.UTC(2026,2,4));
  assert.ok(a.every((c,i)=>!i || c.time===a[i-1].time+width['15m']));
});

test('missing newest session near midnight moves the displayed archive timestamp back by one day', async t => {
  const {latestBinanceArchive,requests}=await setup(t,{missing:['2026-03-03']});
  const bars=await latestBinanceArchive('BTCUSDT','1m',128);
  assert.equal(bars.length,128);
  assert.equal(bars.at(-1).time+60000,Date.UTC(2026,2,3));
  assert.ok(requests.every(n=>!n.endsWith('2026-03-04')));
  const opened=Date.UTC(2026,2,2,18,40);
  const historic=await latestBinanceArchive('BTCUSDT','1m',3,opened+25000);
  assert.equal(historic.at(-1).time,opened-60000);
});

test('a daily history window uses monthly archives and only the needed recent sessions',async t=>{
  const {binanceArchiveRange,requests}=await setup(t);
  const start=Date.UTC(2026,0,25),end=Date.UTC(2026,2,3)-1;
  const bars=await binanceArchiveRange('BTCUSDT','1d',start,end);
  assert.equal(bars.length,Math.floor((end-start)/day)+1);
  assert.deepEqual(requests,['BTCUSDT-1d-2026-01','BTCUSDT-1d-2026-02','BTCUSDT-1d-2026-03-01','BTCUSDT-1d-2026-03-02']);
});

test('historical sources never cross a missing session or an invalid, truncated or corrupted candle file',async t=>{
  for (const options of [{missing:['2026-03-02']},{skip:Date.UTC(2026,2,2,12)},{truncate:true},{corrupt:true}]) {
    await t.test(JSON.stringify(options),async sub=>{
      const {binanceArchiveRange}=await setup(sub,options);
      await assert.rejects(binanceArchiveRange('BTCUSDT','1h',Date.UTC(2026,2,1),Date.UTC(2026,2,4)-1));
    });
  }
});

test('unsupported contracts and unpublished UTC windows are rejected without a download',async t=>{
  const {binanceArchiveRange,requests}=await setup(t);
  await assert.rejects(binanceArchiveRange('BGBUSDT','1m',Date.UTC(2026,2,1),Date.UTC(2026,2,2)-1));
  await assert.rejects(binanceArchiveRange('BTCUSDT','1m',Date.UTC(2026,2,4),Date.UTC(2026,2,4,1)));
  assert.deepEqual(requests,[]);
});
