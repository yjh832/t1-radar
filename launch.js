'use strict';
// Each run has one trading date. Daily position and prior performance end at T-1.
const lowScan=(()=>{
 const defaults={p60:40,p120:50,rise:3,volume:1.5,run:20};
 const fields=[['p60','60 日位置上限（%）',5,100,1],['p120','120 日位置上限（%）',5,100,1],
  ['rise','启动涨幅下限（%）',1,10,0.5],['volume','量比下限',0.5,8,0.1],['run','此前 20 日涨幅上限（%）',0,80,1]];
 const valid=p=>p&&fields.every(([k,,a,b,step])=>Number.isFinite(p[k])&&p[k]>=a&&p[k]<=b&&Math.abs(p[k]/step-Math.round(p[k]/step))<1e-6);
 const eligible=(code,name)=>/^(00|60|30|68)\d{4}$/.test(code)&&!!name&&!/ST|退|^[NC]/i.test(String(name).normalize('NFKC').replace(/\s/g,''));
 const inScope=(s,scope)=>scope==='all'||(scope==='main')===/^(00|60)/.test(s.code);
 const iso=k=>k.slice(0,4)+'-'+k.slice(4,6)+'-'+k.slice(6,8);
 const key=d=>d.replaceAll('-','');
 const cache=new Map();
 const tick=()=>Date.now();
 async function request(url,signal){
  const ctl=new AbortController(),stop=()=>ctl.abort();
  if(signal.aborted)throw Error('已取消');
  const timer=setTimeout(stop,9000);
  signal.addEventListener('abort',stop,{once:true});
  try{
   const r=await fetch(url,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:ctl.signal});
   if(!r.ok)throw Error('行情暂时没有响应');
   return await r.json();
  }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
 }
 function remember(id,value){
  if(cache.size>460)cache.delete(cache.keys().next().value);
  cache.set(id,value);return value;
 }
 async function pool(day,kind,anchor,signal,retry=0,ladder=false){
  const id=[anchor,kind,day,ladder].join(':');
  if(day!==anchor&&cache.has(id))return cache.get(id);
  const sort=retry===1?'zdp%3Aasc':retry===2?'amount%3Adesc':kind==='QS'?'zdp%3Adesc':'fbt%3Aasc';
  const url=`https://push2ex.eastmoney.com/getTopic${kind}Pool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1000&sort=${sort}&date=${day}`;
  const raw=await request(url,signal),d=raw?.data;
  if(raw?.rc!==0||String(d?.qdate)!==anchor||!Array.isArray(d?.pool)||d.tc!==d.pool.length||new Set(d.pool.map(x=>x.c)).size!==d.tc)throw Error('交易日或数据条数不一致');
  const items=[];
  for(const x of d.pool){
   if(!eligible(x.c,x.n))continue;
   if(kind==='ZT'&&!(Number.isInteger(x.lbc)&&x.lbc>0))throw Error('连板数缺失');
   const sector=String(x.hybk||'').trim();
   if(!ladder&&(!sector||sector==='-'))continue;
   const first=String(x.fbt||'').padStart(6,'0');
   items.push({code:x.c,name:x.n,sector,kind,board:x.lbc,limitPrice:kind==='ZT'?x.p/1000:null,first:/^\d{6}$/.test(first)&&first>='092500'&&first<='150000'?first:'',breaks:x.zbc});
  }
  items.sort((a,b)=>a.code.localeCompare(b.code));
  return day===anchor?items:remember(id,items);
 }
 async function mapLimited(items,n,signal,fn){
  const result=[];let cursor=0;
  const worker=async()=>{
   while(cursor<items.length&&!signal.aborted){
    const i=cursor++;
    try{result[i]=await fn(items[i],i)}catch{result[i]=null}
   }
  };
  await Promise.all(Array.from({length:Math.min(n,items.length)},worker));
  if(signal.aborted)throw Error('已取消');
  return result;
 }
 function themes(boards,pulse){
  const counts=new Map();
  boards.forEach((stocks,i)=>{
   for(const s of stocks){
    if(!counts.has(s.sector))counts.set(s.sector,{name:s.sector,counts:[0,0,0,0,0],codes:new Set()});
    const group=counts.get(s.sector);
    group.codes.add(s.code);group.counts[i]++;
   }
  });
  const rows=[];
  for(const {name,counts:v,codes} of counts.values()){
   const days=v.filter(Boolean).length,distinct=codes.size;
   const moving=pulse.get(name)?.size||0;
   if(days<2||distinct<3||!v[0]&&moving<2)continue;
   const heat=v.reduce((t,n,i)=>t+Math.min(n,6)*(5-i),0)+days*2+Math.min(moving,6);
   rows.push({name,counts:v,days,distinct,moving,heat});
  }
  return rows.sort((a,b)=>b.heat-a.heat||b.counts[0]-a.counts[0]||b.distinct-a.distinct||a.name.localeCompare(b.name,'zh'));
 }
 function history(rows,day,prev){
  const ordered=rows.filter(r=>Array.isArray(r)&&/^\d{4}-\d{2}-\d{2}$/.test(r[0])&&key(r[0])<day).slice(-120);
  if(ordered.length<120||key(ordered.at(-1)[0])!==prev)return null;
  if(ordered.some((r,i)=>r.length<6||i&&r[0]<=ordered[i-1][0]||
    !r.slice(1,6).every(v=>Number.isFinite(+v)&&+v>0)||+r[3]<Math.max(+r[1],+r[2])||+r[4]>Math.min(+r[1],+r[2])))return null;
  const close=+ordered.at(-1)[2];
  const pos=n=>{
   const sample=ordered.slice(-n);
   const high=Math.max(...sample.map(x=>+x[3])),low=Math.min(...sample.map(x=>+x[4]));
   return high>low?100*(close-low)/(high-low):NaN;
  };
  const p60=pos(60),p120=pos(120);
  if(![p60,p120].every(Number.isFinite))return null;
  return {p60,p120,run:100*(close/(+ordered.at(-21)[2])-1),close,
   short:ordered.slice(-9).reduce((t,v)=>t+Number(v[2]),0),
   bars:ordered.map(([date,o,c,h,l,v])=>({date,o:+o,c:+c,h:+h,l:+l,v:+v})),
   points:ordered.slice(-60).map(v=>+v[2])};
 }
 async function loadHistory(code,date,prev,signal){
  const id='k'+date+code;
  if(cache.has(id))return cache.get(id);
  const route=typeof liveMarket==='function'?'scan-bars':'daily';
  const data=await query(route+'?codes='+code+'&info=1',{signal});
  const h=history(data.rows,date,prev);
  return h?remember(id,{...h,priceBasis:data.source||''}):null;
 }
 function phase(date){
  const instant=now(),today=key(instant.slice(0,10)),t=instant.slice(11,16);
  if(date!==today)return 'close';
  if(t<'09:30')return 'open';
  if(t>='15:01')return 'close';
  if(t>='11:31'&&t<'13:00')return 'lunch';
  return 'live';
 }
 function validQuote(q,date,state){
  if(!q||!/^\d{14}$/.test(q.stamp)||!q.stamp.startsWith(date)||q.stamp.slice(8)<'093000')return false;
  if(![q.price,q.prev,q.open,q.high,q.low,q.vol,q.cap].every(x=>Number.isFinite(x)&&x>0)||
    q.cap<=q.prev||q.price>q.cap||q.high>q.cap||q.high<q.price||q.low>q.price||!Number.isFinite(q.change))return false;
  if(state==='close')return q.stamp.slice(8)>='150000';
  const stamp=Date.parse(iso(date)+'T'+q.stamp.slice(8,10)+':'+q.stamp.slice(10,12)+':'+q.stamp.slice(12)+'+08:00');
  const reference=state==='lunch'?Date.parse(iso(date)+'T11:30:00+08:00'):tick();
  return stamp<=tick()+60000&&reference-stamp<=180000;
 }
 function classify(s,q,past){
  if(!eligible(s.code,q.name)||past.has(s.code)||s.board>1)return 'skip';
  if(q.low===q.cap||q.price===q.cap&&s.first==='092500'&&s.breaks===0)return 'locked';
  if(q.price===q.cap)return s.kind==='ZT'&&s.board===1?'sealed':'wait';
  if(q.high===q.cap)return 'broken';
  if(s.kind==='ZT'||s.kind==='ZB')return 'wait';
  return 'early';
 }
 function reasons(s,p){
  const r=[];
  if(s.p60>p.p60)r.push('60 日位置偏高');
  if(s.p120>p.p120)r.push('120 日位置偏高');
  if(s.run>p.run)r.push('前 20 日涨幅过大');
  if(s.change<p.rise)r.push('涨幅不足');
  if(s.ratio<p.volume)r.push('量比不足');
  if(s.price<=s.ma10)r.push('未站上 10 日线');
  return r;
 }
 // Pattern screens use closed sessions for volume tests, then today's price for proximity.
 function setupFor(mode,s,h,anchor,state){
  if(!h?.bars||h.bars.length<120||!Number.isFinite(s.price)||s.price<=0||s.high>=s.cap||s.change<=-5)return null;
  const past=h.bars,finished=state==='close';
  const recent=past.slice(-5),avg=recent.reduce((n,d)=>n+d.v,0)/5;
  if(s.price<s.prev&&s.vol>=avg*1.5)return null;
  const ceil120=Math.max(...past.map(d=>d.h)),floor120=Math.min(...past.map(d=>d.l));
  if(!(ceil120>floor120))return null;
  const level=x=>100*(x-floor120)/(ceil120-floor120);
  if(mode==='base'){
   const t=dailyAnalysis.boxSetup(past,s.price);
   if(!t?.active||level(s.price)>70||s.low<t.floor||s.high>t.ceil*1.03)return null;
   return {name:'长期横盘蓄势',trigger:t.ceil,floor:t.floor,distance:t.distance,
    stats:`60 日振幅 ${fixed(100*t.width,1)}% · 上涨日均量是下跌日的 ${fixed(t.ratio)} 倍`,
    detail:`前 60 日箱体 ${fixed(t.floor)}～${fixed(t.ceil)}，近 20 日低点没有明显下移。上行日均量是下行日的 ${fixed(t.ratio)} 倍。观察能否放量收过箱顶并回踩守住，跌破箱底则失效。量价无法确认资金身份。`};
  }
  if(mode!=='pull'||!anchor||anchor.board!==1||anchor.age<3||anchor.age>10)return null;
  const at=past.findIndex(d=>key(d.date)===anchor.date);
  if(at<20||past.length-at!==anchor.age)return null;
  const base=past[at],start=past[at-1],after=past.slice(at+1);
  if(!Number.isFinite(anchor.limitPrice)||Math.abs(base.c-anchor.limitPrice)>.011||Math.abs(base.c-base.h)>.011||
     base.h===base.l||level(start.c)>50||level(s.price)>80||base.c<=start.c)return null;
  const top=Math.max(...past.slice(at).map(d=>d.h));
  const floor=Math.min(...after.map(d=>d.l));
  const peak=past.slice(at).findIndex(d=>d.h===top),trough=1+after.findIndex(d=>d.l===floor);
  if(peak>=trough)return null;
  const retrace=1-floor/top,distance=top/s.price-1;
  if(retrace<.025||retrace>.12||floor<base.l||s.low<base.l||s.price<floor||s.price<start.c||
     distance<0||distance>.08||!after.some((d,i)=>d.c<(after[i-1]||base).c))return null;
  const last2=after.slice(-2),ratio=(last2[0].v+last2[1].v)/(2*base.v);
  if(ratio>.6||last2.some(d=>d.v>.8*base.v)||finished&&s.price<s.prev&&s.vol>.8*base.v)return null;
  return {name:'涨停后缩量回调',trigger:top,floor,distance,
   stats:`${anchor.age} 日前首板 · 回撤 ${fixed(100*retrace,1)}% · 两日均量为首板 ${fixed(100*ratio,0)}%`,
   detail:`${base.date} 首板后回撤 ${fixed(100*retrace,1)}%，截至昨收近两日均量为首板的 ${fixed(100*ratio,0)}%。观察能否放量收过 ${fixed(top)}，若收盘跌破回调低点 ${fixed(floor)} 则失效。`};
 }
 async function scan(scope,signal,progress,mode='first'){
  const today=day();
  const days=[...new Set((await query('session-days',{signal})).map(key))].filter(k=>/^\d{8}$/.test(k)&&k<=today).sort().reverse();
  const date=days[0],state=phase(date);
  if(days.length<(mode==='pull'?11:6)||state==='open'||Date.parse(iso(today))-Date.parse(iso(date))>12*DAY_MS)throw Error('等待交易日和首笔行情同步');
  const pattern=mode!=='first';
  const boardJobs=days.slice(0,mode==='pull'?11:6).map(d=>[d,'ZT']);
  const extraJobs=days.slice(0,5).flatMap(d=>[[d,'QS'],[d,'ZB']]);
  const jobs=mode==='pull'?boardJobs:[...boardJobs,...extraJobs];
  const groups=await mapLimited(jobs,3,signal,async ([d,k])=>{
   for(let attempt=0;attempt<3;attempt++){
    try{return await pool(d,k,date,signal,attempt)}catch(e){
     if(signal.aborted||attempt===2)throw e;
     await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
    }
   }
  });
  const boards=groups.slice(0,boardJobs.length),extra=groups.slice(boardJobs.length);
  if(boards.some(a=>!a)||mode!=='pull'&&(!extra[0]||!extra[1]))throw Error('涨停池或强势股池未同步，请稍后刷新');
  if(boards.some((a,i)=>i&&a.length>=3&&a.map(s=>s.code).join()===boards[i-1].map(s=>s.code).join()))throw Error('相邻交易日数据重复');
  const past=new Set(boards.slice(1).flat().map(s=>s.code));
  const poolByCode=new Map();
  for(const a of [...extra.slice(2).reverse(),extra[0],extra[1],boards[0]]){
   for(const s of a||[])poolByCode.set(s.code,a===boards[0]||a===extra[1]||a===extra[0]?s:{...s,kind:'previous',first:'',breaks:null});
  }
  const anchors=new Map();
  if(mode==='pull'){
   for(let age=1;age<boards.length;age++)for(const s of boards[age]){
    if(!anchors.has(s.code))anchors.set(s.code,{...s,age,date:days[age]});
   }
   poolByCode.clear();
   const currentCodes=new Set(boards[0].map(s=>s.code));
   for(const [code,s] of anchors){
    if(s.age<3||s.board!==1||currentCodes.has(code)||!inScope(s,scope))continue;
    poolByCode.set(code,{...s,first:'',kind:'previous'});
   }
  }else if(mode==='base'){
   for(const s of boards.slice(1).flat()){
    if(!poolByCode.has(s.code))poolByCode.set(s.code,{...s,first:'',kind:'previous'});
   }
  }
  const universe=[...poolByCode.values()];
  progress('正在核对 '+universe.length+' 只股票的涨幅和封板状态');
  const chunks=[];
  for(let i=0;i<universe.length;i+=75)chunks.push(universe.slice(i,i+75).map(x=>x.code).join(','));
  const quotes=Object.assign({},...await mapLimited(chunks,3,signal,c=>query('quotes?codes='+c,{signal})));
  const pulse=new Map(),poolRows=[];
  let invalid=0,locked=0,repeat=0;
  for(const stock of universe){
   const q=quotes[stock.code];
   if(!validQuote(q,date,state)){invalid++;continue}
   if(!eligible(stock.code,q.name))continue;
   if(q.change>=3){
    if(!pulse.has(stock.sector))pulse.set(stock.sector,new Set());
    pulse.get(stock.sector).add(stock.code);
   }
   if(!inScope(stock,scope))continue;
   if(pattern){
    if(q.high<q.cap&&q.change>-5&&q.change<8&&Number.isFinite(q.ratio))
     poolRows.push({...stock,...q,status:'pattern'});
    continue;
   }
   const status=classify(stock,q,past);
   if(status==='skip'){repeat++;continue}
   if(status==='locked'){locked++;continue}
   if(status==='wait'||!Number.isFinite(q.ratio)){invalid++;continue}
   if(q.change<1)continue;
   poolRows.push({...stock,...q,status});
  }
  if((!universe.length&&mode!=='pull')||universe.length&&invalid>=universe.length)throw Error('没有同一交易日的有效报价');
  const lines=themes(boards.slice(0,5),pulse),bySector=new Map(lines.map(l=>[l.name,l]));
  const scanList=poolRows.filter(s=>bySector.has(s.sector));
  let inspected=0;
  progress('正在核查 '+scanList.length+' 只主线股的启动前位置');
  const rows=await mapLimited(scanList,3,signal,async s=>{
   const h=await loadHistory(s.code,date,days[1],signal);
   if(!h||Math.abs(h.close-s.prev)>0.011)return null;
   inspected++;
   const setup=pattern?setupFor(mode,s,h,anchors.get(s.code),state):null;
   if(pattern&&!setup)return false;
   const basis=[...h.bars,{date:iso(date),o:s.open,c:s.price,h:s.high,l:s.low,v:s.vol}];
   const preview=typeof dailyAnalysis==='undefined'?null:dailyAnalysis.analyze(prepareDaily(basis.map(b=>[b.date,b.o,b.c,b.h,b.l,b.v]),iso(date)),basis.length-1,state!=='close');
   const shape=preview?preview.shape.name+' · '+preview.verdict:'';
   return {...s,...h,setup,shape,line:bySector.get(s.sector),ma10:(h.short+s.price)/10};
  });
  if(scanList.length&&!inspected)throw Error('日线和昨收未核对成功，暂不展示候选');
  return {date,state,mode,inspected,days:days.slice(0,5),lines,scope,rows:rows.filter(Boolean),seen:universe.length,partial:extra.filter(x=>!x).length,
   invalid:invalid+rows.filter(x=>x==null).length,checked:now(),time:tick(),locked,repeat};
 }
 return {pool,mapLimited,defaults,fields,valid,scan,reasons,iso,phase,history,themes,classify,validQuote,setupFor};
})();

