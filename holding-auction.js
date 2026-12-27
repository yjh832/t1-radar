'use strict';
// Auction volume is in lots. Use only data known by the opening cross for matching.
const holdingAuction=(()=>{
 const MIN=8,span=250;
 const compact=d=>String(d).replaceAll('-','');
 const validDate=d=>/^20\d{6}$/.test(d)&&Number.isFinite(Date.parse(iso(d)))&&compact(new Date(iso(d)).toISOString().slice(0,10))===d;
 const iso=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);
 const pos=x=>Number.isFinite(x)&&x>0;
 const change=(p,base)=>100*(p/base-1);
 const median=values=>{
  const s=values.slice().sort((a,b)=>a-b),i=Math.floor(s.length/2);
  return !s.length?null:s.length%2?s[i]:(s[i-1]+s[i])/2;
 };
 function snapshot(q,date,time){
  if(!q||!/^\d{14}$/.test(q.stamp)||!q.stamp.startsWith(date))return null;
  const t=q.stamp.slice(8);
  if(t<'092500'||t>='093000'||t>time||!/^092[5-9][0-5]\d$/.test(t)||time>='093000')return null;
  if(![q.open,q.prev,q.vol].every(pos)||Math.abs(q.price-q.open)>.005||!pos(q.price))return null;
  return {date,open:q.open,prev:q.prev,lots:q.vol,time:t,origin:'quote'};
 }
 function candles(rows){
  const sorted=new Map();
  for(const r of rows||[]){
   const [d,o,c,h,l,v]=r,date=compact(d);
   if(!validDate(date)||![o,c,h,l,v].every(pos)||h<Math.max(o,c)||l>Math.min(o,c))continue;
   sorted.set(date,{date,o,c,h,l,v});
  }
  return Array.from(sorted.values()).sort((a,b)=>a.date.localeCompare(b.date));
 }
 function feature(day,prev,obs){
  if(!prev||!obs||!pos(obs.lots)||!pos(prev.v)||!pos(prev.c))return null;
  const gap=pos(obs.prev)&&pos(obs.open)?change(obs.open,obs.prev):day?change(day.o,prev.c):null;
  if(!Number.isFinite(gap)||Math.abs(gap)>31)return null;
  if(day&&(obs.lots>day.v||Math.abs(gap-change(day.o,prev.c))>0.35))return null;
  return {date:obs.date,gap,ratio:100*obs.lots/prev.v,lots:obs.lots,origin:obs.origin,time:obs.time};
 }
 function compare(bars,target,book){
  if(!target||!pos(target.ratio))return null;
  const past=bars.filter(b=>b.date<target.date).slice(-span-1),matches=[];
  let covered=0;
  for(let i=1;i<past.length;i++){
   const b=past[i],obs=book[b.date];
   if(!obs||obs.date!==b.date)continue;
   const f=feature(b,past[i-1],obs);
   if(!f)continue;
   covered++;
   const delta=Math.abs(f.gap-target.gap),factor=f.ratio/target.ratio;
   if(delta>1.000001||factor<2/3||factor>1.5||f.gap*target.gap<0&&Math.abs(target.gap)>.3)continue;
   matches.push({...f,high:change(b.h,b.o),low:change(b.l,b.o),close:change(b.c,b.o),
    distance:delta+Math.abs(Math.log(factor))/Math.log(1.5)});
  }
  matches.sort((a,b)=>a.distance-b.distance||b.date.localeCompare(a.date));
  const n=matches.length,up=matches.filter(x=>x.close>0).length,down=matches.filter(x=>x.close<0).length;
  const med=k=>median(matches.map(x=>x[k]));
  return {n,up,down,rate:n?up*100/n:null,close:med('close'),high:med('high'),low:med('low'),matches,covered};
 }
 function advice(stats,risk,mode,proxy,quote,opening,weight){
  const answer=(title,why,kind='neutral')=>({title,why,kind});
  if(risk?.status==='block')return answer('优先核实风险','暂停加仓，先核对公告、停复牌和可卖数量。','risk');
  if(mode==='wait')return answer('等待竞价','下一交易日 09:25 后核对成交价与竞价量。');
  if(mode==='review')return answer('历史复盘','仅回看历史相似日，下一交易日重新判断。');
  if(mode==='late')return answer('竞价信号已过期','请结合当前盘口重新评估，勿沿用开盘时的调仓条件。');
  if(mode==='missing')return answer('暂缓调整','未取得有效的当日竞价量，请核实时间或补录成交量。');
  if(mode!=='live'||!opening||!quote)return answer('行情待核','等待当日有效报价和上一交易日数据。');
  if(risk?.status!=='pass')return answer('风险待核','公告或财报核查未完成，暂缓调整。');
  if(!stats||stats.n<MIN)return answer('样本不足','相似日不足 '+MIN+' 次，按原有仓位计划观察。');
  if(quote.cap>0&&opening>=quote.cap-.005)return answer('关注封单','竞价已触及涨停价，保留原计划，关注开板风险。');
  if(proxy)return answer('观察开盘承接',stats.close<0?'真实竞价样本不足。首点对照偏弱，先观察开盘价失守后能否收复，暂缓追加仓位。':'真实竞价样本不足。先观察开盘价能否守住，暂按原仓位计划。');
  if(stats.down/stats.n>=.625&&stats.close<=-.5){
   const size=Number.isFinite(weight)?'假设全部可卖、价格不变，减持三分之一的仓位测算为 '+weight.toFixed(1)+'% 降至 '+(weight*2/3).toFixed(1)+'%。':'优先检查当前持仓集中度。';
   return answer('留意减仓条件','相似日偏弱。09:30 后若跌破开盘价且反抽未收复，可考虑分批降低仓位。'+size,'risk');
  }
  if(stats.rate>=62.5&&stats.close>=.5&&stats.low>=-3)return answer('持有观察','相似日偏强。开盘后能守住开盘价可继续持有，失守且反抽无力时重新评估，避免追高。','strong');
  return answer('维持原仓位',stats.low<-3?'相似日盘中下探较深，先确认承接和可承受损失。':'相似日表现分化，观察开盘价与昨收附近的承接。');
 }
 // A matched day's intraday path is an outcome, never a selection variable.
 function pathStats(stats,points){
  const times=['09:35','10:00','11:30','14:00'];
  return times.map((t,i)=>{
   const returns=[];
   for(const x of stats.matches){
    const p=points[x.date],v=p?.path?.[i];
    if(!pos(v)||!pos(p.prev)||!pos(p.open)||!pos(p.close))continue;
    const reference=p.prev*(1+x.gap/100);
    if(!pos(reference)||Math.abs(change(p.open,reference))>.35||Math.abs(change(p.close,reference)-x.close)>.55)continue;
    const r=change(v,reference);
    if(r>=x.low-.35&&r<=x.high+.35)returns.push(r);
   }
   return {t,value:median(returns),n:returns.length};
  }).concat({t:'收盘',value:stats.close,n:stats.n});
 }
 return {snapshot,candles,feature,compare,advice,pathStats,validDate,iso,compact,MIN,span};
})();

