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
 async function readMinute(sym,wanted,signal){
  const path=wanted?'day/query':'minute/query';
  for(const host of ['https://proxy.finance.qq.com/ifzqgtimg','https://web.ifzq.gtimg.cn']){
   if(signal.aborted)return null;
   const ctl=new AbortController(),abort=()=>ctl.abort(),timer=setTimeout(abort,8000);
   signal.addEventListener('abort',abort,{once:true});
   try{
    const response=await fetch(host+'/appstock/app/'+path+'?code='+sym,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal});
    if(!response.ok)continue;
    const data=parse(await response.json(),sym,wanted);
    if(data)return data;
   }catch{}finally{signal.removeEventListener('abort',abort);clearTimeout(timer)}
  }
  return null;
 }
 function mount(root,stock,offline,through,signal){
  const wanted=through?.replaceAll('-','')||'';
  const box=document.createElement('div');box.className='minute-box';
  root.prepend(box);
  box.innerHTML=`<div class="minute-head"><strong>当日分时</strong><span class="minute-date"></span><button type="button" class="text minute-refresh">刷新</button></div>
   <div class="minute-info"></div><div class="minute-view" role="slider" aria-label="分时走势，左右滑动或用方向键查看" tabindex="0" aria-valuemin="1" hidden></div>
   <div class="minute-caption"><span></span><span>腾讯行情</span></div>`;
  const view=box.querySelector('.minute-view'),info=box.querySelector('.minute-info'),btn=box.querySelector('button');
  const date=box.querySelector('.minute-date'),caption=box.querySelector('.minute-caption span');
  let model=null,busy=false,selected=-1,lastRequest=0;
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
    const value=prev+f*extent,y=Y(value),color=f>0?'#ff8597':f<0?'#50d5aa':'#b4cae6';
    return `<path d="M${x0} ${y}H${x1}" stroke="${f?'#273853':'#8397af'}" ${f?'':'stroke-dasharray="4 3"'}/>
     <text x="${x0-4}" y="${y+3}" fill="${color}" text-anchor="end">${fixed(value)}</text>
     <text x="${x1+3}" y="${y+3}" fill="${color}">${f?pct(f*extent/prev*100):'昨收'}</text>`;
   }).join('');
   const columns=['09:30','10:30','11:30/13:00','14:00','15:00'].map((s,i)=>{
    const x=X(i*60);
    return `<path d="M${x} ${y0}V${v1}" stroke="#263651"/><text x="${x}" y="${H-5}" text-anchor="middle" fill="#99b0ce">${s}</text>`;
   }).join('');
   const volume=points.map((v,i)=>v.vol?`<path d="M${X(v.index)} ${v1}v-${Math.max(1,v.vol/maxVol*(v1-v0))}" stroke="${v.price>=(points[i-1]?.price??prev)?'#f96074':'#25bf91'}" stroke-width="${Math.max(.7,(x1-x0)/295)}"/>`:'').join('');
   view.innerHTML=`<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" aria-hidden="true">
    ${columns}${rows}<path d="M${x0} ${v0-3}H${x1}" stroke="#32445d"/>
    <text x="${x0-3}" y="${v0+7}" fill="#91aaca" text-anchor="end">量</text>${volume}
    <path class="minute-price" d="${line('price')}" fill="none" stroke="#7cdfff" stroke-width="1.7" stroke-linejoin="round"/>
    <path class="minute-mean" d="${line('avg')}" fill="none" stroke="#f4b954" stroke-width="1.4"/>
    <path class="minute-cross" stroke="#c7dafa" stroke-dasharray="3 4" opacity=".7" fill="none"/><circle fill="#80e2ff" stroke="#0d1628" r="3.6"/></svg>`;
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
  function message(s){
   model=null;view.hidden=true;date.textContent=wanted?label(wanted):'';info.textContent=s;caption.textContent='';btn.textContent='重试';
  }
  async function update(){
   if(signal.aborted||busy||document.hidden||!root.isConnected||offline)return;
   if(!navigator.onLine){message('离线，分时暂停更新');return}
   busy=true;btn.disabled=true;lastRequest=Date.now();
   if(!model)info.textContent='正在读取分时走势…';
   try{
    const result=await readMinute(symbol(stock.code),wanted,signal);
    if(signal.aborted)return;
    if(!result){message(wanted?'暂无该交易日的分时数据':'分时暂不可用，请稍后重试');return}
    if(model?.date!==result.date)selected=-1;
    model=result;view.hidden=false;btn.textContent='刷新';
    const last=result.points.at(-1),suffix=result.date===day()?'':wanted?' · 历史':' · 最近有数据';
    date.textContent=label(result.date)+suffix;
    caption.textContent='昨收 '+fixed(model.prev)+' · 数据至 '+time(last.t);
    plot();
   }finally{busy=false;btn.disabled=false}
  }
  if(offline){message('截图复盘没有对应的分时记录');btn.hidden=true;return}
  const observer=new ResizeObserver(plot);observer.observe(view);
  btn.onclick=update;
  const resume=()=>{if(!document.hidden)update()};
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('online',resume);window.addEventListener('offline',resume);
  const timer=setInterval(()=>{
   if(!settings.rate||wanted&&wanted!==day()||document.hidden)return;
   const t=now().slice(11,16);
   if((period()==='盘中'||t>='11:30'&&t<'11:33'||t>='15:00'&&t<'15:04')&&Date.now()-lastRequest>=settings.rate*1000)update();
  },1000);
  signal.addEventListener('abort',()=>{
   clearInterval(timer);observer.disconnect();
   document.removeEventListener('visibilitychange',resume);
   window.removeEventListener('online',resume);window.removeEventListener('offline',resume);
  },{once:true});
  update();
 }
 return {mount,parse};
})();
