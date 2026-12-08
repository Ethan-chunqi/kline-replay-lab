import {RULES, risk, stats} from './margin-engine.js';
import {label} from './margin-labels.js?v=20261208-history';

const locales = {zh:'zh-CN',en:'en-GB',ja:'ja-JP',ru:'ru-RU',ko:'ko-KR'};
const text = (node,value) => {const s=String(value); if(node.textContent!==s) node.textContent=s;};
const esc = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toward = {long:'fall',short:'rise'};
const ann = key => '<span data-mt-label="'+key+'"></span>';
const part = (key,id) => '<div><dt>'+ann(key)+'</dt><dd id="mt-'+id+'">—</dd></div>';
const titleIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 18V6m0 12h16M8 14l3-5 4 3 5-7"/></svg>';
const emptyIcon = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 4h12l5 5v19H8zM19 4v6h6M12 15h9m-9 5h6"/></svg>';
const pageSize=5;
const intervalMs={'1m':60000,'5m':300000,'15m':900000,'1h':3600000};
const intervals=Object.keys(intervalMs);
const feeds={
  live:['feedLive','quoteNote'],connecting:['feedConnecting','connectingHint'],
  stale:['feedStale','staleHint'],offline:['feedOffline','offlineHint'],
  markWait:['feedMarkWait','markWaitHint'],unsupported:['feedUnsupported','unsupportedHint']
};

