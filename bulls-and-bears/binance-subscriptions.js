// Reuse the same public feed when the overview, order form and a position
// watch the same symbol and interval. Stop it when the last observer leaves.
import {startBinanceDesk} from './binance-live-desk.js?v=20261204-live';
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
  let latest, timer=0, last=0;
  const render=()=>{
    timer=0;last=Date.now();const s=latest;
    const valid=Number.isFinite(s.price)&&s.price>0&&Number.isSafeInteger(s.lastAt);
    const recent=valid && s.lastAt<=Date.now()+1500 && Date.now()-s.lastAt<=16000;
    const offline=navigator.onLine===false||s.status==='offline';
    const status=recent&&!offline?'live':valid?'stale':offline||s.status==='unsupported'||s.status==='stale'?'offline':'loading';
    notify({market:'perpetual',symbol,interval:'15m',source:'Binance',sourceId:'binance-usdm',
      asOf:valid?s.lastAt:null,price:valid?s.price:null,status,candles:s.candles||[]});
  };
  const stop=listenBinance(symbol,'15m',s=>{
    latest=s;
    if(!last || Date.now()-last>=1000){clearTimeout(timer);render();}
    else if(!timer)timer=setTimeout(render,1000-(Date.now()-last));
  });
  return ()=>{clearTimeout(timer);stop();};
}
