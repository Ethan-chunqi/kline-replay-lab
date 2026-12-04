import test from 'node:test';
import assert from 'node:assert/strict';
import {RULES, createAccount, serialize, preview, open, tick, close, risk, stats} from '../margin-engine.js';
const base={key:'binance-usdm/BTCUSDT',symbol:'BTCUSDT',side:'long',margin:1000,leverage:10,price:100,time:1000};
const order=(a,over={})=>open(a,{...base,...over}).position;
const quote=(price,time=2000,ext={})=>({key:base.key,price,time,...ext});
const approx=(a,b,tolerance=1e-8)=>assert.ok(Math.abs(a-b)<tolerance,`${a} ≠ ${b}`);

test('wallet reserves collateral and entry fee; initial equity recognizes adverse fill',()=>{
  const a=createAccount(), p=order(a);
  assert.equal(a.cash,8995);
  assert.equal(p.entry,100.02);
  approx(p.qty*p.entry,10000);
  approx(stats(a).equity,10000-5+p.qty*(100-100.02));
  assert.equal(stats(a).fees,5);
  const maxMargin=a.cash/(1+125*RULES.fee);
  assert.equal(preview(a,{...base,margin:maxMargin,leverage:125}).error,null);
  assert.equal(open(a,{...base,margin:maxMargin+.01,leverage:125}).error,'funds');
});

for (const side of ['long','short']) {
  test(side+' liquidation threshold is exactly 100% maintenance/equity; 125× has less room',()=>{
    const a=createAccount(); const lowLev=order(a,{side,leverage:2}), p=order(a,{side,leverage:125});
    assert.ok(risk(p).distance<risk(lowLev).distance);
    approx(risk(p,p.liquidation).ratio,1);
    assert.ok(risk(p).ratio<1);
    const nearLiq=p.liquidation*(side==='long'?1.000001:0.999999);
    assert.equal(tick(a,quote(nearLiq)).length,0);
    const [closed]=tick(a,quote(p.liquidation,2100));
    assert.equal(closed.id,p.id); assert.equal(closed.reason,'liquidation');
    assert.ok(closed.pnl<0); assert.equal(a.positions.length,1);
    assert.equal(tick(a,quote(p.liquidation,2200)).length,0);
    assert.equal(close(a,p.id,quote(p.liquidation,2300)).error,'closed');
  });

  test(side+' recovered candle liquidates only on a wick observed after entry',()=>{
    const a=createAccount(), p=order(a,{side,leverage:125});
    const ext={low:Math.min(99,p.liquidation-0.01),high:Math.max(101,p.liquidation+0.01),barOpen:100};
    assert.equal(tick(a,quote(100,2000,{...ext,barStart:0,barEnd:1500})).length,0);
    assert.equal(tick(a,quote(100,2100,{...ext,barStart:2100,barEnd:3000})).length,0);
    const [closed]=tick(a,quote(100,3200,{...ext,barStart:2100,barEnd:3000}));
    approx(closed.exit,p.liquidation*(side==='long'?1-RULES.slippage:1+RULES.slippage));
    assert.equal(closed.closedAt,3000);
  });

  test(side+' gap settles at the gapped fill and cannot consume other collateral',()=>{
    const a=createAccount(), p=order(a,{side,leverage:100}), other=order(a,{key:'venue/ETH',symbol:'ETH'});
    const gap=side==='long'?60:140;
    const before=a.cash;
    const [closed]=tick(a,quote(100,4000,{low:Math.min(99,gap),high:Math.max(101,gap),barOpen:gap,barStart:2000,barEnd:4000}));
    approx(closed.exit,gap*(side==='long'?1-RULES.slippage:1+RULES.slippage));
    approx(closed.pnl,-p.margin-p.openFee);
    assert.ok(closed.covered>0);
    assert.equal(closed.closeFee,0);
    assert.equal(before,a.cash);
    assert.deepEqual(a.positions,[other]);
    assert.deepEqual(createAccount(serialize(a)),a);
  });

  test(side+' flat-market round trips lose both spreads and fees',()=>{
    const a=createAccount();
    for(let n=0;n<6;n++) {
      const p=order(a,{side,margin:500,time:3000+n});
      const result=close(a,p.id,quote(100,4000+n));
      assert.equal(result.error,null);
      assert.equal(result.position.reason,'close');
      assert.ok(result.position.pnl<-(p.openFee+result.position.closeFee));
    }
    assert.equal(a.positions.length,0);
    assert.ok(a.cash<RULES.initial);
    const s=stats(a);
    approx(s.equity,RULES.initial+s.realized);
    assert.equal(s.unrealized,0); assert.equal(s.liquidations,0);
    assert.deepEqual(createAccount(serialize(a)),a);
  });
}

test('same symbol with a different venue, old quotes and nonfinite prices never fill/mark',()=>{
  const a=createAccount(), p=order(a,{leverage:125});
  for(const q of [quote(1,999),quote(1,2000,{key:'other/BTCUSDT'}),quote(NaN),quote(Infinity)]) {
    assert.equal(tick(a,q).length,0);
    assert.deepEqual(close(a,p.id,q),{error:'quote'});
  }
  assert.equal(a.positions[0].mark,base.price);
});

test('reference trade and mark can differ; crossing on close cannot evade liquidation',()=>{
  const a=createAccount(), p=order(a,{markPrice:101,leverage:20});
  assert.equal(p.entry,100.02); assert.equal(p.mark,101);
  const result=close(a,p.id,quote(102,2000,{markPrice:p.liquidation-.1}));
  assert.equal(result.position.reason,'liquidation');
  approx(result.position.exit,(p.liquidation-.1)*(1-RULES.slippage));
  assert.equal(open(a,{...base,markPrice:50}).error,'input');
});
test('short profit reflects closing fee and adverse buy fill',()=>{
  const a=createAccount(), p=order(a,{side:'short',leverage:2});
  const c=close(a,p.id,quote(80)).position;
  approx(c.exit,80*(1+RULES.slippage));
  approx(c.pnl,p.qty*(p.entry-c.exit)-p.openFee-c.closeFee);
  approx(a.cash,10000+c.pnl);
});
test('1× long has no positive liquidation threshold',()=>{
  const a=createAccount(), p=order(a,{leverage:1});
  assert.equal(p.liquidation,0);
  assert.equal(tick(a,quote(.001)).length,0);
});
test('bad inputs and invalid saved records do not corrupt the account',()=>{
  const a=createAccount();
  for (const bad of [{side:'buy'},{leverage:126},{leverage:1.5},{margin:NaN},{margin:Infinity},{margin:0},{key:''},{time:-1},{price:0}])
    assert.equal(open(a,{...base,...bad}).error,'input');
  const p=order(a);
  assert.deepEqual(createAccount(serialize(a)),a);
  assert.notEqual(createAccount(a).positions[0],p);
  for (const raw of ['{}','broken', JSON.stringify({...a,cash:a.cash+20}),
        JSON.stringify({...a,positions:[p,p]}),JSON.stringify({...a,positions:[{...p,qty:0}]})])
    assert.deepEqual(createAccount(raw),createAccount());
});

test('adverse move can liquidate all matching legs once; refresh cannot repeat it',()=>{
  const a=createAccount();order(a,{leverage:125});order(a,{leverage:50});
  const b=createAccount(serialize(a));
  const events=tick(b,quote(80));
  assert.equal(events.length,2);
  const recovered=createAccount(serialize(b));
  assert.equal(tick(recovered,quote(80,3000)).length,0);
  assert.equal(stats(recovered).liquidations,2);
  approx(stats(recovered).equity,10000+stats(recovered).realized);
});
