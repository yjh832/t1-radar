'use strict';
// Dates below use Beijing civil time. The latest risk and a historical replay have
// different cutoffs. Never use an after-close announcement to grade that morning.
const riskCheck=(()=>{
 const clock=()=>new Date(Date.now()+28800000).toISOString().slice(0,19).replace('T',' ');
 const iso=s=>s.length===8?s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6,8):s.slice(0,10);
 const shift=(s,n)=>new Date(Date.parse(iso(s))+n*86400000).toISOString().slice(0,10);
 const dayKey=s=>s.slice(0,10).replaceAll('-','');
 const reviewCut=d=>d?.review&&d.target?iso(d.target)+' 09:25:00':'';
 const okCode=c=>/^(00|60|30|68)\d{4}$/.test(c);
 const validDate=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d));
 const num=n=>typeof n==='number'&&Number.isFinite(n);
 const st=name=>/^(?:(?:XD|XR|DR|[NCS])*[*＊﹡]?ST|退|风险警示)|退$/i.test(String(name||'').normalize('NFKC').replace(/\s/g,''));
 const timeOf=r=>String(r.display_time||'').slice(0,19);
 const dated=r=>/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(timeOf(r))?timeOf(r):'';
 const ttl=180000;
 const results=new Map(),filings=new Map(),reports=new Map(),pending=new Map();
 let signalTimer;
 function notify(){
  if(signalTimer)return;
  signalTimer=setTimeout(()=>{signalTimer=null;document.dispatchEvent(new Event('risk-updated'))},120);
 }
 const noticeRules=[
  ['风险警示或退市事项',/风险警示|退市风险|可能.{0,10}退市|终止上市|强制退市|退市整理|暂停上市|撤销上市|面值退市/],
  ['监管立案或处罚',/立案(?:告知|通知|调查|决定|书)|证监.{0,18}立案|被.{0,24}立案|涉嫌.{0,16}违法|行政处罚|证监.{0,15}调查|调查通知书|市场禁入|刑事拘留|留置调查|财务造假|虚假记载/],
  ['审计或信披异常',/非标准.{0,10}审计|非标意见|保留意见|否定意见|无法表示意见|持续经营.{0,12}不确定性|内部控制.{0,12}(?:重大缺陷|失效)|会计差错更正|财务造假|无法.{0,12}披露.{0,8}(?:年度|半年度|季度)报告|未能按期披露|延期披露.{0,8}(?:年度|半年度|季度)报告/],
  ['资金占用或违规担保',/违规担保|违规对外担保|非经营性资金占用.{0,10}(?:整改|清偿|归还)|资金被占用|占用公司资金|控股股东.{0,8}违规占用/],
  ['偿债或经营异常',/破产(?:重整|清算|申请)|被申请.{0,6}重整|预重整|债务逾期|债券违约|主要银行账户.{0,8}冻结|主要资产.{0,10}查封|主要业务.{0,6}停顿|全面停产/],
  ['净资产风险',/(?:预计|期末|审计后).{0,12}净资产.{0,8}(?:为负|小于零|低于零)/],
  ['近期停牌事项',/停牌|暂停交易/,10]
 ];
 function evidence(r,cut){
  const t=dated(r),title=String(r.title||'').replace(/\s/g,'');
  if(!title||!t||t>cut||t.slice(0,10)<shift(cut,-365))return null;
  for(const [reason,pattern,days] of noticeRules){
   if(days&&t.slice(0,10)<shift(cut,-days))continue;
   if(pattern.test(title.replace(/无保留意见/g,'无保留结论')))return {reason,title,at:t,id:r.art_code};
  }
  if(/预亏|预计.{0,8}亏损|业绩预告.{0,10}亏损|预计.{0,5}续亏|业绩续亏|业绩首亏/.test(title))
   return {reason:'预亏公告',title,at:t,id:r.art_code,advisory:true};
  return null;
 }
 const fieldNames='SECURITY_CODE,SECURITY_NAME_ABBR,REPORT_DATE,NOTICE_DATE,UPDATE_DATE,REPORT_DATE_NAME,BPS,PARENTNETPROFIT,KCFJCXSYJLR,TOTALOPERATEREVE,PARENTNETPROFITTZ,MGJYXJJE,ZCFZL';
 function assessFinancial(list,cut){
  const usable=list.filter(x=>x&&validDate(String(x.NOTICE_DATE).slice(0,10))&&validDate(String(x.REPORT_DATE).slice(0,10))
    &&x.NOTICE_DATE.slice(0,10)<=cut.slice(0,10)&&x.REPORT_DATE.slice(0,10)<=x.NOTICE_DATE.slice(0,10))
    .sort((a,b)=>b.REPORT_DATE.localeCompare(a.REPORT_DATE));
  const last=usable[0],annual=usable.find(r=>r.REPORT_DATE.slice(5,10)==='12-31');
  const year=+cut.slice(0,4),md=cut.slice(5,10);
  const due=md>='11-01'?year+'-09-30':md>='09-01'?year+'-06-30':md>='05-01'?year+'-03-31':(year-1)+'-09-30';
  const minAnnual=(md>='05-01'?year-1:year-2)+'-12-31';
  const reasons=[],missing=[],warnings=[];
  if(!last||last.REPORT_DATE.slice(0,10)<due)missing.push('最新定期报告缺失或过期');
  if(!annual||annual.REPORT_DATE.slice(0,10)<minAnnual)missing.push('年报缺失或过期');
  for(const r of [...new Set([last,annual])]){
   if(!r)continue;
   const label=r.REPORT_DATE_NAME||r.REPORT_DATE.slice(0,10);
   if(String(r.UPDATE_DATE||'').slice(0,10)>cut.slice(0,10))missing.push(label+'存在截止日后的更新，原数据待核');
   if(![r.BPS,r.PARENTNETPROFIT,r.KCFJCXSYJLR,r.TOTALOPERATEREVE].every(num))missing.push(label+'关键财务指标不全');
   if(num(r.BPS)&&r.BPS<=0)reasons.push(label+'每股净资产非正');
   if(num(r.PARENTNETPROFIT)&&r.PARENTNETPROFIT<=0)warnings.push(label+(r.PARENTNETPROFIT<0?'归母亏损':'归母净利润为零'));
   if(num(r.KCFJCXSYJLR)&&r.KCFJCXSYJLR<=0)warnings.push(label+(r.KCFJCXSYJLR<0?'扣非亏损':'扣非净利润为零'));
   if(num(r.TOTALOPERATEREVE)&&r.TOTALOPERATEREVE<=0)reasons.push(label+'营业收入非正');
  }
  if(last){
   if(![last.MGJYXJJE,last.PARENTNETPROFITTZ].every(num))warnings.push('经营现金流或利润增速缺失');
   if(num(last.PARENTNETPROFITTZ)&&last.PARENTNETPROFITTZ<=-50&&num(last.MGJYXJJE)&&last.MGJYXJJE<0)
    warnings.push('归母净利润同比下降至少 50%，经营现金流为负');
  }
  return {last,annual,reasons,missing,warnings};
 }
 function judge({code,name,liveName,at,cut,notices,financial,quoteOk,complete}){
  const info=assessFinancial(financial||[],cut||at);
  const reasons=[],missing=[];
  if(st(name)||(!cut&&(st(liveName)||st(info.last?.SECURITY_NAME_ABBR))))reasons.push('股票名称含风险警示或退市标识');
  if(!cut&&!quoteOk)missing.push('最新有效报价待核');
  const hits=(notices||[]).map(r=>evidence(r,cut||at)).filter(Boolean).sort((a,b)=>b.at.localeCompare(a.at));
  for(const [reason] of noticeRules)if(hits.some(h=>h.reason===reason))reasons.push(reason);
  if(!complete)missing.push('近一年公告未核全');
  reasons.push(...info.reasons);missing.push(...info.missing);
  const warnings=[...new Set([...info.warnings,...hits.filter(h=>h.advisory).map(h=>h.reason)])];
  return {code,at,cut,reasons,hits,warnings,missing,last:info.last,annual:info.annual,
   status:reasons.length?'block':missing.length?'unknown':'pass'};
 }
 async function json(url){
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),10500);
  try{
   const r=await fetch(url,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:ctrl.signal});
   if(!r.ok)throw Error('数据暂不可用');
   return await r.json();
  }finally{clearTimeout(timer)}
 }
 async function disclosures(code,begin,end){
  const all=[],seen=new Set();
  let total=null;
  try{
   for(let page=1;page<=6;page++){
    const payload=await json('https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=100&page_index='+page+
     '&ann_type=A&stock_list='+code+'&begin_time='+begin+'&end_time='+end);
    const d=payload?.data;
    if(!Array.isArray(d?.list)||!Number.isInteger(d.total_hits)||d.total_hits<0)break;
    if(total!==null&&total!==d.total_hits)break;
    total=d.total_hits;
    if(!d.list.length&&total>0)break;
    for(const r of d.list){
     if(!r.codes?.some(s=>s.stock_code===code)||!r.title||!/^AN\d{12,24}$/.test(r.art_code)||!dated(r))throw Error('公告信息缺失');
     seen.add(r.art_code);all.push(r);
    }
    if(all.length>=total)return {all,complete:seen.size===total&&all.length===total};
   }
  }catch{}
  return {all,complete:false};
 }
 async function loadNotices(code,today){
  const existing=filings.get(code);
  const recent=existing&&existing.day===today&&Date.now()-existing.time<1800000;
  // Include next-dated announcements already displayed this evening, even before a name change.
  const x=await disclosures(code,shift(today,recent?-8:-410),shift(today,15));
  const all=new Map((existing?.all||[]).map(r=>[r.art_code,r]));
  for(const r of x.all)all.set(r.art_code,r);
  const merged=[...all.values()].filter(r=>dated(r).slice(0,10)>=shift(today,-415));
  const complete=x.complete&&merged.some(r=>dated(r).slice(0,10)>=shift(today,-365))&&(recent||x.all.length>0);
  if(complete)filings.set(code,{all:merged,time:recent?existing.time:Date.now(),day:today});
  return {notices:merged,complete};
 }
 async function loadFinance(codes,today){
  const need=codes.filter(code=>!reports.has(code)||reports.get(code).day!==today||Date.now()-reports.get(code).time>=900000);
  if(!need.length)return;
  const filter='(SECURITY_CODE in ('+need.map(k=>'"'+k+'"').join(',')+'))(REPORT_DATE>=\''+shift(today,-900)+'\')';
  const args=new URLSearchParams({reportName:'RPT_F10_FINANCE_MAINFINADATA',columns:fieldNames,filter,pageNumber:1,pageSize:50,
    sortColumns:'REPORT_DATE',sortTypes:-1,source:'WEB',client:'WEB'});
  try{
   const {result}=await json('https://datacenter-web.eastmoney.com/api/data/v1/get?'+args.toString().replaceAll('+','%20'));
   if(result?.pages!==1||!Array.isArray(result.data)||result.count!==result.data.length)throw Error('财报缺页');
   for(const code of need){
    const rows=result.data.filter(r=>r.SECURITY_CODE===code);
    if(rows.length)reports.set(code,{day:today,time:Date.now(),rows});
    else reports.delete(code);
   }
  }catch{for(const code of need)reports.delete(code)}
 }
 function readRisk(stock,d=null){
  const code=stock.code,cut=reviewCut(d),item=results.get(code);
  const empty={status:'unknown',code,cut,hits:[],reasons:[],missing:[pending.has(code)?'正在核查公告与财报':'资料待核']};
  if(!cut&&item?.current.status==='block')return item.current;
  if(st(stock.name)||(!cut&&st(stock.liveName)))return {...empty,status:'block',reasons:['风险警示或退市证券'],missing:[]};
  if(!item)return empty;
  const old=Date.now()-item.time;
  const invalid=old<0||old>=ttl||item.at.slice(0,10)!==clock().slice(0,10);
  if(!cut){
   const base=d?.target||d?.base;
   if(base&&(!item.quote?.stamp||item.quote.stamp.slice(0,8)<base))return {...empty,missing:['报价早于核查交易日']};
   if(invalid||d?.stale||d?.cachedDates?.length||navigator.onLine===false||pending.has(code))return {...empty,missing:[pending.has(code)?'正在更新公告与财报':!navigator.onLine?'离线，暂停入选':'行情或核查结果过期']};
   return item.current;
  }
  if(invalid||d?.stale||d?.cachedDates?.length||navigator.onLine===false||pending.has(code)||shift(cut,-365)<shift(item.at,-410))return empty;
  if(!item.history.has(cut)){
   // A revision received after the auction cannot grade that auction.
   const historical=item.financial.filter(r=>String(r.UPDATE_DATE||'').slice(0,10)<=cut.slice(0,10));
   const view=judge({...item,cut,name:stock.name,financial:historical});
   const laterRevision=item.financial.some(r=>String(r.NOTICE_DATE||'').slice(0,10)<=cut.slice(0,10)
    &&String(r.UPDATE_DATE||'').slice(0,10)>cut.slice(0,10)&&(!view.last||r.REPORT_DATE>=view.last.REPORT_DATE));
   if(laterRevision){
    view.missing.push('该期财报事后更新，无法核对原值');
    if(view.status==='pass')view.status='unknown';
   }
   item.history.set(cut,view);
  }
  return item.history.get(cut);
 }
 function assess(stock,d){
  const risk=readRisk(stock,d);
  const current=readRisk(stock);
  return {risk,current};
 }
 const tasks=[];
 let active=0;
 function pump(){
  while(active<4&&tasks.length){
   const task=tasks.shift();active++;
   task().finally(()=>{active--;pump()});
  }
 }
 async function ensure(items,force=false){
  if(replay()||document.hidden||navigator.onLine===false)return;
  const unique=[...new Map(items.filter(s=>s&&okCode(s.code)).map(s=>[s.code,s])).values()];
  const fresh=[],waits=[];
  for(const s of unique){
   if(pending.has(s.code)){waits.push(pending.get(s.code));continue}
   const item=results.get(s.code),age=item?Date.now()-item.time:Infinity;
   if(!force&&item&&age>=0&&age<(item.current.status==='unknown'?30000:ttl)&&item.at.slice(0,10)===clock().slice(0,10))continue;
   if(force)reports.delete(s.code);
   fresh.push(s);
  }
  const today=clock().slice(0,10);
  for(let i=0;i<fresh.length;i+=4){
   const batch=fresh.slice(i,i+4),codes=batch.map(s=>s.code);
   let shared;
   const market=()=>shared??=Promise.all([loadFinance(codes,today),query('quotes?codes='+codes.join(',')).catch(()=>({}))]);
   for(const stock of batch){
    const code=stock.code;
    const job=new Promise(done=>tasks.push(async()=>{
     try{
      const [{notices,complete},[,quotes]]=await Promise.all([loadNotices(code,today),market()]);
      const quote=quotes[code],at=clock(),financial=reports.get(code)?.rows||[];
      const item={code,name:quote?.name||stock.name,liveName:quote?.name,quote,quoteOk:!!(quote?.name&&quote.price>0&&/^\d{14}$/.test(quote.stamp)&&quote.stamp.slice(0,8)>=dayKey(shift(today,-12))&&quote.stamp.slice(0,8)<=dayKey(at)),at,notices,complete,financial,time:Date.now(),history:new Map()};
      item.current=judge(item);
      const previous=results.get(code);
      if(previous?.current.status==='block'&&item.current.status==='unknown')item.current={...previous.current,missing:item.current.missing};
      results.set(code,item);
     }catch{if(results.get(code)?.current.status!=='block')results.delete(code)}
     finally{pending.delete(code);notify();done()}
    }));
    pending.set(code,job);waits.push(job);
   }
  }
  if(fresh.length)notify();
  pump();await Promise.all(waits);
 }
 function note(r){
  if(!r?.warnings?.length)return '';
  const loss=r.warnings.some(w=>/亏损/.test(w)),forecast=r.warnings.includes('预亏公告');
  const label=loss?'财报亏损':forecast?'预亏公告':'财务提示';
  return `<span class="earn-note" title="${esc(r.warnings.join('、'))}">${label} · 仅提示</span>`;
 }
 const tag=r=>r.status==='pass'?'未命中剔除条件':r.status==='block'?'风险剔除':'待核实';
 const brief=r=>r.reasons[0]||r.missing[0]||'未命中筛查规则';
 const badge=r=>`<span class="risk-badge rb-${r.status}">${tag(r)}</span>`;
 const yuan=v=>!num(v)?'—':Math.abs(v)>=1e8?fixed(v/1e8)+' 亿':fixed(v/1e4)+' 万';
 function markup(r){
  const f=r.last,y=r.annual,openUrl='https://data.eastmoney.com/notices/stock/'+r.code+'.html';
  const ids=new Set();
  const links=r.hits.filter(h=>!h.advisory&&!ids.has(h.reason)&&ids.add(h.reason))
   .sort((a,b)=>r.reasons.indexOf(a.reason)-r.reasons.indexOf(b.reason)).slice(0,4);
  const advisory=r.hits.find(h=>h.advisory);
  if(advisory)links.push(advisory);
  const caseNotice=r.hits.find(h=>/立案/.test(h.title));
  if(caseNotice&&!links.includes(caseNotice))links.push(caseNotice);
  return `<div class="risk-detail rb-${r.status}"><div class="line"><strong>${r.cut?'开盘前已披露的信息':'当前基本面与公告'}</strong> ${badge(r)}</div>
    <p>${esc([...r.reasons,...r.missing].join('。')||'近一年公告标题及财报未命中当前剔除条件。仍需核实最新公告。')}</p>
    ${r.warnings?.length?`<div class="earn-box">${note(r)}<div>${esc(r.warnings.join('、'))}。不扣分，不影响筛选。</div></div>`:''}
    ${links.map(h=>`<a target="_blank" rel="noopener noreferrer" href="https://pdf.dfcfw.com/pdf/H2_${h.id}_1.pdf">${h.at.slice(0,10)} · ${esc(h.title)} ↗</a>`).join('')}
    ${f?`<p>${esc(f.REPORT_DATE_NAME)} · 营收 ${yuan(f.TOTALOPERATEREVE)} · 归母净利润 ${yuan(f.PARENTNETPROFIT)}（同比 ${pct(f.PARENTNETPROFITTZ)}） · 扣非 ${yuan(f.KCFJCXSYJLR)} · 每股净资产 ${fixed(f.BPS)} 元 · 每股经营现金流 ${fixed(f.MGJYXJJE)} 元</p>`:''}
    ${y&&y!==f?`<p>${esc(y.REPORT_DATE_NAME)} · 归母净利润 ${yuan(y.PARENTNETPROFIT)} · 扣非 ${yuan(y.KCFJCXSYJLR)} · 每股净资产 ${fixed(y.BPS)} 元</p>`:''}
    <small>${r.cut?'复盘截止 '+r.cut:r.at?'核查于 '+r.at:'数据未齐'}　<a target="_blank" rel="noopener noreferrer" href="${openUrl}">查公司公告 ↗</a></small></div>`;
 }
 const recent=code=>(results.get(code)?.notices||[]).map(({display_time,title,art_code})=>({display_time,title,art_code}));
 return {ensure,assess,readRisk,judge,brief,badge,tag,markup,st,note,recent};
})();
