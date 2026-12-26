'use strict';
/* Score the first board on market data, then apply independent risk checks. */
const firstBoard = (()=>{
 const initial = {minScore:70,maxBreaks:2,minAmount:1,minSeal:3,low:3,high:6,skipLocked:true};
 const fields = [
  ['minScore','首板最低分',0,100,1],['maxBreaks','最多开板次数',0,999,1],
  ['minAmount','最低成交额（亿元）',0,10000,0.1],['minSeal','最低封成比（%）',0,10000,0.1],
  ['low','次日开盘下限（%）',-20,20,0.1],['high','次日开盘上限（%）',-20,20,0.1]
 ];
 function valid(p){
  return p && fields.every(([k,,min,max,step])=>Number.isFinite(p[k])&&p[k]>=min&&p[k]<=max
   && (step!==1||Number.isInteger(p[k]))) && p.low<p.high && typeof p.skipLocked==='boolean';
 }
 const scopes=['main','growth','all'];
 function screen(pool,scope,p,context=null){
  const universe=pool.filter(s=>scope==='all'||(scope==='main')===/^(00|60)/.test(s.code));
  const sectors=new Map();
  for(const s of universe)if(s.sector)sectors.set(s.sector,(sectors.get(s.sector)||0)+1);
  const rows=universe.filter(s=>s.board===1).map(s=>{
   const peers=sectors.get(s.sector)||0, turn=s.turn, b=s.breaks;
   const first=s.first||'999999', last=s.last||'999999';
   const seal=s.amount>0&&Number.isFinite(s.fund)?s.fund*100/s.amount:null;
   const locked=s.first==='092500'&&s.last==='092500'&&b===0;
   const missing=!s.first||!s.last||s.last<s.first||![turn,b,seal].every(Number.isFinite)||!s.sector;
   const parts=[
    ['首封',first<='094500'?25:first<='103000'?18:first<='113000'?10:first<='140000'?5:0,25],
    ['开板',b===0?20:b===1?14:b===2?8:0,20],
    ['末封',last<='100000'?15:last<='113000'?10:last<='140000'?5:0,15],
    ['封成比',seal>=15?20:seal>=8?15:seal>=3?8:0,20],
    ['换手',turn>=3&&turn<=18?10:turn>=1&&turn<=25?5:0,10],
    ['同行涨停',peers>=3?10:peers===2?6:0,10]
   ];
   const score=missing?null:parts.reduce((n,[,value])=>n+value,0);
   const reasons=[];
   if(missing)reasons.push('首板数据缺失或异常');
   if(locked&&p.skipLocked)reasons.push('09:25 封板后未开板');
   if(score!==null&&score<p.minScore)reasons.push('首板分低于 '+p.minScore);
   if(b>p.maxBreaks)reasons.push('开板超过 '+p.maxBreaks+' 次');
   if(s.amount!=null&&s.amount<p.minAmount*1e8)reasons.push('成交不足 '+p.minAmount+' 亿');
   if(seal!==null&&seal<p.minSeal)reasons.push('封成比低于 '+p.minSeal+'%');
   const technical=reasons.length===0;
   const {risk,current}=riskCheck.assess(s,context);
   if(risk.status!=='pass'&&(technical||risk.status==='block'))reasons.push(riskCheck.tag(risk)+' · '+riskCheck.brief(risk));
   const picked=technical&&risk.status==='pass';
   const gapOk=Number.isFinite(s.gap)?s.gap>=p.low&&s.gap<=p.high:null;
   return {...s,peers,seal,locked,score,parts,reasons,technical,risk,current,picked,gapOk,confirmed:picked&&gapOk===true};
  });
  return rows.sort((a,b)=>Number(b.picked)-Number(a.picked)||(b.score??-1)-(a.score??-1)
   ||String(a.first).localeCompare(String(b.first))||a.code.localeCompare(b.code));
 }
 return {initial,fields,valid,scopes,screen};
})();

