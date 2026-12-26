'use strict';
(()=>{
 const box=$('portfolio'),body=$('insights'),hold=$('myPositions');
 const dashboard=$('eventDashboard'),anchor=document.createComment('holdings');
 hold.before(anchor);
 let data=null,review=null,request=null,timer=null,error=false;
 const key='disciplineLog';
 const label=d=>d?d.slice(4,6)+'-'+d.slice(6):'待确认';
 const outcome={promoted:'收盘二板',broken:'触板回落',miss:'未触板',unknown:'待核实'};
 const displayName=p=>byCode[p.code]?.name||p.name||p.code;
 const rules=()=>{const p=read('boardRules',null);return firstBoard.valid(p)?p:firstBoard.initial};
 function scope(){
  const v=read('boardScope','main');
  return firstBoard.scopes.includes(v)?v:'main';
 }
 function evaluate(d){
  return new Map(d?firstBoard.screen(d.rows,scope(),rules(),d).map(s=>[s.code,s]):[]);
 }
 function diagnosis(p,recent,prior){
  const s=recent.get(p.code),old=prior.get(p.code);
  const base=data?.rows.find(x=>x.code===p.code);
  const outside=scope()!=='all'&&((scope()==='main')!==/^(00|60)/.test(p.code))||!/^(00|30|60|68)/.test(p.code);
  const previous=old?`${label(review.base)} 首板 ${old.score??'—'} 分 · ${old.picked?'入选':'未入选'} · ${label(review.target)} 开盘 ${pct(old.gap)} · ${outcome[old.outcome]||'待核实'}`:'';
  const risk=riskCheck.readRisk(byCode[p.code]||p,data);
  if(risk.status!=='pass'){
   const flagged=risk.status==='block';
   return {state:flagged?'持仓风险':'待核实',why:flagged?'已从选股中剔除。':'资料不全，暂不计入入选。',
    tip:flagged?'先核对公告、停复牌时间和可交易数量。涨停或连板无法消除已披露的风险。':'请核实最新公告与财报后再评估。',
    previous:previous?'历史复盘 · '+previous:'',risk};
  }
  let state='待核实',why='等待有效首板数据。',tip='数据缺失时先保留原持仓计划。';
  if(data){
   if(outside){state='范围外';why='不属于当前一进二筛选范围。';tip='按原交易计划单独管理，切换范围后可以重新核对。'}
   else if(s&&s.score===null){why='缺少首板必要字段。'}
   else if(s&&!s.picked){
    state='未过初筛';why=`首板 ${s.score} 分，${s.reasons.join('、')}。`;
    tip='记下未满足的条件，避免因为已经持有而临时放宽门槛。';
   }else if(s){
    why=`首板 ${s.score} 分，开板 ${s.breaks} 次，封成比 ${fixed(s.seal,1)}%。`;
    if(s.gapOk===null){state='初筛入选';tip=`下一个交易日 09:25 后，核对开盘涨幅是否在 ${rules().low}% 至 ${rules().high}% 内。已有持仓与次日新开仓分开记录。`}
    else if(!s.gapOk){state='开盘未达标';tip=`开盘 ${pct(s.gap)}，超出设定区间。复核是否偏离计划，勿将盘中冲高记作开盘达标。`}
    else{state='开盘达标';tip=`开盘 ${pct(s.gap)}。${s.outcome==='opened'?'触板后已打开，记录回落风险。':s.outcome==='sealed'?'盘中封板，仍待收盘确认。':'等待收盘核对能否封住二板。'}`}
   }else if(base?.board>=2){
    state='已连板';why=`该股已收盘 ${base.board} 连板，已离开首板阶段。`;
    tip=old?.confirmed?'上轮初筛和开盘均达标，复核实际成交与原定退出条件。':'将连板后的持仓管理与一进二新开仓分开复盘。';
   }else{
    state='非首板';why='未在对应交易日的首板池中。';
    tip=old?.outcome==='broken'?'上轮触板后回落，复核当时写下的失效条件。':'单列原持有逻辑与退出条件，避免把该仓位计作最新一进二机会。';
   }
  }
  return {state,why,tip,previous,risk};
 }
 function render(){
  if(box.hidden||replay())return;
  riskCheck.ensure(account.positions);
  const positions=account.positions,cur=evaluate(data),old=evaluate(review);
  const values=positions.map(p=>byCode[p.code]?.price>0?byCode[p.code].price*p.shares:null);
  const total=values.every(Number.isFinite)?sum(values)+account.cash:0;
  const valid=total>0&&quoteState==='ok'&&positions.every(p=>byCode[p.code]?.stamp?.startsWith(shownDate));
  const weight=i=>valid?100*values[i]/total:null;
  const picked=positions.filter(p=>cur.get(p.code)?.picked);
  const max=valid&&positions.length?values.indexOf(Math.max(...values)):-1;
  const stats=!positions.length?'等待录入持仓':data?`${label(data.base)} 首板 · ${data.checked} 检查${data.cachedDates?.length?' · 含缓存':''}`:'正在核对交易日…';
  const record=read(key,[]);
  const related=record.filter(r=>r.result!=='缺数据');
  const recent=related.slice(0,10),earlier=related.slice(10,20);
  const rate=rs=>rs.length?fixed(rs.filter(r=>r.result==='符合').length/rs.length*100,0)+'%':'—';
  const failed=recent.filter(r=>r.result==='未符合'),missed=failed.filter(r=>r.stage==='open').length;
  const track=!recent.length?'':`<p>最近 ${recent.length} 笔可核对交易的条件符合率 ${rate(recent)}${earlier.length?'，此前 '+earlier.length+' 笔为 '+rate(earlier):''}。按记录时的参数和录入顺序统计，不代表收益。</p>
   <div class="rule">${!failed.length?'继续记录实际买入依据和退出条件，关注是否按计划执行。':missed>failed.length/2?'较多偏差发生在次日开盘。先核实实际开盘涨幅，再判断机会是否属于计划内。':'先核对昨日是否首板并通过初筛，未入选的交易另记持有理由，避免和一进二混记。'}</div>`;
  const checks=positions.map((p,i)=>({p,i,d:diagnosis(p,cur,old)}));
  const priority={block:0,unknown:1,pass:2};
  checks.sort((a,b)=>priority[a.d.risk.status]-priority[b.d.risk.status]);
  const flagged=checks.filter(x=>x.d.risk.status==='block');
  const unknown=checks.filter(x=>x.d.risk.status==='unknown');
  const cards=checks.map(({p,i,d})=>{
   return `<article class="coach-card" data-assessment="${d.risk.status}">
    <div class="line"><button class="text" data-stock="${p.code}">${esc(displayName(p))} <small>${p.code}</small></button>
     <span class="${['初筛入选','开盘达标'].includes(d.state)?'category':'pill reject'}">${d.state}</span></div>
    <div class="coach-bar"><i style="width:${Math.min(100,weight(i)||0)}%"></i></div>
    <small>占总资产 ${valid?fixed(weight(i),1)+'%':'—'}　${esc(d.why)}</small>
    ${d.risk.status!=='pass'||d.risk.warnings?.length?riskCheck.markup(d.risk):'<small>未命中重大风险剔除条件 · 点股票看详情</small>'}
    ${d.risk.status==='block'&&valid?`<p>按该持仓市值估算，每变动 1% 约影响 ${money(values[i]*0.01)} 元，未计费用。</p>`:''}
    <p>${esc(d.tip)}</p>${d.previous?`<div class="coach-prev">${esc(d.previous)}</div>`:''}
    <button class="text coach-log" data-journal="${p.code}">记录一笔交易 →</button>
   </article>`;
  }).join('');
  body.innerHTML=`<div class="coach-title"><h2>一进二持仓体检</h2><small>${error?'数据更新失败，请刷新重试':stats}</small></div>
   ${positions.length?`<div class="risk-count"><b>基本面与公告</b><span class="risk-badge rb-block">持仓风险 ${flagged.length}</span><span class="risk-badge rb-unknown">待核实 ${unknown.length}</span>${flagged.map(({p})=>`<button class="text rb-block" data-stock="${p.code}">${esc(displayName(p))} ↗</button>`).join('')}</div>`:''}
   <div class="coach-summary">
    <div><small>持仓数量</small><b>${positions.length} 只</b></div>
    <div><small>最新初筛入选</small><b>${data?picked.length+' 只':'—'}</b></div>
    <div><small>估算总仓位</small><b>${valid?fixed(100*sum(values)/total,2)+'%':'—'}</b></div>
   </div>
   ${max>=0?`<div class="rule">最大持仓为 ${esc(displayName(positions[max]))}，约占总资产 ${fixed(weight(max),1)}%。若该股单独下跌 5%，在其他价格不变时，总资产约减少 ${fixed(weight(max)*.05,2)}%。请先核对可用资金和你能承受的单笔损失。</div>`:''}
   <p class="coach-info">仓位按持仓最新市值和可用资金估算。当前按一进二页的条件核对。首板分 ≥ ${rules().minScore}，次日开盘 ${rules().low}% 至 ${rules().high}%。截图没有买入时间，当前匹配结果只用来安排观察，不能据此认定过去的买入是否合规。</p>
   <div class="coach-grid">${cards||empty('请先从相册上传持仓截图，或手动录入股票、股数与成本。')}</div>
   <div class="coach-title"><h2>交易复盘</h2><small>按记录时的规则核对，旧记录保留原结果</small></div>
   <div class="panel coach-history">${track}${record.length?`<p>可核对 ${related.length} 笔 · 同时满足初筛和开盘条件 ${related.filter(x=>x.result==='符合').length} 笔 · 缺数据 ${record.length-related.length} 笔</p>`:'<p>在持仓卡片里记录实际买入日期和计划。只核对能找到对应交易日数据的记录。</p>'}
    ${record.slice(0,15).map((r,i)=>`<div class="noteLine"><div class="line"><b>${esc(r.name)} · ${esc(r.date)}</b><span>${esc(r.result)}</span></div>${esc(r.why)}<p>${esc(r.note)}</p><button class="text" data-remove-log="${i}">移除此笔</button></div>`).join('')}
   </div>`;
 }
 function journal(code){
  const p=held(code);if(!p)return;
  modal('记录买入 · '+displayName(p),`<form id="journalForm"><label>实际买入交易日<input name="date" type="date" required max="${now().slice(0,10)}"></label>
   <p class="hint">仅核对最新盘中或最近已收盘的一组交易日。更早的记录可用于备注，标为缺数据。不会推断成交时点。</p>
   <label>买入依据、仓位计划和失效条件<textarea name="note" maxlength="300" required rows="4"></textarea></label>
   <div class="action"><button type="button" data-close>取消</button><button class="accent">保存复盘</button></div></form>`);
  $('journalForm').onsubmit=e=>{
   e.preventDefault();const f=new FormData(e.target),date=f.get('date');
   const dayKey=date.replaceAll('-',''),d=[review,data].find(x=>x?.target===dayKey);
   const cutoff=d?{...d,review:true}:null;
   const s=evaluate(cutoff).get(code);
   let result='缺数据',why='缺少该日首板或开盘依据，未计入统计。';
   if(s?.risk.status==='block'){
    result='未符合';why='开盘前已有风险信号，'+s.risk.reasons.join('、')+'。';
   }else if(s?.risk.status==='unknown'||d?.stale){
    why='买入日的公告、财报或行情未能核实，未计入统计。';
   }else if(s&&s.score!==null&&s.gapOk!==null){
    result=s.confirmed?'符合':'未符合';
    why=`前一交易日 ${s.score} 分，${s.picked?'初筛通过':s.reasons.join('、')}，开盘 ${pct(s.gap)}${s.gapOk?'达标':'未达标'}。区间 ${rules().low}% 至 ${rules().high}%。`;
   }else if(d&&!s&&d.rows.length&&/^(00|60|30|68)/.test(code)){
    result='未符合';why='前一日未进入所选范围的首板池。';
   }
   const item={date,code,name:displayName(p),stage:s?.picked?'open':'first',note:f.get('note'),result,why};
   if(save(key,[item,...read(key,[])])){closeDialog();render()}else toast('未保存，请检查浏览器存储');
  };
 }
 body.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.journal)journal(b.dataset.journal);
  if(b.dataset.removeLog!==undefined){
   const rows=read(key,[]);rows.splice(+b.dataset.removeLog,1);
   if(save(key,rows))render();
  }
 };
 async function update(){
  if(box.hidden||request||document.hidden||replay())return;
  if(!account.positions.length){render();return}
  const controller=new AbortController();request=controller;
  const get=view=>query('boards?view='+view,{signal:controller.signal});
  try{
   const d=await get('next');
   if(controller.signal.aborted)return;
   error=false;data={...d,stale:Boolean(d.cachedDates?.length)};
   if(review?.target!==d.base)review=null;
   render();
   if(!review&&account.positions.length){
    const past=await get('review');
    if(!controller.signal.aborted&&past.target===d.base)review={...past,stale:Boolean(past.cachedDates?.length)};
   }
  }catch{
   if(!controller.signal.aborted){error=true;data=null;review=null}
  }finally{if(request===controller){request=null;render()}}
 }
 function activate(){
  const active=location.hash==='#holdings';
  box.hidden=!active;dashboard.hidden=active||['#board','#launch','#plan'].includes(location.hash);
  $('holdLink').setAttribute('aria-current',active?'page':'false');
  $('radarLink').setAttribute('aria-current',!active&&!['#board','#launch','#plan'].includes(location.hash)?'page':'false');
  clearInterval(timer);request?.abort();request=null;
  if(active){
   $('holdHome').append(hold);
   if(replay()){body.innerHTML=empty('切换联网行情后，可按最新交易日核对持仓。');return}
   render();update();
   if(settings.rate)timer=setInterval(()=>{if(period()!=='休市'||error||now().slice(11,16)==='15:02')update()},settings.rate*1000);
  }else anchor.after(hold);
 }
 window.addEventListener('hashchange',activate);
 window.addEventListener('online',update);
 window.addEventListener('pageshow',e=>{if(e.persisted)update()});
 document.addEventListener('visibilitychange',update);
 document.addEventListener('radar-render',()=>{if(!replay())render()});
 document.addEventListener('risk-updated',render);
 document.addEventListener('radar-settings',activate);
 $('refresh').addEventListener('click',update);
 activate();
})();