(()=>{
 const H=holdingAuction,home=$('holdingAuction'),list=$('haCards'),msg=$('haMessage');
 const state=new Map(),saved=new Map(),storage='auctionLots.v1.',active=()=>location.hash==='#holdings'&&!replay()&&!document.hidden;
 const valid=c=>/^(00|30|60|68)\d{4}$/.test(c);
 const format=n=>Number.isFinite(n)?fixed(n,1)+'%':'—';
 const book=c=>{
  if(!saved.has(c)){
   const rows=read(storage+c,{});
   saved.set(c,rows&&typeof rows==='object'&&!Array.isArray(rows)?rows:{});
  }
  return saved.get(c);
 };
 function storeRows(c,items){
  const records=book(c);
  for(const x of items)records[x.date]=x;
  const dates=Object.keys(records).sort();
  for(const d of dates.slice(0,-520))delete records[d];
  if(!save(storage+c,records)){msg.textContent='设备存储空间不足，新增记录仅本次有效。';return false}
  return true;
 }
 function record(){
  if(replay()||quoteState!=='ok'||!navigator.onLine)return;
  const d=day(),clock=now().slice(11).replaceAll(':','');
  if(clock<'092500'||clock>='093000')return;
  for(const {code} of account.positions){
   if(!valid(code))continue;
   const x=H.snapshot(prices[code],d,clock);
   if(!x)continue;
   const last=book(code)[d];
   if(last?.origin==='quote'&&last.time>=x.time)continue;
   storeRows(code,[x]);
  }
 }
 const symbol=code=>(code.startsWith('6')?'sh':'sz')+code;
 async function firstPoint(s,signal){
  const sym=symbol(s.code);
  for(const base of ['https://proxy.finance.qq.com/ifzqgtimg','https://web.ifzq.gtimg.cn']){
   try{
    const resp=await fetch(base+'/appstock/app/day/query?code='+sym,{signal:AbortSignal.any([signal,AbortSignal.timeout(8500)]),referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store'});
    const arr=(await resp.json()).data?.[sym]?.data;
    if(!Array.isArray(arr))continue;
    for(const d of arr){
     if(!H.validDate(d.date)||d.date>day()||!Array.isArray(d.data))continue;
     if(d.date===day()&&now().slice(11,16)<'09:30')continue;
     const [t,px,v]=String(d.data[0]).split(/\s+/);
     if(t==='0930'&&Number(px)>0&&Number(d.prec)>0&&Number(v)>0){
      const record={date:d.date,lots:+v,open:+px,prev:+d.prec,origin:'first'};
      if(d.date<day()){
       const at=new Map(d.data.map(row=>String(row).trim().split(/\s+/,2)));
       record.path=['0935','1000','1130','1400'].map(key=>Number(at.get(key)));
       record.close=Number(at.get('1500'));
      }
      s.first[d.date]=record;
     }
    }
    return;
   }catch{if(signal.aborted)return}
  }
 }
 // Fetch archived first points in pairs and keep them separate from observed or imported auctions.
 async function history(s,signal){
  const dates=s.bars.filter(x=>x.date<day()).slice(-H.span-1);
  const months=[...new Set(dates.map(x=>x.date.slice(0,6)))].reverse().slice(0,14);
  for(let i=0;i<months.length&&!signal.aborted;i+=2){
   if(!active())return;
   const batch=months.slice(i,i+2);
   await Promise.allSettled(batch.map(async month=>{
    const days=await intraday.archive(symbol(s.code),month,signal);
    for(const row of days){
     if(!Array.isArray(row)||!H.validDate(row[0])||!row[0].startsWith(month)||row[0]>=day()||row[2]?.length!==242)continue;
     const [px,,vol]=row[2][0]||[];
     if(px>0&&vol>0&&row[1]>0&&(!s.first[row[0]]||!s.first[row[0]].close)){
      s.first[row[0]]={date:row[0],open:px,prev:row[1],lots:vol/100,origin:'first',
       path:[5,30,120,181].map(i=>row[2][i]?.[0]),close:row[2][241]?.[0]};
     }
    }
   }));
   if(signal.aborted)return;
   s.loaded=i+batch.length;
   if(i%4===0)render();
  }
  if(!signal.aborted&&active())s.complete=true;
 }
 let generation=0,job=null;
 async function fetchData(force=false){
  if(!active())return;
  const d=day(),codes=account.positions.map(p=>p.code).filter(valid),id=d+':'+codes.join(',');
  if(!force&&job?.id===id)return;
  job?.ctl.abort();
  const ctl=new AbortController(),signal=ctl.signal,seq=++generation;
  job={ctl,id};
  for(const code of state.keys())if(!codes.includes(code))state.delete(code);
  const tasks=codes.filter(code=>{
   const old=state.get(code);
   return force||!old||old.date!==d||!old.complete||old.error||(!old.first[d]&&now().slice(11,16)>='09:30'&&!old.triedToday);
  });
  const queue=[];
  const worker=async()=>{
   while(tasks.length&&!signal.aborted){
    const code=tasks.shift();
    const prev=state.get(code);
    const s={code,date:d,first:{...prev?.first},bars:prev?.date===d?prev.bars:[],loaded:0,complete:false,triedToday:now().slice(11,16)>='09:30'};
    state.set(code,s);
    try{
     const data=await query('daily?codes='+code+'&info=1',{signal});
     if(signal.aborted)return;
     s.bars=H.candles(data.rows||data);
     if(s.bars.length<2)throw Error();
     queue.push(s);render();
    }catch{s.error=true}
    if(seq===generation)render();
   }
  };
  render();
  await Promise.allSettled([worker(),worker(),worker()]);
  const loadArchive=async()=>{
   while(queue.length&&!signal.aborted){
    const s=queue.shift();
    try{
     await firstPoint(s,signal);
     if(signal.aborted)return;
     render();await history(s,signal);
    }catch{if(!signal.aborted)s.complete=true}
    if(seq===generation)render();
   }
  };
  await Promise.allSettled([loadArchive(),loadArchive()]);
  if(seq===generation){job=null;render()}
 }
 function pathView(stats,points){
  const path=H.pathStats(stats,points);
  if(!path.slice(0,-1).some(x=>x.n))return '';
  const cells=path.map(x=>`<div><span>${x.t}</span>${x.n?ink(x.value):'<b>—</b>'}<span>${x.n} 日</span></div>`).join('');
  return `<div class="ha-timeline"><small>相似日走势 · 相对开盘涨跌幅中位数</small><div>${cells}</div></div>`;
 }
 function detail(stats){
  if(!stats?.n)return '';
  const cells=stats.matches.map(x=>`<div><span>${H.iso(x.date)}</span><span>${pct(x.gap)}</span><span>${fixed(x.ratio)}%</span>${ink(x.close)}</div>`).join('');
  return `<details class="ha-samples"><summary>相似日明细 · ${stats.n} 次</summary>
   <div class="ha-rows"><div><span>日期</span><span>开盘涨幅</span><span>量占昨量</span><span>开至收</span></div>${cells}</div></details>`;
 }
 function card(p,weight){
  const c=p.code,s=state.get(c),today=day(),time=now().slice(11,16),q=prices[c],records=book(c);
  const title=`<div class="ha-top"><button class="text" data-stock="${c}">${esc(q?.name||p.name||c)} <small>${c}</small></button><small>仓位 ${format(weight)}</small></div>`;
  if(!valid(c)||s?.error||!s?.bars.length)return `<article>${title}<p>${!valid(c)?'暂支持沪深 A 股。':s?.error?'日线暂不可用，请点重新核对。':'正在核对历史交易日…'}</p></article>`;
  const bars=s.bars,weekday=![0,6].includes(new Date(H.iso(today)).getUTCDay());
  const stamp=String(q?.stamp||''),current=/^\d{14}$/.test(stamp)&&stamp.startsWith(today)&&stamp.slice(8)>='092500'&&q.open>0&&q.prev>0&&q.vol>0;
  const age=Date.parse(now().replace(' ','T')+'+08:00')-Date.parse(H.iso(today)+'T'+stamp.slice(8,10)+':'+stamp.slice(10,12)+':'+stamp.slice(12,14)+'+08:00');
  const fresh=quoteState==='ok'&&navigator.onLine&&current&&age>=0&&age<300000;
  const live=weekday&&time>='09:25'&&time<'15:01';
  const review=bars.filter(b=>b.date<today||b.date===today&&time>='15:01').at(-1);
  const date=live?today:review?.date;
  const prev=bars.filter(b=>b.date<date).at(-1),same=bars.find(b=>b.date===date);
  const validBase=prev&&(!live||current&&Math.abs(prev.c-q.prev)<=Math.max(.02,.003*q.prev));
  const exact=records[date],point=live&&time<'09:30'?null:s.first[date];
  const observation=exact||point;
  const usable=observation&&(!live||current&&(!observation.open||Math.abs(q.open-observation.open)<=.005));
  const sample=usable&&live?{...observation,open:q.open,prev:q.prev}:observation;
  const f=validBase&&usable?H.feature(live?null:same,prev,sample):null;
  const stats=f&&exact?H.compare(bars,f,records):null;
  const proxy=!!f&&(!stats||stats.n<H.MIN);
  const view=proxy?H.compare(bars,f,s.first):stats;
  const mode=!live?'review':!fresh||!validBase?'stale':time>='10:00'?'late':!f?'missing':'live';
  const risk=riskCheck.readRisk({...p,name:q?.name||p.name});
  const advice=H.advice(view,risk,mode,proxy,q,q?.open,weight);
  const gap=f?.gap??(current&&live?(q.open/q.prev-1)*100:null);
  const source=f?(exact?(exact.origin==='quote'?'竞价实录':'竞价补录'):'09:30 首点'):'竞价量待核';
  const guide=risk.status==='block'?advice.why:!live?'下一交易日重新采集，以下为历史复盘。':!validBase&&current?'昨收与日线不一致，等待除权或数据核实。':advice.why;
  const open=live?(current?q.open:null):same?.o;
  const previous=mode==='review'&&same&&prev?`<p class="ha-foot">该日实际开至收 ${ink((same.c/same.o-1)*100)} · 未纳入相似日</p>`:'';
  return `<article data-ha-code="${c}" data-ha-mode="${mode}">
   ${title}<div class="ha-call ${advice.kind}"><b>${advice.title}</b><span>${date?H.iso(date):''} · ${source}</span></div>
   <div class="ha-numbers"><div>开盘 ${open?fixed(open):'—'}${ink(gap)}</div><div>${!point||exact?'竞价量':'首点量'}<b>${f?fixed(f.lots,0)+' 手':'—'}</b></div><div>占昨成交量<b>${f?fixed(f.ratio)+'%':'—'}</b></div></div>
   <p class="ha-tip">${esc(guide)}</p>
   <div class="ha-sub">${proxy?'09:30 首点对照':'真实竞价回测'} · ${view?.n||0} 次相似 / ${view?.covered||0} 日有效</div>
   ${proxy?`<small>真实竞价相似日 ${stats?.n||0} 次，未满 ${H.MIN} 次。历史首点可能含开盘成交，仅供对照。</small>${stats?.n?detail(stats).replace('相似日明细','真实竞价明细'):''}`:''}
   ${view?.n?`${view.n>=H.MIN?`<div class="ha-bar" aria-hidden="true"><i style="width:${view.rate}%"></i><em style="width:${100*(view.n-view.up-view.down)/view.n}%"></em></div>`:'<small class="ha-caution">样本少，仅列历史次数</small>'}
    <div class="ha-meta"><span>收高 ${view.up} 次${view.n>=H.MIN?' · '+format(view.rate):''}</span><span>收低 ${view.down} 次 · 平 ${view.n-view.up-view.down} 次</span></div>
    <div class="ha-numbers"><div>最高中位${ink(view.high)}</div><div>最低中位${ink(view.low)}</div><div>收盘中位${ink(view.close)}</div></div>
    ${pathView(view,s.first)}${detail(view)}`:s.complete?'<small>暂无相似样本，可补录历史竞价量。</small>':''}
   ${!s.complete?'<small>正在读取历史分时 · 已核对 '+s.loaded+' 个月</small>':''}
   ${previous}
   <small>本机竞价记录 ${Object.keys(records).length} 日${live&&current?' · 报价 '+stamp.slice(8,10)+':'+stamp.slice(10,12)+':'+stamp.slice(12,14):''}</small>
  </article>`;
 }
 function render(){
  if(!active())return;
  const ps=account.positions,clock=now().slice(11,16),today=day();
  const off=[0,6].includes(new Date(H.iso(today)).getUTCDay());
  const values=ps.map(p=>prices[p.code]?.price*p.shares);
  const total=sum(values)+account.cash;
  const weights=quoteState==='ok'&&values.every(n=>n>0)&&total>0&&ps.every(p=>prices[p.code]?.stamp?.startsWith(shownDate));
  $('haPhase').textContent=!off&&clock>='09:25'&&clock<'15:01'?(clock<'09:30'?'竞价核对中':'盘中回看'):'等待下个交易日';
  $('haHelp').textContent=ps.length?'北京时间 09:25 至 09:29 请保持雷达在前台。09:30 后沿用已记录的竞价量，10:00 起仅复盘。':'录入持仓后，自动按每只股票自己的历史量价表现核对。';
  const openKey=e=>e.closest('article').dataset.haCode+e.querySelector('summary').textContent.split(' · ')[0];
  const opened=new Set([...list.querySelectorAll('details[open]')].map(openKey));
  const html=ps.map((p,i)=>card(p,weights?100*values[i]/total:null)).join('');
  if(list.last!==html){
   list.innerHTML=html;list.last=html;
   for(const e of list.querySelectorAll('details'))e.open=opened.has(openKey(e));
  }
 }
 function capture(){
  record();render();
  if(!active())return;
  const codes=account.positions.map(p=>p.code).filter(valid);
  if(codes.some(c=>!state.has(c)||state.get(c).date!==day()))void fetchData();
 }
 function activate(){
  home.hidden=replay();
  if(!active()){job?.ctl.abort();job=null;return}
  capture();void fetchData();
 }
 $('haRefresh').onclick=()=>{if(active()){loadQuotes();riskCheck.ensure(account.positions,true);void fetchData(true)}};
 $('haImport').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  try{
   if(file.size>1024*1024)throw Error();
   const lines=(await file.text()).trim().split(/\r?\n/);
   if(!/^(?:代码,日期,竞价量手|code,date,lots)$/.test(lines.shift().trim())||!lines.length)throw Error();
   const pending=new Map(),ids=new Set();
   for(const line of lines){
    const [code,d,n,...extra]=line.split(',').map(t=>t.trim()),date=H.compact(d),lots=Number(n);
    if(extra.length||!valid(code)||!held(code)||!H.validDate(date)||[0,6].includes(new Date(H.iso(date)).getUTCDay())||!/^\d+(?:\.\d{1,2})?$/.test(n)||date>day()||date===day()&&now().slice(11,16)<'09:25'||!(lots>0&&lots<1e10)||ids.has(code+date))throw Error();
    ids.add(code+date);
    if(book(code)[date]?.origin==='quote')continue;
    if(!pending.has(code))pending.set(code,[]);
    pending.get(code).push({date,lots,origin:'csv'});
   }
   let count=0;
   for(const [code,items] of pending){if(!storeRows(code,items))return;count+=items.length}
   msg.textContent='已更新 '+count+' 条竞价记录，保留自动采集的记录。';render();
  }catch{msg.textContent='未导入。请核对表头、持仓代码、交易日期和手数，同一股票每天一行。'}
 };
 document.addEventListener('radar-render',capture);
 document.addEventListener('risk-updated',render);
 document.addEventListener('radar-settings',activate);
 document.addEventListener('visibilitychange',activate);
 window.addEventListener('hashchange',activate);
 window.addEventListener('online',activate);window.addEventListener('offline',render);
 let last='';
 setInterval(()=>{
  if(document.hidden||replay())return;
  const tick=now().slice(0,16),t=tick.slice(11);
  if(tick!==last){
   last=tick;
   if(active()&&['00:00','09:25','09:30','15:01'].includes(t))void fetchData(true);
   if(t==='09:25'&&settings.rate&&account.positions.length)riskCheck.ensure(account.positions,true);
  }
  if(t>='09:25'&&t<'09:30'&&settings.rate&&account.positions.some(p=>valid(p.code)&&!book(p.code)[day()])&&navigator.onLine)loadQuotes();
  render();
 },15000);
 activate();
})();
