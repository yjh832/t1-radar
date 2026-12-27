'use strict';
 // F10 supplies current memberships independently of the closing snapshot and gate.
 const stockThemes=(()=>{
  const cache=new Map(),pending=new Set();
  const current=code=>{
   const entry=cache.get(code);
   return entry&&entry.day===day()&&entry.until>Date.now()?entry:null;
  };
  function pick(records){
   const tags=new Map();
   for(const r of records){
    const label=typeof r.BOARD_NAME==='string'?r.BOARD_NAME.trim():'';
    const reason=typeof r.SELECTED_BOARD_REASON==='string'?r.SELECTED_BOARD_REASON.trim():'';
    if(!label||label==='-'||String(r.IS_HIDE)==='1'||r.BOARD_TYPE==='行业'||r.BOARD_TYPE==='板块')continue;
    // Skip technical, geographic and earnings flags that share the F10 board list.
    if(String(r.IS_PRECISE)!=='1'&&!(String(r.IS_PRECISE)==='0'&&reason))continue;
    if(!tags.has(label)||!tags.get(label).reason&&reason)tags.set(label,{label,reason,precise:String(r.IS_PRECISE)==='1'});
   }
   return [...tags.values()];
  }
  async function fetchBatch(codes,signal,narrow=false){
   const fields='SECURITY_CODE,BOARD_NAME,BOARD_RANK,SELECTED_BOARD_REASON,IS_PRECISE,BOARD_TYPE,IS_HIDE';
   const args=new URLSearchParams({reportName:'RPT_F10_CORETHEME_BOARDTYPE',columns:narrow?fields.replace('SELECTED_BOARD_REASON,',''):fields,
    filter:'(SECURITY_CODE in ('+codes.map(c=>'"'+c+'"').join(',')+'))'+(narrow?'(IS_PRECISE="1")':''),
    sortColumns:'SECURITY_CODE,BOARD_RANK',sortTypes:'1,1',pageNumber:1,pageSize:500,source:'WEB',client:'WEB'});
   const res=await fetch('https://datacenter-web.eastmoney.com/api/data/v1/get?'+args.toString().replaceAll('+','%20'),
    {signal,credentials:'omit',referrerPolicy:'no-referrer'});
   if(!res.ok)throw Error();
   const {result,code}=await res.json();
   if(narrow&&!result&&code===9201)return [];
   if(result?.pages>1&&codes.length>1){
    const cut=Math.ceil(codes.length/2);
    return [...await fetchBatch(codes.slice(0,cut),signal,narrow),...await fetchBatch(codes.slice(cut),signal,narrow)];
   }
   if(result?.pages!==1||!Array.isArray(result.data)||result.count!==result.data.length)throw Error();
   return result.data;
  }
  async function getRows(codes,signal,narrow=false){
   for(let attempt=0;attempt<2;attempt++){
    try{return await fetchBatch(codes,signal,narrow)}
    catch(error){
     if(signal.aborted||attempt)throw error;
     await new Promise(done=>setTimeout(done,400));
    }
   }
  }
  let running=false;
  const queue=[];
  async function load(){
   if(running)return;
   running=true;
   try{
    while(queue.length){
     const codes=queue.splice(0,6);
     const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),9000);
     let data=[];
     try{
      if(!replay()&&navigator.onLine)data=await getRows(codes,ctrl.signal);
     }catch{/* A missing theme feed must not pause the plan or risk checks. */}
     finally{clearTimeout(timeout)}
     for(const code of codes){
      const rows=data.filter(r=>r?.SECURITY_CODE===code);
      const tags=rows.length?pick(rows):null;
      cache.set(code,{day:day(),stamp:now().slice(5,16),until:Date.now()+(tags?6*3600000:120000),tags});
      pending.delete(code);
     }
     schedule();
    }
   }finally{running=false}
  }
  function ensure(stocks){
   if(document.hidden||!navigator.onLine||replay())return;
   for(const {code} of stocks){
    if(!validCode(code)||pending.has(code)||current(code))continue;
    pending.add(code);queue.push(code);
   }
   if(queue.length)void load();
  }
  function message(entry){
   if(entry)return entry.tags?'暂无公开概念':'概念暂未取得';
   return navigator.onLine?'正在读取…':'离线时无法更新';
  }
  const chip=(tag,i,selected)=>`<button type="button" data-concept="${i}" aria-pressed="${i===selected}">${esc(tag.label)}</button>`;
  function preview(code){
   const entry=current(code),tags=prioritized(entry?.tags,code);
   const html=tags?.length?tags.slice(0,3).map((tag,i)=>`<span class="concept-label" data-topic="${esc(tag.label)}">${esc(tag.label)}</span>`).join('')+
    (tags.length>3?`<span class="concept-more" aria-label="另有 ${tags.length-3} 个概念">+${tags.length-3} ›</span>`:''):
    `<span class="concept-status">${message(entry)}</span>`;
   return `<span class="trade-concepts"><span class="concept-caption">概念</span>${html}</span>`;
  }
  function paint(slot){
   const {code,sector}=slot.dataset,entry=current(code),tags=prioritized(entry?.tags,code);
   const selected=Math.max(0,tags.findIndex(t=>t.label===slot.dataset.selectedLabel));
   const symbol=(code.startsWith('6')?'SH':/^[489]/.test(code)?'BJ':'SZ')+code;
   const link='https://emweb.securities.eastmoney.com/PC_HSF10/CoreConception/Index?type=web&amp;code='+symbol;
   slot.innerHTML=`<div class="concept-heading"><strong>所属概念${tags?.length?' · '+tags.length:''}</strong>${sector?'<span>行业 · '+esc(sector)+'</span>':''}</div>
    ${tags?.length?`<div class="concept-list" role="group" aria-label="点选概念查看入选依据">${tags.map((tag,i)=>chip(tag,i,selected)).join('')}</div>
    <div class="concept-reason" aria-live="polite"></div>`:`<div class="concept-status">${message(entry)} ${entry&&!tags?'<button type="button" data-retry-concepts>重试</button>':''}</div>`}
    <div class="concept-foot"><a href="${link}" target="_blank" rel="noopener noreferrer">东方财富 · 核心题材 ↗</a>${entry?.tags?'<span>'+entry.stamp+' 查询</span>':''}</div>`;
   function choose(i){
    const tag=tags[i];
    slot.dataset.selectedLabel=tag.label;
    for(const btn of slot.querySelectorAll('[data-concept]'))btn.setAttribute('aria-pressed',String(Number(btn.dataset.concept)===i));
    slot.querySelector('.concept-reason').innerHTML=`<b>${esc(tag.label)}</b> ${esc(tag.reason||'数据源暂未提供入选依据。')}`;
   }
   if(tags?.length)choose(tags[selected]?selected:0);
   slot.onclick=e=>{
    const btn=e.target.closest('[data-concept]');
    if(btn)choose(Number(btn.dataset.concept));
    if(e.target.closest('[data-retry-concepts]')&&navigator.onLine){
     cache.delete(code);slot.entry=null;paint(slot);ensure([{code}]);
    }
   };
  }

 // Breadth is computed on distinct members, never on the number of tags per stock.
 const general=/^(?:央国企改革|国企改革|地方国资改革|国资改革|西部大开发|长江三角|粤港自贸|广东自贸区|福建自贸区|深圳特区|成渝特区|一带一路|共同富裕|超级品牌|创投|乡村振兴|节能环保|融资融券|沪股通|深股通|富时罗素|机构重仓|高股息|参股银行|参股券商|小盘股|低价股)$/;
 let market=null,loading=false,problem='',checked=0,run=null;
 const narrowCache=new Map();
 const fresh=()=>market&&navigator.onLine&&!replay()&&!problem&&market.day===day()&&
   (period()==='盘中'||market.live&&period()!=='午休'?Date.now()-market.at<190000:Date.now()-market.at<6*3600000);
 function analyze(boards,byCode){
  const top=Math.max(0,...boards[0].map(s=>s.board));
  const leaders=top>=2?boards[0].filter(s=>s.board===top):[];
  const groups=new Map();
  boards.forEach((list,i)=>{
   for(const s of list){
    for(const label of new Set(byCode.get(s.code)||[])){
     if(!groups.has(label))groups.set(label,{label,counts:[0,0,0,0,0],members:new Set(),heads:[]});
     const g=groups.get(label);
     g.counts[i]++;g.members.add(s.code);
     if(!i&&top>=2&&s.board===top)g.heads.push(s);
    }
   }
  });
  for(const g of groups.values()){
   g.days=g.counts.filter(Boolean).length;
   g.distinct=g.members.size;
   g.hot=false;
   g.heat=g.days*2+g.counts.reduce((v,n,i)=>v+Math.min(n,6)*(5-i),0);
  }
  const leadersByHeat=[...groups.values()].filter(g=>g.days>=2&&g.distinct>=3&&g.counts[0]>=2&&!general.test(g.label))
   .sort((a,b)=>b.heat-a.heat||b.counts[0]-a.counts[0]||b.distinct-a.distinct||a.label.localeCompare(b.label,'zh'));
  for(const g of leadersByHeat.slice(0,6))g.hot=true;
  return {groups,top,leaders};
 }
 const compare=(a,b)=>Number(b.hot)-Number(a.hot)||Number(!!b.heads.length)-Number(!!a.heads.length)||b.heat-a.heat||b.counts[0]-a.counts[0]||a.label.localeCompare(b.label,'zh');
 function signals(code){
  if(!fresh()||!market.ready)return [];
  const labels=market.members.get(code)??current(code)?.tags?.filter(t=>t.precise).map(t=>t.label)??[];
  return labels.map(label=>market.groups.get(label)).filter(Boolean).sort(compare);
 }
 const main=code=>signals(code).find(g=>g.hot);
 const shared=(g,code)=>g?.heads.filter(h=>h.code!==code)||[];
 function priority(code){
  const g=main(code);
  return g?(shared(g,code).length?200:100)+g.heat:0;
 }
 function rank(list,eligible,extract=x=>x){
  const rows=list.map(extract).filter(eligible);
  ensure(rows);
  if(!fresh()||!market.ready||rows.some(s=>!market.members.has(s.code)&&!current(s.code)?.tags))return 0;
  return 1;
 }
 const explainGroup=g=>`近 5 日有 ${g.days} 天涨停，涉及 ${g.distinct} 股，最近一日 ${g.counts[0]} 股${market.live?'（盘中）':''}`;
 function badge(code){
  const g=main(code);
  if(!g)return '';
  const heads=shared(g,code);
  const title=heads.length?'同主线 · '+heads.map(h=>h.name).join('、'):'主线';
  return `<span class="hot-flag" title="${esc(explainGroup(g))}">${esc(title)} · ${esc(g.label)}</span>`;
 }
 function byPriority(a,b){return priority(b.code)-priority(a.code)}
 function planContext(code){
  const tags=current(code)?.tags,hot=main(code);
  return {
   concepts:tags?prioritized(tags,code).map(t=>t.label).join('、')||'暂无公开概念':'待核实',
   theme:hot?.label||'',
   leaders:shared(hot,code).map(s=>s.name+' '+s.code).join('、')
  };
 }
 function prioritized(tags,code){
  if(!tags)return [];
  const seq=signals(code).filter(g=>g.hot||g.heads.length).map(g=>g.label);
  const order=t=>seq.includes(t.label)?seq.indexOf(t.label):10000;
  return [...tags].sort((a,b)=>order(a)-order(b));
 }
 async function loadMembers(codes,signal){
  const wanted=codes.filter(c=>!narrowCache.has(day()+c));
  const batches=[];
  for(let i=0;i<wanted.length;i+=24)batches.push(wanted.slice(i,i+24));
  const parts=await lowScan.mapLimited(batches,2,signal,async group=>{
   const rows=await getRows(group,signal,true);
   const out=new Map(group.map(c=>[c,[]]));
   for(const r of rows){
    if(!out.has(r?.SECURITY_CODE)||String(r.IS_PRECISE)!=='1'||typeof r.BOARD_NAME!=='string')throw Error();
    const name=r.BOARD_NAME.trim();
    if(String(r.IS_HIDE)!=='1'&&!r.BOARD_TYPE&&name&&name!=='-')out.get(r.SECURITY_CODE).push(name);
   }
   const missing=group.filter(c=>!out.get(c).length);
   if(missing.length){
    const extra=await getRows(missing,signal);
    for(const c of missing){
     const records=extra.filter(r=>r.SECURITY_CODE===c);
     if(!records.length)throw Error();
     out.set(c,pick(records).filter(t=>t.precise).map(t=>t.label));
    }
   }
   for(const [c,labels] of out)narrowCache.set(day()+c,[...new Set(labels)]);
   return true;
  });
  if(parts.some(p=>!p))throw Error();
  return new Map(codes.map(c=>[c,narrowCache.get(day()+c)]));
 }
 // Measure yesterday's whole pool independently of the current ladder or hot rankings.
 async function auctionMembers(codes,signal){
  const ctrl=new AbortController(),stop=()=>ctrl.abort(),timer=setTimeout(stop,12000);
  signal.addEventListener('abort',stop,{once:true});
  try{
   if(signal.aborted)throw Error();
   const members=await loadMembers(codes,ctrl.signal);
   return new Map(codes.map(c=>[c,members.get(c).filter(label=>!general.test(label))]));
  }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
 }
 function changed(){
  if(document.hidden)return;
  paintBars();
  document.dispatchEvent(new Event('themes-updated'));
  const slot=$('stockContext');
  if(slot&&$('dialog').open)slot.update?.();
  if($('ladderDetail')&&$('dialog').open)paintLadder();
 }
 async function refresh(force=false){
  if(loading||document.hidden||replay()||!navigator.onLine)return;
  const t=now().slice(11,16),during=period()==='盘中';
  const age=Date.now()-checked;
  if(!force&&market?.day===day()&&!problem&&market.live===during&&!(t==='15:01'||t==='11:31')&&age<(during?90000:1800000)&&fresh())return;
  if(!force&&age<45000)return;
  loading=true;checked=Date.now();
  const ctrl=run=new AbortController(),signal=ctrl.signal;
  const limit=setTimeout(()=>ctrl.abort(),36000);
  try{
   const today=day(),days=[...new Set((await query('session-days',{signal})).map(d=>d.replaceAll('-','')))]
    .filter(d=>/^20\d{6}$/.test(d)&&d<=today).sort().reverse();
   const anchor=days[0];
   if(t<'09:30'&&anchor===today)days.shift();
   const samples=days.slice(0,5),date=samples[0];
   if(samples.length!==5||Date.parse(lowScan.iso(today))-Date.parse(lowScan.iso(date))>12*DAY_MS)throw Error();
   const live=date===today&&t>='09:30'&&t<'15:01';
   const boards=await lowScan.mapLimited(samples,3,signal,async d=>{
    for(let attempt=0;attempt<3;attempt++){
     try{return await lowScan.pool(d,'ZT',anchor,signal,attempt,true)}
     catch(e){if(signal.aborted||attempt===2)throw e}
    }
   });
   if(!boards[0]||replay()||day()!==today)throw Error();
   const rows=boards[0].slice().sort((a,b)=>b.board-a.board||(a.first||'999999').localeCompare(b.first||'999999')||a.code.localeCompare(b.code));
   const next={rows,date,day:today,live,at:Date.now(),stamp:now().slice(11,16),samples,ready:false,members:new Map(),...analyze([rows],new Map())};
   if(!market||date!==market.date||!market.ready||boards[0].map(x=>x.code).join()!==market.rows.map(x=>x.code).sort().join()){
    market=next;problem='';changed();
   }
   ensure(next.leaders);
   if(boards.some((a,i)=>!a||i&&a.length>=3&&a.map(s=>s.code).join()===boards[i-1].map(s=>s.code).join()))throw Error();
   const codes=[...new Set(boards.flat().map(s=>s.code))];
   const members=await loadMembers(codes,signal);
   if(signal.aborted||replay()||day()!==today)throw Error();
   market={...next,members,ready:true,...analyze(boards,members)};
   problem='';
  }catch{
   problem=market&&!market.ready?'概念样本未核全，暂停主线排序':'涨停池未同步，暂停主线排序';
  }finally{
   clearTimeout(limit);loading=false;run=null;changed();
  }
 }
 function summary(){
  if(!navigator.onLine)return '网络已断开，暂停主线排序';
  if(problem)return problem;
  if(!market)return '正在核对涨停池…';
  if(!fresh())return '快照待更新，暂停主线排序';
  if(!market.ready)return '正在统计近 5 日概念…';
  return '';
 }
 const dateText=()=>market?lowScan.iso(market.date).slice(5)+' '+(market.live?'盘中':'收盘')+' · '+market.stamp+' 核对':'';
 const leaderText=()=>market?.leaders.length?market.leaders.map(h=>h.name).join('、'):market?.rows.length?'仅首板':'暂无涨停';
 function paintBars(){
  for(const box of document.querySelectorAll('[data-ladder-bar]')){
   box.hidden=replay();
   if(replay())continue;
   const info=summary(),m=market;
   const heads=m?.leaders||[];
   const hot=m?.ready?[...m.groups.values()].filter(g=>g.hot).sort(compare):[];
   const highlight=hot.filter(g=>g.heads.length);
   const line=info||(highlight.length?'最高板涉及主线 · '+highlight.slice(0,3).map(g=>g.label).join(' / '):
     hot.length?'活跃主线 · '+hot.slice(0,3).map(g=>g.label).join(' / '):'近 5 日暂无达标主线');
   const content=`<span class="tier-caption"><span>连板梯队</span><small>${dateText()}</small><b>查看全部 ›</b></span>
    ${m?`<span class="tier-overview"><strong>${heads.length?m.top+' 板':'—'}</strong><span>${esc(leaderText())}</span>
    <small>连板 ${m.rows.filter(s=>s.board>1).length}　首板 ${m.rows.filter(s=>s.board===1).length}</small></span>`:''}
    <span class="tier-line">${esc(line)}</span>`;
   if(box.last!==content){box.innerHTML=content;box.last=content}
  }
 }
 const titleFor=n=>n===1?'首板':n+' 连板';
 function memberButton(s){
  return `<button type="button" class="tier-member" data-ladder-code="${s.code}"><b>${esc(s.name)}</b><small>${esc(s.sector||s.code)} · ${s.first?s.first.slice(0,2)+':'+s.first.slice(2,4):'—'}</small></button>`;
 }
 function tableRows(set){
  return set.map(g=>`<div class="heat-row"><b>${esc(g.label)}</b><span>${g.days} 天 · ${g.distinct} 股</span><span class="heat-seq">${g.counts.slice().reverse().map(n=>'<i>'+n+'</i>').join('')}</span></div>`).join('');
 }
 function paintLadder(){
  const slot=$('ladderDetail');
  if(!slot)return;
  const m=market,issue=summary();
  const note=issue?`<div class="rule">${issue} ${!loading&&navigator.onLine?'<button class="text" data-reload-ladder>重新加载</button>':''}</div>`:'';
  if(!m||replay()){slot.innerHTML=note;return}
  const levels=[...new Set(m.rows.map(s=>s.board))],hot=[...m.groups.values()].filter(g=>g.hot).sort(compare);
  const leads=m.leaders.map(h=>{
   const related=[...m.groups.values()].filter(g=>g.heads.some(x=>x.code===h.code)).sort(compare);
   const same=related.filter(g=>g.hot);
   const all=related.filter(g=>!g.hot).map(g=>g.label);
   const report=m.ready?(same.length?'主线重合 · '+same.slice(0,4).map(g=>g.label).join(' / ')+(same.length>4?' 等 '+same.length+' 项':''):'暂无概念满足当前主线条件'):'';
   return `<button class="tier-lead" data-ladder-code="${h.code}"><span><strong>${m.top} 板　${esc(h.name)}</strong>　${h.code}　${esc(h.sector)} ›</span>
    ${report?'<b>'+esc(report)+'</b>':''}<span>${esc(all.slice(0,3).join(' · ')||'点开查看概念和公告')}${all.length>3?' 等 '+all.length+' 项':''}</span></button>`;
  }).join('');
  const html=`<div class="line"><b>${dateText()}</b><small>东方财富 · 沪深涨停池</small></div>
   <p class="hint">含创业板、科创板，剔除 ST、退市及 N/C 标识。按最高连续涨停数列出全部并列股。盘中开板会改变梯队。</p>
   ${note}${leads||'<p>当前样本没有二板及以上股票。</p>'}
   ${hot.length?`<h3>近 5 日主线 · 涨停家数</h3><div class="heat-dates">${m.samples.slice().reverse().map(d=>lowScan.iso(d).slice(5)).join('　')}</div>${tableRows(hot.slice(0,6))}
   ${hot.length>6?'<details data-heat-more><summary>其余 '+(hot.length-6)+' 条主线</summary>'+tableRows(hot.slice(6))+'</details>':''}`:''}
   <p class="hint">从左至右由早到晚。主线取热度前 6。近 5 日至少 2 天有涨停，涉及至少 3 股，最近一日至少 2 股涨停。按东方财富当前精准概念统计，剔除部分宽泛标签。</p>
   <details class="tier-method"><summary>主线热度和排序怎么算</summary><p class="hint">按从早到晚的涨停家数乘 1、2、3、4、5 后相加，每天最多计 6 家，每个有涨停的交易日另加 2 分。先取热度前 6，展示时优先列出最高板涉及的主线。相同竞价状态下，优先与最高板重合的主线，其次是其他主线。每股只看最高优先级的一项。复盘保留原顺序。</p></details>
   <h3>连板分布 · 点股票看概念、事件和 K 线</h3>
   ${levels.map(level=>{const group=m.rows.filter(s=>s.board===level);
    return `<details class="tier-level" data-tier="${level}" ${level>1?'open':''}><summary>${titleFor(level)}　${group.length} 只</summary><div>${group.map(memberButton).join('')}</div></details>`}).join('')}
    <p class="hint">卡片时间为首次封板。梯队展示市场表现，个股风险见详情。</p>`;
  if(slot.last===html)return;
  const prior=new Map([...slot.querySelectorAll('details')].map(el=>[el.dataset.tier||'more',el.open]));
  slot.innerHTML=html;slot.last=html;
  for(const el of slot.querySelectorAll('details')){
   const key=el.dataset.tier||'more';
   if(prior.has(key))el.open=prior.get(key);
  }
 }
 function openLadder(scroll=0){
  modal('市场最高板 · 连板梯队','<section id="ladderDetail"></section>',true);
  paintLadder();$('dialog').scrollTop=scroll;
  $('ladderDetail').onclick=e=>{
   if(e.target.closest('[data-reload-ladder]')){refresh(true);return}
   const code=e.target.closest('[data-ladder-code]')?.dataset.ladderCode;
   const s=market?.rows.find(r=>r.code===code);
   if(!s)return;
   const y=$('dialog').scrollTop,m=market;
   modal(s.name+' '+code+' · '+titleFor(s.board),`<div class="line"><button class="text" id="backTier">‹ 返回连板梯队</button><b>${dateText()}</b></div>
    <div class="rule">${esc(s.sector)} · ${titleFor(s.board)}　首次封板 ${s.first?s.first.slice(0,2)+':'+s.first.slice(2,4):'—'}　开板 ${s.breaks??'—'} 次</div>
    <div id="ladderRisk" data-code="${code}"></div><section id="trend"></section>`,true);
   $('backTier').onclick=()=>openLadder(y);
   riskCheck.ensure([s]);showRisk();
   mountDaily($('trend'),s,false,lowScan.iso(m.date));
  };
 }
 function showRisk(){
  const box=$('ladderRisk');
  if(box&&$('dialog').open)box.innerHTML=riskCheck.markup(riskCheck.readRisk({code:box.dataset.code}));
 }


 const stories=new Map();
 let scheduled=0;
 function schedule(){
  if(!scheduled)scheduled=setTimeout(()=>{scheduled=0;changed()},150);
 }
 function ingest(rows){
  for(const n of rows){
   if(!n?.id||!stillTracked(n)||typeof n.title!=='string'||typeof n.detail!=='string')continue;
   stories.set(n.id,n);
  }
  if(stories.size>6500)for(const [id,s] of stories)if(!stillTracked(s)||stories.size>6500)stories.delete(id);
 }
 const linkOut=(url,title)=>`<a href="${url}" target="_blank" rel="noopener noreferrer">${esc(title)} ↗</a>`;
 const cleanConcept=label=>label.replace(/[（(].*$/,'').replace(/概念$/,'').trim().toUpperCase();
 function related(stock,tags,cut){
  const until=cut?localTime(cut):Date.now(),storyRows=[],seen=new Set();
  const freshAt=s=>typeof s==='string'&&until-localTime(s)>=0&&until-localTime(s)<TRACK_MS;
  const code=stock.code,name=stock.name?.normalize('NFKC').trim();
  const labels=tags.filter(t=>t.precise&&!general.test(t.label)).map(t=>[t.label,cleanConcept(t.label)])
    .filter(([,k])=>k.length>=2&&!/^(?:金融|农业|军工|通信|医药|消费|科技|投资|改革|化工|电力|汽车|银行|新能源|环保|数字|教育|创新)$/.test(k));
  const match=(text,k)=>/^[A-Z0-9]+$/.test(k)?text.split(/[^A-Z0-9]+/).includes(k):text.includes(k);
  const notices=riskCheck.recent?.(code)||[];
  for(const n of notices){
   if(!freshAt(n.display_time?.slice(0,19))||!/^AN\d{12,24}$/.test(n.art_code))continue;
   const title=String(n.title);
   storyRows.push({stamp:n.display_time.slice(0,19),label:'公司公告',level:4,title,risk:caution.test(title),url:'https://pdf.dfcfw.com/pdf/H2_'+n.art_code+'_1.pdf',stars:0});
  }
  for(const n of [...events,...feed,...stories.values()]){
   if(!freshAt(n.stamp)||!n.title)continue;
   const key=cleanTitle(n.title);
   if(seen.has(key))continue;
   seen.add(key);
   const title=n.title.normalize('NFKC'),full=(title+' '+(n.detail||'')).normalize('NFKC');
   const direct=name&&name!==code&&name.length>=3&&full.includes(name);
   const tagged=n.tickers?.includes(code);
   const manual=!n.id&&n.codes?.includes(code);
   const link=n.links?.find(l=>l.code===code);
   const upper=title.toUpperCase();
   const exact=labels.find(([,term])=>match(upper,term));
   if(!direct&&!tagged&&!manual&&!exact&&!link)continue;
   const role=direct?companyAction(name,full):{};
   const clarify=direct&&(role.deny||/未取得|澄清|不涉及|尚未|不属实|暂无|未签署|未参与/.test(n.title));
   const risk=n.risk||caution.test(n.title);
   const label=manual?'手动关联':clarify?'公司澄清':direct?'原文点名':tagged?'资讯标注':exact?'概念 · '+exact[0]:link.kind;
   const reason=clarify?'原文涉及否认或澄清，请核对具体表述。':role.evidence||(!direct&&!tagged&&!exact?link?.reason:'');
   const level=direct||manual?4:tagged?3:exact?2:1;
   const url=/^\d{12,24}$/.test(n.id)?'https://finance.eastmoney.com/a/'+n.id+'.html':'';
   const stars=n.stars||gradeStory(n,[],null)[0];
   storyRows.push({stamp:n.stamp,label,level,title:n.title,risk,url,reason,stars,topic:exact?.[0]});
  }
  const byTitle=new Set();
  return storyRows.sort((a,b)=>b.level-a.level||Number(b.risk)-Number(a.risk)||b.stars-a.stars||b.stamp.localeCompare(a.stamp))
   .filter(r=>{const k=cleanTitle(r.title);if(byTitle.has(k))return false;byTitle.add(k);return true});
 }
 function paintNews(slot,stock,tags,cut){
  const box=slot.querySelector('.theme-news');
  const rows=related(stock,tags,cut);
  const card=r=>`<article class="theme-story"><div><b>${esc(r.label)}</b>${r.risk?'<strong class="risk">风险观察</strong>':''}${r.stars?'<small>'+importance[r.stars]+'</small>':''}<time>${esc(r.stamp.slice(5,16))}</time></div>
   ${r.url?linkOut(r.url,r.title):esc(r.title)}${r.reason?'<small>'+esc(r.reason)+'</small>':''}</article>`;
  const status=!navigator.onLine||newsState==='error'?'快讯暂未更新':historyState==='pending'?'正在补查快讯…':historyState==='partial'?'部分历史快讯缺失':newsState==='wait'?'正在读取快讯…':'';
  const more=rows.length>3?`<details><summary>展开更多消息 · 共 ${rows.length} 条</summary>${rows.slice(3,18).map(card).join('')}${rows.length>18?'<p class="hint">按关联度展示前 18 条。</p>':''}</details>`:'';
  const html=`<div class="concept-heading"><strong>近期事件 · 近 72 小时</strong><span>${cut?'截至 '+esc(cut.slice(5,16)):esc(status||'东方财富 · 北京时间')}</span></div>
   ${rows.slice(0,3).map(card).join('')||'<p class="hint">当前可用资料中暂未匹配到相关事件。</p>'}${more}
   <small>${cut?'仅展示本机已取得的截止日前资料。':''}公告和点名消息优先。概念关联来自标题匹配，无法据此确认股价涨跌原因。</small>`;
  if(box.last===html)return;
  const opened=box.querySelector('details')?.open;
  box.innerHTML=html;box.last=html;
  if(opened&&box.querySelector('details'))box.querySelector('details').open=true;
 }
 let plans=[];
 function setPlan(rows){
  const update=rows.map(s=>({code:s.code,name:s.name,state:s.decision.state}));
  if(JSON.stringify(update)!==JSON.stringify(plans)){
   plans=update;
   $('stockContext')?.update?.();
  }
 }
 function paintComparison(slot,stock,review){
  const box=slot.querySelector('.theme-compare'),c=stock.code;
  if(review){box.innerHTML='<small>概念为当前归属。上日复盘不使用当前主线排序。</small>';return}
  const info=summary();
  if(info){box.textContent=info;box.last='';return}
  const leader=market.leaders.some(s=>s.code===c),signalsFor=signals(c);
  const hot=signalsFor.filter(g=>g.hot),same=signalsFor.filter(g=>shared(g,c).length);
  const top=market.leaders.length?market.top+' 板 · '+leaderText():leaderText();
  const line=leader?'市场最高板 · '+top:'对照最高板 · '+top;
  const groups=leader?signalsFor:[...new Set([...same,...hot])].sort(compare);
  const fmt=g=>`<div class="overlap-group"><b>${esc(g.label)}</b> ${g.hot?'主线':leader?'其他概念':'仅概念重合'}${shared(g,c).length?' · '+esc(shared(g,c).map(h=>h.name).join('、')):''}<small>${esc(explainGroup(g))}</small></div>`;
  const extra=groups.length>3?`<details><summary>更多关联 ${groups.length-3} 项</summary>${groups.slice(3).map(fmt).join('')}</details>`:'';
  const comparePlans=leader?plans.filter(s=>s.code!==c&&!['stop','unknown'].includes(s.state)).map(s=>{
   const common=signals(s.code).filter(g=>g.heads.some(h=>h.code===c));
   return common.length?`<button class="pair-plan" data-plan-peer="${s.code}"><b>${esc(s.name)} ›</b> ${esc(common.map(g=>g.label+(g.hot?'（主线）':'')).join('、'))}</button>`:'';
  }).join(''):'';
  const direct=leader?related(stock,current(c)?.tags||[],'').filter(n=>n.level===4):[];
  const explicit=direct.filter(n=>n.topic);
  const verification=leader?`<div class="theme-evidence">${explicit.length?'近 72 小时点名报道同时提到 '+esc([...new Set(explicit.map(n=>n.topic))].join('、'))+'，详见近期事件。':'近 72 小时已匹配的点名消息未明确提及这些概念，涨停原因待核。'}${direct.some(n=>n.label==='公司澄清'||n.risk)?'<b>有澄清或风险消息，请优先核对原文。</b>':''}</div>`:'';
  const status=!leader&&market.leaders.length&&!same.length?(!current(c)?.tags&&!market.members.has(c)?'个股概念待核对':'未发现与最高板重合的精准概念。'):'';
  const html=`<div class="concept-heading"><strong>${esc(line)}</strong><span>${dateText()}</span></div>
    ${status?'<small>'+status+'</small>':''}${groups.slice(0,3).map(fmt).join('')}${extra}
    ${verification}${leader?'<p><b>次日计划 · 共同概念</b></p>'+(comparePlans||'<small>已核对的计划标的中暂未找到共同概念。</small>'):''}
    <small>${hot.length?'同等条件下优先比较与最高板重合的主线。':'当前没有匹配到达标主线。'}仅作题材对照。</small>`;
  if(box.last===html)return;
  const opened=box.querySelector('details')?.open;box.innerHTML=html;box.last=html;
  if(opened&&box.querySelector('details'))box.querySelector('details').open=true;
 }
 function mount(root,stock,offline,through,extra,signal){
  if(offline||replay())return;
  const slot=document.createElement('section');
  slot.id='stockContext';slot.setAttribute('aria-label','主线概念与近期事件');
  slot.innerHTML=`<div class="context-tools"><b>题材与事件</b><button type="button" class="text" data-story-jump>近期事件 ↓</button><button type="button" class="text" data-chart-jump>分时与 K 线 ↓</button></div>
   <div class="theme-compare"></div><div id="planConcepts"></div><div class="theme-news"></div>`;
  root.before(slot);
  const cut=extra.review&&through?through+' 09:25:00':'';
  const panel=$('planConcepts');
  Object.assign(panel.dataset,{code:stock.code,sector:stock.sector||'',selectedLabel:extra.concept||''});
  const jump=target=>{
   const dlg=$('dialog');
   dlg.scrollTop+=target.getBoundingClientRect().top-dlg.getBoundingClientRect().top-dlg.querySelector('.modalHead').offsetHeight-6;
  };
  slot.querySelector('[data-chart-jump]').onclick=()=>jump(root);
  slot.querySelector('[data-story-jump]').onclick=()=>jump(slot.querySelector('.theme-news'));
  function update(){
   if(signal.aborted||!slot.isConnected||!$('dialog').open)return;
   const entry=current(stock.code);
   if(!entry&&navigator.onLine)ensure([stock]);
   if(panel.entry!==entry||!panel.childElementCount||panel.snapshot!==market){
    panel.entry=entry;panel.snapshot=market;paint(panel);
   }
   paintComparison(slot,stock,extra.review);
   paintNews(slot,stock,entry?.tags||[],cut);
  }
  slot.addEventListener('click',e=>{
   const peer=e.target.closest('[data-plan-peer]');
   if(peer&&typeof tradePlan!=='undefined')tradePlan.openCode(peer.dataset.planPeer);
  });
  slot.update=update;
  ensure([stock]);update();
  if(!historyRun&&stories.size<=80&&navigator.onLine&&!document.hidden&&historyState!=='done'&&Date.now()-lastAttempt>60000)fillHistory(true);
  for(const event of ['risk-updated','radar-render','radar-status','themes-news'])document.addEventListener(event,update,{signal});
  const expire=setInterval(update,30000);
  signal.addEventListener('abort',()=>clearInterval(expire),{once:true});
 }
 function start(){
  for(const selector of ['#indexTape','#planStatus','#boardRules','#launchModes']){
   const el=document.querySelector(selector);
   if(!el)continue;
   const btn=document.createElement('button');btn.type='button';btn.dataset.ladderBar='';
   btn.className='tier-bar';btn.onclick=()=>openLadder();
   el.after(btn);
  }
  paintBars();refresh();
  document.addEventListener('risk-updated',showRisk);
  $('refresh').addEventListener('click',()=>{
   for(const [c,e] of cache)if(!e.tags)cache.delete(c);
   refresh(true);
  });
  window.addEventListener('offline',()=>{run?.abort();changed()});
  window.addEventListener('online',()=>refresh(true));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){changed();refresh()}});
  document.addEventListener('radar-settings',()=>{if(replay()){run?.abort();market=null;paintBars()}else refresh(true)});
  setInterval(()=>{
   if(document.hidden||replay())return;
   if(settings.rate&&(period()==='盘中'||period()==='午休'&&now().slice(11,16)==='11:31'||market?.live&&period()==='休市'||market?.day!==day()||problem||!fresh()||now().slice(11,16)==='15:01'))refresh();
   if(!fresh()&&market&&!problem&&!loading){problem='快照待更新，暂停主线排序';changed()}
  },30000);
 }
 document.addEventListener('DOMContentLoaded',start,{once:true});
 return {preview,ensure,mount,ingest,rank,byPriority,priority,badge,setPlan,analyze,auctionMembers,planContext};
})();

