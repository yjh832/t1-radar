'use strict';
// Retain the previous close's candidates. Never build yesterday's low screen from today's moves.
const tradePlan=(()=>{
 const name={board:'一进二',first:'首板启动',pull:'缩量回调',base:'横盘蓄势'};
 const modes=Object.keys(name),key='plans.v1',iso=lowScan.iso;
 const active=()=>location.hash==='#plan';
 const routes=()=>['#plan','#launch'].includes(location.hash);
 const labels={all:'全部',go:'符合计划',watch:'观察',stop:'不参与',wait:'待竞价',unknown:'待核实'};
 const boardRules=()=>{const p=read('boardRules',null);return firstBoard.valid(p)?p:firstBoard.initial};
 const lowRules=()=>{const p=read('launchRules',null);return lowScan.valid(p)?p:lowScan.defaults};
 const scope=k=>{const v=read(k,read('boardScope','main'));return firstBoard.scopes.includes(v)?v:'main'};
 function gapRules(){
  const p=read('planGap',null);
  return p&&Number.isFinite(p.low)&&Number.isFinite(p.high)&&p.low<p.high&&p.low>=-20&&p.high<=20?p:{low:1,high:5};
 }
 function config(mode){
  return JSON.stringify(mode==='board'?[scope('boardScope'),boardRules()]:[scope('launchScope'),mode==='first'?lowRules():null]);
 }
 const validDate=d=>typeof d==='string'&&/^20\d{6}$/.test(d)&&Number.isFinite(Date.parse(iso(d)));
 const validRow=r=>r&&typeof r.code==='string'&&/^(00|30|60|68)\d{4}$/.test(r.code)&&typeof r.name==='string'&&Number.isFinite(r.close)&&r.close>0;
 const compact=s=>({code:s.code,name:s.name,sector:s.sector,close:s.price,score:s.score??null,
  status:s.status,shape:s.shape,trigger:s.setup?.trigger??(s.status==='broken'?s.cap:null),floor:s.setup?.floor??null,detail:s.setup?.detail});
 function load(){
  const a=read(key,[]);
  return Array.isArray(a)?a.filter(x=>validDate(x?.base)&&modes.includes(x.mode)&&Array.isArray(x.rows)&&x.rows.every(validRow)&&typeof x.time==='string'):[];
 }
 let records=load(),storageOk=true,model=null,job=null,lastRun=0,filter='all',which='model',failure='',forceRiskDate='';
 function remember(base,mode,rows,partial=false){
  if(!validDate(base)||base>day()||base===day()&&now().slice(11,16)<'15:01'||replay())return;
  const current={base,mode,rows:rows.map(compact).filter(validRow),config:config(mode),time:now(),partial};
  const prior=records.find(x=>x.mode===mode&&x.base===base);
  if(prior&&prior.config===current.config&&!prior.partial&&partial)return;
  if(prior&&JSON.stringify(prior.rows)===JSON.stringify(current.rows)&&prior.config===current.config&&prior.partial===partial)return;
  records=[current,...records.filter(x=>x.mode!==mode||x.base!==base)].slice(0,16);
  storageOk=save(key,records);
 }
 function collectLow(data,rows){
  if(!data||data.state!=='close'||data.scope!==scope('launchScope'))return;
  const candidates=rows.filter(s=>!s.fails.length);
  if(candidates.some(s=>s.risk.status==='unknown'))return;
  remember(data.date,data.mode,candidates.filter(s=>s.risk.status==='pass'),Boolean(data.partial||data.invalid));
 }
 function collectBoard(data,rows){
  if(!data||data.review||data.stale||data.target||data.cachedDates?.length)return;
  if(rows.some(s=>s.technical&&s.risk.status==='unknown'))return;
  remember(data.base,'board',rows.filter(s=>s.picked));
 }
 function merge(sources){
  const unique=new Map();
  for(const source of sources)for(const row of source.rows){
   let s=unique.get(row.code);
   if(!s){s={code:row.code,name:row.name,close:row.close,sector:row.sector,sources:[]};unique.set(row.code,s)}
   if(Math.abs(s.close-row.close)>.005)s.mismatch=true;
   if(!s.sources.some(x=>x.mode===source.mode))s.sources.push({...row,mode:source.mode});
  }
  for(const s of unique.values()){
   if(s.sources.some(x=>x.mode==='board'||x.mode==='first'&&x.status==='sealed'))s.firstLimit=true;
  }
  return [...unique.values()].sort((a,b)=>b.sources.length-a.sources.length||a.code.localeCompare(b.code));
 }
 // Only submitted closing models enter the plan. A stock may belong to several.
 const inLow=s=>s.sources.some(x=>x.mode!=='board');
 const positive=n=>Number.isFinite(n)&&n>0;
 const auctionFields=[
  ['boardLow','一进二下限（%）',-20,20,0.1],['boardHigh','一进二上限（%）',-20,20,0.1],
  ['low','低位下限（%）',-20,20,0.1],['high','低位上限（%）',-20,20,0.1],
  ['volume','竞价占昨量 ≥（%）',0.1,100,0.1],['money','成交额 ≥（万元）',0,1000000,1],
  ['strong','高开达到（%）',0,20,0.1],['strongVol','此时占昨量 ≥（%）',0.1,100,0.1],
  ['buy','五档买盘占比 ≥（%）',0,100,0.1],['normal','占五日中位量 ≥（%）',0.1,100,0.1],
  ['near','前两档买盘 ≥（%）',0,100,0.1],['single','单档委买占比 ≤（%）',20,100,0.1]
 ];
 const validRules=p=>p&&auctionFields.every(([k,,min,max])=>Number.isFinite(p[k])&&p[k]>=min&&p[k]<=max)&&
  p.boardLow<p.boardHigh&&p.low<p.high&&p.strongVol>=p.volume;
 function rules(){
  const board=boardRules(),low=gapRules();
  const fallback={boardLow:board.low,boardHigh:board.high,low:low.low,high:low.high,volume:2,money:500,strong:4,strongVol:3,buy:50};
  const next={normal:1.5,near:45,single:70};
  const p={...next,...read('planAuction.v1',null)};
  return validRules(p)?p:{...fallback,...next};
 }
 const priceRange=(item,p)=>item.mode==='board'?{low:p.boardLow,high:p.boardHigh}:p;
 function depth(levels,direction){
  if(!Array.isArray(levels)||levels.length!==5)return null;
  let total=0,previous;
  for(const level of levels){
   if(!Array.isArray(level)||!positive(level[0])||!positive(level[1])||
    previous!==undefined&&direction*(level[0]-previous)<=0)return null;
   previous=level[0];total+=level[1];
  }
  return positive(total)?total:null;
 }
 // Accept only a fresh opening cross. Never substitute later cumulative volume.
 function cross(q,s,clock){
  const today=clock.slice(0,10).replaceAll('-',''),time=clock.slice(11,19);
  if(time<'09:25:00'||time>='09:30:00'||!q||typeof q.stamp!=='string'||!q.stamp.startsWith(today)||
   !/^\d{8}092[5-9][0-5]\d$/.test(q.stamp)||q.stamp.slice(8)>time.replaceAll(':',''))return null;
  const t=q.stamp.slice(8),age=60*(+time.slice(3,5)-Number(t.slice(2,4)))+Number(time.slice(6))-Number(t.slice(4));
  if(age<0||age>180||![q.prev,q.price,q.open,q.vol,q.cap].every(positive)||q.open>q.cap||
   q.cap<=q.prev||Math.abs(q.prev-s.close)>.005||Math.abs(q.price-q.open)>.005)return null;
  const estimated=q.open*q.vol/100; // 100 shares per lot, expressed in 万元
  if(!positive(estimated)||positive(q.amount)&&Math.abs(estimated-q.amount)>Math.max(2,estimated*.02))return null;
  const bid=depth(q.bids,-1),ask=depth(q.asks,1);
  const validBook=bid&&ask&&q.bids[0][0]<q.asks[0][0]&&q.asks[4][0]<=q.cap+.005;
  return {stamp:q.stamp,price:q.price,prev:q.prev,open:q.open,cap:q.cap,vol:q.vol,
   amount:q.amount??null,bids:validBook?q.bids:null,asks:validBook?q.asks:null};
 }
 const caches={};
 function cacheFor(base,today){
  const id=base+'-'+today;
  if(caches.id!==id){
   const saved=read('planCross.v1',null);
   Object.assign(caches,{id,data:saved?.id===id&&saved.data&&typeof saved.data==='object'&&!Array.isArray(saved.data)?saved.data:{}});
  }
  return caches.data;
 }
 function recordCross(rows,quotes,base,clock){
  const today=clock.slice(0,10).replaceAll('-','');
  if(today<=base||clock.slice(11,16)<'09:25'||clock.slice(11,16)>='09:30')return;
  const data=cacheFor(base,today);
  let changed=false;
  for(const s of rows){
   const q=cross(quotes[s.code],s,clock);
   if(!q||!q.bids||/ST|退/i.test(String(quotes[s.code]?.name||s.name).normalize('NFKC').replace(/\s/g,''))||s.mismatch||data[s.code]?.stamp>q.stamp)continue;
   if(JSON.stringify(q)!==JSON.stringify(data[s.code])){data[s.code]=q;changed=true}
  }
  if(changed&&!save('planCross.v1',caches))storageOk=false;
 }
 // Require an exact session and closing price. Do not fall back to the latest daily bar.
 const baseline=new Map(),loadingBars=new Set();
 const lotKey=(s,base)=>base+'-'+s.code+'-'+s.close;
 // Five completed sessions ending at the plan's close. Ignore any current intraday bar.
 function historyVolume(bars,s,base,days){
  const expected=days.filter(d=>d<=base).slice(-5);
  const byDay=new Map();
  for(const bar of bars){
   if(!Array.isArray(bar)||typeof bar[0]!=='string')continue;
   const date=bar[0].replaceAll('-','');
   if(!expected.includes(date))continue;
   byDay.set(date,byDay.has(date)?null:bar);
  }
  const last=byDay.get(base);
  if(!last||!positive(last[2])||Math.abs(last[2]-s.close)>.005||!positive(last[5]))return {};
  const amounts=expected.map(d=>byDay.get(d)?.[5]);
  const median=amounts.length===5&&amounts.every(positive)?amounts.sort((a,b)=>a-b)[2]:null;
  return {lots:last[5],median};
 }
 async function prepareLots(rows,base,days,signal,force){
  const todo=rows.filter(s=>{
   const id=lotKey(s,base),entry=baseline.get(id);
   return !loadingBars.has(id)&&(!entry||!entry.median&&(force||Date.now()-entry.at>30000));
  });
  if(!todo.length)return;
  for(const s of todo)loadingBars.add(lotKey(s,base));
  try{
   await lowScan.mapLimited(todo,4,signal,async s=>{
    const id=lotKey(s,base);
    let values={};
    try{
     const bars=await query('recent-bars?codes='+s.code,{signal});
     values=historyVolume(bars,s,base,days);
    }finally{
     if(!signal.aborted)baseline.set(id,{at:Date.now(),...values});
    }
   });
  }catch{/* Cancellation leaves unverified rows pending. */}
  finally{
   for(const s of todo)loadingBars.delete(lotKey(s,base));
   if(model?.base===base&&!signal.aborted&&routes())render();
  }
 }
 function gate(s,quote,risk,base,clock,p,available,volume,recorded){
  const {lots=null,median=null}=volume||{};
  const today=clock.slice(0,10).replaceAll('-',''),time=clock.slice(11,19),weekday=![0,6].includes(new Date(clock.slice(0,10)).getUTCDay());
  const ranges=s.sources.map(x=>priceRange(x,p));
  const min=Math.max(...ranges.map(x=>x.low)),max=Math.min(...ranges.map(x=>x.high));
  const trigger=Math.max(0,...s.sources.map(x=>x.trigger||0)),floor=Math.max(0,...s.sources.map(x=>x.floor||0));
  const review=base<today&&weekday&&time>='09:30:00';
  const result={min,max,trigger,floor,base,open:null,gap:null,stamp:'',review,lots,median,settings:p};
  const answer=(state,reason)=>({...result,state,reason});
  if(!ranges.length||s.mismatch||!validDate(base)||base>today)return answer('unknown','来源日期或收盘价不一致');
  if(risk?.status==='block'||/ST|退/i.test(String(quote?.name||s.name).normalize('NFKC').replace(/\s/g,'')))return answer('stop','风险剔除 · '+(risk?.reasons?.[0]||'风险警示'));
  if(s.sources.some(x=>['base','pull'].includes(x.mode)&&!(x.trigger>0&&x.floor>0)))return answer('unknown','缺少突破价或支撑价');
  if(!available||risk?.status!=='pass')return answer('unknown','公告、财报或行情待核实');
  if(min>max)return answer('stop','两套开盘区间没有交集');
  if(base===today||!weekday||time<'09:25:00')return answer('wait','等待下一交易日 09:25 撮合成交');
  let q;
  if(review){
   // Revalidate the stored snapshot at its original exchange time, never at 09:30.
   const t=typeof recorded?.stamp==='string'?recorded.stamp.slice(8):'';
   q=cross(recorded,s,clock.slice(0,11)+t.slice(0,2)+':'+t.slice(2,4)+':'+t.slice(4));
   if(!q)return answer('unknown','本机未记录完整竞价快照，无法复盘');
  }else{
   q=cross(quote,s,clock);
   if(!q)return answer('unknown','竞价报价缺失、过期或与昨收不符');
  }
  const gap=+((q.open/q.prev-1)*100).toFixed(6);
  const stamp=q.stamp.slice(8,10)+':'+q.stamp.slice(10,12)+':'+q.stamp.slice(12);
  const bid=depth(q.bids,-1),ask=depth(q.asks,1);
  const buy=bid&&ask?100*bid/(bid+ask):null;
  const ratio=positive(lots)?100*q.vol/lots:null;
  const relative=positive(median)?100*q.vol/median:null;
  const frontBid=bid?q.bids[0][1]+q.bids[1][1]:null;
  const frontAsk=ask?q.asks[0][1]+q.asks[1][1]:null;
  const near=frontBid&&frontAsk?100*frontBid/(frontBid+frontAsk):null;
  const single=bid?100*Math.max(...q.bids.map(level=>level[1]))/bid:null;
  const required=gap>=p.strong?p.strongVol:p.volume;
  const money=q.vol*q.open/100;
  Object.assign(result,{open:q.open,gap,stamp,vol:q.vol,money,ratio,required,bid,ask,buy,relative,near,single});
  if(q.open>=q.cap-.001)return answer('stop','涨停价开盘，无法确认成交机会');
  if(floor&&q.open<floor)return answer('stop','开盘跌破计划支撑');
  if(gap>max||gap<min)return answer('stop',gap>max?'开盘涨幅超过上限':'开盘涨幅低于下限');
  result.priceOK=true;
  if(!positive(ratio))return answer('unknown','昨日成交量或收盘价待核实');
  if(ratio<required)return answer('stop',(gap>=p.strong?'高开量能不足':'竞价量不足')+'，需达到昨量的 '+required+'%');
  if(money<p.money)return answer('stop','撮合成交额不足 '+p.money+' 万元');
  if(!positive(relative))return answer('unknown','近 5 个交易日的成交量未核全');
  if(relative<p.normal)return answer('stop','竞价量未达到五日成交量中位数的 '+p.normal+'%');
  result.volumeOK=true;
  if(!positive(buy))return answer('unknown','五档买卖盘缺失或异常，等待完整报价');
  if(buy<p.buy)return answer('stop','五档买盘占比低于 '+p.buy+'%');
  if(near<p.near)return answer('watch','前两档买盘占比低于 '+p.near+'%，仅观察');
  if(single>p.single)return answer('watch','委买量过于集中，单档占比超过 '+p.single+'%');
  result.bookOK=true;
  if(trigger&&q.open<=trigger)return answer('watch','开盘未越过突破参考价');
  result.finalOK=true;
  if(review)return {...answer('watch','按当前规则复盘，竞价条件达标'),reviewOk:true};
  return answer('go','涨幅、量能、近两档与五档买盘、风险核查均达标');
 }
 const selected=base=>modes.map(mode=>records.find(s=>s.mode===mode&&s.base===base)).filter(Boolean);
 const rangesText=g=>g.min>g.max?'无交集':signed(g.min)+'% ～ '+signed(g.max)+'%';
 function snapshot(){
  const clock=now(),today=day(),age=Date.now()-model.time;
  const available=!failure&&navigator.onLine&&!model.stale&&(!model.target||model.target===today)&&
   age>=0&&age<180000&&model.base===baseFor(model.days,clock);
  return {clock,available,p:rules(),book:cacheFor(model.base,today)};
 }
 function readState(s,view=snapshot()){
  const risk=riskCheck.readRisk(s,{base:model.base});
  const decision=gate(s,model.quotes[s.code],risk,model.base,view.clock,view.p,view.available,baseline.get(lotKey(s,model.base)),view.book[s.code]);
  return {...s,risk,decision};
 }

 function inline(s,base){
  const risk=s.risk||{status:'unknown'};
  const current=model?.base===base&&!failure&&model.rows.find(x=>x.code===s.code&&x.sources.some(a=>a.mode!=='board'));
  if(current){
   const g=readState(current).decision;
   return labels[g.state]+' · '+(g.gap!=null?pct(g.gap):rangesText(g));
  }
  if(risk.status!=='pass')return '公告或财报待核，暂停入选';
  const g=rules();
  return '次日竞价 '+rangesText({min:g.low,max:g.high})+(s.setup?' · 需越过 '+fixed(s.setup.trigger):s.status==='broken'?' · 需收复涨停价':'');
 }
 const panel=$('plan'),status=$('planStatus'),tabs=$('planTabs'),list=$('planList');
 const isRecent=()=>model&&model.base&&model.base<=day();
 const sourceText=s=>name[s.mode]+(s.mode==='first'?' · '+({early:'未触板',sealed:'封板',broken:'炸板'}[s.status]||''):s.mode==='board'?' · '+s.score+' 分':'');
 const stateText=g=>g.reviewOk?'复盘符合':labels[g.state];
 const bySource=s=>which==='model'||which==='low'&&inLow(s)||
  which==='multi'&&s.sources.length>1||s.sources.some(x=>which===x.mode);
 let stage='';
 const stages={priceOK:'涨幅达标',volumeOK:'量价达标',bookOK:'买盘达标',finalOK:'最终符合'};
 function paintAuction(rows,view){
  const clock=view.clock,t=clock.slice(11,16),p=view.p;
  const before=model.base===day()||t<'09:25'||[0,6].includes(new Date(clock.slice(0,10)).getUTCDay());
  const review=!before&&t>='09:30';
  const recorded=rows.filter(s=>s.decision.stamp).length;
  stages.finalOK=review?'复盘符合':'最终符合';
  $('finalTitle').textContent=stages.finalOK;
  $('auctionExtra').textContent='占五日中位量 ≥ '+p.normal+'% · 前两档买盘 ≥ '+p.near+'% · 单档 ≤ '+p.single+'%';
  $('auctionTime').textContent=before?'09:25 开始':review?'竞价复盘':'正在复核';
  $('auctionLine').textContent='成交额 ≥ '+p.money+' 万元 · 五档买盘占比 ≥ '+p.buy+'%';
  $('auctionStrength').textContent='竞价占昨量 ≥ '+p.volume+'%，高开 ≥ '+p.strong+'% 时需 ≥ '+p.strongVol+'%。';
  for(const btn of $('auctionPanel').querySelectorAll('[data-stage]')){
   const k=btn.dataset.stage;
   btn.setAttribute('aria-pressed',String(stage===k));
   btn.disabled=!stage&&(before||!recorded);
   btn.querySelector('strong').textContent=before||!recorded?'—':rows.filter(s=>s.decision[k]).length;
  }
  $('auctionNote').textContent=before?'09:25～09:30 请保持页面在前台，记录竞价快照。':
   (review?'仅复盘本机快照':'已取竞价报价')+' '+recorded+' / '+rows.length+' 只 · 按上方条件逐项筛选';
 }
 const amountText=n=>n>=10000?fixed(n/10000,2)+' 亿':fixed(n,1)+' 万';
 function evidence(g,detail=false){
  if(!g.stamp)return '';
  const cell=(label,value)=>'<span>'+label+'<b>'+value+'</b></span>';
  const pctText=n=>Number.isFinite(n)?fixed(n,2)+'%':'待核';
  const lots=n=>positive(n)?n.toLocaleString('zh-CN')+' 手':'待核';
  const depthLine=g.buy!=null?'<span class="depth-track" aria-hidden="true"><i style="width:'+g.buy.toFixed(2)+'%"></i></span>':'';
  const p=g.settings;
  const item=(label,n,limit,max=false)=>'<span>'+label+' <em class="'+(n!=null&&(max?n>limit:n<limit)?'weak':'')+'">'+pctText(n)+'</em></span>';
  const checks='<span class="cross-checks">'+item('占五日中位量',g.relative,p.normal)+item('前两档买盘',g.near,p.near)+item('最大单档',g.single,p.single,true)+'</span>';
  const note=detail?'<span class="cross-note">昨量 '+lots(g.lots)+'，竞价占比需 ≥ '+g.required+'%。近五日成交量中位数 '+lots(g.median)+'，竞价占比需 ≥ '+p.normal+'%。买卖各前两档中买盘需 ≥ '+p.near+'%，五档委买中最大一档需 ≤ '+p.single+'%。成交额按撮合价和手数估算，委托可能撤销。</span>':'';
  return '<span class="cross-data"><span class="cross-head">'+(g.review?'复盘快照':'竞价撮合')+' · '+g.stamp+'</span>'+
   '<span class="cross-grid">'+cell('成交量',lots(g.vol))+cell('成交额',amountText(g.money))+cell('占昨量',pctText(g.ratio))+'</span>'+
   depthLine+'<span class="cross-grid">'+cell('五档委买',lots(g.bid))+cell('五档委卖',lots(g.ask))+cell('买盘占比',pctText(g.buy))+'</span>'+checks+note+'</span>';
 }

 const chosen=new Set();
 let selecting=false,selectableRows=[],selectionDate='',excluded=0;
 const selectable=s=>s.risk.status==='pass'&&(['wait','go'].includes(s.decision.state)||s.decision.reviewOk===true);
 const exportRows=()=>selecting?selectableRows.filter(s=>chosen.has(s.code)):selectableRows;
 const bridgeURL=new URL('http://127.0.0.1:8788/watchlist.html');
 const localSite=location.origin===bridgeURL.origin;
 const publicSite=location.origin==='https://yjh832.github.io'&&/^\/t1-radar\/(?:index\.html)?$/.test(location.pathname);
 const onMac=/^Mac/.test(navigator.platform)&&!navigator.maxTouchPoints;
 const applePhone=/iPhone|iPad|iPod/i.test(navigator.userAgent)||(/^Mac/.test(navigator.platform)&&navigator.maxTouchPoints>1);
 const android=/Android|HarmonyOS/i.test(navigator.userAgent);
 const phone=window===window.top&&(applePhone||android||navigator.userAgentData?.mobile===true||
  (navigator.maxTouchPoints>0&&matchMedia('(pointer:coarse)').matches));
 const direct=!phone&&window===window.top&&(localSite||publicSite&&onMac);
 const star=$('planTHS'),feedback=$('watchlistStatus'),manualButton=$('planTHSManual');
 const signature=()=>JSON.stringify([selectionDate,selecting,which,filter,stage,exportRows().map(s=>s.code+' '+s.name).sort()]);
 let importing=false,lastResult='';
 manualButton.hidden=!(direct||phone);
 $('planExportBar').classList.toggle('phone-action',phone);
 if(!direct&&!phone)star.setAttribute('aria-haspopup','dialog');
 function updateExportBar(){
  const rows=exportRows(),n=rows.length;
  $('planExportBar').classList.toggle('picking',selecting);
  $('planPick').setAttribute('aria-pressed',String(selecting));
  $('planPick').textContent=selecting?'退出勾选':'勾选标的';
  $('planPick').disabled=!selecting&&!selectableRows.length;
  $('planPickAll').hidden=!selecting;
  $('planPickAll').disabled=!selectableRows.length;
  $('planPickAll').textContent=n&&n===selectableRows.length?'清空':'全选';
  $('planExport').disabled=!n;
  $('planTide').disabled=!n||importing;
  $('planTide').textContent='发送到观潮 · '+n+' 只';
  $('planTide').title='将'+(selecting?'勾选标的':'当前可导出列表')+'发送到观潮计划，保留持仓和当前页面';
  $('planExportLabel').textContent=(selecting?'导出已选':'一键导出')+' CSV · '+n+' 只';
  const scope=(selecting?'手动勾选':$('planSource').selectedOptions[0].textContent)+(stage?' · '+stages[stage]:'');
  star.disabled=manualButton.disabled=importing||!n;
  star.setAttribute('aria-busy',String(importing));
  $('planTHSLabel').textContent=importing?(phone?'正在打开':'正在导入'):phone?'一键导入同花顺':direct?'同花顺自选':'复制自选';
  $('planTHSCount').textContent=n+' 只';
  star.title=(phone?'打开同花顺问财，核对后添加':direct?'导入同花顺「明日计划」':'复制到同花顺')+' · '+scope+' ' +n+' 只';
  $('watchlistScope').textContent=scope+(excluded?' · 已跳过 '+excluded+' 只未通过或待核实的股票':'')+(phone?' · 复制代码并打开同花顺，核对后点「加自选」':direct?' → 同花顺「明日计划」 · 已有股票自动跳过':' · 复制代码后，请在同花顺「明日计划」确认添加');
  if(!importing&&lastResult&&lastResult!==signature()){
   feedback.textContent='';lastResult='';
  }
 }
 function checkedWatchRows(){
  const before=signature();
  if(!currentSelection()||signature()!==before){
   toast('名单刚刚更新，请核对后再操作');return;
  }
  const rows=exportRows(),codes=rows.map(s=>s.code);
  if(!rows.length||codes.length!==new Set(codes).size||rows.some(s=>!validRow(s)||!s.name.trim())){
   toast('请核对股票代码和名称后再试');return;
  }
  return rows;
 }
 async function localImport(items){
  const response=await fetch('/api/watchlist',{method:'POST',headers:{'Content-Type':'application/json','X-T1-Watchlist':'append'},
   body:JSON.stringify(items),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(50000+14000*items.length)});
  const data=await response.json();
  return response.ok?data:{ok:false,message:data.message};
 }
 // Open only from a direct click. Send a frozen list once, never in a URL or browser storage.
 function macImport(items,before){
  const popup=window.open(bridgeURL.href,'_blank','popup,width=460,height=265');
  if(!popup)return Promise.resolve({ok:false,message:'请允许本站弹出窗口，或使用「复制 / TXT」。'});
  return new Promise(resolve=>{
   let sent=false,port;
   const offline='没有连上这台 Mac 的雷达，请先运行「启动T-1事件雷达」，或使用「复制 / TXT」。';
   let timer=setTimeout(()=>finish({ok:false,message:offline}),6500);
   const closed=setInterval(()=>{if(popup.closed)finish({ok:false,message:sent?'导入窗口已关闭，请在同花顺核对结果。':offline})},500);
   function finish(result){
    clearTimeout(timer);clearInterval(closed);
    window.removeEventListener('message',ready);
    port?.close();
    if(!popup.closed)popup.close();
    resolve(result);
   }
   function ready(event){
    if(sent||event.origin!==bridgeURL.origin||event.source!==popup||event.data!=='t1-watchlist-ready')return;
    if(!active()||replay()||!isRecent()||signature()!==before){
     finish({ok:false,message:'名单已变化，本次没有提交。请核对后重试。'});return;
    }
    sent=true;clearTimeout(timer);
    timer=setTimeout(()=>finish({ok:false,message:'核对超时，请在同花顺查看「明日计划」。'}),55000+14000*items.length);
    const channel=new MessageChannel();
    port=channel.port1;
    port.onmessage=e=>finish(e.data);
    popup.postMessage({type:'t1-watchlist-append',items},bridgeURL.origin,[channel.port2]);
   }
   window.addEventListener('message',ready);
  });
 }
 // Only send the six-digit codes to the official screener. A handoff is not an account receipt.
 function screener(codes){
  return 'https://www.iwencai.com/screener/result?w='+encodeURIComponent(codes.join('，'))+'&querytype=stock';
 }
 function mobileDestination(link){
  if(applePhone&&!android)return 'https://backwash.10jqka.com.cn/universalLink/sjcg.html?url='+encodeURIComponent(link);
  if(android){
   const payload='url='+encodeURIComponent(link);
   if(/Chrome\//.test(navigator.userAgent)&&!/MicroMessenger|;\s*wv\)/i.test(navigator.userAgent)){
    return 'intent://'+payload+'#Intent;scheme=amihexin;package=com.hexin.plat.android;S.browser_fallback_url='+encodeURIComponent(link)+';end';
   }
   return 'https://ozone.10jqka.com.cn/webpage/zengzhang-backwash/index.html?android_scheme='+encodeURIComponent('amihexin://'+payload);
  }
  return link;
 }
 function phoneImport(){
  const rows=checkedWatchRows();
  if(!rows)return;
  const codes=rows.map(s=>s.code),before=signature(),link=screener(codes),target=mobileDestination(link);
  // Keep large lists intact instead of truncating them in a navigation URL.
  if(target.length>3900||link.length>=2000){thsList();return}
  lastResult=before;
  importing=true;updateExportBar();
  feedback.classList.remove('confirmed');
  const help=document.createElement('span'),web=document.createElement('a');
  const tip='核对 '+codes.length+' 只股票，点「加自选」确认。分组时请选择「明日计划」。';
  help.textContent=tip;
  web.href=link;web.target='_blank';web.rel='noopener noreferrer';web.referrerPolicy='no-referrer';
  web.textContent='未打开？用问财网页版导入 ↗';
  web.onclick=e=>{if(!e.isTrusted||!active()||replay()||!checkedWatchRows()||signature()!==before)e.preventDefault()};
  feedback.replaceChildren(help,web);
  // Start clipboard backup in the same gesture. Do not wait before opening the app.
  try{
   navigator.clipboard?.writeText(codes.join('\n')).then(()=>{
    if(help.isConnected&&signature()===before)help.textContent='已复制代码。'+tip;
   }).catch(()=>{});
  }catch{}
  // Keep the browser's tap activation for the external app link.
  const a=document.createElement('a');
  a.href=target;a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';
  if(target.startsWith('https://'))a.target='_blank';
  if(target===link)web.textContent='重新打开问财 ↗';
  document.body.append(a);
  try{a.click()}
  catch{help.textContent='浏览器未能打开同花顺。请使用下方的问财入口或「复制 / TXT」。'}
  finally{
   a.remove();
   setTimeout(()=>{importing=false;updateExportBar()},1000);
  }
 }
 star.onclick=async e=>{
  if(!e.isTrusted||importing||!active()||replay())return;
  if(phone){phoneImport();return}
  if(!direct){thsList();return}
  const rows=checkedWatchRows();
  if(!rows)return;
  const items=rows.map(({code,name})=>({code,name})),before=signature();
  importing=true;lastResult='';updateExportBar();
  feedback.classList.remove('confirmed');
  feedback.textContent='正在核对 '+items.length+' 只股票，请保持同花顺打开。';
  const unknown='未收到完整结果，请在同花顺核对「明日计划」。';
  try{
   const data=await (localSite?localImport(items):macImport(items,before));
   const confirmed=data?.ok===true&&[data.added,data.existing].every(n=>Number.isInteger(n)&&n>=0)&&data.added+data.existing===items.length;
   feedback.textContent=confirmed||data?.ok===false?data.message||unknown:unknown;
   feedback.classList.toggle('confirmed',confirmed);
  }catch{feedback.textContent=unknown}
  finally{
   importing=false;lastResult=before;
   const changed=signature()!==before;
   if(changed){lastResult='';feedback.textContent='上次提交的 '+items.length+' 只 · '+feedback.textContent}
   updateExportBar();
  }
 };
 function showExport(shown){
  if(selectionDate!==model.base){
   selectionDate=model.base;
   chosen.clear();selecting=false;
  }
  // Never include a now-hidden stock or silently expand an empty selection.
  selectableRows=shown.filter(selectable);
  excluded=shown.length-selectableRows.length;
  const visible=new Set(selectableRows.map(s=>s.code));
  for(const code of chosen)if(!visible.has(code))chosen.delete(code);
  updateExportBar();
 }
 function pickCard(s){
  if(!selecting)return card(s);
  return `<div class="plan-pick-row"><label><input type="checkbox" data-pick-code="${s.code}" ${selectable(s)?'':'disabled'} aria-label="选择${esc(s.name)} ${s.code}" ${chosen.has(s.code)?'checked':''}></label>${card(s)}</div>`;
 }
 $('planPick').onclick=()=>{
  selecting=!selecting;chosen.clear();render();
 };
 $('planPickAll').onclick=()=>{
  if(chosen.size===selectableRows.length)chosen.clear();
  else for(const s of selectableRows)chosen.add(s.code);
  for(const input of list.querySelectorAll('[data-pick-code]'))input.checked=chosen.has(input.dataset.pickCode);
  updateExportBar();
 };
 list.addEventListener('change',e=>{
  const input=e.target,code=input.dataset.pickCode;
  if(!selecting||!code||input.disabled)return;
  if(input.checked)chosen.add(code);else chosen.delete(code);
  updateExportBar();
 });
 // Quote all cells, neutralize spreadsheet formulas in external text, keep numeric gaps numeric.
 function csvCell(value){
  let text=String(value??'').replace(/\r\n?|\n/g,' ');
  if(typeof value==='string'&&/^\s*[=+\-@＝＋－＠]/u.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
 }
 function planCsv(rows,at){
  const header=['股票代码','股票名称','交易所代码','基准收盘日','竞价日','来源','竞价状态','判断依据','行业','所属概念','活跃主线','同主线最高板',
   '昨收（元）','计划高开下限（%）','计划高开上限（%）','开盘价（元）','开盘涨幅（%）','报价时间','突破参考价','支撑价',
   '竞价成交量（手）','昨日成交量（手）','竞价占昨量（%）','占昨量下限（%）','撮合成交额估算（万元）','成交额下限（万元）',
   '五档委买（手）','五档委卖（手）','买盘占比（%）','买盘占比下限（%）','五日成交量中位数（手）','占五日中位量（%）','占五日中位量下限（%）',
   '前两档买盘占比（%）','前两档下限（%）','最大单档委买占比（%）','单档上限（%）','风险核查','风险或待核原因','财务提示','筛选范围','导出时间（北京时间）'];
  const scopeLabel=[$('planSource').selectedOptions[0].textContent,stages[stage],filter==='go'&&rows[0]?.decision.review?'复盘符合':labels[filter],selecting?'手动勾选':'当前列表'].filter(Boolean).join(' / ');
  const lines=rows.map(s=>{
   const g=s.decision,r=s.risk;
   const info=typeof stockThemes!=='undefined'?stockThemes.planContext?.(s.code):null;
   const sources=s.sources.map(sourceText).join('、');
   const risk={pass:'未命中剔除条件',block:'风险剔除',unknown:'待核实'}[r.status]||'待核实';
   return [s.code,s.name,s.code+(/^6/.test(s.code)?'.SH':'.SZ'),iso(model.base),model.target?iso(model.target):'下一交易日',sources,
    stateText(g),g.reason,s.sector,info?.concepts||'待核实',info?.theme,info?.leaders,
    s.close,g.min,g.max,g.open,g.gap,g.stamp,g.trigger||'',g.floor||'',
    g.vol,g.lots,g.ratio==null?'':+g.ratio.toFixed(4),g.required,g.money==null?'':+g.money.toFixed(3),g.settings.money,
    g.bid,g.ask,g.buy==null?'':+g.buy.toFixed(3),g.settings.buy,
    g.median,g.relative==null?'':+g.relative.toFixed(4),g.settings.normal,g.near==null?'':+g.near.toFixed(3),g.settings.near,
    g.single==null?'':+g.single.toFixed(3),g.settings.single,
    risk,[...(r.reasons||[]),...(r.missing||[])].join('、'),(r.warnings||[]).join('、'),scopeLabel,at];
  });
  return '\uFEFF'+[header,...lines].map(line=>line.map(csvCell).join(',')).join('\r\n')+'\r\n';
 }
 function currentSelection(){
  if(!active()||!isRecent()||replay())return;
  const prior=exportRows().map(s=>s.code).sort().join(',');
  render();
  const rows=exportRows();
  if(!rows.length||prior!==rows.map(s=>s.code).sort().join(',')){
   toast('列表刚刚更新，请核对数量后再操作');return;
  }
  return rows;
 }
 // Snapshot only the eligible selection. Never navigate or put codes in the URL.
 $('planTide').onclick=()=>{
  if(importing)return;
  const rows=checkedWatchRows();
  if(!rows)return;
  if(model.stale||failure||rows.some(s=>s.decision.review||s.risk.status!=='pass')){
   toast('收盘名单过期或处于复盘时段，请更新次日计划');return;
  }
  if(rows.length>500){toast('观潮最多接收 500 只，请缩小筛选范围');return}
  if(rows.some(s=>!positive(s.decision.median)||!positive(s.decision.lots))){
   toast('昨日成交量或五日中位量还未核全，请稍候刷新或只勾选数据完整的标的');return;
  }
  const items=rows.map(s=>{
   const {min:low,max:high,median:med,lots,trigger,floor}=s.decision;
   const info=typeof stockThemes!=='undefined'?stockThemes.planContext?.(s.code):null;
   const theme=String(info?.theme||s.sector||'').replace(/[<>\r\n]/g,'').slice(0,36);
   const source=s.sources.map(x=>name[x.mode]).filter(Boolean).join('、').slice(0,36);
   return {source,theme,k:(s.code.startsWith('6')?'sh':'sz')+s.code,n:s.name,price:s.close,low,high,med,lots,trigger,floor};
  });
  const {money,normal,volume,strong,strongVol,buy,near,single}=rows[0].decision.settings;
  const data={v:1,base:model.base,target:model.target||'',at:Date.now(),items,rules:{money,normal,volume,strong,strongVol,buy,near,single}};
  if(!window.TideDelivery){toast('发送模块加载失败，请刷新 T1 后重试');return}
  if(items.some(r=>r.low>r.high)){
   toast('部分标的高开范围没有交集，请调整筛选或取消勾选后再发');return
  }
  TideDelivery.submit(data);
 };
 $('planExport').onclick=()=>{
  const rows=currentSelection();
  if(!rows)return;
  try{
   const at=now(),stamp=at.replace(/[-:]/g,'').replace(' ','-');
   const file=new Blob([planCsv(rows,at)],{type:'text/csv;charset=utf-8'});
   const a=document.createElement('a');
   a.download='T1-次日计划-'+stamp+'-'+rows.length+'只.csv';
   a.href=URL.createObjectURL(file);
   document.body.append(a);
   try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
   toast('已生成 '+rows.length+' 只标的的 CSV，可发到对话中分析');
  }catch{toast('文件生成失败，请刷新页面后重试')}
 };
 // Manual transfer never reports that the client saved the list.
 function thsList(){
  const rows=checkedWatchRows();
  if(!rows)return;
  const codes=rows.map(s=>s.code);
  const text=codes.join('\n'),date=model.base,at=now();
  const source=$('planSource').selectedOptions[0].textContent+' · '+(stage?stages[stage]:filter==='go'&&rows[0]?.decision.review?'复盘符合':labels[filter])+(selecting?' · 手动勾选':'');
  const n=codes.length;
  const state=rows.reduce((a,s)=>{const label=stateText(s.decision);a[label]=(a[label]||0)+1;return a},{});
  const summary=Object.entries(state).map(([label,count])=>label+' '+count).join(' · ');
  const review=rows.map(s=>`<li><span>${s.code}</span><b>${esc(s.name)}</b><small>${stateText(s.decision)}</small></li>`).join('');
  const link=screener(codes);
  modal('同花顺自选 · '+n+' 只',`<section id="thsTransfer">
   <div class="ths-meta">${iso(date)} 收盘 · ${esc(source)}</div>
   <div class="ths-summary">${esc(summary)}</div>
   <p id="thsStatus" role="status">正在复制股票代码…</p>
   <p>切换到已登录的同花顺，进入「自选」的「明日计划」分组。出现识别提示时，请核对股票和分组后确认添加。也可以在导入自选时选择粘贴。</p>
   <details id="thsPreview"><summary>核对 ${n} 只股票 · ${at.slice(11,16)} 名单</summary><ul>${review}</ul></details>
   <label id="thsManual" hidden>长按全选并复制，每行一只<textarea id="thsCodes" readonly spellcheck="false" rows="4" aria-label="股票代码">${text}</textarea></label>
   <div class="ths-buttons"><button type="button" class="accent" id="thsCopy">重新复制</button><button type="button" id="thsText">下载 TXT</button></div>
   <div class="ths-more">${link.length<2000?`<a id="thsQuery" href="${esc(link)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">在同花顺问财核对 ${n} 只代码 ↗</a>
    <small>点击后仅将股票代码带到问财。登录后请比对结果，再选择加入自选。</small>`:''}
    <small>各版本入口可能不同。支持文件导入时可选 TXT。以同花顺账户的自选列表为准。</small>
   </div>
   <div class="action"><button type="button" data-close>返回计划</button></div>
  </section>`);
  const note=$('thsStatus'),manual=$('thsManual'),area=$('thsCodes'),copy=$('thsCopy');
  function selectCodes(){
   manual.hidden=false;
   area.focus({preventScroll:true});area.select();area.setSelectionRange(0,text.length);
  }
  async function copyCodes(){
   copy.disabled=true;
   let ok=false;
   try{
    await navigator.clipboard.writeText(text);
    ok=true;
   }catch{
    if(!note.isConnected||!$('dialog').open)return;
    selectCodes();
    try{ok=document.execCommand('copy')}catch{}
   }
   if(!note.isConnected)return;
   copy.disabled=false;manual.hidden=ok;
   note.textContent=ok?'已复制 '+n+' 只代码，请到同花顺确认添加。':'浏览器未能自动复制，请长按下方代码复制。';
   note.className=ok?'copied':'manual';
   copy.textContent=ok?'重新复制':'重试复制';
  }
  copy.onclick=copyCodes;
  $('thsText').onclick=()=>{
   try{
    const a=document.createElement('a');
    a.download='T1-同花顺自选-'+date+'-'+n+'只.txt';
    a.href=URL.createObjectURL(new Blob([codes.join('\r\n')+'\r\n'],{type:'text/plain;charset=utf-8'}));
    document.body.append(a);
    try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
    note.textContent='已生成 '+n+' 只代码的 TXT，请在同花顺导入并确认。';
   }catch{
    note.textContent='无法下载，请复制下方股票代码。';selectCodes();
   }
  };
  void copyCodes();
 }
 manualButton.onclick=thsList;
 function card(s){
  const g=s.decision;
  const price=g.open==null?'待确认':fixed(g.open)+'　'+pct(g.gap);
  return `<button type="button" data-plan-stock="${s.code}" class="trade-card trade-${g.state}">
    <span class="trade-title"><strong>${esc(s.name)}</strong><small>${s.code}</small>${s.sector?'<small class="trade-sector">'+esc(s.sector)+'</small>':''}<b>${stateText(g)}</b></span>
    <span class="trade-tags">${s.sources.map(x=>`<span>${esc(sourceText(x))}</span>`).join('')}${riskCheck.note(s.risk)}</span>
    ${typeof stockThemes!=='undefined'?stockThemes.preview(s.code)+(!['stop','unknown'].includes(g.state)?stockThemes.badge(s.code):''):''}
    <span class="trade-values"><span>基准收盘<b>${fixed(s.close)}</b></span><span>计划高开<b>${rangesText(g)}</b></span><span>实际开盘<b>${price}</b></span></span>
    ${evidence(g)}
    ${g.trigger?`<span>突破参考 ${fixed(g.trigger)}${g.floor?' · 支撑 '+fixed(g.floor):''}</span>`:''}
    <span class="trade-why">${esc(g.reason)} ›</span></button>`;
 }
 function render(){
  if(!isRecent()||replay())return;
  const view=snapshot(),all=model.rows.map(s=>readState(s,view));
  if(typeof stockThemes!=='undefined'){stockThemes.setPlan(all);stockThemes.ensure(all)}
  drawLow(all);
  if(!active()){
   const slot=$('planDetail');
   if(slot&&$('dialog').open){
    const item=all.find(x=>x.code===slot.dataset.code&&slot.dataset.base===model.base);
    slot.innerHTML=item?details(item):'计划日期已变化，请返回重新查看。';
   }
   return;
  }
  if(selectionDate&&selectionDate!==model.base){which='model';filter='all';stage=''}
  $('planSource').value=which;
  const counts={model:all.length,board:all.filter(s=>s.sources.some(x=>x.mode==='board')).length,
   low:all.filter(inLow).length,multi:all.filter(s=>s.sources.length>1).length};
  for(const btn of $('planSummary').querySelectorAll('[data-plan-source]')){
   const k=btn.dataset.planSource;
   btn.setAttribute('aria-pressed',String(which===k));
   btn.querySelector('b').textContent=counts[k];
  }
  $('planBody').hidden=false;
  $('planDate').textContent=iso(model.base)+' 收盘 → '+(model.target?iso(model.target):'下一交易日');
  const scopeRows=all.filter(bySource);
  paintAuction(scopeRows,view);
  $('planHeading').textContent=stage?stages[stage]:'计划复核';
  const rows=stage?scopeRows.filter(s=>s.decision[stage]):scopeRows;
  const viewState=s=>s.decision.reviewOk?'go':s.decision.state;
  const review=scopeRows.some(s=>s.decision.review);
  const tabLabels=review?{...labels,go:'复盘符合'}:labels;
  tabs.innerHTML=Object.entries(tabLabels).map(([k,v])=>`<button data-plan-tab="${k}" aria-pressed="${filter===k}">${v} <b>${rows.filter(s=>k==='all'||viewState(s)===k).length}</b></button>`).join('');
  const shown=rows.filter(s=>filter==='all'||viewState(s)===filter);
  const order={go:0,watch:1,wait:2,unknown:3,stop:4};
  const boost=typeof stockThemes!=='undefined'&&stockThemes.rank(shown,s=>!['stop','unknown'].includes(s.decision.state));
  shown.sort((a,b)=>order[viewState(a)]-order[viewState(b)]||(boost&&!['stop','unknown'].includes(a.decision.state)?stockThemes.byPriority(a,b):0));
  const pending=stage&&!model.target;
  showExport(shown);
  const noModel=which==='model'&&!scopeRows.length;
  const message=noModel?'当前没有模型入选股。请核对收盘记录或查看模型筛选条件。':
   pending?'等待下一交易日 09:25 的有效开盘报价。':'当前条件下暂无匹配标的。';
  const html=shown.length?shown.map(pickCard).join(''):empty(message);
  if(list.last!==html){list.innerHTML=html;list.last=html}
  const note=[...model.notes];
  if(!storageOk)note.push('浏览器无法保存，关闭页面后计划可能丢失。');
  if(!navigator.onLine||failure)note.unshift(failure||'网络已断开，暂停复核。');
  $('planNotes').textContent=note.join('　');
  if(!job&&!failure)status.textContent=`${model.checked.slice(11)} 核对 · ${model.target?'按当日竞价快照复核':'等待下一交易日开盘'} · ${settings.rate?'交易时段前台更新':'手动刷新'}`;
  const slot=$('planDetail');
  if(slot&&$('dialog').open){
   const item=all.find(x=>x.code===slot.dataset.code&&slot.dataset.base===model.base);
   slot.innerHTML=item?details(item):'计划日期已变化，请返回重新查看。';
  }
 }
 function details(s){
  const g=s.decision;
  return `<div class="trade-title"><strong>${stateText(g)}</strong><span>${iso(g.base)} 收盘 ${fixed(s.close)}</span></div>
   <p>${esc(g.reason)}。${g.open?'开盘 '+fixed(g.open)+'（'+pct(g.gap)+'），行情时间 '+g.stamp+'。':''}</p>
   ${evidence(g,true)}
   ${s.sources.map(x=>{
    const v=priceRange(x,g.settings);
    return `<p><b>${esc(sourceText(x))}</b> · ${pct(v.low)} ～ ${pct(v.high)}<br>${esc(x.detail||x.shape||'复核开盘涨幅、竞价量能和买卖盘')}${x.trigger?' · 需高于 '+fixed(x.trigger):''}</p>`
   }).join('')}${riskCheck.markup(s.risk)}`;
 }
 function open(s,concept){
  modal(s.name+' '+s.code+' · 次日计划',`<div id="planDetail" data-code="${s.code}" data-base="${model.base}">${details(readState(s))}</div><section id="trend"></section><div class="action"><button data-close>返回计划</button></div>`,true);
  mountDaily($('trend'),s,false,null,{concept,board:s.firstLimit?model.base:'',launch:s.sources.some(x=>x.mode!=='board')});
 }

 function drawLow(all){
  const box=$('launchPlan');
  if(!box||location.hash!=='#launch')return;
  const lows=all.filter(inLow);

  const opened=box.querySelector('details')?.open;
  const text=lows.length?lows.map(s=>`<button data-plan-stock="${s.code}" class="trade-${s.decision.state}"><span>${esc(s.name)}　${s.decision.gap!=null?pct(s.decision.gap):rangesText(s.decision)}</span><b>${stateText(s.decision)} ›</b></button>`).join(''):'<p>本机暂未记录符合条件的低位标的。</p>';
  const html=`<details ${opened?'open':''}><summary>${iso(model.base)} 低位计划 · ${lows.length} 只 · 符合 ${lows.filter(s=>s.decision.state==='go').length} 只</summary>${text}</details>
   <a href="#plan">次日交易计划 ›</a>`;
  if(box.last!==html){box.innerHTML=html;box.last=html}
 }
 function baseFor(days,time){
  const today=time.slice(0,10).replaceAll('-','');
  return days.filter(d=>d<today||d===today&&time.slice(11,16)>='15:01').at(-1);
 }
 async function loadPool(base,signal){
  const d=await query('boards?view=next',{signal});
  if(signal.aborted||d.base!==base||d.review||d.stale||d.cachedDates?.length||!Array.isArray(d.rows))throw Error();
  const seen=new Map();
  for(const r of d.rows){
   if(!validRow(compact(r))||!Number.isInteger(r.board)||r.board<1)throw Error();
   const prior=seen.get(r.code);
   if(prior&&(prior.price!==r.price||prior.board!==r.board))throw Error();
   seen.set(r.code,r);
  }
  return [...seen.values()];
 }
 async function assembleLow(base,signal,force,notes){
  const launch=lowRules();
  const missing=mode=>!selected(base).some(s=>s.mode===mode&&s.config===config(mode)&&!s.partial);
  for(const mode of ['first','pull','base']){
   if(signal.aborted)return;
   if(!force&&!missing(mode))continue;
   const progress=t=>{if(active()&&!signal.aborted)status.textContent=name[mode]+' · '+t+'…'};
   try{
    progress('核对 '+iso(base)+' 收盘行情');
    let data;
    for(let attempt=0;attempt<2;attempt++){
     try{
      const next=await lowScan.scan(scope('launchScope'),signal,progress,mode);
      if(!data||next.invalid+next.partial<data.invalid+data.partial)data=next;
      if(!data.partial&&!data.invalid)break;
     }catch(e){if(signal.aborted||attempt&&!data)throw e}
     if(!attempt)await new Promise(resolve=>setTimeout(resolve,650));
    }
    if(signal.aborted)return;
    if(data.date!==base||data.state!=='close')throw Error();
    const rows=data.rows.filter(s=>s.setup||!lowScan.reasons(s,launch).length);
    await riskCheck.ensure(rows);
    if(signal.aborted)return;
    const ready=rows.map(s=>({...s,risk:riskCheck.readRisk(s,{base})}));
    remember(base,mode,ready.filter(s=>s.risk.status==='pass'),Boolean(data.partial||data.invalid||ready.some(s=>s.risk.status==='unknown')));
   }catch{notes.push(name[mode]+'未能更新。')}
  }
 }
 async function update(force=false){
  if(job||document.hidden||replay()||!navigator.onLine)return;
  const controller=job=new AbortController(),signal=controller.signal;
  const time=now(),today=day(),t=time.slice(11,16),notes=[];
  lastRun=Date.now();
  if(active())status.textContent='核对收盘名单与竞价…';
  try{
   const sessions=await query('session-days',{signal});
   if(signal.aborted)return;
   const days=[...new Set(sessions.map(d=>d.replaceAll('-','')).filter(d=>validDate(d)&&d<=today))].sort();
   const base=baseFor(days,time);
   if(!base||days.length<2||Date.parse(iso(today))-Date.parse(iso(base))>12*DAY_MS)throw Error();
   if(model?.base!==base){if(typeof stockThemes!=='undefined')stockThemes.setPlan([]);model=null;$('planBody').hidden=true;$('launchPlan').innerHTML='';$('launchPlan').last=''}
   const weekday=![0,6].includes(new Date(iso(today)).getUTCDay());
   const upcoming=base===today||!weekday||t<'09:15';
   if(!upcoming&&t>='15:01'&&days.at(-1)!==today&&weekday){
    // A holiday leaves the previous close unchanged. Do not grade it as today's open.
    notes.push('最近一个已确认收盘日为 '+iso(base)+'。');
   }
   const outdated=selected(base).some(x=>x.config!==config(x.mode));
   const incomplete=selected(base).length<4||selected(base).some(s=>s.partial);
   const build=!model||model.base!==base||force||upcoming&&(outdated||incomplete&&Date.now()-model.built>60000);
   const rec=selected(base).find(x=>x.mode==='board');
   const needBoard=force||!rec||rec.partial||rec.config!==config('board');
   let pool=model?.pool;
   if(needBoard&&(!pool||force)){
    try{pool=await loadPool(base,signal)}
    catch{pool=null}
   }
   if(signal.aborted)return;
   if(needBoard&&!pool)notes.push('一进二收盘数据未核实。');
   const ask=today>base&&weekday&&t>='09:25'&&t<'15:01';
   const auction=ask&&t<'09:30'&&forceRiskDate!==today;
   if(auction&&model){model.stale=true;render()}
   const refreshBoard=needBoard&&pool;
   // Only score the source model here. Never append unmatched first boards to the plan.
   const initial=merge(selected(base));
   const candidates=refreshBoard?firstBoard.screen(pool,scope('boardScope'),boardRules(),{base}).filter(s=>s.technical):[];
   const riskTask=riskCheck.ensure([...initial,...candidates],force||auction);
   if(build&&upcoming)await assembleLow(base,signal,force,notes);
   if(signal.aborted)return;
   if(refreshBoard){
    await riskTask;
    if(signal.aborted)return;
    const rated=firstBoard.screen(pool,scope('boardScope'),boardRules(),{base});
    remember(base,'board',rated.filter(s=>s.picked),rated.some(s=>s.technical&&s.risk.status==='unknown'));
   }
   const saved=selected(base);
   for(const mode of modes){
    const record=saved.find(r=>r.mode===mode);
    if(!record){if(!notes.includes(name[mode]+'未能更新。'))notes.push(name[mode]+'缺少收盘记录。')}
    else if(record.partial)notes.push(name[mode]+'有部分数据未核全。');
    else if(record.config!==config(mode))notes.push(name[mode]+'沿用原收盘名单。');
   }
   const rows=merge(saved);
   if(!pool&&!rows.length&&!saved.length)throw Error();
   const quotes={};
   void prepareLots(rows,base,days,signal,force);
   if(ask&&t<'09:30'){
    if(active())status.textContent='核对候选股的撮合成交与五档委托…';
    const requested=rows.map(s=>s.code),batches=[];
    for(let i=0;i<requested.length;i+=70)batches.push(requested.slice(i,i+70));
    const parts=await lowScan.mapLimited(batches,3,signal,group=>query('quotes?codes='+group.join(','),{signal}));
    if(parts.some(v=>!v))notes.push('部分开盘报价未取得，请刷新核对。');
    Object.assign(quotes,...parts);
    if(!signal.aborted&&day()===today)recordCross(rows,quotes,base,now());
   }
   if(signal.aborted)return;
   if(auction)forceRiskDate=today;
   const target=ask&&(days.includes(today)||rows.some(s=>cacheFor(base,today)[s.code])||Object.values(quotes).some(q=>typeof q?.stamp==='string'&&q.stamp.startsWith(today)&&q.stamp.slice(8)>='092500'))?today:'';
   const stale=Boolean(target&&days.some(d=>d>base&&d<target))||target!==''&&now().slice(11,16)>='15:01';
   if(stale)notes.push('收盘日期尚未同步，暂停复核。');
   if(day()!==today||baseFor(days,now())!==base)throw Error();
   model={base,days,rows,pool,quotes,target,notes,stale,checked:now(),time:Date.now(),built:build?Date.now():model.built};
   failure='';
  }catch{
   if(signal.aborted)return;
   failure='未取得完整的交易日或开盘行情，暂停复核。请刷新重试。';
   if(active())status.textContent=failure;
  }finally{
   if(job===controller){job=null;render()}
  }
 }
 function rulesText(){
  const p=rules();
  $('planRules').textContent='一进二 '+pct(p.boardLow)+'～'+pct(p.boardHigh)+'　低位 '+pct(p.low)+'～'+pct(p.high);
 }
 function help(){
  const p=rules();
  const inputs=auctionFields.map(([key,label,min,max,step],i)=>
   (i===4?'</div><h3>量价与买卖盘</h3><div class="cross-fields">':'')+
   '<label>'+label+'<input type="number" inputmode="decimal" name="'+key+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+p[key]+'" required></label>').join('');
  modal('当日竞价筛选', '<form id="planForm"><h3>开盘涨幅区间</h3><div class="cross-fields">'+inputs+'</div>'+
   '<p>从一进二和低位发掘的收盘名单中筛选，重合时取开盘涨幅区间的交集。设置仅用于次日计划，保存在当前浏览器。</p>'+
   '<p>北京时间 09:25 至 09:30 前保持页面在前台。开盘涨幅相对昨收计算，竞价占昨量为撮合手数除以上一交易日全天手数。成交额按开盘价 × 撮合手数 × 100 股折算。高开达到设定幅度时，提高量能要求。</p>'+
   '<p>竞价量还需达到最近 5 个交易日全天成交量中位数的设定比例，含昨日。昨日成交量偏低时，这一项能筛掉绝对量偏小的股票。</p>'+
   '<p>前两档买盘占比为买一、买二手数之和除以买卖各前两档总手数。单档委买占比为最大买档手数除以五档委买总手数。近档偏弱或单档过于集中时仅观察。同一档可有多笔委托。</p>'+
   '<p>集合竞价撮合的买卖量相等。买盘占比取买一至买五委托量 ÷ 五档买卖委托总量。挂单可能撤销，无法据此判断主动买入额。</p>'+
   '<p>按涨幅、量价和买盘依次筛选。触及涨停、跌破支撑、重大风险均不参与。缩量回调、横盘蓄势和炸板股还需越过突破参考价。报价过期、缺失或风险待核时暂停通过。</p>'+
   '<p>09:30 后仅使用本机保存的竞价快照按当前条件复盘。公开行情可能延迟。默认参数未经收益回测。没有保存的低位记录，次日盘中无法补算。</p>'+
   '<div id="planIssue" class="error" role="alert"></div><div class="action"><button type="button" data-close>取消</button><button class="accent">保存并复核</button></div></form>');
  $('planForm').onsubmit=e=>{
   e.preventDefault();
   const f=e.currentTarget.elements;
   const next=Object.fromEntries(auctionFields.map(([k])=>[k,f.namedItem(k).valueAsNumber]));
   if(!validRules(next)){$('planIssue').textContent='开盘下限应低于上限，高开时的量能要求应不低于基础要求。';return}
   if(!save('planAuction.v1',next)){$('planIssue').textContent='无法保存，请检查本机存储。';return}
   closeDialog();rulesText();render();update();
  };
 }

 function activate(){
  const on=active();
  panel.hidden=!on;$('planLink').setAttribute('aria-current',on?'page':'false');
  if(on){
   $('eventDashboard').hidden=true;
   $('radarLink').setAttribute('aria-current','false');
   $('footSource').textContent='北京时间 · 腾讯开盘报价 · 东方财富公告';
   $('explain').textContent='竞价规则';$('explain').onclick=help;
   rulesText();render();
   if(replay()){status.textContent='截图复盘不生成交易计划，请切换联网模式。';$('planBody').hidden=true;return}
   if(!navigator.onLine){status.textContent='网络已断开，暂停竞价复核。';return}
  }
  if(routes()&&!document.hidden)update();
  else if(!model&&settings.rate&&!document.hidden&&(now().slice(11,16)>='15:01'||now().slice(11,16)<'09:15'))update();
 }
 $('planSettings').onclick=help;
 function chooseSource(key){
  which=key;filter='all';stage='';$('planSource').value=key;render();
 }
 $('planSummary').onclick=e=>{
  const k=e.target.closest('[data-plan-source]')?.dataset.planSource;
  if(k)chooseSource(k);
 };
 $('planSource').onchange=e=>chooseSource(e.target.value);
 $('auctionPanel').onclick=e=>{
  const k=e.target.closest('[data-stage]')?.dataset.stage;
  if(k&&stages[k]){stage=stage===k?'':k;filter='all';render()}
 };
 tabs.onclick=e=>{const k=e.target.closest('[data-plan-tab]')?.dataset.planTab;if(k){filter=k;render()}};
 const click=e=>{
  const code=e.target.closest('[data-plan-stock]')?.dataset.planStock;
  const s=code&&model?.rows.find(x=>x.code===code);
  if(s)open(s,e.target.closest('[data-topic]')?.dataset.topic);
 };
 list.onclick=click;$('launchPlan').onclick=click;
 $('refresh').addEventListener('click',()=>{if(routes())update(true)});
 document.addEventListener('risk-updated',()=>{if(routes())render()});
 document.addEventListener('radar-settings',activate);
 window.addEventListener('hashchange',activate);
 window.addEventListener('online',activate);
 window.addEventListener('offline',()=>{
  job?.abort();job=null;failure='网络已断开，已暂停复核。';
  if(active())status.textContent=failure;render();
 });
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){job?.abort();job=null;return}
  if(model)model.stale=true;
  activate();
 });
 document.addEventListener('themes-updated',()=>{if(routes())render()});
 function tick(){
  if(document.hidden||replay()||!navigator.onLine)return;
  const t=now().slice(11,16),date=day();
  const after=t>='15:01'||t<'09:15'||[0,6].includes(new Date(iso(date)).getUTCDay());
  if(after&&settings.rate&&(!model||t>='15:01'&&model.base!==date&&model.checked<now().slice(0,10)+' 15:01:00')&&Date.now()-lastRun>60000){update();return}
  if(!routes())return;
  if(settings.rate&&t>='09:25'&&t<'09:30'&&forceRiskDate!==date&&Date.now()-lastRun>=3000)update();
  if(settings.rate&&Date.now()-lastRun>=1000*(after?240:t>='09:25'&&t<'09:30'?Math.min(15,settings.rate):settings.rate))update();
  if(model&&(t>='09:24'&&t<='09:31'||Date.now()-model.time>=180000))render();
 }
 setInterval(tick,1000);
 activate();
 function openCode(code){
  const s=model?.rows.find(x=>x.code===code);
  if(s)open(s);
 }
 return {collectLow,collectBoard,inline,gate,merge,baseFor,update,openCode};
})();
