'use strict';
// Minute feed reports cumulative lots and turnover. Keep the regular session only.
const intraday=(()=>{
 const label=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);
 const time=t=>t.slice(0,2)+':'+t.slice(2);
 const symbol=code=>(/^(4|8|92)/.test(code)?'bj':/^[69]/.test(code)?'sh':'sz')+code;
 function parse(payload,sym,wanted){
  const item=payload?.data?.[sym],array=item?.data;
  const records=Array.isArray(array)?array:[array];
  const daily=records.filter(x=>x&&/^\d{8}$/.test(x.date)&&x.date<=day()&&(!wanted||x.date===wanted)).sort((a,b)=>b.date.localeCompare(a.date))[0];
  if(!Array.isArray(daily?.data))return null;
  const qt=item.qt?.[sym];
  const prev=Number(daily.prec||(qt?.[30]?.startsWith(daily.date)?qt[4]:0));
  if(!Number.isFinite(prev)||prev<=0)return null;
  const points=[];
  let lastLots=0,lastTime='';
  const maxTime=daily.date===day()?now().slice(11,16).replace(':',''):'1500';
  for(const row of daily.data){
   if(typeof row!=='string')continue;
   const [t,px,qty,cash]=row.trim().split(/\s+/);
   if(!/^\d\d[0-5]\d$/.test(t)||t>maxTime||t<=lastTime||t<'0930'||t>'1500'||t>'1130'&&t<'1300')continue;
   const price=Number(px),lots=Number(qty),total=Number(cash);
   if(!Number.isFinite(price)||price<=0||!Number.isFinite(lots)||lots<=0||lots<lastLots)continue;
   const index=Number(t.slice(0,2))*60+Number(t.slice(2))-(t<'1300'?570:660);
   const avg=Number.isFinite(total)&&total>0?total/(lots*100):null;
   points.push({t,index,price,avg,vol:lots-lastLots,move:(price/prev-1)*100});
   lastLots=lots;lastTime=t;
  }
  return points.length?{date:daily.date,prev,points}:null;
 }
 // Sina archives contain one header and 242 regular-session samples per day.
 function unpack(record,wanted){
  if(!Array.isArray(record)||record[0]!==wanted||wanted>=day())return null;
  const [,prev,rows]=record;
  if(!Number.isFinite(prev)||prev<=0||!Array.isArray(rows)||rows.length!==242)return null;
  const points=[];
  for(let i=0;i<rows.length;i++){
   const row=rows[i];
   if(!Array.isArray(row)||!row.every(Number.isFinite))return null;
   const [price,mean,volume]=row;
   if(price<0||volume<0||!Number.isFinite(volume)||!Number.isFinite(price))return null;
   if(price===0)continue;
   const m=i<121?570+i:780+i-121;
   const t=String(Math.floor(m/60)).padStart(2,'0')+String(m%60).padStart(2,'0');
   points.push({t,index:i<121?i:i-1,price,avg:mean>0?mean:null,vol:volume/100,move:(price/prev-1)*100});
  }
  if(points.length<2||!points.some(p=>p.vol>0)||points.at(-1).t!=='1500')return null;
  return {date:wanted,prev,points,source:'新浪历史分时'};
 }
 // Only the symbol and the year/month are sent to the isolated document.
 function archive(sym,month,signal){
  if(signal.aborted||!/^(?:sh|sz|bj)\d{6}$/.test(sym)||!/^20\d\d(?:0[1-9]|1[0-2])$/.test(month))return Promise.resolve([]);
  return new Promise(resolve=>{
   const frame=document.createElement('iframe');
   frame.hidden=true;frame.title='历史行情';frame.referrerPolicy='no-referrer';
   frame.setAttribute('sandbox','allow-scripts');
   frame.src='minutes.html?v=6#'+sym+'-'+month;
   const cancel=()=>finish([]),timer=setTimeout(cancel,10000);
   function finish(rows){
    clearTimeout(timer);window.removeEventListener('message',receive);
    signal.removeEventListener('abort',cancel);frame.remove();resolve(rows);
   }
   function receive(e){
    if(e.source!==frame.contentWindow||e.origin!=='null')return;
    const x=e.data;
    if(x?.type==='minute-archive'&&x.sym===sym&&x.month===month&&Array.isArray(x.rows)&&x.rows.length<=31)finish(x.rows);
   }
   window.addEventListener('message',receive);
   signal.addEventListener('abort',cancel,{once:true});
   document.body.append(frame);
  });
 }
 async function readMinute(sym,wanted,signal,cache,force){
  if(wanted&&!force&&cache.has(wanted))return cache.get(wanted);
  const dateAge=wanted?Date.parse(label(day()))-Date.parse(label(wanted)):0;
  if(wanted&&dateAge>10*86400000){
   const v=await older();
   if(v||signal.aborted||dateAge>18*86400000)return v;
  }
  async function older(){
   const rows=await archive(sym,wanted.slice(0,6),signal);
   if(signal.aborted)return null;
   let found=null;
   for(const row of rows){
    if(!Array.isArray(row)||!/^20\d{6}$/.test(row[0])||!row[0].startsWith(wanted.slice(0,6)))continue;
    const data=unpack(row,row[0]);
    if(!data)continue;
    if(data.date===wanted)found=data;
    if(!cache.has(data.date)||data.date===wanted)cache.set(data.date,data);
   }
   return found;
  }
  const path=wanted?'day/query':'minute/query';
  for(const host of ['https://proxy.finance.qq.com/ifzqgtimg','https://web.ifzq.gtimg.cn']){
   if(signal.aborted)return null;
   const ctl=new AbortController(),abort=()=>ctl.abort(),timer=setTimeout(abort,8000);
   signal.addEventListener('abort',abort,{once:true});
   try{
    const response=await fetch(host+'/appstock/app/'+path+'?code='+sym,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal});
    if(!response.ok)continue;
    const json=await response.json();
    if(signal.aborted)return null;
    const daily=json?.data?.[sym]?.data;
    if(Array.isArray(daily)){
     for(const d of daily){
      if(!/^\d{8}$/.test(d?.date)||d.date>=day())continue;
      const item=parse(json,sym,d.date);
      if(item)cache.set(d.date,item);
     }
    }
    const data=parse(json,sym,wanted);
    if(data)return data;
    if(Array.isArray(daily)&&daily.length&&wanted<day())break;
   }catch{}finally{signal.removeEventListener('abort',abort);clearTimeout(timer)}
  }
  return wanted&&wanted<day()&&dateAge<=10*86400000&&!signal.aborted?older():null;
 }
 function mount(root,stock,offline,through,signal){
  const initial=through?.replaceAll('-','')||'';
  let wanted=initial,job=null;
  const cache=new Map(),sym=symbol(stock.code);
  const box=document.createElement('div');box.className='minute-box';
  root.prepend(box);
  box.innerHTML=`<div class="minute-head"><strong>当日分时</strong><span class="minute-date" aria-live="polite"></span><button type="button" class="text minute-refresh">刷新</button></div>
   <div class="minute-info"></div><div class="minute-view" role="slider" aria-label="分时走势，左右滑动或用方向键查看" tabindex="0" aria-valuemin="1" hidden></div>
   <div class="minute-caption"><span></span><span>腾讯行情</span></div>`;
  const view=box.querySelector('.minute-view'),info=box.querySelector('.minute-info'),btn=box.querySelector('button');
  const date=box.querySelector('.minute-date'),caption=box.querySelector('.minute-caption span');
  const source=box.querySelector('.minute-caption span:last-child');
  let model=null,selected=-1,lastRequest=0;
  const active=()=>!offline||Boolean(wanted);
  function plot(){
   if(!model||signal.aborted||!view.clientWidth)return;
   const {prev,points}=model,W=view.clientWidth,H=view.clientHeight;
   const pad=W<360?42:50,x0=pad,x1=W-pad-6,y0=12,y1=H-68,v0=y1+10,v1=H-22;
   const extent=Math.max(prev*.01,...points.flatMap(v=>[Math.abs(v.price-prev),v.avg?Math.abs(v.avg-prev):0]));
   const maxVol=Math.max(1,...points.map(v=>v.vol));
   const X=index=>x0+index*(x1-x0)/240,Y=price=>y0+(prev+extent-price)/(2*extent)*(y1-y0);
   const line=key=>{
    let previous=null,commands='';
    for(const pt of points){
     if(!Number.isFinite(pt[key])){previous=null;continue}
     commands+=(previous&&pt.index-previous.index<=1?'L':'M')+X(pt.index).toFixed(2)+' '+Y(pt[key]).toFixed(2);
     previous=pt;
    }
    return commands;
   };
   const rows=[1,.5,0,-.5,-1].map(f=>{
    const value=prev+f*extent,y=Y(value),color=f>0?'#b82d26':f<0?'#136745':'#76564a';
    return `<path d="M${x0} ${y}H${x1}" stroke="${f?'#ebdcd1':'#a38470'}" ${f?'':'stroke-dasharray="4 3"'}/>
     <text x="${x0-4}" y="${y+3}" fill="${color}" text-anchor="end">${fixed(value)}</text>
     <text x="${x1+3}" y="${y+3}" fill="${color}">${f?pct(f*extent/prev*100):'昨收'}</text>`;
   }).join('');
   const columns=['09:30','10:30','11:30/13:00','14:00','15:00'].map((s,i)=>{
    const x=X(i*60);
    return `<path d="M${x} ${y0}V${v1}" stroke="#ebe0d5"/><text x="${x}" y="${H-5}" text-anchor="middle" fill="#75574b">${s}</text>`;
   }).join('');
   const volume=points.map((v,i)=>v.vol?`<path d="M${X(v.index)} ${v1}v-${Math.max(1,v.vol/maxVol*(v1-v0))}" stroke="${v.price>=(points[i-1]?.price??prev)?'#c74a40':'#24815c'}" stroke-width="${Math.max(.7,(x1-x0)/295)}"/>`:'').join('');
   view.innerHTML=`<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" aria-hidden="true">
    ${columns}${rows}<path d="M${x0} ${v0-3}H${x1}" stroke="#dfcabb"/>
    <text x="${x0-3}" y="${v0+7}" fill="#795f51" text-anchor="end">量</text>${volume}
    <path class="minute-price" d="${line('price')}" fill="none" stroke="#225b87" stroke-width="1.7" stroke-linejoin="round"/>
    <path class="minute-mean" d="${line('avg')}" fill="none" stroke="#bc720e" stroke-width="1.4"/>
    <path class="minute-cross" stroke="#896452" stroke-dasharray="3 4" opacity=".7" fill="none"/><circle fill="#215d85" stroke="#fffdf7" r="3.6"/></svg>`;
   const cross=view.querySelector('.minute-cross'),circle=view.querySelector('circle');
   view.setAttribute('aria-valuemax',String(points.length));
   function inspect(i){
    selected=i>=points.length-1?-1:Math.max(0,i);
    const n=selected===-1?points.length-1:selected,v=points[n],x=X(v.index),y=Y(v.price);
    cross.setAttribute('d',`M${x0} ${y}H${x1} M${x} ${y0}V${v1}`);
    circle.setAttribute('cx',x);circle.setAttribute('cy',y);
    info.innerHTML=`<b>${time(v.t)}</b><span class="minute-px">价格 ${fixed(v.price)}</span>${ink(v.move)}<span class="minute-avg">均价 ${fixed(v.avg)}</span><span>量 ${volumeLabel(v.vol)}</span>`;
    view.setAttribute('aria-valuenow',String(n+1));view.setAttribute('aria-valuetext',info.innerText);
   }
   const point=e=>{
    const slot=(e.clientX-view.getBoundingClientRect().left-x0)*240/(x1-x0);
    let idx=0;
    points.forEach((v,i)=>{if(Math.abs(v.index-slot)<Math.abs(points[idx].index-slot))idx=i});
    inspect(idx);
   };
   view.onpointerdown=point;view.onpointermove=point;
   view.onpointerleave=e=>{if(e.pointerType==='mouse')inspect(points.length-1)};
   view.onkeydown=e=>{
    const current=selected<0?points.length-1:selected;
    const i={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:points.length-1}[e.key];
    if(typeof i==='number'){e.preventDefault();inspect(i)}
   };
   inspect(selected<0?points.length-1:selected);
  }
  function message(s,loading=false){
   model=null;view.hidden=true;view.replaceChildren();
   date.textContent=wanted?label(wanted):'';
   info.textContent=s;caption.textContent='';source.textContent='';
   box.querySelector('strong').textContent=wanted&&wanted<day()?'历史分时':'当日分时';
   btn.textContent=loading?'加载中':'重试';
  }
  async function update(force=false){
   if(signal.aborted||job||document.hidden||!root.isConnected||!active())return;
   if(!navigator.onLine&&!cache.has(wanted)){message('离线，分时暂停更新');return}
   const current=job=new AbortController();
   btn.disabled=true;btn.hidden=false;lastRequest=Date.now();
   if(!model)message('正在读取分时走势…',true);
   try{
    const result=await readMinute(sym,wanted,current.signal,cache,force&&navigator.onLine);
    if(signal.aborted||job!==current)return;
    if(!result||wanted&&result.date!==wanted){
     message(wanted?'未取到这一天的分时，可重试或切换交易日。':'分时暂不可用，请稍后重试');return;
    }
    if(model?.date!==result.date)selected=-1;
    model=result;view.hidden=false;btn.textContent='刷新';
    const last=result.points.at(-1),past=result.date<day();
    date.textContent=label(result.date)+(past&&!wanted?' · 最近有数据':'');
    box.querySelector('strong').textContent=past&&wanted?'历史分时':'当日分时';
    caption.textContent='昨收 '+fixed(model.prev)+' · 数据至 '+time(last.t);
    source.textContent=result.source||'腾讯行情';
    plot();
   }catch{if(job===current&&!signal.aborted)message('读取失败，请稍后重试')}
   finally{if(job===current){job=null;btn.disabled=false}}
  }
  function select(value){
   const next=value?value.replaceAll('-',''):initial;
   if(next===wanted&&(model||job))return;
   job?.abort();job=null;selected=-1;wanted=next;
   message('正在读取分时走势…',true);btn.disabled=false;
   if(active())update();
  }
  const observer=new ResizeObserver(plot);observer.observe(view);
  btn.onclick=()=>update(true);
  const resume=()=>{if(!document.hidden&&(!model||!wanted||wanted===day()))update()};
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('online',resume);window.addEventListener('offline',resume);
  const timer=setInterval(()=>{
   if(!settings.rate||wanted&&wanted!==day()||document.hidden)return;
   const t=now().slice(11,16);
   if((period()==='盘中'||t>='11:30'&&t<'11:33'||t>='15:00'&&t<'15:04')&&Date.now()-lastRequest>=settings.rate*1000)update();
  },1000);
  signal.addEventListener('abort',()=>{
   job?.abort();job=null;cache.clear();clearInterval(timer);observer.disconnect();
   document.removeEventListener('visibilitychange',resume);
   window.removeEventListener('online',resume);window.removeEventListener('offline',resume);
  },{once:true});
  if(offline){message('点选联网日 K 可查看对应日期的分时。');btn.hidden=true}
  else update();
  return {select};
 }
 return {mount,parse,unpack,archive};
})();
