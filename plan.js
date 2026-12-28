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
 function merge(sources,pool){
  const unique=new Map();
  for(const source of sources)for(const row of source.rows){
   let s=unique.get(row.code);
   if(!s){s={code:row.code,name:row.name,close:row.close,sector:row.sector,sources:[]};unique.set(row.code,s)}
   if(Math.abs(s.close-row.close)>.005)s.mismatch=true;
   if(!s.sources.some(x=>x.mode===source.mode))s.sources.push({...row,mode:source.mode});
  }
  // Observing all first boards does not add a technical selection to the model count.
  for(const r of pool||[]){
   if(r.board!==1)continue;
   let s=unique.get(r.code);
   if(!s){
    s={code:r.code,name:r.name,close:r.price,sector:r.sector,sources:[]};
    unique.set(r.code,s);
   }
   if(Math.abs(s.close-r.price)>.005)s.mismatch=true;
   s.firstLimit=true;
  }
  for(const s of unique.values()){
   if(s.sources.some(x=>x.mode==='board'||x.mode==='first'&&x.status==='sealed'))s.firstLimit=true;
  }
  return [...unique.values()].sort((a,b)=>b.sources.length-a.sources.length||a.code.localeCompare(b.code));
 }
 // Never substitute a last trade or yesterday's stored gap for today's open.
 function opening(q,close,clock){
  const today=clock.slice(0,10).replaceAll('-',''),time=clock.slice(11,19);
  const invalid=(state,reason)=>({state,reason});
  if(!q||typeof q.stamp!=='string'||!/^\d{14}$/.test(q.stamp)||!q.stamp.startsWith(today))return invalid('wait','尚无下一交易日的开盘报价');
  const at=q.stamp.slice(8),stamp=at.slice(0,2)+':'+at.slice(2,4)+':'+at.slice(4);
  if(!/^\d{2}[0-5]\d[0-5]\d$/.test(at)||at<'092500'||stamp>time||!Number.isFinite(q.vol)||q.vol<=0||![q.open,q.prev,q.cap].every(v=>Number.isFinite(v)&&v>0)||q.cap<=q.prev||q.open>q.cap)return invalid('unknown','开盘价、成交量或涨停价尚未确认');
  if(Math.abs(q.prev-close)>.005)return invalid('unknown','昨收与计划基准不一致，检查除权或停牌');
  const age=Date.parse(clock.replace(' ','T')+'+08:00')-Date.parse(clock.slice(0,10)+'T'+stamp+'+08:00');
  const review=time>='09:30:00';
  if(!review&&(!Number.isFinite(age)||age<0||age>180000||!/^092[5-9][0-5]\d$/.test(at)))return invalid('unknown','竞价报价已过期');
  const gap=+((q.open/q.prev-1)*100).toFixed(6);
  return {open:q.open,gap,stamp,review};
 }
 function peerGroups(pool,members,quotes,clock){
  const groups=new Map(),seen=new Set();
  for(const r of pool){
   if(seen.has(r.code))continue;
   seen.add(r.code);
   const q=quotes[r.code];
   if(/ST|退/i.test(String(q?.name||r.name).normalize('NFKC').replace(/\s/g,'')))continue;
   const entry=opening(q,r.price,clock);
   for(const label of new Set(members.get(r.code))){
    if(!groups.has(label))groups.set(label,{hits:[],missing:new Set()});
    const g=groups.get(label);
    if(entry.state)g.missing.add(r.code);
    else if(entry.gap>=2)g.hits.push({code:r.code,name:r.name,board:r.board,gap:entry.gap,stamp:entry.stamp});
   }
  }
  for(const g of groups.values())g.hits.sort((a,b)=>b.gap-a.gap||a.code.localeCompare(b.code));
  return groups;
 }
 function confirmPeers(code,members,groups){
  const labels=members?.get(code);
  if(!labels?.length)return {state:'unknown',reason:'精准概念待核实'};
  const matches=[...new Set(labels)].map(label=>{
   const group=groups.get(label);
   const hits=(group?.hits||[]).filter(s=>s.code!==code);
   const missing=group?group.missing.size-Number(group.missing.has(code)):0;
   return {label,hits,missing};
  }).sort((a,b)=>b.hits.length-a.hits.length||b.missing-a.missing||a.label.localeCompare(b.label,'zh'));
  const passed=matches.filter(g=>g.hits.length>=2);
  if(passed.length)return {state:'pass',matches:passed};
  const pending=matches.find(g=>g.missing&&g.hits.length+g.missing>=2);
  if(pending)return {state:'unknown',matches:[pending],reason:'同题材开盘报价待核实'};
  return {state:'fail',matches:matches.slice(0,1),reason:'同一题材中高开 ≥2% 的其他涨停股不足 2 只'};
 }
 const inModel=s=>s.sources.length>0;
 const inLow=s=>s.sources.some(x=>x.mode!=='board');
 function gate(s,q,risk,base,clock,board,low,available=true,peers=null){
  const today=clock.slice(0,10).replaceAll('-',''),time=clock.slice(11,19),weekday=![0,6].includes(new Date(clock.slice(0,10)).getUTCDay());
  const ranges=s.sources.map(x=>x.mode==='board'?board:low);
  if(s.firstLimit&&!s.sources.some(x=>x.mode==='board'))ranges.push(board);
  const min=Math.max(...ranges.map(x=>x.low)),max=Math.min(...ranges.map(x=>x.high));
  const trigger=Math.max(0,...s.sources.map(x=>x.trigger||0));
  const floor=Math.max(0,...s.sources.map(x=>x.floor||0));
  const result={min,max,trigger,floor,base,open:null,gap:null,stamp:'',review:false};
  const answer=(state,reason)=>({...result,state,reason});
  if(s.mismatch||!validDate(base)||base>today)return answer('unknown','来源日期或收盘价不一致');
  if(risk?.status==='block'||/ST|退/i.test(String(q?.name||s.name).normalize('NFKC').replace(/\s/g,'')))return answer('stop','风险剔除 · '+(risk?.reasons?.[0]||'风险警示'));
  if(s.sources.some(x=>['base','pull'].includes(x.mode)&&!(x.trigger>0&&x.floor>0)))return answer('unknown','缺少突破价或支撑价');
  if(!available||risk?.status!=='pass')return answer('unknown','公告、财报或行情待核实');
  if(min>max)return answer('stop','两套高开区间没有交集');
  if(base===today||!weekday||time<'09:25:00')return answer('wait','等下一交易日 09:25 的有效开盘价');
  const entry=opening(q,s.close,clock);
  if(entry.state)return answer(entry.state,entry.reason);
  const {gap,review}=entry;
  Object.assign(result,entry);
  if(q.open>=q.cap-.001)return answer('stop','涨停价开盘，无法确认能否成交');
  if(floor&&q.open<floor)return answer('stop','开盘跌破计划支撑');
  if(gap>max)return answer('stop','高开超过上限，放弃追价');
  if(gap<min)return answer('stop','开盘涨幅低于计划下限');
  if(s.firstLimit&&peers?.state!=='pass'){
   if(peers?.state==='fail')return answer('stop',peers.reason);
   return answer('unknown',peers?.reason||'同题材竞价待核实');
  }
  if(trigger&&q.open<=trigger)return answer('watch','开盘未越过突破参考价');
  // The full first-board scan is an independent watchlist, even on a qualifying open.
  if(!inModel(s))return {...answer('watch',review?'开盘达标，仅供复盘。未入选收盘模型':'首板竞价达标，未入选收盘模型，仅供观察'),auctionOnly:true};
  if(review)return {...answer('watch','开盘符合条件，竞价已结束，仅供复盘'),reviewOk:true};
  return answer('go','开盘与风险核查均达标，核对挂单与成交条件');
 }
 const selected=base=>modes.map(mode=>records.find(s=>s.base===base&&s.mode===mode)).filter(Boolean);
 const rangesText=g=>g.min>g.max?'无交集':signed(g.min)+'% ～ '+signed(g.max)+'%';
 function snapshot(){
  const clock=now(),today=day(),age=Date.now()-model.time;
  const available=!failure&&navigator.onLine&&!model.stale&&(!model.target||model.target===today)&&
   age>=0&&age<180000&&model.base===baseFor(model.days,clock);
  const waiting=model.base===today||clock.slice(11,16)<'09:25'||[0,6].includes(new Date(iso(today)).getUTCDay());
  const ready=available&&model.target===today&&model.members&&model.pool;
  const groups=ready?peerGroups(model.pool,model.members,model.quotes,clock):null;
  function check(s){
   if(!s.firstLimit)return null;
   if(!model.pool?.some(r=>r.code===s.code&&r.board===1))return {state:'unknown',reason:'上个交易日涨停池待核实'};
   if(waiting)return {state:'wait',reason:'等待次日 09:25 开盘报价'};
   if(!groups)return {state:'unknown',reason:!available||model.target!==today?'竞价行情待核实':'精准概念待核实'};
   return confirmPeers(s.code,model.members,groups);
  }
  return {clock,available,check,board:boardRules(),low:gapRules()};
 }
 function readState(s,view=snapshot()){
  const r=riskCheck.readRisk(s,{base:model.base}),peers=view.check(s);
  const decision=gate(s,model.quotes[s.code],r,model.base,view.clock,view.board,view.low,view.available,peers);
  return {...s,risk:r,decision,peers};
 }
 function inline(s,base){
  const risk=s.risk||{status:'unknown'};
  const current=model?.base===base&&!failure&&model.rows.find(x=>x.code===s.code&&x.sources.some(a=>a.mode!=='board'));
  if(current){
   const g=readState(current).decision;
   return labels[g.state]+' · '+(g.gap!=null?pct(g.gap):rangesText(g));
  }
  if(risk.status!=='pass')return '公告或财报待核，暂停入选';
  const g=gapRules();
  return '次日竞价 '+rangesText({min:g.low,max:g.high})+(s.setup?' · 需越过 '+fixed(s.setup.trigger):s.status==='broken'?' · 需收复涨停价':'');
 }
 const panel=$('plan'),status=$('planStatus'),tabs=$('planTabs'),list=$('planList');
 const isRecent=()=>model&&model.base&&model.base<=day();
 const sourceText=s=>name[s.mode]+(s.mode==='first'?' · '+({early:'未触板',sealed:'封板',broken:'炸板'}[s.status]||''):s.mode==='board'?' · '+s.score+' 分':'');
 const qualified=s=>s.firstLimit&&(s.decision.state==='go'||s.decision.reviewOk||s.decision.auctionOnly);
 const peerView=()=>['pool','match','qualified'].includes(which);
 const stateText=g=>g.auctionOnly?(g.review?'复盘观察':'竞价达标 · 观察'):g.reviewOk?'复盘符合':labels[g.state];
 const sourceTag=s=>!inModel(s)?'首板仅观察':s.firstLimit?'上日首板':'';
 const passed=s=>s.peers?.state==='pass';
 const bySource=s=>which==='model'&&inModel(s)||which==='low'&&inLow(s)||
  which==='pool'&&s.firstLimit||which==='match'&&passed(s)||
  which==='qualified'&&qualified(s)||which==='multi'&&s.sources.length>1||s.sources.some(x=>which===x.mode);
 function paintPeers(all){
  const firsts=all.filter(s=>s.firstLimit),pool=model.pool;
  const waiting=firsts.some(s=>s.peers.state==='wait'),review=model.target===day()&&now().slice(11,16)>='09:30';
  const unknown=firsts.filter(s=>s.peers.state==='unknown').length;
  const title=review?'复盘符合':'首板通过';
  const counts={pool:pool?.filter(s=>s.board===1).length,match:firsts.filter(passed).length,qualified:firsts.filter(qualified).length};
  const extra=firsts.filter(s=>!inModel(s)).length;
  $('peerPool').textContent=pool?'涨停池 '+pool.length+' 只':'涨停池待核';
  $('planSource').querySelector('[value="qualified"]').textContent=title;
  for(const btn of $('peerPanel').querySelectorAll('[data-peer-view]')){
   const k=btn.dataset.peerView;
   btn.setAttribute('aria-pressed',String(which===k));
   if(k==='qualified')btn.querySelector('span').textContent=title;
   btn.querySelector('strong').textContent=!pool||k!=='pool'&&(waiting||unknown&&unknown===firsts.length)?'—':counts[k];
  }
  const timing=waiting?'次日 09:25 开始复核。':review?'09:30 后仅供复盘。':'仅模型入选股可显示「符合计划」。';
  $('peerNote').textContent=!pool?'涨停池待核，暂停首板筛选。':
   '首板中 '+(firsts.length-extra)+' 只入选模型，另有 '+extra+' 只仅观察。'+timing+(unknown?' '+unknown+' 只题材待核。':'');
 }
 function evidence(p,detail=false){
  if(!p||!detail&&p.state==='wait')return '';
  const groups=p.matches||[];
  const label=peerStatus[p.state];
  const items=(detail?groups:groups.slice(0,1)).map(g=>{
   const list=detail?g.hits:g.hits.slice(0,2);
   const hits=list.map(r=>`<span>${esc(r.name)}${detail?' '+r.code+' · '+(r.board===1?'首板':r.board+' 连板'):''} <b>${pct(r.gap)}</b>${detail?' · '+r.stamp:''}</span>`).join('');
   return `<span class="peer-line"><strong data-topic="${esc(g.label)}">${esc(g.label)}</strong> · 另有 ${g.hits.length} 只高开 ≥2%${g.missing?' · '+g.missing+' 只待核':''}</span>${hits?' <span class="peer-hits">'+hits+'</span>':''}`;
  }).join('');
  return `<span class="peer-evidence peer-${p.state}"><span class="peer-label">${label}${groups.length>1&&!detail?' · 共 '+groups.length+' 个概念':''}</span>${items}${!items||p.state==='unknown'?esc(p.reason):''}</span>`;
 }
 const chosen=new Set();
 let selecting=false,selectableRows=[],selectionDate='',excluded=0;
 const selectable=s=>s.risk.status==='pass'&&['wait','go','watch'].includes(s.decision.state);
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
 const signature=()=>JSON.stringify([selectionDate,selecting,which,filter,exportRows().map(s=>s.code+' '+s.name).sort()]);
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
  $('planExportLabel').textContent=(selecting?'导出已选':'一键导出')+' CSV · '+n+' 只';
  const extra=rows.filter(s=>!inModel(s)).length;
  const scope=(selecting?'手动勾选':$('planSource').selectedOptions[0].textContent)+(extra?' · 含 '+extra+' 只仅观察股':'');
  star.disabled=manualButton.disabled=importing||!n;
  star.setAttribute('aria-busy',String(importing));
  $('planTHSLabel').textContent=importing?(phone?'正在打开':'正在导入'):phone?'一键导入同花顺':direct?'同花顺自选':'复制自选';
  $('planTHSCount').textContent=n+' 只';
  star.title=(phone?'打开同花顺问财，核对后添加':direct?'导入同花顺「明日计划」':'复制到同花顺')+' · '+scope+' ' +n+' 只';
  $('watchlistScope').textContent=scope+(excluded?' · 已跳过 '+excluded+' 只不参与或待核实的股票':'')+(phone?' · 复制代码并打开同花顺，核对后点「加自选」':direct?' → 同花顺「明日计划」 · 已有股票自动跳过':' · 复制代码后，请在同花顺「明日计划」确认添加');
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
 const peerStatus={pass:'同题材达标',unknown:'题材待核',fail:'题材不足',wait:'待竞价'};
 function planCsv(rows,at){
  const header=['股票代码','股票名称','交易所代码','基准收盘日','竞价日','来源','竞价状态','判断依据','行业','所属概念','活跃主线','同主线最高板',
   '昨收（元）','计划高开下限（%）','计划高开上限（%）','开盘价（元）','开盘涨幅（%）','报价时间','突破参考价','支撑价',
   '同题材验证','同题材高开股及涨幅','风险核查','风险或待核原因','财务提示','筛选范围','导出时间（北京时间）'];
  const scopeLabel=[$('planSource').selectedOptions[0].textContent,labels[filter],selecting?'手动勾选':'当前列表'].join(' / ');
  const lines=rows.map(s=>{
   const g=s.decision,r=s.risk,p=s.peers;
   const info=typeof stockThemes!=='undefined'?stockThemes.planContext?.(s.code):null;
   const sources=[sourceTag(s),...s.sources.map(sourceText)].filter(Boolean).join('、');
   const peers=(p?.matches||[]).map(group=>{
    const hits=group.hits.map(h=>h.name+' '+h.code+'（'+h.board+'板 '+pct(h.gap)+'）');
    return group.label+' · '+(hits.join('、')||'0 只')+(group.missing?' · '+group.missing+' 只待核':'');
   }).join(' | ');
   const risk={pass:'未命中剔除条件',block:'风险剔除',unknown:'待核实'}[r.status]||'待核实';
   return [s.code,s.name,s.code+(/^6/.test(s.code)?'.SH':'.SZ'),iso(model.base),model.target?iso(model.target):'下一交易日',sources,
    stateText(g),g.reason,s.sector,info?.concepts||'待核实',info?.theme,info?.leaders,
    s.close,g.min,g.max,g.open,g.gap,g.stamp,g.trigger||'',g.floor||'',p?peerStatus[p.state]:'不适用',peers,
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
  const source=$('planSource').selectedOptions[0].textContent+' · '+labels[filter]+(selecting?' · 手动勾选':'');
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
    <span class="trade-tags">${s.firstLimit?'<span>'+sourceTag(s)+'</span>':''}${s.sources.map(x=>`<span>${esc(sourceText(x))}</span>`).join('')}${riskCheck.note(s.risk)}</span>
    ${typeof stockThemes!=='undefined'?stockThemes.preview(s.code)+(!['stop','unknown'].includes(g.state)?stockThemes.badge(s.code):''):''}
    ${evidence(s.peers)}
    <span class="trade-values"><span>基准收盘<b>${fixed(s.close)}</b></span><span>计划高开<b>${rangesText(g)}</b></span><span>实际开盘<b>${price}</b></span></span>
    ${g.trigger?`<span>突破参考 ${fixed(g.trigger)}${g.floor?' · 支撑 '+fixed(g.floor):''}</span>`:''}
    <span class="trade-why">${esc(g.reason)} ›</span></button>`;
 }
 function render(){
  if(!isRecent()||replay())return;
  const view=snapshot(),all=model.rows.map(s=>readState(s,view));
  if(typeof stockThemes!=='undefined'){stockThemes.setPlan(all.filter(inModel));stockThemes.ensure(all)}
  drawLow(all);
  if(!active()){
   const slot=$('planDetail');
   if(slot&&$('dialog').open){
    const item=all.find(x=>x.code===slot.dataset.code&&slot.dataset.base===model.base);
    slot.innerHTML=item?details(item):'计划日期已变化，请返回重新查看。';
   }
   return;
  }
  if(selectionDate&&selectionDate!==model.base){which='model';filter='all'}
  $('planSource').value=which;
  $('planHeading').textContent=peerView()?'首板观察':'计划复核';
  const counts={model:all.filter(inModel).length,board:all.filter(s=>s.sources.some(x=>x.mode==='board')).length,
   low:all.filter(inLow).length,multi:all.filter(s=>s.sources.length>1).length};
  for(const btn of $('planSummary').querySelectorAll('[data-plan-source]')){
   const k=btn.dataset.planSource;
   btn.setAttribute('aria-pressed',String(which===k));
   btn.querySelector('b').textContent=counts[k];
  }
  $('planBody').hidden=false;
  $('planDate').textContent=iso(model.base)+' 收盘 → '+(model.target?iso(model.target):'下一交易日');
  paintPeers(all);
  const rows=all.filter(bySource);
  tabs.innerHTML=Object.entries(labels).map(([k,v])=>`<button data-plan-tab="${k}" aria-pressed="${filter===k}">${v} <b>${rows.filter(s=>k==='all'||s.decision.state===k).length}</b></button>`).join('');
  const shown=rows.filter(s=>filter==='all'||s.decision.state===filter);
  const order={go:0,watch:1,wait:2,unknown:3,stop:4};
  const boost=typeof stockThemes!=='undefined'&&stockThemes.rank(shown,s=>!['stop','unknown'].includes(s.decision.state));
  shown.sort((a,b)=>order[a.decision.state]-order[b.decision.state]||(boost&&!['stop','unknown'].includes(a.decision.state)?stockThemes.byPriority(a,b):0));
  const pending=['match','qualified'].includes(which)&&!model.target;
  showExport(shown);
  const noModel=which==='model'&&!rows.length;
  const message=noModel?'当前没有模型入选股。可点「全部首板」查看观察名单。':
   pending?'等待下一交易日 09:25 的有效开盘报价。':'当前条件下暂无匹配标的。';
  const html=shown.length?shown.map(pickCard).join(''):empty(message);
  if(list.last!==html){list.innerHTML=html;list.last=html}
  const note=[...model.notes];
  if(!storageOk)note.push('浏览器无法保存，关闭页面后计划可能丢失。');
  if(!navigator.onLine||failure)note.unshift(failure||'网络已断开，暂停复核。');
  $('planNotes').textContent=note.join('　');
  if(!job&&!failure)status.textContent=`${model.checked.slice(11)} 核对 · ${model.target?'开盘价按今日报价复核':'等待下一交易日开盘'} · ${settings.rate?'交易时段前台更新':'手动刷新'}`;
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
   ${!inModel(s)?'<p><b>首板仅观察</b>　这只股票未入选一进二或低位发掘，竞价达标也只作观察。</p>':''}
   ${evidence(s.peers,true)}
   ${s.firstLimit?'<p><b>上日首板 · 全池筛选</b>　'+rangesText(g)+'<br>同一精准概念下，至少另有两只上日涨停股高开 ≥2%。'+(!s.sources.some(x=>x.mode==='board')?' 未列入一进二技术名单。':'')+'</p>':''}
   ${s.sources.map(x=>{
    const v=x.mode==='board'?boardRules():gapRules();
    return `<p><b>${esc(sourceText(x))}</b> · ${pct(v.low)} ～ ${pct(v.high)}<br>${esc(x.detail||x.shape||'复核次日开盘涨幅和涨停价')}${x.trigger?' · 需高于 '+fixed(x.trigger):''}</p>`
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
  const text=lows.length?lows.map(s=>`<button data-plan-stock="${s.code}" class="trade-${s.decision.state}"><span>${esc(s.name)}　${s.decision.gap!=null?pct(s.decision.gap):rangesText(s.decision)}</span><b>${labels[s.decision.state]} ›</b></button>`).join(''):'<p>本机暂未记录符合条件的低位标的。</p>';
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
   let pool=model?.pool;
   if(!pool||force||model.checked.slice(0,10)!==time.slice(0,10)){
    try{pool=await loadPool(base,signal)}
    catch{pool=null}
   }
   if(signal.aborted)return;
   if(!pool)notes.push('涨停池未核实，首板暂停通过。');
   const ask=today>base&&weekday&&t>='09:25'&&t<'15:01';
   const auction=ask&&t<'09:30'&&forceRiskDate!==today;
   if(auction&&model){model.stale=true;render()}
   const codes=(pool||[]).map(r=>r.code);
   // Warm precise concepts for all yesterday's limit-ups before the auction.
   const themeTask=pool&&today>base&&weekday&&t>='09:10'&&t<'15:01'&&typeof stockThemes!=='undefined'
    ?stockThemes.auctionMembers(codes,signal).catch(()=>null):null;
   const initial=merge(selected(base),pool);
   const riskTask=riskCheck.ensure(initial,force||auction);
   if(build&&upcoming)await assembleLow(base,signal,force,notes);
   if(signal.aborted)return;
   const members=await themeTask;
   if(signal.aborted)return;
   if(ask&&pool&&!members)notes.push('同题材资料未核全，首板暂停通过。');
   const rec=selected(base).find(x=>x.mode==='board');
   const refreshBoard=pool&&(force||!rec||rec.partial||rec.config!==config('board'));
   if(refreshBoard&&upcoming)await riskTask;
   if(signal.aborted)return;
   function saveBoard(){
    const rated=firstBoard.screen(pool,scope('boardScope'),boardRules(),{base});
    remember(base,'board',rated.filter(s=>s.picked),rated.some(s=>s.technical&&s.risk.status==='unknown'));
   }
   if(refreshBoard)saveBoard();
   const saved=selected(base);
   for(const mode of modes){
    const record=saved.find(r=>r.mode===mode);
    if(!record){if(!notes.includes(name[mode]+'未能更新。'))notes.push(name[mode]+'缺少收盘记录。')}
    else if(record.partial)notes.push(name[mode]+'有部分数据未核全。');
    else if(record.config!==config(mode))notes.push(name[mode]+'沿用原收盘名单。');
   }
   const rows=merge(saved,pool);
   if(!pool&&!rows.length&&!saved.length)throw Error();
   const quotes={};
   if(ask){
    if(active())status.textContent='核对全部涨停股的开盘价与最新公告…';
    const requested=[...new Set([...codes,...rows.map(s=>s.code)])],batches=[];
    for(let i=0;i<requested.length;i+=70)batches.push(requested.slice(i,i+70));
    const parts=await lowScan.mapLimited(batches,3,signal,group=>query('quotes?codes='+group.join(','),{signal}));
    if(parts.some(v=>!v))notes.push('部分开盘报价未取得，请刷新核对。');
    Object.assign(quotes,...parts);
   }
   if(signal.aborted)return;
   if(auction)forceRiskDate=today;
   const target=ask&&(days.includes(today)||Object.values(quotes).some(q=>typeof q?.stamp==='string'&&q.stamp.startsWith(today)&&q.stamp.slice(8)>='092500'))?today:'';
   const stale=Boolean(target&&days.some(d=>d>base&&d<target))||target!==''&&now().slice(11,16)>='15:01';
   if(stale)notes.push('收盘日期尚未同步，暂停复核。');
   if(day()!==today||baseFor(days,now())!==base)throw Error();
   model={base,days,rows,pool,members,quotes,target,notes,stale,checked:now(),time:Date.now(),built:build?Date.now():model.built};
   failure='';
   // Continue updating quotes while individual disclosures are checked.
   if(refreshBoard&&!upcoming)Promise.resolve(riskTask).then(()=>{
    if(signal.aborted||model?.base!==base||model.pool!==pool)return;
    saveBoard();
    model.rows=merge(selected(base),pool);
    if(!selected(base).find(s=>s.mode==='board')?.partial)model.notes=model.notes.filter(n=>n!=='一进二有部分数据未核全。');
    render();
   });
  }catch{
   if(signal.aborted)return;
   failure='未取得完整的交易日或开盘行情，暂停复核。请刷新重试。';
   if(active())status.textContent=failure;
  }finally{
   if(job===controller){job=null;render()}
  }
 }
 function rulesText(){
  const a=boardRules(),b=gapRules();
  $('planRules').textContent=`首板 ${pct(a.low)}～${pct(a.high)}　低位 ${pct(b.low)}～${pct(b.high)}`;
 }
 function help(){
  const p=gapRules();
  modal('次日竞价规则',`<form id="planForm"><h3>低位发掘 · 开盘涨幅区间</h3>
   <div class="details"><label>下限（%）<input name="min" type="number" value="${p.low}" step="0.1" min="-20" max="20" required></label>
    <label>上限（%）<input name="max" type="number" value="${p.high}" step="0.1" min="-20" max="20" required></label></div>
   <p><b>模型入选</b> 汇总一进二和低位发掘，按代码去重。只有入选股通过竞价和风控后才显示「符合计划」。其他首板即使竞价达标也仅供观察。全选、导出和同花顺使用当前筛选范围，跳过「不参与」和「待核实」。</p>
   <p><b>首板竞价</b> 覆盖上个交易日沪深涨停池的全部首板，含创业板、科创板，不受一进二技术评分和市场选择限制。剔除 ST、退市和 N/C 标识。</p>
   <p>按东方财富当前精准概念逐一统计，排除宽泛标签。同一概念下至少另外 2 只上日涨停股今日高开 ≥2%，含首板和连板。按代码去重，排除本股，不跨概念凑数。开盘涨幅按开盘价相对昨收计算。</p>
   <p>“题材达标”只核对其他股票。“首板通过”还要通过本股竞价与风控，09:30 后显示“复盘符合”。</p>
   <p>全部首板沿用一进二战法页的高开设置。多组入选取区间交集，含端点。缩量回调、横盘蓄势需高于各自突破价，炸板需收复原涨停价。低位默认 1%～5% 为经验设置，未经胜率验证。</p>
   <p>按北京时间 09:25 至 09:30 的当日开盘报价复核。须有成交量和有效涨停价，昨收要与计划相符。开盘涨停、超出区间、跌破支撑、重大风险均不参与。公告或报价缺失、过期时不判通过。09:30 后只核对开盘结果。</p>
   <p>同一竞价状态下，优先与最高板共用活跃主线的股票，再看其他主线。仅对照近期市场，暂停复核和不参与的股票不加权。概念和相关消息不能证明涨停原因。</p>
   <p>开盘价来自公开报价，无法保证每只股票在集合竞价撮合成交。条件符合也不保证可以买到或盈利，网页不会下单。</p>
   <p>页面前台在收盘后汇总并保存在此浏览器。次日开盘前后可复核名单。没有保存的低位记录无法在盘中补算。一进二可按最近已收盘的涨停池和当前风险重算。不同设备不自动同步。</p>
   <div id="planIssue" class="error" role="alert"></div><div class="action"><button type="button" data-close>取消</button><button class="accent">保存并复核</button></div></form>`);
  $('planForm').onsubmit=e=>{
   e.preventDefault();
   const f=e.currentTarget.elements,low=f.min.valueAsNumber,high=f.max.valueAsNumber;
   if(!(low<high)||!save('planGap',{low,high})){$('planIssue').textContent='请核对上下限或浏览器存储。';return}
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
  which=key;filter='all';$('planSource').value=key;render();
 }
 $('planSummary').onclick=e=>{
  const k=e.target.closest('[data-plan-source]')?.dataset.planSource;
  if(k)chooseSource(k);
 };
 $('planSource').onchange=e=>chooseSource(e.target.value);
 $('peerPanel').onclick=e=>{
  const k=e.target.closest('[data-peer-view]')?.dataset.peerView;
  if(k)chooseSource(which===k?'model':k);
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
  if(settings.rate&&Date.now()-lastRun>=1000*(after?240:settings.rate))update();
  if(model&&(t>='09:24'&&t<='09:31'||Date.now()-model.time>=180000))render();
 }
 setInterval(tick,1000);
 activate();
 function openCode(code){
  const s=model?.rows.find(x=>x.code===code);
  if(s)open(s);
 }
 return {collectLow,collectBoard,inline,gate,merge,baseFor,update,openCode,peerGroups,confirmPeers};
})();
