// Browser-local USDT linear contracts. Each fill has its own isolated collateral.
// Mark prices drive risk, while market orders cross the reference trade price.
export const RULES = Object.freeze({
  initial: 10000,
  fee: 0.0005,
  slippage: 0.0002,
  maintenance: 0.004,
  maxLeverage: 125,
});
const positive = value => Number.isFinite(value) && value > 0;
const stamp = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 256;
const direction = side => side === 'long' ? 1 : -1;
const validSide = side => side === 'long' || side === 'short';
const validLev = n => Number.isInteger(n) && n >= 1 && n <= RULES.maxLeverage;
const epsilon = n => 32 * Number.EPSILON * Math.abs(n);
const near = (a,b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= 1e-8 * Math.max(1,Math.abs(a),Math.abs(b));
const marketFill = (price,sign) => price * (1 + sign*RULES.slippage);

// Solve margin + direction * qty * (mark - entry) = mark * qty * maintenanceRate.
function liquidationPrice(side,entry,margin,qty) {
  const sign = direction(side);
  return Math.max(0,(entry - sign * margin/qty) / (1 - sign * RULES.maintenance));
}
function crossed(p,price) {
  return direction(p.side)*(price-p.liquidation) <= epsilon(Math.max(price,p.liquidation));
}
export function risk(p,price=p.mark) {
  const pnl = direction(p.side)*p.qty*(price-p.entry);
  const equity = p.margin+pnl;
  const maintenance = price*p.qty*RULES.maintenance;
  return {pnl,equity,maintenance,ratio:equity>0 ? maintenance/equity : Infinity,
    distance:direction(p.side)*(price-p.liquidation)/price};
}
export function preview(account,order={}) {
  const {key,symbol,side,margin,leverage,price,markPrice=price,time} = order;
  if (!identifier(key) || !identifier(symbol) || !validSide(side) || !positive(margin) ||
      !positive(price) || !positive(markPrice) || !validLev(leverage) || !stamp(time)) return {error:'input'};
  const notional = margin*leverage, fee = notional*RULES.fee;
  const entry = marketFill(price,direction(side)), qty = notional/entry;
  const liquidation = leverage===1 && side==='long' ? 0 : liquidationPrice(side,entry,margin,qty);
  if (![notional,fee,entry,qty].every(positive) || !Number.isFinite(liquidation)) return {error:'input'};
  const details = risk({side,qty,margin,entry,liquidation},markPrice);
  const total = margin+fee;
  const error = !Number.isFinite(total) || !Number.isFinite(details.equity) || crossed({side,liquidation},markPrice) ? 'input'
    : total-account.cash > epsilon(total) ? 'funds' : null;
  return {error,entry,qty,notional,fee,liquidation,distance:details.distance,ratio:details.ratio,
    margin,leverage,total,maintenance:details.maintenance};
}
export function open(account,order) {
  const quote = preview(account,order);
  if (quote.error) return {error:quote.error};
  const {key,symbol,side,margin,leverage,time,markPrice=order.price} = order;
  const {entry,qty,liquidation,fee:openFee} = quote;
  const p = {id:account.nextId++,key,symbol,side,margin,leverage,entry,qty,openFee,liquidation,
    mark:markPrice,openedAt:time,markedAt:time};
  account.cash = Math.max(0,account.cash-quote.total);
  account.positions.unshift(p);
  return {error:null,position:p};
}

function settle(account,p,reference,time,reason) {
  const exit = marketFill(reference,-direction(p.side));
  const gross = direction(p.side)*p.qty*(exit-p.entry);
  const remaining = Math.max(0,p.margin+gross);
  // A gap can exhaust all isolated collateral. No deficit is taken from the
  // free wallet or another position, and fees cannot spend that deficit.
  const closeFee = Math.min(remaining,exit*p.qty*RULES.fee);
  const returned = remaining-closeFee;
  const record = {...p,mark:reference,markedAt:time,closedAt:time,exit,reason,closeFee,
    gross,covered:Math.max(0,-(p.margin+gross)),pnl:returned-p.margin-p.openFee};
  account.cash += returned;
  account.positions.splice(account.positions.indexOf(p),1);
  account.history.unshift(record);
  return record;
}
function barTrigger(p,q) {
  const {barStart,barEnd,barOpen,low,high,price,time} = q;
  // A bar containing the entry can contain extreme prices from BEFORE entry.
  // Accept only complete bars whose entire time span belongs to this position.
  if (!stamp(barStart) || !stamp(barEnd) || barEnd<=barStart ||
      barStart<p.openedAt || barEnd<=p.markedAt || barEnd>time ||
      !positive(low) || !positive(high) || high<low ||
      (barOpen!=null && (!positive(barOpen) || barOpen<low || barOpen>high))) return null;
  if (!crossed(p,p.side==='long' ? low : high)) return null;
  if (barOpen!=null) return crossed(p,barOpen) ? barOpen : p.liquidation;
  return crossed(p,price) ? price : p.liquidation;
}
export function tick(account,quote={}) {
  const {key,price,time} = quote, events = [];
  if (!identifier(key) || !positive(price) || !stamp(time)) return events;
  // Copy because settling removes the position from the live array.
  for (const p of [...account.positions]) {
    if (p.key!==key || time<p.markedAt) continue;
    const trigger=barTrigger(p,quote);
    if (trigger!=null) {
      events.push(settle(account,p,trigger,quote.barEnd,'liquidation'));
    } else if (crossed(p,price)) {
      events.push(settle(account,p,price,time,'liquidation'));
    } else {
      p.mark=price; p.markedAt=time;
    }
  }
  return events;
}
export function close(account,id,quote={}) {
  const p = account.positions.find(item=>item.id===id);
  if (!p) return {error:'closed'};
  const {key,price,markPrice=price,time} = quote;
  if (key!==p.key || !positive(price) || !positive(markPrice) || !stamp(time) || time<p.markedAt) return {error:'quote'};
  const liquidated = crossed(p,markPrice);
  return {error:null,position:settle(account,p,liquidated ? markPrice : price,time,liquidated?'liquidation':'close')};
}

export function stats(account) {
  let unrealized=0, locked=0, realized=0, fees=0, liquidations=0;
  for (const p of account.positions) {
    unrealized+=risk(p).pnl; locked+=p.margin; fees+=p.openFee;
  }
  for (const p of account.history) {
    realized+=p.pnl; fees+=p.openFee+p.closeFee;
    if (p.reason==='liquidation') liquidations++;
  }
  return {cash:account.cash,locked,equity:account.cash+locked+unrealized,unrealized,realized,fees,liquidations};
}

function blank() { return {version:1,cash:RULES.initial,nextId:1,positions:[],history:[]}; }
function validPosition(p) {
  return p && Number.isSafeInteger(p.id) && p.id>0 && identifier(p.key) && identifier(p.symbol) &&
    validSide(p.side) && validLev(p.leverage) && [p.margin,p.entry,p.mark,p.qty,p.openFee].every(positive) &&
    stamp(p.openedAt) && stamp(p.markedAt) && p.markedAt>=p.openedAt &&
    near(p.entry*p.qty,p.margin*p.leverage) && near(p.openFee,p.entry*p.qty*RULES.fee) &&
    p.liquidation>=0 && near(p.liquidation,liquidationPrice(p.side,p.entry,p.margin,p.qty));
}
function validHistory(p) {
  if (!validPosition(p) || !['close','liquidation'].includes(p.reason) ||
      p.closedAt!==p.markedAt || !positive(p.exit) || !(p.closeFee>=0) || !Number.isFinite(p.pnl)) return false;
  const gross=direction(p.side)*p.qty*(p.exit-p.entry), remaining=Math.max(0,p.margin+gross);
  return near(p.gross,gross) && near(p.covered,Math.max(0,-(p.margin+gross))) &&
    near(p.closeFee,Math.min(remaining,p.exit*p.qty*RULES.fee)) && near(p.pnl,remaining-p.closeFee-p.margin-p.openFee);
}
export function serialize(account) {return JSON.stringify(account);}
export function createAccount(saved) {
  if (!saved) return blank();
  try {
    const a = JSON.parse(typeof saved==='string' ? saved : JSON.stringify(saved));
    if (!a || a.version!==1 || !Number.isFinite(a.cash) || a.cash<0 || !Number.isSafeInteger(a.nextId) || a.nextId<1 ||
        !Array.isArray(a.positions) || !Array.isArray(a.history) || !a.positions.every(validPosition) ||
        !a.history.every(validHistory)) return blank();
    const ids=new Set();
    let expected=RULES.initial;
    for (const p of [...a.history,...a.positions]) {
      if (ids.has(p.id) || p.id>=a.nextId) return blank();
      ids.add(p.id);
    }
    for (const p of a.history) expected+=p.pnl;
    for (const p of a.positions) expected-=p.margin+p.openFee;
    // Absolute tolerance also covers a large history that ends near zero.
    if (Math.abs(a.cash-expected)>1e-5+1e-9*Math.max(Math.abs(expected),a.cash)) return blank();
    return a;
  } catch {return blank();}
}
