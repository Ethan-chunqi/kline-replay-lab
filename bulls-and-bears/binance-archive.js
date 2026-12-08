// Binance publishes completed UTC sessions as single-CSV ZIP files in its USD-M archive.
import {perpetualSources} from './perpetuals.js?v=20261122-market-v3';

const day = 86_400_000;
const widths = {'1m':60000, '5m':300000, '15m':900000, '30m':1800000, '1h':3600000, '1d':day};
const files = new Map();
const utcDay = time => Math.floor(time / day) * day;
const isoDay = time => new Date(time).toISOString().slice(0, 10);
const isMissing = error => error?.message === 'Archive not published';

function widthOf(symbol, interval) {
  if (!perpetualSources[symbol]?.includes('binance-usdm') || !Object.hasOwn(widths, interval)) {
    throw new Error('Unsupported Binance USD-M archive');
  }
  return widths[interval];
}

async function unpack(bytes, name, width, first, stop) {
  const view = new DataView(bytes);
  // Binance supplies sizes in the local file header and uses raw DEFLATE.
  if (view.byteLength < 30 || view.getUint32(0, true) !== 0x04034b50 ||
      (view.getUint16(6, true) & 9) !== 0 || view.getUint16(8, true) !== 8) {
    throw new Error('Invalid Binance archive header');
  }
  const size = view.getUint32(18, true), plainSize = view.getUint32(22, true);
  const nameSize = view.getUint16(26, true), offset = 30 + nameSize + view.getUint16(28, true);
  if (!size || offset + size > bytes.byteLength || plainSize > (1 + (stop - first) / width) * 512 ||
      new TextDecoder().decode(new Uint8Array(bytes, 30, nameSize)) !== name + '.csv') {
    throw new Error('Invalid Binance archive member');
  }
  // Feed the ZIP member's DEFLATE payload, CRC32 and size to the browser's gzip
  // decoder so checksum verification happens before any prices are accepted.
  const footer = new DataView(new ArrayBuffer(8));
  footer.setUint32(0, view.getUint32(14, true), true);
  footer.setUint32(4, plainSize, true);
  const header = Uint8Array.of(31,139,8,0,0,0,0,0,0,255);
  const stream = new Blob([header, new Uint8Array(bytes, offset, size), footer]).stream().pipeThrough(new DecompressionStream('gzip'));
  const decoded = await new Response(stream).arrayBuffer();
  if (decoded.byteLength !== plainSize) throw new Error('Truncated Binance archive');
  const lines = new TextDecoder().decode(decoded).trim().split(/\r?\n/);
  if (lines[0]?.startsWith('open_time,')) lines.shift();
  const rows = [];
  for (const line of lines) {
    const fields = line.split(',').slice(0, 7);
    const [time,open,high,low,close,volume,closeTime] = fields.map(Number);
    if (fields.length !== 7 || fields.some(field => !field.trim()) ||
        !Number.isSafeInteger(time) || time < first || time >= stop || time % width ||
        closeTime !== time + width - 1 || ![open,high,low,close,volume].every(Number.isFinite) ||
        low <= 0 || low > Math.min(open,close) || high < Math.max(open,close) || volume < 0 ||
        (rows.length && time !== rows.at(-1).time + width)) throw new Error('Invalid Binance archive candles');
    rows.push({time,open,high,low,close,volume});
  }
  if (!rows.length) throw new Error('Empty Binance archive');
  return rows;
}

function file(symbol, interval, first, stop, monthly) {
  const date = isoDay(first).slice(0, monthly ? 7 : 10);
  const name = symbol + '-' + interval + '-' + date;
  const cached = files.get(name);
  if (cached && Date.now() < cached.expires) return cached.task;
  const entry = {expires:Infinity};
  entry.task = (async () => {
    const url = 'https://data.binance.vision/data/futures/um/' + (monthly ? 'monthly' : 'daily') +
      '/klines/' + symbol + '/' + interval + '/' + name + '.zip';
    const response = await fetch(url, {credentials:'omit', signal:AbortSignal.timeout(6500)});
    if (response.status === 404) throw new Error('Archive not published');
    if (!response.ok) throw new Error('Binance archive unavailable');
    const bytes = await response.arrayBuffer();
    return unpack(bytes, name, widths[interval], first, stop);
  })().catch(error => {
    entry.expires = Date.now() + (isMissing(error) ? 60_000 : 10_000);
    throw error;
  });
  files.set(name, entry);
  if (files.size > 70) files.delete(files.keys().next().value);
  return entry.task;
}

async function dailyFiles(symbol, interval, first, stop) {
  const result = [];
  for (let cursor = first; cursor < stop;) {
    const batch = [];
    while (cursor < stop && batch.length < 4) {
      batch.push(file(symbol, interval, cursor, cursor + day, false));
      cursor += day;
    }
    for (const rows of await Promise.all(batch)) result.push(...rows);
  }
  return result;
}

// Exact closed window. An archive with a missing session or an absent bucket is unusable.
export async function binanceArchiveRange(symbol, interval, start, end) {
  const width = widthOf(symbol, interval);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start ||
      start % width || end >= utcDay(Date.now())) throw new Error('Range outside published sessions');
  const sessionsEnd = utcDay(end) + day;
  const rows = [];
  let cursor = utcDay(start);
  while (cursor < sessionsEnd) {
    const date = new Date(cursor);
    const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    const monthEnd = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const stop = Math.min(sessionsEnd, monthEnd);
    let bars;
    // A monthly daily-candle file has at most 31 rows. For intraday data use
    // monthly files only for multi-day windows and avoid large 1m/5m downloads.
    if (monthEnd <= utcDay(Date.now()) && (interval === '1d' ||
        (width >= widths['15m'] && stop - cursor >= 5 * day))) {
      try { bars = await file(symbol, interval, monthStart, monthEnd, true); }
      catch (error) { if (!isMissing(error)) throw error; }
    }
    bars ??= await dailyFiles(symbol, interval, cursor, stop);
    for (const b of bars) if (b.time >= start && b.time <= end && b.time >= cursor && b.time < stop) rows.push(b);
    cursor = stop;
  }
  const count = 1 + Math.floor((end - start) / width);
  if (rows.length !== count || rows.some((b, i) => b.time !== start + i * width)) {
    throw new Error('Incomplete Binance archive range');
  }
  return rows;
}

// Tail for display during a REST outage. Its timestamp is the actual archived
// close; it cannot be used to price an order or span a gap to a live tick.
export async function latestBinanceArchive(symbol, interval, count, end = Date.now()) {
  const width = widthOf(symbol, interval);
  if (!Number.isSafeInteger(count) || count < 1 || count > 1500 || !Number.isSafeInteger(end)) {
    throw new Error('Invalid archive tail');
  }
  let stop = Math.min(utcDay(Date.now()), Math.floor((end + 1) / width) * width);
  // Yesterday's archive may still be publishing shortly after midnight UTC.
  for (let attempt = 0; attempt < 3; attempt++) {
    const first = utcDay(stop - 1);
    try { await file(symbol, interval, first, first + day, false); }
    catch (error) {
      if (!isMissing(error) || attempt === 2) throw error;
      stop = first;
      continue;
    }
    return binanceArchiveRange(symbol, interval, stop - count * width, stop - 1);
  }
}
