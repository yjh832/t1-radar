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
 let records=load(),storageOk=true,model=null,job=null,lastRun=0,filter='all',which='all',failure='',forceRiskDate='';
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
  return [...unique.values()].sort((a,b)=>b.sources.length-a.sources.length||a.code.localeCompare(b.code));
 }
 function gate(s,q,risk,base,clock,board,low,available=true){
  const today=clock.slice(0,10).replaceAll('-',''),time=clock.slice(11,19),weekday=![0,6].includes(new Date(clock.slice(0,10)).getUTCDay());
  const ranges=s.sources.map(x=>x.mode==='board'?board:low);
  const min=Math.max(...ranges.map(x=>x.low)),max=Math.min(...ranges.map(x=>x.high));
  const trigger=Math.max(0,...s.sources.map(x=>x.trigger||0));
  const floor=Math.max(0,...s.sources.map(x=>x.floor||0));
  const result={min,max,trigger,floor,base,open:null,gap:null,stamp:'',review:false};
  const answer=(state,reason)=>({...result,state,reason});
  if(s.mismatch||!validDate(base)||base>today)return answer('unknown','来源日期或收盘价不一致');
  if(risk?.status==='block'||/ST|退/i.test(String(q?.name||s.name).normalize('NFKC')))return answer('stop','风险剔除 · '+(risk?.reasons?.[0]||'风险警示'));
  if(s.sources.some(x=>['base','pull'].includes(x.mode)&&!(x.trigger>0&&x.floor>0)))return answer('unknown','缺少突破价或支撑价');
  if(!available||risk?.status!=='pass')return answer('unknown','公告、财报或行情待核实');
  if(min>max)return answer('stop','两套高开区间没有交集');
  if(base===today||!weekday||time<'09:25:00')return answer('wait','等下一交易日 09:25 的有效开盘价');
  if(!q||!/^\d{14}$/.test(q.stamp)||!q.stamp.startsWith(today))return answer('wait','尚无下一交易日的开盘报价');
  const at=q.stamp.slice(8),stamp=at.slice(0,2)+':'+at.slice(2,4)+':'+at.slice(4);
  if(at<'092500'||stamp>time||!Number.isFinite(q.vol)||q.vol<=0||![q.open,q.prev,q.cap].every(v=>Number.isFinite(v)&&v>0)||q.cap<=q.prev||q.open>q.cap)return answer('unknown','开盘价、成交量或涨停价尚未确认');
  if(Math.abs(q.prev-s.close)>.005)return answer('unknown','昨收与计划基准不一致，检查除权或停牌');
  const age=Date.parse(clock.replace(' ','T')+'+08:00')-Date.parse(clock.slice(0,10)+'T'+stamp+'+08:00');
  const review=time>='09:30:00';
  if(!review&&(!Number.isFinite(age)||age<0||age>180000||!/^092[5-9][0-5]\d$/.test(at)))return answer('unknown','竞价报价已过期');
  const gap=+((q.open/q.prev-1)*100).toFixed(6);
  Object.assign(result,{open:q.open,gap,stamp,review});
  if(q.open>=q.cap-.001)return answer('stop','涨停价开盘，无法确认能否成交');
  if(floor&&q.open<floor)return answer('stop','开盘跌破计划支撑');
  if(gap>max)return answer('stop','高开超过上限，放弃追价');
  if(gap<min)return answer('stop','开盘涨幅低于计划下限');
  if(trigger&&q.open<=trigger)return answer('watch','开盘未越过突破参考价');
  if(review)return answer('watch','开盘符合条件，竞价已结束，仅供复盘');
  return answer('go','开盘与风险核查均达标，核对挂单与成交条件');
 }
 const selected=base=>modes.map(mode=>records.find(s=>s.base===base&&s.mode===mode)).filter(Boolean);
 const rangesText=g=>g.min>g.max?'无交集':signed(g.min)+'% ～ '+signed(g.max)+'%';
 function readState(s){
  const r=riskCheck.readRisk(s,{base:model.base});
  const decision=gate(s,model.quotes[s.code],r,model.base,now(),boardRules(),gapRules(),!failure&&navigator.onLine&&!model.stale&&(!model.target||model.target===day())&&Date.now()-model.time<180000&&model.base===baseFor(model.days,now()));
  return {...s,risk:r,decision};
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
 function card(s){
  const g=s.decision;
  const price=g.open==null?'待确认':fixed(g.open)+'　'+pct(g.gap);
  return `<button type="button" data-plan-stock="${s.code}" class="trade-card trade-${g.state}">
    <span class="trade-title"><strong>${esc(s.name)}</strong><small>${s.code}</small>${s.sector?'<small class="trade-sector">'+esc(s.sector)+'</small>':''}<b>${labels[g.state]}</b></span>
    <span class="trade-tags">${s.sources.map(x=>`<span>${esc(sourceText(x))}</span>`).join('')}${riskCheck.note(s.risk)}</span>
    ${typeof stockThemes!=='undefined'?stockThemes.preview(s.code)+(!['stop','unknown'].includes(g.state)?stockThemes.badge(s.code):''):''}
    <span class="trade-values"><span>基准收盘<b>${fixed(s.close)}</b></span><span>计划高开<b>${rangesText(g)}</b></span><span>实际开盘<b>${price}</b></span></span>
    ${g.trigger?`<span>突破参考 ${fixed(g.trigger)}${g.floor?' · 支撑 '+fixed(g.floor):''}</span>`:''}
    <span class="trade-why">${esc(g.reason)} ›</span></button>`;
 }
 function render(){
  if(!isRecent()||replay())return;
  const all=model.rows.map(readState);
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
  const summary=$('planSummary'),counts={};
  for(const k of modes)counts[k]=all.filter(s=>s.sources.some(x=>x.mode===k)).length;
  const dual=all.filter(s=>s.sources.length>1).length,lowCount=all.filter(s=>s.sources.some(x=>x.mode!=='board')).length;
  summary.innerHTML=`<div>计划股票<b>${all.length}</b></div><div>一进二<b>${counts.board}</b></div><div>低位发掘<b>${lowCount}</b></div><div>多组重合<b>${dual}</b></div>`;
  $('planBody').hidden=false;
  $('planDate').textContent=iso(model.base)+' 收盘 → '+(model.target?iso(model.target):'下一交易日');
  const rows=all.filter(s=>which==='all'||which==='multi'&&s.sources.length>1||s.sources.some(x=>which===x.mode));
  tabs.innerHTML=Object.entries(labels).map(([k,v])=>`<button data-plan-tab="${k}" aria-pressed="${filter===k}">${v} <b>${rows.filter(s=>k==='all'||s.decision.state===k).length}</b></button>`).join('');
  const shown=rows.filter(s=>filter==='all'||s.decision.state===filter);
  const order={go:0,watch:1,wait:2,unknown:3,stop:4};
  const boost=typeof stockThemes!=='undefined'&&stockThemes.rank(shown,s=>!['stop','unknown'].includes(s.decision.state));
  shown.sort((a,b)=>order[a.decision.state]-order[b.decision.state]||(boost&&!['stop','unknown'].includes(a.decision.state)?stockThemes.byPriority(a,b):0));
  const html=shown.length?shown.map(card).join(''):empty('当前条件下暂无计划标的。');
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
  return `<div class="trade-title"><strong>${labels[g.state]}</strong><span>${iso(g.base)} 收盘 ${fixed(s.close)}</span></div>
   <p>${esc(g.reason)}。${g.open?'开盘 '+fixed(g.open)+'（'+pct(g.gap)+'），行情时间 '+g.stamp+'。':''}</p>
   ${s.sources.map(x=>{
    const v=x.mode==='board'?boardRules():gapRules();
    return `<p><b>${esc(sourceText(x))}</b> · ${pct(v.low)} ～ ${pct(v.high)}<br>${esc(x.detail||x.shape||'复核次日开盘涨幅和涨停价')}${x.trigger?' · 需高于 '+fixed(x.trigger):''}</p>`
   }).join('')}${riskCheck.markup(s.risk)}`;
 }
 function open(s,concept){
  modal(s.name+' '+s.code+' · 次日计划',`<div id="planDetail" data-code="${s.code}" data-base="${model.base}">${details(readState(s))}</div><section id="trend"></section><div class="action"><button data-close>返回计划</button></div>`,true);
  mountDaily($('trend'),s,false,null,{concept,board:s.sources.some(x=>x.mode==='board')?model.base:'',launch:s.sources.some(x=>x.mode!=='board')});
 }

 function drawLow(all){
  const box=$('launchPlan');
  if(!box||location.hash!=='#launch')return;
  const lows=all.filter(x=>x.sources.some(a=>a.mode!=='board'));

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
 async function assemble(base,signal,force,canScan,notes){
  const board=boardRules(),launch=lowRules();
  const missing=mode=>!selected(base).some(s=>s.mode===mode&&s.config===config(mode)&&!s.partial);
  if(missing('board')||force){
   try{
    const d=await query('boards?view=next',{signal});
    if(signal.aborted)return;
    if(d.base!==base||d.cachedDates?.length||!Array.isArray(d.rows))throw Error();
    const rows=firstBoard.screen(d.rows,scope('boardScope'),board,d);
    const shortlist=rows.filter(s=>s.technical);
    await riskCheck.ensure(shortlist);
    if(signal.aborted)return;
    const checked=firstBoard.screen(d.rows,scope('boardScope'),board,d);
    remember(base,'board',checked.filter(s=>s.picked),checked.some(s=>s.technical&&s.risk.status==='unknown'));
   }catch{notes.push('一进二名单未能更新。')}
  }
  if(!canScan)return;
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
   if(build)await assemble(base,signal,force,upcoming,notes);
   if(signal.aborted)return;
   const saved=selected(base);
   for(const mode of modes){
    const record=saved.find(r=>r.mode===mode);
    if(!record){if(!notes.includes(name[mode]+'未能更新。'))notes.push(name[mode]+'缺少收盘记录。')}
    else if(record.partial)notes.push(name[mode]+'有部分数据未核全。');
    else if(record.config!==config(mode))notes.push(name[mode]+'沿用原收盘名单。');
   }
   const rows=merge(saved);
   if(!rows.length&&!saved.length)throw Error();
   const ask=today>base&&weekday&&t>='09:25';
   const quotes={};
   if(ask){
    if(active())status.textContent='核对开盘价与最新公告…';
    for(let i=0;i<rows.length;i+=70){
     const codes=rows.slice(i,i+70).map(s=>s.code);
     Object.assign(quotes,await query('quotes?codes='+codes.join(','),{signal}));
    }
   }
   if(signal.aborted)return;
   const auction=ask&&t<'09:30'&&forceRiskDate!==today;
   if(auction&&model){model.stale=true;render()}
   await riskCheck.ensure(rows,force||auction);
   if(signal.aborted)return;
   if(auction)forceRiskDate=today;
   const target=ask&&(days.includes(today)||Object.values(quotes).some(q=>q.stamp?.startsWith(today)&&q.stamp.slice(8)>='092500'))?today:'';
   const stale=Boolean(target&&days.some(d=>d>base&&d<target))||target!==''&&now().slice(11,16)>='15:01';
   if(stale)notes.push('收盘日期尚未同步，暂停复核。');
   if(day()!==today||baseFor(days,now())!==base)throw Error();
   model={base,days,rows,quotes,target,notes,stale,checked:now(),time:Date.now(),built:build?Date.now():model.built};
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
  const a=boardRules(),b=gapRules();
  $('planRules').textContent=`一进二 ${pct(a.low)}～${pct(a.high)}　低位 ${pct(b.low)}～${pct(b.high)}`;
 }
 function help(){
  const p=gapRules();
  modal('次日竞价规则',`<form id="planForm"><h3>低位发掘 · 开盘涨幅区间</h3>
   <div class="details"><label>下限（%）<input name="min" type="number" value="${p.low}" step="0.1" min="-20" max="20" required></label>
    <label>上限（%）<input name="max" type="number" value="${p.high}" step="0.1" min="-20" max="20" required></label></div>
   <p>一进二沿用战法页的设置。多组入选取区间交集，含端点。缩量回调、横盘蓄势需高于各自突破价，炸板需收复原涨停价。低位默认 1%～5% 为经验设置，未经胜率验证。</p>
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
 $('planSource').onchange=e=>{which=e.target.value;filter='all';render()};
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
 return {collectLow,collectBoard,inline,gate,merge,baseFor,update,openCode};
})();
