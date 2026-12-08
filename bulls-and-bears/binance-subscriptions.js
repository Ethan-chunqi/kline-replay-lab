// Reuse the same public feed when the overview, order form and a position
// watch the same symbol and interval. Stop it when the last observer leaves.
import {startBinanceDesk} from './binance-live-desk.js?v=20261208-history';
import {asBinanceHistory,cachedHistory,storeHistory,overviewHistory,overviewState,dayBars} from './binance-overview-history.js?v=20261208-history';
import {perpetualSources} from './perpetuals.js?v=20261122-market-v3';

const subscriptions=new Map();
export const supportedBinance=symbol=>perpetualSources[symbol]?.includes('binance-usdm')===true;
export function listenBinance(symbol,interval,listener) {
  const key=symbol+'/'+interval;
  let group=subscriptions.get(key);
  if(!group) {
    group={listeners:new Set(),state:null,stop:null};
    subscriptions.set(key,group);
  }
  group.listeners.add(listener);
  if(group.state)listener(group.state);
  if(!group.stop) {
    group.stop=()=>{};
    group.stop=startBinanceDesk(symbol,interval,state=>{
      if(subscriptions.get(key)!==group)return;
      group.state=state;
      for(const fn of group.listeners)fn(state);
    });
  }
  return ()=>{
    group.listeners.delete(listener);
    if(!group.listeners.size && subscriptions.get(key)===group) {
      subscriptions.delete(key);group.stop();
    }
  };
}

// The overview consumes trade candles; a missing mark only gates orders.
// Redrawing at most once a second keeps chart navigation responsive.
export function watchBinanceOverview(symbol,notify) {
  const controller=new AbortController();
  let saved=cachedHistory(symbol),latest,timer=0,last=0,lastStored=0,seenArchive=null;
  const render=()=>{
    timer=0;last=Date.now();
    const history=overviewHistory(saved,latest);
    if(history && history!==saved && history.candles.length>=dayBars) {
      saved=history;
      if(last-lastStored>=30_000){storeHistory(symbol,history);lastStored=last;}
    }
    notify(overviewState(symbol,latest,history,last,navigator.onLine!==false));
  };
  const schedule=()=>{
    if(!last || Date.now()-last>=1000){clearTimeout(timer);render();}
    else if(!timer)timer=setTimeout(render,1000-(Date.now()-last));
  };
  function accept(data) {
    if(controller.signal.aborted || !data || (saved && saved.asOf>=data.asOf))return;
    saved=data;schedule();
  }
  const stop=listenBinance(symbol,'15m',s=>{
    latest=s;
    if(s.archiveCandles?.length && s.archiveCandles!==seenArchive) {
      seenArchive=s.archiveCandles;
      const archive=asBinanceHistory({symbol,market:'perpetual',interval:'15m',source:'Binance',sourceId:'binance-usdm',
        candles:seenArchive,asOf:seenArchive.at(-1).time+900000-1},symbol);
      if(archive && (!saved || archive.asOf>saved.asOf)) {
        saved=archive;storeHistory(symbol,archive);
      }
    }
    schedule();
  });
  const path=symbol==='BTCUSDT'?'./snapshot.json':'./snapshots/'+symbol+'.json';
  void fetch(new URL(path,import.meta.url),{signal:controller.signal,credentials:'omit'})
    .then(r=>r.ok?r.json():null).then(raw=>accept(asBinanceHistory(raw,symbol))).catch(()=>{});
  return ()=>{controller.abort();clearTimeout(timer);stop();};
}