(()=>{
 const {valid,defaults,fields,reasons,iso}=lowScan;
 const panel=$('launch'),status=$('launchStatus'),body=$('launchBody'),select=$('launchScope'),search=$('launchQuery');
 const saved=read('launchRules',null);
 let rules=valid(saved)?saved:defaults,scope=read('launchScope',read('boardScope','main'));
 if(!['main','growth','all'].includes(scope))scope='main';
 select.value=scope;
 let job=null,model=null,timer=null,sector='',filter='early',current=[],error='',lastStart=0;
 const active=()=>location.hash==='#launch'&&!document.hidden&&!replay();
 const screens={first:'首板启动',pull:'缩量回调',base:'横盘蓄势'};
 let mode='first';
 const fullTitles={early:'未触板',sealed:'已封首板',broken:'炸板',block:'风险剔除',unknown:'待核实',other:'未达标'};
 const patterns={pattern:'形态入选',block:'风险剔除',unknown:'待核实'};
 let titles=fullTitles;
 const briefState=s=>s.setup?s.setup.name:s.status==='early'?'未触板':s.status==='broken'?'触板回落':model.state==='close'?'收盘首板':'盘中首封 / 回封';
 const pc=n=>fixed(n,1)+'%';
 const stamp=t=>t.slice(0,2)+':'+t.slice(2,4)+':'+t.slice(4,6);
 function ruleLine(){
  $('launchModes').innerHTML=Object.entries(screens).map(([k,v])=>`<button data-scan-mode="${k}" aria-pressed="${mode===k}">${v}</button>`).join('');
  $('launchEdit').hidden=mode!=='first';
  if(mode!=='first'){
   $('launchRules').innerHTML=mode==='pull'?
    '<span><b>涨停后缩量回调</b> 3～10 个交易日前首板 · 回撤 2.5%～12%</span><span>前两日均量 ≤ 首板 60% · 距前高 ≤ 8%</span>':
    '<span><b>长期横盘蓄势</b> 前 60 日箱体振幅 ≤ 22% · 距箱顶 ≤ 7%</span><span>涨日均量 ≥ 跌日 1.2 倍 · 量价无法确认主力建仓</span>';
   return;
  }
  $('launchRules').innerHTML=`<span><b>启动前</b> 60 日位置 ≤ ${rules.p60}% · 120 日 ≤ ${rules.p120}% · 20 日涨幅 ≤ ${rules.run}%</span>
   <span><b>当日</b> 涨幅 ≥ ${rules.rise}% · 量比 ≥ ${rules.volume} · 站上 10 日线</span>`;
 }
 function help(){
  modal('首板低位发掘 · 筛选说明',`<h3>先找近期有持续性的行业</h3>
   <p>按沪深涨停池行业归类，近 5 个交易日含当日至少 2 天有涨停，合计至少 3 只不同股票。当天还需有涨停，或样本中至少 2 只上涨 3% 及以上。行业是题材热度的参考，同一行业可能有不同催化因素。</p>
   <p>行业按涨停家数加权，近到远权重为 5、4、3、2、1，每天最多计 6 家。再加活跃天数的两倍和当日涨幅至少 3% 的样本数（最多 6 家）。图表按时间从左到右排列。</p>
   <h3>涨停后缩量回调</h3>
   <p>取最近一次涨停在 3～10 个交易日前的首板股。板前收盘在近 120 日区间下半部，现价位置 ≤ 80%。要求首板有换手，回调低点不破板日低点，有收跌日。从板日以来最高价到板后最低价回撤 2.5%～12%。前两日均量 ≤ 板日 60%，单日各 ≤ 80%，现价距前高 ≤ 8%。观察放量突破，跌破回调低点则失效。</p>
   <h3>长期横盘蓄势</h3>
   <p>在近期强势、炸板和涨停样本里找前 60 日最高价与最低价之比 ≤ 1.22、首尾收盘变化 ≤ 10% 的股票。近 20 日低点较此前 40 日低点下移不超过 1%，上涨日和下跌日各至少 4 天，涨日均量 ≥ 跌日均量 1.2 倍。现价在箱体上半部，距箱顶 ≤ 7%，120 日位置 ≤ 70%。这些是量价特征，不能确认特定资金正在建仓。</p>
   <p>两组均限近期主线，要求当日涨跌幅在 −5% 和 8% 之间、尚未触板，剔除放量下跌。距离按参考价相对现价计算，越近越优先。新组独立使用上述条件和重大风险核查，样本有限。</p>
   <h3>首板启动 · 看启动前的位置与今日量价</h3>
   <p>扫描东方财富近 5 个交易日的强势股、炸板股和当日涨停股，样本有限。沪深 A 股排除 ST、退市标记、N/C 新股、前 5 个交易日涨停过的股票、连板和一字封死。只核查涨幅至少 1% 的股票。范围选择仅影响个股。</p>
   <p>位置 =（昨收 − 区间最低价）÷（区间最高价 − 区间最低价）。计算使用截至上个交易日的 60 及 120 根有效日线。20 日涨幅同样截至昨收。今日量比取腾讯行情，10 日均线含最新价。低位不等于低估。</p>
   <h3>区分未触板、封板和炸板</h3>
   <p>最高价低于涨停价才能进入「未触板」。触板后回落进入「炸板」。仅当现价等于涨停价且涨停池确认首板，才列为「已封首板」。盘中状态可能变化，休市页展示收盘结果，不能还原日内首次信号。</p>
   <p>财报亏损、预亏只标记。沿用一进二重大风险核查，立案、处罚、ST、非标审计、退市等风险剔除，资料不全暂停入选。公告标题可能漏报或误判。同一阶段优先显示与最高板重合的活跃主线，其次看其他达标主线，再按原有行业和形态条件排列。</p>
   <div class="action"><button data-close>关闭</button>${mode==='first'?'<button class="accent" id="scanConfig">调整条件</button>':''}</div>`);
  if($('scanConfig'))$('scanConfig').onclick=edit;
 }
 function edit(){
  modal('调整首板低位发掘',`<form id="scanForm"><div class="details">${fields.map(([k,title,min,max,step])=>`<label>${title}<input name="${k}" type="number" inputmode="decimal" value="${rules[k]}" min="${min}" max="${max}" step="${step}" required></label>`).join('')}</div>
   <p class="hint">只调整本浏览器的低位发掘条件。主线、10 日线和重大风险检查始终生效。</p>
   <div id="scanIssue" role="alert" class="error"></div><div class="action"><button type="button" id="scanReset" class="text">恢复默认值</button><button type="button" data-close>取消</button><button class="accent">保存并筛选</button></div></form>`);
  const form=$('scanForm');
  $('scanReset').onclick=()=>{for(const [k] of fields)form.elements[k].value=defaults[k]};
  form.onsubmit=e=>{
   e.preventDefault();
   const next=Object.fromEntries(fields.map(([k])=>[k,form.elements[k].valueAsNumber]));
   if(!valid(next)||!save('launchRules',next)){$('scanIssue').textContent='请检查取值或本机存储。';return}
   rules=next;filter='early';sector='';search.value='';ruleLine();closeDialog();render();
  };
 }
 function tinyChart(s){
  const points=s.points,lo=Math.min(...points),hi=Math.max(...points);
  const line=points.map((v,i)=>fixed(100*i/(points.length-1),1)+','+fixed(28-25*(v-lo)/(hi-lo||1),1)).join(' ');
  return `<svg class="scan-chart" viewBox="0 0 100 31" role="img" aria-label="截至昨收的近60日收盘价"><polyline points="${line}" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.5"/></svg>`;
 }
 function themeHtml(line){
  const values=[...line.counts].reverse(),peak=Math.max(...values,1);
  return `<button data-line="${esc(line.name)}" aria-pressed="${line.name===sector}" class="scan-line">
   <strong>${esc(line.name)}</strong><small>${line.days} 天 · ${line.distinct} 股</small>
   <span class="scan-bars">${values.map((n,i)=>`<span title="${iso(model.days[4-i])} 涨停 ${n} 家"><i style="height:${n?Math.max(3,Math.round(n*19/peak)):1}px"></i>${n}</span>`).join('')}</span></button>`;
 }
 function card(s){
  const tag=s.group==='block'||s.group==='unknown'?riskCheck.brief(s.risk):s.fails[0];
  return `<button class="scan-card scan-${s.group}" data-low="${s.code}">
   <span class="scan-top"><strong>${esc(s.name)}</strong><small>${s.code}</small><b>${fixed(s.price)}</b>${ink(s.change)}</span>
   <span class="scan-tags"><span class="category">${esc(s.sector)}</span><span>${briefState(s)}</span>${riskCheck.note(s.risk)}</span>
   ${!tag&&typeof stockThemes!=='undefined'?stockThemes.badge(s.code):''}
   <span class="scan-values"><span><small>60 日位置</small><b>${pc(s.p60)}</b></span><span><small>120 日位置</small><b>${pc(s.p120)}</b></span><span><small>量比</small><b>${fixed(s.ratio)}</b></span>${tinyChart(s)}</span>
   ${s.setup?`<span class="scan-evidence">${esc(s.setup.stats)}<br>突破参考 ${fixed(s.setup.trigger)} · 距离 ${pc(s.setup.distance*100)} · 支撑 ${fixed(s.setup.floor)}</span>`:''}
   ${!tag&&typeof tradePlan!=='undefined'?`<span class="plan-inline">${esc(tradePlan.inline(s,model.date))}</span>`:''}
   ${s.shape&&!tag?`<span class="scan-shape">${esc(s.shape)}${model.state==='close'?'':' · 未收盘'}</span>`:''}
   ${tag?`<span class="scan-reason">${titles[s.group]} · ${esc(tag)}</span>`:''}
   <span class="scan-bottom"><small>此前 20 日 ${pct(s.run)}　${s.first?'首触 '+stamp(s.first):'距涨停 '+pc(100*(s.cap/s.price-1))}</small><span>依据与 K 线 ›</span></span></button>`;
 }
 function list(){
  if(!model)return;
  const term=search.value.toUpperCase().replace(/\s/g,'');
  const subset=current.filter(s=>(!sector||s.sector===sector)&&(!term||(s.code+s.name+s.sector).toUpperCase().replace(/\s/g,'').includes(term)));
  const counts=k=>subset.filter(s=>s.group===k).length;
  $('launchTabs').innerHTML=Object.entries(titles).map(([k,v])=>`<button data-stage="${k}" aria-pressed="${filter===k}">${v} <b>${counts(k)}</b></button>`).join('');
  const shown=subset.filter(s=>s.group===filter);
  if(typeof stockThemes!=='undefined'&&stockThemes.rank(shown,s=>!s.fails.length&&s.risk.status==='pass')&&!['block','unknown','other'].includes(filter))shown.sort(stockThemes.byPriority);
  $('launchCount').textContent=(sector||'全部主线')+' · '+titles[filter]+' '+shown.length;
  const other=Object.keys(titles).find(k=>k!==filter&&counts(k));
  const msg=term&&!subset.length?'当前范围没有匹配的股票。':filter==='early'?model.state==='close'?'收盘时暂无符合条件的未触板股。':'当前没有符合条件的未触板股。':'当前范围暂无此类股票。';
  $('launchList').innerHTML=shown.length?shown.map(card).join(''):`<div class="scan-empty">${msg}${other?`<button class="text" data-stage="${other}">查看${titles[other]} ${counts(other)} 只 →</button>`:''}</div>`;
 }

 function detailUpdate(){
  const slot=$('scanDetail');
  if(!slot||!$('dialog').open)return;
  const s=current.find(x=>x.code===slot.dataset.code);
  if(!s||!model||slot.dataset.date!==model.date||error){slot.textContent='行情已更新或暂不可用，请返回列表重新核对。';return}
  const facts=[['昨收 · 60 日位置',pc(s.p60)],['昨收 · 120 日位置',pc(s.p120)],['此前 20 日涨幅',pct(s.run)],['量比',fixed(s.ratio)],['10 日均线',fixed(s.ma10)],['涨停价',fixed(s.cap)]];
  const html=`<div class="line"><b>${esc(s.sector)} · ${briefState(s)}</b><span>${fixed(s.price)}　${ink(s.change)}</span></div>
   <p>${iso(model.date)} ${stamp(s.stamp.slice(8))}　${s.first?'首次触板 '+stamp(s.first):'日内最高 '+fixed(s.high)}　${s.group==='other'?esc(s.fails.join('、')):titles[s.group]}</p>
   <div class="factset">${facts.map(x=>metric(...x)).join('')}</div>
   ${s.setup?`<p class="scan-evidence">${esc(s.setup.detail)}</p>`:''}
   <p>${esc(s.priceBasis)}${/不复权|日线原价/.test(s.priceBasis)?' · 除权除息可能影响低位判断':''}</p>
   <p>${esc(s.line.name)}近 5 日有 ${s.line.days} 天出现涨停，共 ${s.line.distinct} 只不同股票。样本中当日涨幅至少 3% 的有 ${s.line.moving} 只。</p>
   <div class="scan-counts">${model.days.map((d,i)=>`<div>${iso(d).slice(5)}<b>${s.line.counts[i]} 家</b></div>`).reverse().join('')}</div>
   ${!s.fails.length&&typeof tradePlan!=='undefined'?`<p class="plan-inline">${esc(tradePlan.inline(s,model.date))}　<a href="#plan" data-close>看次日计划 ›</a></p>`:''}
   ${riskCheck.markup(s.risk)}`;
  if(slot.last!==html){slot.innerHTML=html;slot.last=html}
 }
 function detail(s){
  riskCheck.ensure([s]);
  modal(s.name+' '+s.code+' · 低位发掘',`<div id="scanDetail" data-code="${s.code}" data-date="${model.date}"></div>
   <section id="trend" aria-label="日 K 线"></section><div class="action"><button data-close>返回列表</button></div>`,true);
  render();mountDaily($('trend'),s,false,iso(model.date),{launch:true});
 }
 function render(force=false){
  if(panel.hidden||!model||error||replay()){detailUpdate();return}
  if(!navigator.onLine||model.state==='live'&&Date.now()-model.time>185000){
   fail('最新报价暂不可用，已暂停显示候选。');return;
  }
  const seed=model.rows.map(s=>({...s,fails:s.setup?[]:reasons(s,rules)}));
  const opened=$('dialog').open&&$('scanDetail')?.dataset.code;
  riskCheck.ensure(seed.filter(s=>!s.fails.length||s.code===opened),force);
  current=seed.map(s=>{
   const risk=riskCheck.readRisk(s,{base:model.date});
   const group=s.fails.length?'other':risk.status==='pass'?s.status:risk.status;
   return {...s,risk,group};
  }).sort((a,b)=>(a.setup&&b.setup?a.setup.distance-b.setup.distance:0)||b.line.heat-a.line.heat||a.sector.localeCompare(b.sector,'zh')||a.p60-b.p60||b.ratio-a.ratio||a.code.localeCompare(b.code));
  if(typeof tradePlan!=='undefined')tradePlan.collectLow(model,current);
  if(sector&&!model.lines.some(x=>x.name===sector))sector='';
  const lines=$('launchLines');
  const left=lines.scrollLeft;
  const lineHtml=`<button data-line="" class="scan-line scan-all" aria-pressed="${!sector}">全部<b>${model.lines.length}</b>个行业</button>`+model.lines.map(themeHtml).join('');
  if(lines.last!==lineHtml){lines.innerHTML=lineHtml;lines.scrollLeft=left;lines.last=lineHtml}
  $('launchDate').textContent=iso(model.date)+' · '+({live:'盘中扫描',lunch:'午间快照',close:'收盘观察'})[model.state];
  if(!job)status.textContent=`${model.checked.slice(11)} 核对 · 样本 ${model.seen} 只 · ${model.state==='close'?'休市数据':settings.rate?'前台每 '+settings.rate+' 秒检查':'手动刷新'}${model.partial?' · 部分历史池缺失':''}`;
  const rawCount=model.rows.filter(s=>/不复权|日线原价/.test(s.priceBasis)).length;
  $('launchFoot').textContent=`近 5 日强势股、炸板股和当日涨停股合并去重。前 5 日涨停或连板排除 ${model.repeat} 只，一字封死排除 ${model.locked} 只，行情或历史不足 ${model.invalid} 只。折线截至昨收。${rawCount?rawCount+' 只使用不复权日线，除权除息可能影响位置和涨幅。':''}${model.state==='close'?'收盘结果不能还原盘中首次信号。':''}`;
  if(mode!=='first')$('launchFoot').textContent=`${mode==='pull'?'近 10 个交易日涨停样本':'近 5 日强势、炸板和涨停样本'} · 核对主线股 ${model.inspected} 只 · 行情或历史不足 ${model.invalid} 只。折线截至昨收。${rawCount?'部分日线未复权，除权除息可能影响筛选。':''}`;
  body.hidden=false;list();detailUpdate();
 }
 function fail(text){
  error=text;current=[];body.hidden=true;
  status.innerHTML=esc(text)+' <button class="text" id="scanRetry">重试</button>';
  $('scanRetry').onclick=()=>update(true);
  $('launchDate').textContent='暂停筛选';detailUpdate();
 }
 function cancel(){
  job?.abort();job=null;
 }
 async function update(force=false){
  if(!active())return;
  if(!navigator.onLine){cancel();fail('网络已断开，已暂停筛选。');return}
  if(job&&!force)return;
  cancel();lastStart=Date.now();
  const controller=new AbortController();job=controller;
  const progress=text=>{if(job===controller&&!model)status.textContent=text+'…'};
  if(!model||force)status.textContent='核对交易日、涨停与强势股数据…';
  try{
   const result=await lowScan.scan(scope,controller.signal,progress,mode);
   if(job!==controller||!active())return;
   model=result;job=null;error='';render(force);
  }catch(e){
   if(controller.signal.aborted||job!==controller)return;
   fail(/^等待交易日|^涨停池|^相邻交易日|^没有同一|^日线/.test(e.message)?e.message:'行情未同步，暂不展示候选。');
  }finally{if(job===controller)job=null}
 }
 function activate(){
  panel.hidden=location.hash!=='#launch';
  clearInterval(timer);cancel();model=null;current=[];body.hidden=true;
  if(panel.hidden)return;
  $('board').dataset.returnView='next';
  $('footSource').textContent='东方财富行业与公告 · 腾讯行情 · 北京时间';
  $('explain').textContent='低位发掘说明';$('explain').onclick=help;
  $('launchDate').textContent='';ruleLine();
  if(replay()){status.textContent='截图复盘没有完整行情，请在设置中切换联网行情。';return}
  update();
  timer=setInterval(()=>{
   if(!active()||!settings.rate||job)return;
   const t=now().slice(11,16),weekday=![0,6].includes(new Date(now().slice(0,10)).getUTCDay());
   const market=weekday&&((t>='09:30'&&t<='11:32')||(t>='13:00'&&t<='15:03'));
   const due=(market?settings.rate:error?60:900)*1000;
   if(Date.now()-lastStart>=due)update();
  },1000);
 }
 select.onchange=()=>{
  scope=select.value;save('launchScope',scope);filter=mode==='first'?'early':'pattern';sector='';search.value='';activate();
 };
 $('launchModes').onclick=e=>{
  const key=e.target.closest('[data-scan-mode]')?.dataset.scanMode;
  if(!Object.hasOwn(screens,key)||key===mode)return;
  mode=key;titles=mode==='first'?fullTitles:patterns;
  filter=mode==='first'?'early':'pattern';sector='';search.value='';error='';activate();
 };
 $('launchHelp').onclick=help;$('launchEdit').onclick=edit;
 $('launchReview').onclick=()=>{$('board').dataset.returnView='review'};
 search.oninput=list;
 panel.addEventListener('click',e=>{
  const b=e.target.closest('[data-stage],[data-low],[data-line]');
  if(!b||!model)return;
  if(b.dataset.stage){filter=b.dataset.stage;render()}
  else if(b.dataset.low){const s=current.find(s=>s.code===b.dataset.low);if(s)detail(s)}
  else{sector=sector===b.dataset.line?'':b.dataset.line;search.value='';render()}
 });
 document.addEventListener('themes-updated',()=>{if(active()&&model&&!error&&!replay())list()});
 $('refresh').addEventListener('click',()=>update(true));
 document.addEventListener('risk-updated',e=>{if(active())render(e.detail?.force===true)});
 window.addEventListener('hashchange',activate);
 window.addEventListener('offline',()=>{if(!panel.hidden){cancel();fail('网络已断开，已暂停筛选。')}});
 document.addEventListener('radar-settings',activate);
 const resume=()=>{if(!panel.hidden){if(!active()){cancel();return}model=null;body.hidden=true;update()}};
 document.addEventListener('visibilitychange',resume);
 window.addEventListener('online',resume);window.addEventListener('pageshow',e=>{if(e.persisted)resume()});
 activate();
})();