(()=>{
 const {initial,fields,valid,scopes,screen}=firstBoard;
 const pref=read('boardRules',null);
 let rules=valid(pref)?pref:initial,scope=read('boardScope','main');
 if(!scopes.includes(scope))scope='main';
 let mode='next',selection='picked',data=null,groups={},job=null,timer=null;
 const panel=$('board'),search=$('boardSearch'),status=$('boardStatus');
 const dateLabel=s=>s?`${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`:'';
 const hhmm=t=>t?`${t.slice(0,2)}:${t.slice(2,4)}:${t.slice(4,6)}`:'—';
 const pc=n=>Number.isFinite(n)?fixed(n)+'%':'—';
 const amount=n=>Number.isFinite(n)?n>=1e8?fixed(n/1e8)+' 亿':fixed(n/1e4,0)+' 万':'—';
 const labels={wait:'待开盘',unknown:'待核实',trading:'未触板',opened:'盘中开板',sealed:'盘中封板',
               promoted:'收盘二板',broken:'触板回落',miss:'未触板'};
 const stateClass=s=>['promoted','sealed'].includes(s.outcome)?'board-win':
  ['broken','opened'].includes(s.outcome)?'board-break':'';
 const gapLabel=()=>`${rules.low}% 至 ${rules.high}%`;
 function showRules(){
  $('boardRules').innerHTML=`<b>技术条件</b> 首板 ≥ ${rules.minScore} 分 · 开板 ≤ ${rules.maxBreaks} 次 · 成交 ≥ ${rules.minAmount} 亿 · 封成比 ≥ ${rules.minSeal}%${rules.skipLocked?' · 排除竞价封死':''}
   <span><b>次日</b> 开盘涨幅 ${gapLabel()}</span>
   <span><b>必查</b> 近一年公告、年报与最新财报。亏损仅提示，重大风险剔除，资料不全待核实。</span>`;
 }
 function edit(){
  modal('一进二 · 调整条件',`<form id="boardForm">
    <div class="details">${fields.map(([k,label,min,max,step])=>`<label>${label}<input name="${k}" value="${rules[k]}" type="number" min="${min}" max="${max}" step="${step}" required></label>`).join('')}</div>
    <label class="board-check"><input type="checkbox" name="skipLocked" ${rules.skipLocked?'checked':''}>排除 09:25 封板且全天未开板的首板股</label>
    <p class="hint">公告和财务筛查始终生效。封成比为收盘封单金额占当日成交金额的比例。次日开盘按实际开盘价相对昨收计算。调整条件会同时重算候选与复盘，仅保存在当前浏览器。</p>
    <div id="boardIssue" class="error" role="alert"></div>
    <div class="action"><button type="button" id="boardReset" class="text">恢复默认值</button><button type="button" data-close>取消</button><button class="accent">保存并筛选</button></div>
   </form>`);
  const f=$('boardForm');
  $('boardReset').onclick=()=>{
   for(const [k] of fields)f.elements[k].value=initial[k];
   f.elements.skipLocked.checked=initial.skipLocked;
   $('boardIssue').textContent='';
  };
  f.onsubmit=e=>{
   e.preventDefault();
   const p=Object.fromEntries(fields.map(([k])=>[k,f.elements[k].valueAsNumber]));
   p.skipLocked=f.elements.skipLocked.checked;
   if(!valid(p)){$('boardIssue').textContent='次日开盘上限须高于下限';return}
   if(!save('boardRules',p)){$('boardIssue').textContent='浏览器无法保存条件，请检查本机存储';return}
   closeDialog();rules=p;selection='picked';search.value='';showRules();render();
  };
 }
 function help(){
  modal('一进二 · 评分说明',`<h3>第一步　收盘找首板</h3>
   <p>按上证指数交易日取最近已收盘的东方财富涨停池。只选连板数为 1 的股票，剔除 ST、退市标记、N/C 新股和北交所。间隔后再涨停仍按首板处理。默认范围为沪深主板，创业板与科创板涨跌幅规则不同，可单独筛选。</p>
   <h3>首板分 · 满分 100</h3>
   <div class="board-criteria">${[
    ['首封 25','截至 09:45、10:30、11:30、14:00 依次为 25、18、10、5 分。'],
    ['开板 20','0 次得 20 分，1 次得 14 分，2 次得 8 分。'],
    ['末封 15','截至 10:00、11:30、14:00 分别为 15、10、5 分。'],
    ['封成比 20','收盘封单额 ÷ 成交额，达到 15%、8%、3% 分别为 20、15、8 分。'],
    ['换手 10','3%–18% 得 10 分，其余在 1%–25% 内得 5 分。'],
    ['同行 10','所选范围内同行业涨停含本股和连板股，至少 3 只得 10 分，2 只得 6 分。']
   ].map(([k,v])=>`<div><b>${k}</b><span>${v}</span></div>`).join('')}</div>
   <p class="hint">每项从最高分开始取首个符合的档位，其余为 0。缺少必要数据时不计分、不入选。初筛需同时满足分数与所有附加条件，按是否入选、得分、首封时间排序。条件按原始数值比较，列表数字经四舍五入。</p>
   <h3>第二步　核对公告与基本面</h3>
   <p>技术达标后核查近 365 天公告标题。命中风险警示、监管立案或处罚、审计异常、会计差错更正、违规担保、偿债异常、预计净资产为负、近 10 天停牌等信号时剔除。已整改或涉及关联方的公告也可能命中，请点开股票核对原文。</p>
   <p>归母亏损、扣非亏损、业绩预亏、利润大降且经营现金流为负均只作提示，不影响入选、技术分和排序。最近年报和最新定期报告仍要求每股净资产和营业收入为正。这些是保守筛选条件，与交易所实施风险警示的认定标准有别。</p>
   <p>缺少公告、财报或当前有效报价时暂停入选。前台约每 3 分钟重查公告，收盘后继续检查。上日复盘按次日 09:25 前已展示的公告和已披露财报重算，另列当前风险。财报只有披露日期，可能事后修订。标题筛查有遗漏和误判，也无法预知尚未披露的事项。</p>
   <h3>第三步　次日看开盘</h3>
   <p>仅对初筛入选股检查次日开盘涨幅是否在 ${gapLabel()} 之间，含端点。北京时间 09:25 后以有成交的开盘报价为准。复盘缺少对应日期报价时按东方财富或腾讯日线补取。次日行情和当前快讯不参与首板打分。</p>
   <h3>第四步　收盘核对晋级</h3>
   <p>盘中按实际涨停价区分封板与开板，收盘后以上日复盘中下一交易日连板数为 2 确认晋级。触板后未封住另列。无有效开盘数据的个股不计入开盘达标，结果缺失或冲突时单列待核实。</p>
   <p class="hint">复盘按当前条件重算最近一对已收盘交易日。评分是经验规则，不能解读为晋级概率。单日统计不代表收益，未考虑成交可行性、费用或滑点。</p>
   <div class="action"><button data-close>关闭</button><button id="boardFromHelp" class="accent">调整条件</button></div>`);
  $('boardFromHelp').onclick=edit;
 }
 function updateDetail(){
  const box=$('boardRiskDetail');
  if(!box||!$('dialog').open||!data)return;
  const s=groups.all.find(row=>row.code===box.dataset.code);
  if(!s||box.dataset.base!==data.base){
   box.textContent='交易日已更新，请返回列表核对。';$('boardDecision').textContent='请重新核对';return;
  }
  $('boardDecision').className=s.picked?'board-cyan':'muted';
  $('boardDecision').textContent=`技术 ${s.score??'—'} 分 · ${s.picked?'初筛入选':'未入选'}`;
  const current=data.review&&s.current.status!=='pass'?riskCheck.markup(s.current):'';
  const verdict=`<div class="rule">${s.picked?'技术达标，未命中重大风险剔除条件':esc(s.reasons.join('，'))}。${s.confirmed?'复核开盘幅度也达标。':''}</div>`;
  const html=verdict+riskCheck.markup(s.risk)+current;
  if(box.lastView!==html){box.innerHTML=html;box.lastView=html}
 }
 function detail(s){
  riskCheck.ensure([s]);
  const actual=s.stamp?`${dateLabel(s.stamp)} ${hhmm(s.stamp.slice(8))}`:'';
  const openText=s.gapOk===null?(data.target?'暂无对应日期的开盘报价':'等待下一交易日开盘'):
    `开盘 ${pct(s.gap)}，${s.gapOk?'在':'不在'} ${gapLabel()} 区间内`;
  const related=!data.review?matchesFor(s.code).slice(0,3):[];
  modal(`${s.name}  ${s.code} · 一进二`,`<div class="line">
     <div class="row"><b>${dateLabel(data.base)} 首板</b> ${category(s.sector||'行业待核实')}<span class="muted">收盘 ${fixed(s.price)}</span></div>
     <b id="boardDecision"></b>
    </div>
    <div id="boardRiskDetail" data-code="${s.code}" data-base="${data.base}"></div>
    <div class="factset">${[['首封 / 末封',hhmm(s.first)+' / '+hhmm(s.last)],['开板次数',s.breaks??'—'],['换手率',pc(s.turn)],['成交额',amount(s.amount)],['封单额 / 封成比',amount(s.fund)+' / '+pc(s.seal)],['同行业涨停（含本股）',s.peers||'—']].map(x=>metric(...x)).join('')}</div>
    ${s.score===null?'':`<div class="board-parts">${s.parts.map(([k,v,m])=>`<div>${k}<strong>${v}<small> / ${m}</small></strong></div>`).join('')}</div>`}
    <div class="rule">${openText}。</div>
    <div class="board-detail-outcome"><b class="${stateClass(s)}">${labels[s.outcome]}</b>
     ${data.target?`<span>${dateLabel(data.target)} ${data.review?'收盘':'最新'} ${ink(s.change)}</span>`:''}
     <small>${s.daily?esc(s.daily)+' · '+dateLabel(data.target):actual?'腾讯报价 '+actual:''}</small></div>
    <section id="trend" aria-label="日 K 线"></section>
    ${related.length?`<h3>当前关联事件 · 不计入首板分</h3>${related.map(({event:e,level,reason})=>`<div class="noteLine">${linkBadge(level)} ${stars(e.stars,true)} ${e.risk?'<span class="risk">风险观察</span>':''} ${esc(e.title)}<div class="hint">${esc(reason)}</div></div>`).join('')}`:''}
    <div class="action"><button data-close>返回列表</button></div>`,true);
  updateDetail();
  mountDaily($('trend'),s,false,data.review?dateLabel(data.target):undefined,{board:data.base,review:data.review});
 }
 const groupNames={all:'全部首板',picked:'初筛入选',confirmed:'开盘达标',win:'收盘二板',out:'未入选',broken:'触板回落',unknown:'行情待核',blocked:'风险剔除',pending:'待核实'};
 function rowHtml(s){
  const score=s.score??'—';
  const flagged=s.risk.status==='block'||s.technical&&s.risk.status==='unknown';
  const reason=flagged?riskCheck.brief(s.risk):'';
  const later=data.review&&s.current.status==='block'&&s.risk.status!=='block';
  return `<tr data-board-stock="${s.code}" class="${s.picked?'is-pick':''}">
   <td><button class="board-ticker" aria-label="${esc(s.name)} ${s.code} 详情与日 K 线">${esc(s.name)}<small>${s.code}${held(s.code)?' · 持仓':''}</small></button></td>
   <td data-col="首板分"><div class="board-score"><b>${score}</b><span><i style="width:${s.score||0}%"></i></span></div></td>
   <td data-col="初筛"><span class="board-pick" title="${esc(s.reasons.join('，'))}">${flagged?riskCheck.badge(s.risk):s.picked?'入选':'未入选'}</span>
    ${riskCheck.note(s.risk)}${reason?`<small class="risk-short rb-${s.risk.status}">${esc(reason)}</small>`:''}${later?'<small class="risk-short rb-block">当前有风险</small>':''}</td>
   <td data-col="行业 · 涨停"><span>${esc(s.sector||'—')} <small>${s.peers||'—'} 只</small></span>${s.picked&&!data.review&&typeof stockThemes!=='undefined'?stockThemes.badge(s.code):''}</td>
   <td data-col="首封 / 末封">${hhmm(s.first)}<small>${hhmm(s.last)}</small></td>
   <td data-col="开板">${s.breaks==null?'—':s.breaks+' 次'}</td>
   <td data-col="换手率">${pc(s.turn)}</td>
   <td data-col="成交额">${amount(s.amount)}</td>
   <td data-col="封成比">${pc(s.seal)}</td>
   <td data-col="次日开盘" class="board-gap">${s.gapOk===null?'—':ink(s.gap)}${s.confirmed?'<small class="board-cyan">达标</small>':''}</td>
   <td data-col="${data.review?'次日收盘':'最新涨跌'}">${s.change==null?'—':ink(s.change)}</td>
   <td data-col="状态"><span class="board-state ${stateClass(s)}">${labels[s.outcome]}</span></td>
  </tr>`;
 }
 function list(){
  if(!data)return;
  const term=search.value.trim().toUpperCase().replace(/\s/g,'');
  const shown=groups[selection].filter(s=>(s.code+s.name+s.sector).replace(/\s/g,'').toUpperCase().includes(term));
  if(typeof stockThemes!=='undefined'&&!data.review&&!data.stale&&['picked','confirmed'].includes(selection)&&stockThemes.rank(shown,s=>s.picked))shown.sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)||stockThemes.byPriority(a,b));
  $('boardCount').textContent=`${groupNames[selection]} · ${shown.length} 只`;
  const alt=['blocked','pending','out',...(data.target?['broken','unknown']:[])];
  $('boardFilter').innerHTML=alt.map(k=>`<button data-group="${k}" aria-pressed="${selection===k}">${groupNames[k]} ${groups[k].length}</button>`).join('');
  for(const btn of $('boardSteps').querySelectorAll('button'))btn.setAttribute('aria-pressed',btn.dataset.group===selection);
  const head=['股票 / 代码','首板分','初筛','行业 · 涨停','首封 / 末封','开板','换手率','成交额','封成比','次日开盘',data.review?'次日收盘':'最新涨跌','状态'];
  const reason=term?'没有匹配的股票，请调整搜索词。':!data.target&&['win','confirmed'].includes(selection)?'尚未进入下一交易日，等待有效开盘行情。':
    selection==='picked'?(groups.pending.length?'资料待核实，暂不入选。可在「待核实」查看进度。':'暂无符合全部条件的股票，可点「风险剔除」查看原因。'):'当前范围内暂无此类股票。';
  $('boardTable').innerHTML=shown.length?`<table aria-label="一进二筛选结果">
   <thead><tr>${head.map(col=>`<th scope="col">${col}</th>`).join('')}</tr></thead>
   <tbody>${shown.map(rowHtml).join('')}</tbody></table>`:empty(reason)+
   `<button class="text" data-group="all">显示全部首板</button>`;
 }
 function render(force=false){
  if(!data)return;
  const {target,base,review}=data;
  const screened=screen(data.rows,scope,rules,data);
  const candidates=screened.filter(x=>x.technical);
  const opened=$('dialog').open&&$('boardRiskDetail')?.dataset.code;
  if(!data.stale)riskCheck.ensure([...candidates,...screened.filter(s=>s.code===opened)],force===true);
  const all=screen(data.rows,scope,rules,data),picked=all.filter(x=>x.picked);
  if(typeof tradePlan!=='undefined')tradePlan.collectBoard(data,all);
  const blocked=all.filter(x=>x.technical&&x.risk.status==='block');
  const pending=all.filter(x=>x.technical&&x.risk.status==='unknown');
  const won=x=>x.outcome===(review?'promoted':'sealed');
  const broken=all.filter(x=>x.outcome===(review?'broken':'opened'));
  const confirmed=picked.filter(x=>x.confirmed),win=all.filter(won),unknown=all.filter(x=>x.outcome==='unknown');
  const opens=picked.filter(x=>x.gapOk!==null).length;
  groups={all,picked,confirmed,blocked,pending,win,broken,unknown,out:all.filter(x=>!x.picked)};
  groupNames.win=review?'收盘二板':'盘中封板';
  groupNames.broken=review?'触板回落':'盘中开板';
  const top=blocked.slice().sort((a,b)=>Number(Boolean(held(b.code)))-Number(Boolean(held(a.code)))).slice(0,2);
  const scopeNote=review?'复盘以 '+dateLabel(target)+' 09:25 为界。':'前台约每 3 分钟重查公告。';
  $('riskSummary').innerHTML=`<div class="risk-count"><b>技术达标 ${candidates.length} 只</b>
   <button class="risk-badge rb-block" data-group="blocked">风险剔除 ${blocked.length}</button>
   <button class="risk-badge rb-unknown" data-group="pending">待核实 ${pending.length}</button></div>
   ${top.map(x=>`<button class="risk-case" data-board-stock="${x.code}">已剔除　${esc(x.name)} · ${x.score} 分　${esc(riskCheck.brief(x.risk))} ↗</button>`).join('')}
   <small>${typeof riskCheck.judge==='function'?scopeNote:'风险模块未载入，请刷新页面。'}点击股票查看剔除依据和公告原文。</small>`;
  const stage=(key,count,hint)=>`<button type="button" data-group="${key}"><span>${groupNames[key]}</span>
    <strong>${count}</strong><small>${hint}</small></button>`;
  $('boardDate').textContent=`${dateLabel(base)} 首板 → ${target?dateLabel(target):'下一交易日'}`;
  $('boardSteps').innerHTML=stage('all',all.length,'市场样本 · 排除 ST 标识')+
   stage('picked',picked.length,`入选占比 ${all.length?fixed(100*picked.length/all.length,1)+'%':'—'}`)+
   stage('confirmed',target&&(opens||!picked.length)?confirmed.length:'—',!target?'等待下一交易日开盘':`入选股已有 ${opens} / ${picked.length} 只报价`)+
   stage('win',target&&(!all.length||unknown.length<all.length)?win.length:'—',target?
    `全部首板中 · ${review?'收盘确认':'尚未收盘'}`:'盘中封板不等于晋级');
  const hits=set=>set.filter(won).length;
  const outcome=review?'收盘晋级':'当前封板';
  const unknownText=unknown.length?` · ${unknown.length} 只待核实`:'';
  $('boardFoot').innerHTML=`<span>${target?
   `${outcome}　全部首板 ${hits(all)} / ${all.length}　初筛入选 ${hits(picked)} / ${picked.length}　开盘达标 ${hits(confirmed)} / ${confirmed.length}${unknownText}`:
   '等待次日开盘，初筛结果不含次日行情。'} </span>
   <span>点击股票查看得分和日 K 线 · 规则评分不代表晋级概率</span>`;
  $('boardResults').hidden=false;list();updateDetail();
 }
 function cancel(){
  job?.abort();job=null;clearInterval(timer);
 }
 function reset(){
  selection='picked';data=null;search.value='';
  $('boardResults').hidden=true;$('boardDate').textContent='';
 }
 function message(text,action=''){
  status.textContent=text;
  if(action){
   const btn=document.createElement('button');
   btn.className='text';btn.textContent=action;
   btn.onclick=action==='重试'?()=>update():options;
   status.append('　',btn);
  }
 }
 function usable(result){
  return result&&result.review===(mode==='review')&&/^\d{8}$/.test(result.base)
   && (result.target===''&&!result.review||/^\d{8}$/.test(result.target)&&result.target>result.base)
   && Array.isArray(result.rows)&&result.rows.every(s=>s&&/^\d{6}$/.test(s.code)
    && typeof s.name==='string'&&typeof s.sector==='string'
    && [s.first,s.last].every(t=>t===null||/^\d{6}$/.test(t))
    && (s.breaks===null||Number.isFinite(s.breaks))
    && (!s.stamp||/^\d{14}$/.test(s.stamp))
    && (s.board!==1||Object.prototype.hasOwnProperty.call(labels,s.outcome)));
 }
 async function update(){
  if(panel.hidden||job)return;
  if(replay()){
   reset();message('截图复盘没有完整的涨停池，一进二已暂停。','切换联网行情');return;
  }
  const controller=new AbortController();job=controller;
  const cacheKey='boardSnapshot.v1.'+mode;
  if(!data)message('正在核对交易日和涨停池…');
  try{
   let result;
   for(let attempt=0;attempt<2;attempt++){
    try{
     result=await query('boards?view='+mode,{signal:controller.signal});
     if(!usable(result))throw Error('无有效涨停池');
     break;
    }catch(error){
     if(controller.signal.aborted||attempt)throw error;
     message('行情暂时不可用，正在重试…');
     await new Promise(done=>setTimeout(done,900));
     if(controller.signal.aborted)return;
    }
   }
   if(controller.signal.aborted)return;
   if(data&&data.base!==result.base)reset();
   data={...result,saved:now(),stale:Boolean(result.cachedDates?.length)};
   save(cacheKey,data);
   render();
   const phase=data.review?'按当前条件复盘 · 仅一个交易日':data.target?'盘中观察 · 收盘后确认二板':'最近收盘首板 · 次日开盘待确认';
   const freq=settings.rate?`交易时段 ${settings.rate} 秒检查`:'手动刷新';
   const cached=data.cachedDates?.length?'　·　暂停入选，使用 '+data.cachedDates.map(dateLabel).join('、')+' 的涨停复盘缓存':'';
   message(`${phase}　·　${data.checked} 检查${data.review?'':'　·　'+freq}${cached}`);
  }catch(e){
   if(controller.signal.aborted)return;
   if(!data){
    const snapshot=read(cacheKey,null);
    if(usable(snapshot)&&typeof snapshot.saved==='string'){
     const age=Date.now()-localTime(snapshot.saved);
     if(age>=0&&age<7*DAY_MS){data={...snapshot,stale:true}}
    }
   }
   if(data){data.stale=true;render()}
   message(data?`更新失败，显示 ${data.saved} 的本地缓存，行情可能过期。`:'暂未取得完整的交易日与涨停数据，请稍后重试。','重试');
  }finally{if(job===controller)job=null}
 }
 function activate(){
  cancel();
  const active=location.hash==='#board',launch=location.hash==='#launch';
  if(launch){
   panel.hidden=true;$('eventDashboard').hidden=true;
   $('boardLink').setAttribute('aria-current','page');
   $('radarLink').setAttribute('aria-current','false');
   return;
  }
  panel.hidden=!active;$('eventDashboard').hidden=active||['#holdings','#plan'].includes(location.hash);
  $('footSource').textContent=active?'东方财富涨停池、公告及财报 · 腾讯行情 · 北京时间':'腾讯行情 · 东方财富快讯 · 北京时间';
  $('explain').textContent=active?'一进二评分说明':'数据与评分说明';
  $('explain').onclick=active?help:explain;
  $('boardLink').setAttribute('aria-current',active?'page':'false');
  $('radarLink').setAttribute('aria-current',active?'false':'page');
  if(!active)return;
  if(panel.dataset.returnView){
   const view=panel.dataset.returnView;delete panel.dataset.returnView;
   if(mode!==view){mode=view;reset()}
   for(const b of panel.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',b.dataset.view===mode);
  }
  if(replay())reset();
  if(data&&!data.review&&data.saved&&Date.now()-localTime(data.saved)>180000)data.stale=true;
  showRules();render();update();
  if(!replay()&&settings.rate)timer=setInterval(()=>{
   const t=now().slice(11,16);
   if(document.hidden||[0,6].includes(new Date(now().slice(0,10)).getUTCDay()))return;
   if((mode==='next'&&t>='09:25'&&t<='15:00'&&(t<='11:32'||t>='13:00'))||
        (t>='15:01'&&t<'15:10'&&(mode==='review'?data?.target:data?.base)!==day()))update();
  },settings.rate*1000);
 }
 $('boardScope').value=scope;
 $('boardScope').onchange=e=>{
  scope=e.target.value;save('boardScope',scope);selection='picked';search.value='';render();
 };
 $('boardEdit').onclick=edit;$('boardHelp').onclick=help;search.oninput=list;
 panel.addEventListener('click',e=>{
  const t=e.target.closest('[data-view],[data-group],[data-board-stock]');if(!t)return;
  if(t.dataset.view){
   if(mode===t.dataset.view)return;
   mode=t.dataset.view;
   for(const b of panel.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',b===t);
   reset();activate();
  }else if(t.dataset.group){
   selection=t.dataset.group;search.value='';list();
  }else if(t.dataset.boardStock){
   const row=groups.all.find(x=>x.code===t.dataset.boardStock);if(row)detail(row);
  }
 });
 document.addEventListener('risk-updated',e=>{if(!panel.hidden&&!replay())render(e.detail?.force===true)});
 document.addEventListener('themes-updated',()=>{if(!panel.hidden&&data&&groups[selection]&&!replay())list()});
 $('refresh').addEventListener('click',()=>update());
 window.addEventListener('hashchange',()=>{activate();window.scrollTo(0,0)});
 window.addEventListener('online',()=>update());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)update()});
 window.addEventListener('pageshow',e=>{if(e.persisted)update()});
 document.addEventListener('radar-settings',activate);
 activate();
})();
