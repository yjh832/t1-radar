'use strict';
// Public market data is fetched by the browser. No account, images or notes enter requests.
const liveMarket=(()=>{
 const cache=new Map();
 function memo(key,ms,load){
  const item=cache.get(key);
  if(item&&item.until>Date.now())return item.task;
  const task=load().catch(err=>{if(cache.get(key)?.task===task)cache.delete(key);throw err});
  cache.set(key,{until:Date.now()+ms,task});
  if(cache.size>120)cache.delete(cache.keys().next().value);
  return task;
 }
 async function request(url,signal,charset=''){
  const ctl=new AbortController(),stop=()=>ctl.abort();
  if(signal?.aborted)stop();
  signal?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,12000);
  try{
   const resp=await fetch(url,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:ctl.signal});
   if(!resp.ok)throw Error('行情源未响应');
   return charset?new TextDecoder(charset).decode(await resp.arrayBuffer()):await resp.json();
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop)}
 }
 const sym=c=>(c==='index'?'sh000001':(/^(4|8|92)/.test(c)?'bj':/^[69]/.test(c)?'sh':'sz')+c);
 const num=n=>n!=null&&n!==''&&Number.isFinite(Number(n))?Number(n):null;
 const stampOk=t=>/^\d{14}$/.test(t);
 async function quotes(codes,signal){
  const raw=await request('https://qt.gtimg.cn/q='+codes.map(sym).join(','),signal,'gb18030');
  const result={};
  for(const part of raw.split(';')){
   const f=part.trim().split('~');
   if(!codes.includes(f[2])||!stampOk(f[30])||!(+f[3]>0&&+f[4]>0))continue;
   const s={name:f[1],stamp:f[30]};
   for(const [k,i] of Object.entries({price:3,prev:4,open:5,vol:6,bid:9,change:32,high:33,low:34,amount:37,turn:38,cap:47,ratio:49}))s[k]=num(f[i]);
   // Five levels of resting orders, separate from executed lots.
   s.bids=[9,11,13,15,17].map(i=>[num(f[i]),num(f[i+1])]);
   s.asks=[19,21,23,25,27].map(i=>[num(f[i]),num(f[i+1])]);
   result[f[2]]=s;
  }
  if(!Object.keys(result).length)throw Error('未取得报价');
  return result;
 }
 async function news(size,cursor,signal){
  const payload=await request('https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_news724&fastColumn=102&pageSize='+size+'&sortEnd='+encodeURIComponent(cursor)+'&req_trace=',signal);
  const list=payload.data?.fastNewsList||[],rows=[];
  for(const n of list){
   const stamp=n.showTime,id=String(n.code);
   if(!n.title||!/^\d{12,24}$/.test(id)||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(stamp))continue;
   const tickers=[...new Set((n.stockList||[]).flatMap(x=>{
    const m=String(x).match(/^[01]\.((?:00|30|60|68|43|83|87|92)\d{4})$/);
    return m?[m[1]]:[];
   }))];
   rows.push({id,stamp,title:String(n.title).trim(),detail:String(n.summary||'').trim(),tickers,flagged:String(n.titleColor)==='3'});
  }
  if(!rows.length)throw Error('快讯暂时不可用');
  if(size===80)return rows;
  const cutoff=bjStamp(Date.now()-TRACK_MS),next=String(payload.data.sortEnd||'');
  const complete=rows.some(n=>n.stamp<=cutoff);
  return {rows:rows.filter(n=>n.stamp>cutoff),cursor:!complete&&/^\d{13,22}$/.test(next)&&next!==cursor?next:'',complete};
 }

 async function eastDaily(code,count){
  const sec=code==='index'?'1.000001':(sym(code).startsWith('sh')?'1.':'0.')+code;
  const payload=await request('https://push2his.eastmoney.com/api/qt/stock/kline/get?secid='+sec+
   '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&klt=101&fqt=1&end=20500101&lmt='+count);
  const d=payload?.data;
  if(payload?.rc!==0||d?.code!==sec.slice(2)||Number(d.market)!==+sec[0]||!Array.isArray(d.klines))throw Error('日线不可用');
  return {arr:d.klines.map(line=>line.split(',')),source:'东方财富 · 前复权'};
 }
 async function qqDaily(code,count,base='https://proxy.finance.qq.com/ifzqgtimg'){
  const key=sym(code);
  const payload=await request(base+'/appstock/app/fqkline/get?param='+key+',day,,,'+count+',qfq');
  const obj=payload.data[key],arr=obj.qfqday||obj.day;
  return {arr,source:obj.qfqday?'腾讯 · 前复权':'腾讯 · 日线原价'};
 }
 async function rawDaily(code,count,host='https://proxy.finance.qq.com/ifzqgtimg'){
  const key=sym(code);
  const payload=await request(host+'/appstock/app/kline/kline?param='+key+',day,,,'+count+',');
  return {arr:payload.data[key].day,source:'腾讯 · 不复权'};
 }
 const rawFeeds=[rawDaily,(code,count)=>rawDaily(code,count,'https://web.ifzq.gtimg.cn')];
 const adjustedFeeds=[qqDaily,eastDaily,(code,count)=>qqDaily(code,count,'https://web.ifzq.gtimg.cn')];
 // Avoid retrying an unavailable feed for every stock during the same scan.
 const retryAfter=new Map();
 function series(code,count=520){
  return memo('k'+code+':'+count,code==='index'?45000:90000,async()=>{
   const feeds=code==='index'?[...rawFeeds,...adjustedFeeds]:[...adjustedFeeds,...rawFeeds];
   const ready=feeds.filter(fn=>(retryAfter.get(fn)||0)<=Date.now());
   const order=ready.concat(feeds.filter(fn=>!ready.includes(fn)));
   for(const sourceFn of order){
    try{
     const {arr,source}=await sourceFn(code,count);
     const rows=arr.filter(r=>/^\d{4}-\d\d-\d\d$/.test(r[0])&&r.length>=6).map(r=>[r[0],...r.slice(1,6).map(num)]).filter(r=>r.slice(1).every(Number.isFinite));
     if(!rows.length)throw Error('日线缺失');
     retryAfter.delete(sourceFn);
     return {rows,source};
    }catch{retryAfter.set(sourceFn,Date.now()+90000)}
   }
   throw Error('日线暂时不可用');
  });
 }
 const sessionDays=async()=> (await series('index',12)).rows.map(r=>r[0]);
 function pool(date,kind='ZT'){
  return memo('pool'+kind+date,150000,async()=>{
   let d;
   for(const sort of ['fbt%3Aasc','zdp%3Aasc','amount%3Adesc']){
    try{
     const raw=await request('https://push2ex.eastmoney.com/getTopic'+kind+'Pool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1000&sort='+sort+'&date='+date);
     const value=raw?.data;
     if(raw?.rc===0&&Array.isArray(value?.pool)&&/^\d{8}$/.test(value.qdate)&&String(value.qdate)>=date
        &&value.tc===value.pool.length&&new Set(value.pool.map(x=>x.c)).size===value.tc){
      d=value;break;
     }
    }catch{}
   }
   if(!d)throw Error('涨停数据不完整');
   d.pool.sort((a,b)=>(a.fbt-b.fbt)||String(a.c).localeCompare(String(b.c)));
   const rows=[];
   const time=v=>{
    const t=String(v).padStart(6,'0');
    return /^\d\d[0-5]\d[0-5]\d$/.test(t)&&((t>='092500'&&t<='113000')||(t>='130000'&&t<='150000'))?t:null;
   };
   const pos=v=>num(v)>=0?num(v):null;
   for(const x of d.pool){
    if(!/^(00|60|30|68)\d{4}$/.test(x.c)||!x.n||/ST|退|^[NC]/i.test(x.n.replace(/\s/g,'')))continue;
    if(kind==='ZB'){rows.push({code:x.c});continue}
    if(!Number.isInteger(x.lbc)||x.lbc<1||!(x.p>0))throw Error('不完整的连板数据');
    rows.push({code:x.c,name:String(x.n),board:x.lbc,price:x.p/1000,sector:String(x.hybk||''),turn:pos(x.hs),
     amount:pos(x.amount),fund:pos(x.fund),breaks:pos(x.zbc),first:time(x.fbt),last:time(x.lbt)});
   }
   return {rows,date:String(d.qdate)};
  });
 }
 async function boards(review,signal){
  const instant=now(),today=instant.slice(0,10).replaceAll('-',''),clock=instant.slice(11,16);
  const days=(await sessionDays()).map(d=>d.replaceAll('-','')).sort();
  const closed=days.filter(d=>d<today||d===today&&clock>='15:01');
  const base=closed[closed.length-(review?2:1)],recent=closed[closed.length-1];
  if(!base)throw Error('交易日未确认');
  const source=await pool(base);
  if(source.date>today||source.date>recent&&(source.date!==today||clock>='15:01'))throw Error('交易日尚未同步');
  const rows=source.rows.map(s=>({...s})),first=rows.filter(x=>x.board===1);
  const live=today>base&&clock>='09:25'&&![0,6].includes(new Date(instant.slice(0,10)).getUTCDay());
  let target=review?recent:'';
  const q={};
  if(review||live){
   for(let i=0;i<first.length;i+=80){
    if(signal?.aborted)throw Error('已取消');
    try{Object.assign(q,await quotes(first.slice(i,i+80).map(s=>s.code),signal))}catch{}
   }
  }
  if(!review&&live&&(days.includes(today)||Object.values(q).some(s=>s.stamp>=today+'092500'))){
   if(clock>='15:01')throw Error('等待收盘数据');
   target=today;
  }
  const valid=s=>target&&s?.stamp.slice(0,8)===target&&s.stamp.slice(8)>=(review?'150000':'092500')&&s.vol>0&&s.open>0;
  const wins=new Map();
  let broken;
  if(review){
   const final=await pool(target);
   if(rows.length&&JSON.stringify(source.rows)===JSON.stringify(final.rows))throw Error('交易日数据重复');
   for(const s of final.rows)wins.set(s.code,s);
   const missing=first.filter(s=>!valid(q[s.code]));
   if(missing.length){
    try{broken=new Set((await pool(target,'ZB')).rows.map(r=>r.code))}catch{}
    const worker=async()=>{
     while(missing.length&&!signal?.aborted){
      const {code}=missing.shift();
      try{
       const {rows,source}=await series(code,8);
       const at=d=>rows.find(r=>r[0].replaceAll('-','')===d);
       const prev=at(base)?.[2],v=at(target);
       if(prev>0&&v&&v[5]>0)q[code]={prev,price:v[2],open:v[1],high:v[3],change:(v[2]/prev-1)*100,vol:v[5],stamp:target+'150000',daily:source};
      }catch{}
     }
    };
    await Promise.all(Array.from({length:4},worker));
   }
  }
  let checks=0,bad=0;
  for(const r of first){
   const s=q[r.code],win=wins.get(r.code);
   r.outcome=target?'unknown':'wait';
   if(review&&win?.board===2)r.outcome='promoted';
   if(!valid(s))continue;
   checks++;
   if(Math.abs(s.prev-r.price)>.005){bad++;r.outcome='unknown';continue}
   Object.assign(r,{gap:+((s.open/s.prev-1)*100).toFixed(6),change:s.change,stamp:s.stamp,daily:s.daily||false});
   if(review&&win&&(win.board!==2||Math.abs(win.price-s.price)>.005)){r.outcome='unknown';continue}
   if(s.cap>s.prev&&s.high>0){
    const sealed=s.price===s.cap;
    if(review)r.outcome=sealed!==!!win?'unknown':sealed?'promoted':s.high>=s.cap?'broken':'miss';
    else r.outcome=sealed?'sealed':s.high>=s.cap?'opened':'trading';
   }else if(review&&!win&&broken)r.outcome=broken.has(r.code)?'broken':'miss';
  }
  if(checks&&bad>checks/2)throw Error('交易日期或价格不匹配');
  return {review,base,target,rows,checked:now().slice(11),cachedDates:[]};
 }
 return async (url,init={})=>{
  const [path,args]=url.split('?'),params=new URLSearchParams(args),signal=init.signal;
  const codes=(params.get('codes')||'').split(',');
  if(path==='news')return news(80,'',signal);
  if(path==='news-page')return news(200,params.get('cursor')||'',signal);
  if(path==='session-days')return sessionDays();
  if(path==='boards')return boards(params.get('view')==='review',signal);
  if(codes.length>100||!codes.every(c=>/^[036489]\d{5}$/.test(c)))throw Error('无效的证券代码');
  if(path==='quotes')return quotes(codes,signal);
  if(path==='daily')return series(codes[0]);
  if(path==='scan-bars')return series(codes[0],135);
  if(path==='recent-bars')return (await series(codes[0],12)).rows;
  throw Error('数据源不可用');
 };
})();