export function createMarginTicket(host,handlers) {
  host.classList.add('mt-terminal');
  host.innerHTML = '<header class="mt-header"><div class="mt-heading"><span class="mt-heading-icon">'+titleIcon+'</span><div><p class="mt-kicker">USDT PERPETUALS</p><h2>'+ann('title')+'</h2></div></div>'+
    '<div id="mt-feed" role="status"><i aria-hidden="true"></i><b>Binance USDⓈ-M</b><span id="mt-feed-label"></span></div></header>'+
    '<div class="mt-accounts"><div class="mt-account-picker"><label for="mt-account-select">'+ann('currentAccount')+'</label>'+
      '<select id="mt-account-select"></select><button type="button" id="mt-account-add" aria-controls="mt-account-form" aria-expanded="false">'+ann('newAccount')+'</button></div>'+
      '<form id="mt-account-form" hidden><label for="mt-account-name">'+ann('accountName')+'</label><input type="text" dir="auto" id="mt-account-name" maxlength="32" autocomplete="off">'+
      '<button type="submit" id="mt-account-create">'+ann('create')+'</button><button type="button" id="mt-account-cancel">'+ann('cancel')+'</button></form>'+
      '<p class="mt-account-hint">'+ann('accountHint')+'</p></div>'+
    '<dl class="mt-account">'+part('equity','equity')+part('cash','cash')+part('realized','realized')+part('fees','fees')+'</dl>'+
    '<div class="mt-workspace"><section class="mt-market"><div class="mt-symbol-row"><div><strong id="mt-symbol"></strong><span class="mt-contract">'+ann('sub')+'</span></div><div class="mt-intervals" role="group" data-mt-aria="intervals">'+intervals.map(v=>'<button type="button" data-mt-interval="'+v+'">'+v+'</button>').join('')+'</div></div>'+
      '<div class="mt-quote-row"><div><span>'+ann('latest')+'</span><strong id="mt-price">—</strong></div><div><span>'+ann('mark')+'</span><b id="mt-mark">—</b></div></div>'+
      '<div id="mt-chart" role="img"></div><div class="mt-chart-foot"><span><i></i><span id="mt-chart-type"></span></span><time id="mt-time"></time></div>'+
      '<div class="mt-fill-info"><b>'+ann('feedRules')+'</b><p id="mt-hint"></p></div></section>'+
      '<form class="mt-order" novalidate><div class="mt-order-head"><h3>'+ann('order')+' <small id="mt-order-account" dir="auto"></small></h3><span>'+ann('market')+'</span><span>'+ann('isolated')+'</span></div>'+
      '<div class="mt-side" role="group" data-mt-aria="direction"><button type="button" data-side="long">'+ann('long')+'</button><button type="button" data-side="short">'+ann('short')+'</button></div>'+
      '<div class="mt-leverage-line"><label for="mt-leverage">'+ann('leverage')+'</label><span class="mt-lv-pill"><input id="mt-lv-number" type="number" min="1" max="125" step="1" value="10" data-mt-aria="leverage"><b>×</b></span></div>'+
      '<input id="mt-leverage" type="range" min="1" max="125" step="1" value="10"><div class="mt-lv-stops">'+[1,25,50,75,100,125].map(v=>'<button type="button" data-lv="'+v+'">'+v+'×</button>').join('')+'</div>'+
      '<label class="mt-money-label" for="mt-margin">'+ann('collateral')+'</label><div class="mt-money"><input id="mt-margin" type="text" inputmode="decimal" autocomplete="off" value="1000"><b>USDT</b></div>'+
      '<div class="mt-sizes">'+[10,25,50,100].map(v=>'<button type="button" data-size="'+v+'">'+v+'%</button>').join('')+'</div>'+
      '<dl class="mt-preview">'+part('exposure','notional')+part('entryFee','open-fee')+part('liq','liq')+part('ratio','open-ratio')+'</dl>'+
      '<div class="mt-risk-note" id="mt-risk-note"></div><button type="submit" id="mt-open"></button><p id="mt-error"></p></form></div>'+
    '<div class="mt-ledger"><div class="mt-ledger-head"><div class="mt-tabs" role="group"><button type="button" data-tab="positions">'+ann('positions')+' <b id="mt-pos-count">0</b></button><button type="button" data-tab="history">'+ann('history')+' <b id="mt-hist-count">0</b></button></div><button type="button" id="mt-reset">'+ann('resetBtn')+'</button></div>'+
    '<p id="mt-status" role="status"></p><div id="mt-rows"></div><div class="mt-pages" hidden><button type="button" data-page="-1">'+ann('prev')+'</button><span></span><button type="button" data-page="1">'+ann('more')+'</button></div></div>'+
    '<details class="mt-rules"><summary>'+ann('rules')+'</summary><p id="mt-cost-rule"></p><p id="mt-risk-rule"></p><p id="mt-account-rule"></p></details>';
  const $=s=>host.querySelector(s), $$=s=>[...host.querySelectorAll(s)], by=id=>$('#mt-'+id);
  const fields=Object.fromEntries($$('[id^="mt-"]').map(n=>[n.id.slice(3),n]));
  const set=(id,v)=>text(fields[id],v);
  const tagged=$$('[data-mt-label]'), aria=$$('[data-mt-aria]'), intervalButtons=$$('[data-mt-interval]'), sides=$$('[data-side]');
  const leverages=$$('[data-lv]'), slider=by('leverage'), levNumber=by('lv-number'), amount=by('margin');
  const tabNodes=$$('[data-tab]'),pg=$('.mt-pages');
  const accountSelect=by('account-select'), accountForm=by('account-form'), accountName=by('account-name');
  let m, lang, locale='zh-CN', side='long', lev=10, tab='positions', page=0, lastRows='', chartSig='', lastMessage;
  let optionsSig='';
  let nfCache=new Map(), df, candleClock, candleDate;
  const t=(k,p)=>label(lang,k,p);
  function fmt(v,d=2,fixed=false) {
    if(!Number.isFinite(v))return '—';
    const key=d+'-'+fixed;
    if(!nfCache.has(key))nfCache.set(key,new Intl.NumberFormat(locale,{minimumFractionDigits:fixed?d:0,maximumFractionDigits:d}));
    return nfCache.get(key).format(v);
  }
  function price(v,d=m.priceDigits??2) {return fmt(v,d,true);}
  const usd=v=>fmt(v,2,true);
  const sign=v=>(v>0?'+':'')+usd(Math.abs(v)<0.005?0:v);
  const per=v=>Number.isFinite(v)?fmt(v*100,2,true)+'%':v===Infinity?'∞':'—';
  const tone=v=>v>0?'positive':v<0?'negative':'neutral';
  const time=v=>Number.isFinite(v)&&v>0?df.format(v)+' UTC+8':'—';
  function amountValue() {
    const s=amount.value.trim().replace(/\s/g,'');
    const normalized=lang==='ru'?s.replace(',','.'):s;
    return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)?Number(normalized):NaN;
  }
  const order=()=>({side,leverage:lev,margin:amountValue()});
  function translated() {
    tagged.forEach(n=>text(n,t(n.dataset.mtLabel)));aria.forEach(n=>n.setAttribute('aria-label',t(n.dataset.mtAria)));
    accountName.placeholder=t('autoName');
    df=new Intl.DateTimeFormat(locale,{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    candleDate=new Intl.DateTimeFormat(locale,{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    candleClock=new Intl.DateTimeFormat(locale,{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    nfCache=new Map();
    set('cost-rule',t('costRule',{fee:per(RULES.fee),slip:per(RULES.slippage)}));
    set('risk-rule',t('riskRule',{mmr:per(RULES.maintenance)}));set('account-rule',t('sandbox'));
  }
  function paintAccounts() {
    const signature=JSON.stringify([lang,m.browserCode,m.accounts]);
    if(optionsSig!==signature) {
      const choices=m.accounts.map(({id,name})=>{
        const fallback=id==='1'&&m.browserCode?t('browserAccount',{code:m.browserCode}):t('numberedAccount',{n:id});
        return {id,name:name||fallback};
      });
      const seen=new Set(),duplicates=new Set();
      for(const {name} of choices){if(seen.has(name))duplicates.add(name);seen.add(name);}
      accountSelect.replaceChildren(...choices.map(({id,name})=>new Option(duplicates.has(name)?name+' · #'+id:name,id)));
      optionsSig=signature;
    }
    if(accountSelect.value!==m.accountId)accountSelect.value=m.accountId;
    set('order-account',accountSelect.selectedOptions[0]?.textContent||'');
  }
  function showAccountForm(show) {
    accountForm.hidden=!show;fields['account-add'].setAttribute('aria-expanded',String(show));
    if(show)accountName.focus();else fields['account-add'].focus();
  }
  function paintOrder() {
    if(!m)return;
    const v=order(), quote=m.preview(v)||{error:'input'};
    const noQuote=!m.canTrade||m.feedStatus!=='live'||!(m.price>0)||!(m.markPrice>0);
    const error=noQuote?(m.feedStatus==='live'?'unavailable':feeds[m.feedStatus]?.[1]||'unavailable'): quote.error==='funds'?'insufficient':quote.error?'invalid':'';
    fields.open.disabled=Boolean(error);
    set('open',t(side==='long'?'buy':'sell')+' '+(m.symbol||'').replace(/USDT$/,''));
    $('.mt-order').dataset.side=side;
    sides.forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.side===side)));
    leverages.forEach(n=>n.setAttribute('aria-pressed',String(+n.dataset.lv===lev)));
    slider.style.setProperty('--fill',(Number.isFinite(lev)?(lev-1)/(RULES.maxLeverage-1)*100:0)+'%');
    if(Number.isFinite(lev))slider.value=String(lev);
    amount.setAttribute('aria-invalid',String(!noQuote&&(!Number.isFinite(v.margin)||v.margin<=0||quote.error==='funds')));
    levNumber.setAttribute('aria-invalid',String(!Number.isInteger(lev)||lev<1||lev>RULES.maxLeverage));
    set('notional',noQuote?'—':usd(quote.notional)+' USDT');set('open-fee',noQuote?'—':usd(quote.fee)+' USDT');set('liq',noQuote?'—':price(quote.liquidation));set('open-ratio',noQuote?'—':per(quote.ratio));
    const note=fields['risk-note'];
    const hasQuote=!noQuote&&Number.isFinite(quote.distance)&&quote.distance>=0&&Number.isFinite(quote.qty);
    note.hidden=!hasQuote;
    if(hasQuote) {
      const high=quote.distance<=.02 && quote.liquidation>0;
      note.dataset.danger=String(high);
      const exit=m.price*(1+(side==='long'?-1:1)*RULES.slippage);
      const drag=quote.fee+quote.qty*exit*RULES.fee+Math.abs(exit-quote.entry)*quote.qty;
      const wording=quote.liquidation>0?t('adverse',{side:t(side),move:t(toward[side]),distance:per(quote.distance)}):t('zeroLiq');
      text(note,[wording,t('roundTrip',{loss:usd(drag)})].filter(Boolean).join(' '));
    }
    set('error',error?t(error):'');fields.error.hidden=!error;
  }
  function candleChart() {
    if(!m)return;
    const el=fields.chart,w=Math.max(215,Math.round(el.clientWidth||510)),h=Math.min(260,Math.max(122,Math.round(el.clientHeight||155)));
    const count=Math.min(42,Math.max(17,Math.floor((w-65)/7))),width=intervalMs[m.chartInterval];
    const live=m.bars.slice(-count);
    const archive=live.length<count ? m.archiveBars.filter(b=>!live.length || b.time<live[0].time).slice(live.length-count) : [];
    const bars=archive.concat(live);
    const archivedEnd=archive.length?archive.at(-1).time+width-1:null;
    const gap=archive.length>0 && live.length>0 && live[0].time>archivedEnd+1;
    const stale=Boolean(m.chartStale)||['offline','stale'].includes(m.feedStatus);
    const kind=archive.length&&!live.length?'archiveChart':gap?'chartGap':stale&&bars.length?'staleChart':'chartLive';
    const caption=['Binance',m.chartInterval,t(kind)].join(' · ');
    const asOf=live.length?m.time:archivedEnd;
    set('chart-type',caption);
    fields.chart.dataset.stale=String(stale || !live.length);
    set('time',t(archivedEnd && !live.length?'archiveThrough':'updated')+' '+time(asOf));
    if(asOf)fields.time.dateTime=new Date(asOf).toISOString();else fields.time.removeAttribute('datetime');
    el.setAttribute('aria-label',caption+' · '+(m.symbol||''));
    const linePos=m.account.positions.find(p=>p.key===m.key);
    const sig=[lang,w,h,m.accountId,m.key,m.chartInterval,m.priceDigits,gap,archive.length,...bars.flatMap(b=>[b.time,b.open,b.low,b.high,b.close]),linePos?.liquidation].join('/');
    if(chartSig===sig)return;
    chartSig=sig;
    if(!bars.length){el.innerHTML='<span>'+esc(t('chartUnavailable'))+'</span>';return;}
    const padTop=11,padBot=23,right=Math.min(84,Math.max(56,w*.14)),cx=w-right-5;
    let hi=Math.max(...bars.map(b=>b.high)),lo=Math.min(...bars.map(b=>b.low));
    const margin=Math.max((hi-lo)*.13,hi*.00013);hi+=margin;lo-=margin;
    const y=v=>padTop+(h-padTop-padBot)*(hi-v)/(hi-lo),r=v=>Number(v.toFixed(2)),last=bars.at(-1);
    const dx=cx/(bars.length+(gap?1:0)), bw=Math.max(1.4,Math.min(20,dx*.57));
    const center=i=>dx*(i+.5+(gap&&i>=archive.length?1:0));
    const markup=['<svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="xMinYMid meet" aria-hidden="true">'];
    for(let n=0;n<4;n++) {
      const p=hi-(hi-lo)*n/3,py=r(y(p));markup.push('<path class="mt-grid-line" d="M0 '+py+'H'+cx+'"/>');
      if(Math.abs(y(last.close)-py)>12)markup.push('<text class="mt-axis" x="'+(w-2)+'" y="'+(py+4)+'">'+esc(price(p))+'</text>');
    }
    if(gap){
      const split=r(dx*(archive.length+.5));
      markup.push('<path class="mt-gap" d="M'+split+' '+padTop+'V'+(h-padBot)+'"><title>'+esc(time(archivedEnd)+' → '+time(live[0].time))+'</title></path>');
    }
    // Use the same exchange display timezone as the crypto market overview.
    const ticks=w>=500?[0,Math.round((bars.length-1)/2),bars.length-1]:[0,bars.length-1];
    [...new Set(ticks)].forEach((index,i)=>{const stamp=bars[index].time;if(!Number.isFinite(stamp)||stamp<=0)return;
      const x=i===0?1:index===bars.length-1?cx:r(center(index));
      markup.push('<text class="mt-time-axis" text-anchor="'+(i===0?'start':index===bars.length-1?'end':'middle')+'" x="'+x+'" y="'+(h-3)+'">'+esc((gap || last.time-bars[0].time>=86400000?candleDate:candleClock).format(stamp))+'</text>');});
    const closeY=r(y(last.close)),tagY=Math.max(11,Math.min(h-11,closeY));
    markup.push('<path class="mt-last-line" d="M'+(gap?r(dx*(archive.length+1)):0)+' '+closeY+'H'+(w-2)+'"/>');
    bars.forEach((b,i)=>{const x=r(center(i)),top=r(Math.min(y(b.open),y(b.close))),body=r(Math.max(1.5,Math.abs(y(b.open)-y(b.close))));
      markup.push('<g class="'+(b.close>=b.open?'mt-up':'mt-down')+'"><path d="M'+x+' '+r(y(b.high))+'V'+r(y(b.low))+'"/><rect x="'+r(x-bw/2)+'" y="'+top+'" width="'+r(bw)+'" height="'+body+'"/></g>');});
    if(linePos&&linePos.liquidation>=lo&&linePos.liquidation<=hi) {
      const ly=r(y(linePos.liquidation));markup.push('<path class="mt-liq-line" d="M0 '+ly+'H'+cx+'"/><text class="mt-liq-label" x="2" y="'+Math.max(11,ly-3)+'">'+esc(t('trigger'))+'</text>');
    }
    markup.push('<rect class="mt-last-tag" x="'+(w-right)+'" y="'+(tagY-8)+'" rx="2" width="'+right+'" height="16"/><text class="mt-axis mt-last-text" x="'+(w-3)+'" y="'+(tagY+4)+'">'+esc(price(last.close))+'</text></svg>');el.innerHTML=markup.join('');
  }
  function paintLedger() {
    const {account}=m;
    set('pos-count',account.positions.length);set('hist-count',account.history.length);
    tabNodes.forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.tab===tab)));
    const rows=account[tab], history=tab==='history',pages=Math.max(1,Math.ceil(rows.length/pageSize));page=Math.max(0,Math.min(page,pages-1));
    pg.hidden=pages<=1;pg.firstElementChild.disabled=page<=0;pg.lastElementChild.disabled=page>=pages-1;text(pg.querySelector('span'),(page+1)+' / '+pages);
    const cell=(k,v,cl='')=>'<div><dt>'+esc(t(k))+'</dt><dd '+(cl?'class="'+cl+'"':'')+'>'+esc(v)+'</dd></div>';
    let html='';
    if(!rows.length)html='<div class="mt-empty">'+emptyIcon+'<div><strong>'+esc(t(history?'emptyHist':'emptyPos'))+'</strong><p>'+esc(t(history?'histHint':'posHint'))+'</p></div></div>';
    for(const p of rows.slice(page*pageSize,(page+1)*pageSize)) {
      const a=risk(p),qBase=p.symbol.replace(/USDT$/,''),cancel=m.canClose(p.id);
      const dd=p.symbol===m.symbol?(m.priceDigits??2):({HYPEUSDT:4,SOLUSDT:3,BGBUSDT:4}[p.symbol]??2);
      const venue=({'binance-usdm':'Binance','bybit-linear':'Bybit','bitget-usdt':'Bitget'})[p.key.split('/').at(-1)]||'';
      const val=history?p.pnl:a.pnl,liq=history&&p.reason==='liquidation',state=history?(liq?'liquidated':'closed'):'';
      const closeBtn=history?'<span class="mt-state" data-loss="'+liq+'">'+esc(t(state))+'</span>':'<button type="button" data-close="'+esc(p.id)+'"'+(!cancel?' disabled title="'+esc(t('selectMatch'))+'"':'')+'>'+esc(t('close'))+'</button>';
      html+='<article class="mt-position"><div class="mt-pos-head"><div><strong>'+esc(p.symbol)+'</strong><b class="mt-side-tag" data-side-tag="'+esc(p.side)+'">'+esc(t(p.side))+' '+esc(p.leverage)+'×</b></div>'+closeBtn+'</div>'+
        '<dl class="mt-pos-data">'+cell(history?'realized':'pnl',sign(val)+' USDT',tone(val))+cell('used',usd(p.margin)+' USDT')+cell('entry',price(p.entry,dd))+
        (history?cell('exit',price(p.exit,dd))+cell('totalFee',usd(p.openFee+p.closeFee)+' USDT')+cell('trigger',price(p.liquidation,dd)):
          cell('mark',price(p.mark,dd))+cell('trigger',price(p.liquidation,dd),'mt-warn')+cell('maintenance',usd(a.maintenance)+' USDT'))+
        '</dl><div class="mt-pos-foot"><span>'+esc(t('amount'))+' '+esc(fmt(p.qty,8))+' '+esc(qBase)+(venue?' · '+esc(venue):'')+'</span><time>'+esc(time(history?p.closedAt:p.markedAt))+'</time></div>';
      if(!history)html+='<div class="mt-gauge"><span>'+esc(t('ratio'))+' <b>'+esc(per(a.ratio))+'</b> / 100%</span><i><em style="width:'+Math.max(0,Math.min(100,a.ratio*100))+'%" data-high="'+(a.ratio>=.75)+'"></em></i></div>';
      html+='</article>';
    }
    if(lastRows!==html){const active=host.ownerDocument.activeElement?.dataset?.close;fields.rows.innerHTML=html;lastRows=html;
      if(active) $$('[data-close]').find(n=>n.dataset.close===active&&!n.disabled)?.focus({preventScroll:true});}
  }
  function paint() {
    if(!m)return;
    if(lang!==m.lang){lang=m.lang||'zh';locale=locales[lang]||locales.zh;translated();}
    paintAccounts();
    const summary=stats(m.account),state=Object.hasOwn(feeds,m.feedStatus)?m.feedStatus:'connecting';
    intervalButtons.forEach(n=>{n.setAttribute('aria-pressed',String(n.dataset.mtInterval===m.chartInterval));n.disabled=state==='unsupported';});
    set('equity',usd(summary.equity));set('cash',usd(summary.cash));set('realized',sign(summary.realized));set('fees',usd(summary.fees));
    fields.realized.dataset.tone=tone(summary.realized);
    fields.feed.dataset.state=state;set('feed-label',t(feeds[state][0]));
    set('symbol',m.symbol||'—');set('price',price(['live','markWait'].includes(state)?m.price:null));set('mark',price(state==='live'?m.markPrice:null));
    set('hint',t('quoteNote'));
    const msg=m.message||'',key=({opened:'openedMsg',closed:'closedMsg',liquidated:'liquidatedMsg',reset:'resetMsg'})[msg]||msg;
    set('status',key?t(key):'');fields.status.hidden=!key;fields.status.dataset.alert=String(['liquidated','unavailable','insufficient','storage','invalid'].includes(msg));
    if(msg!==lastMessage && (msg==='closed'||msg==='liquidated')&&!m.account.positions.length){tab='history';page=0;}
    if(msg!==lastMessage && msg==='opened'){tab='positions';page=0;}
    lastMessage=msg;
    paintOrder();candleChart();paintLedger();
  }
  host.addEventListener('click',e=>{
    const n=e.target.closest('button');if(!n||!host.contains(n)||n.disabled||!m)return;
    if(n===fields['account-add'])showAccountForm(accountForm.hidden);
    if(n===fields['account-cancel'])showAccountForm(false);
    if(n.dataset.mtInterval&&n.dataset.mtInterval!==m.chartInterval)handlers.onInterval(n.dataset.mtInterval);
    if(n.dataset.side) {side=n.dataset.side;paintOrder();}
    if(n.dataset.size){const max=m.account.cash/(1+lev*RULES.fee);
      if(Number.isFinite(max)){amount.value=String(Math.floor(Math.max(0,max)*Number(n.dataset.size))/100);paintOrder();}}
    if(n.dataset.lv){lev=Number(n.dataset.lv);levNumber.value=String(lev);paintOrder();}
    if(n.dataset.tab){tab=n.dataset.tab;page=0;paintLedger();}
    if(n.dataset.page){page+=Number(n.dataset.page);paintLedger();}
    if(n.hasAttribute('data-close')){const p=m.account.positions.find(p=>String(p.id)===n.dataset.close);if(p&&m.canClose(p.id))handlers.onClose(p.id,m.accountId);}
    if(n===fields.reset){
      const id=m.accountId,name=accountSelect.selectedOptions[0].textContent;
      if(window.confirm(t('confirm',{name}))){tab='positions';page=0;handlers.onReset(id);}
    }
  });
  accountSelect.addEventListener('change',()=>handlers.onSelectAccount(accountSelect.value));
  accountForm.addEventListener('submit',e=>{
    e.preventDefault();if(accountForm.hidden||!m)return;
    const name=accountName.value.trim();
    showAccountForm(false);accountName.value='';handlers.onCreateAccount(name);accountSelect.focus();
  });
  accountForm.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();showAccountForm(false);}});
  slider.addEventListener('input',()=>{lev=slider.valueAsNumber;levNumber.value=String(lev);paintOrder();});
  levNumber.addEventListener('input',()=>{lev=levNumber.valueAsNumber;paintOrder();});
  amount.addEventListener('input',paintOrder);
  $('.mt-order').addEventListener('submit',e=>{e.preventDefault();if(m&&!fields.open.disabled)handlers.onOpen(order(),m.accountId);});
  const ro=typeof ResizeObserver!=='undefined'?new ResizeObserver(candleChart):null;ro?.observe(fields.chart);
  return {update(model){
    if(m?.accountId!==model.accountId){tab='positions';page=0;lastRows='';lastMessage=undefined;}
    m=model;paint();
  },destroy(){ro?.disconnect();}};
}
