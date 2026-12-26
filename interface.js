'use strict';
(()=>{
 const nav=document.querySelector('.model-nav'),jump=document.querySelector('.phone-jump');
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const motion=(el,frames,duration,delay=0)=>{
  if(!el?.animate||reduced.matches||document.hidden)return;
  el.animate(frames,{duration,delay,easing:'cubic-bezier(.21,1,.35,1)',fill:'backwards'});
 };
 const rise=(el,delay)=>motion(el,[{opacity:.35,transform:'translateY(8px)'},{opacity:1,transform:'none'}],340,delay);
 function enter(){
  const active=nav.querySelector('[aria-current=page]');
  nav.style.setProperty('--slot',Math.max(0,[...nav.children].indexOf(active)));
  const route=location.hash;
  const view=({'#board':'board','#launch':'launch','#plan':'plan','#holdings':'portfolio'})[route]||'eventDashboard';
  if(view==='eventDashboard'){
   [$('indexTape'),$('myPositions'),...document.querySelectorAll('.trio>.panel')].forEach((el,i)=>rise(el,i*44));
  }else rise($(view),0);
  if(view==='eventDashboard'){updateTape();jump?.querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-current',i?'false':'location'))}
 }
 // Apply movement to explicit navigation and filtering only. Quote updates retain the scroll position.
 const results={'#eventMode':'#events','#watchMode':'#pool','#relations':'#auctions','#mode':'#auctions','#planTabs':'#planList','#launchTabs':'#launchList','#launchLines':'#launchList','#boardSteps':'#boardTable','#boardFilter':'#boardTable'};
 document.addEventListener('click',e=>{
  if(!(e.target instanceof Element))return;
  const b=e.target.closest('button');
  if(!b)return;
  const group=Object.keys(results).find(g=>b.closest(g));
  if(group)requestAnimationFrame(()=>{
   const pane=document.querySelector(results[group]);
   if(!pane)return;
   motion(pane,[{opacity:.58,transform:'translateY(4px)'},{opacity:1,transform:'none'}],230);
   if(!reduced.matches){
    const bars=[...pane.querySelectorAll('.board-score i,.meter i')].slice(0,8);
    bars.forEach((bar,i)=>motion(bar,[{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0)'}],370,i*18));
   }
  });
  if(b.matches('[data-days]'))requestAnimationFrame(()=>rise(document.querySelector('.k-canvas'),0));
 },true);
 if(jump){
  const buttons=[...jump.children];
  const panels=buttons.map(b=>document.querySelector(b.dataset.section));
  const mark=i=>buttons.forEach((b,n)=>b.setAttribute('aria-current',n===i?'location':'false'));
  buttons.forEach((b,i)=>{b.onclick=()=>{
   mark(i);panels[i].scrollIntoView({behavior:reduced.matches?'instant':'smooth',block:'start'});
  }});
  let frame=0;
  const follow=()=>{
   if(frame||!jump.offsetWidth)return;
   frame=requestAnimationFrame(()=>{
    frame=0;let current=0;
    panels.forEach((el,i)=>{if(el.getBoundingClientRect().top<=Math.max(98,innerHeight*.26))current=i});
    if(document.documentElement.scrollHeight-window.scrollY-innerHeight<3)current=panels.length-1;
    mark(current);
   });
  };
  mark(0);window.addEventListener('scroll',follow,{passive:true});
 }
 const indices=[['sh000001','上证指数'],['sz399001','深证成指'],['sz399006','创业板指'],['sh000688','科创 50']];
 const list=$('indexList'),stamp=$('indexStamp');
 const cards=indices.map(([sym,name])=>{
  const el=document.createElement('button');
  el.className='index-item';el.type='button';el.disabled=true;
  el.innerHTML=`<span class="index-label">${name}</span><b class="index-value">—</b><span class="index-change">—</span><span class="index-spark"></span>`;
  list.append(el);
  const item={sym,name,el,value:null};
  el.onclick=()=>{if(item.value)enlarge(item)};
  return item;
 });
 function axes(data,wide){
  const prices=data.points.map(v=>v.price);
  const lo=Math.min(...prices,data.prev),hi=Math.max(...prices,data.prev),width=wide?480:124,height=wide?157:40,pad=wide?10:3;
  const y=v=>hi===lo?height/2:pad+(hi-v)/(hi-lo)*(height-pad*2);
  const x=i=>i/240*(width-3)+1.5;
  return {width,height,x,y};
 }
 function spark(data,id,wide=false){
  const {width,height,x,y}=axes(data,wide),{points}=data;
  const d=points.map((v,i)=>(i?'L':'M')+x(v.index).toFixed(1)+' '+y(v.price).toFixed(1)).join('');
  const last=points.at(-1);
  return `<svg viewBox="0 0 ${width} ${height}" aria-hidden="true" preserveAspectRatio="none">
   <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".22"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
   <path fill="url(#${id})" d="${d} L${x(last.index)} ${height}H${x(points[0].index)}Z"/>
   <path stroke="currentColor" stroke-dasharray="3 3" stroke-opacity=".32" d="M0 ${y(data.prev)}H${width}"/>
   <path d="${d}" fill="none" stroke="currentColor" stroke-width="${wide?1.8:1.25}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
   <circle cx="${x(last.index)}" cy="${y(last.price)}" r="${wide?2.6:1.6}" fill="currentColor"/>
  </svg>`;
 }
 function stampText(data){
  const t=data.points.at(-1).t;
  return lowScan.iso(data.date).slice(5)+' '+t.slice(0,2)+':'+t.slice(2);
 }
 function enlarge(item){
  const {value:v,name}=item,{points}=v;
  const end=points.at(-1),prices=points.map(p=>p.price);
  const {width,height,x,y}=axes(v,true);
  modal(name+' · 指数分时',`<div class="index-expanded ${tone(end.move)}">
    <div class="index-read"><strong></strong><time></time></div>
    <div class="index-plot" tabindex="0" role="slider" aria-label="${name}分时查价" aria-valuemin="0" aria-valuemax="${points.length-1}">
     ${spark(v,'indexLarge',true)}<i class="crosshair"></i><i class="marker"></i></div></div>
    <div class="line muted"><span>09:30</span><span>11:30 / 13:00</span><span>15:00</span></div>
    <div class="index-facts"><span>昨收<b>${fixed(v.prev)}</b></span><span>分时最高<b>${fixed(Math.max(...prices))}</b></span><span>分时最低<b>${fixed(Math.min(...prices))}</b></span></div>
    <p class="hint">滑动查看各分钟点位 · 腾讯行情 · ${stampText(v)} 快照</p>`);
  const read=document.querySelector('.index-read'),plot=document.querySelector('.index-plot');
  let pos;
  function select(i){
   i=Math.min(points.length-1,Math.max(0,i));
   if(pos===i)return;
   pos=i;
   const p=points[i],t=p.t.slice(0,2)+':'+p.t.slice(2);
   const value=fixed(p.price)+'　'+pct(p.move);
   read.querySelector('strong').textContent=value;
   read.querySelector('strong').className=tone(p.move);
   read.querySelector('time').textContent=t;
   plot.style.setProperty('--at',x(p.index)/width*100+'%');
   plot.style.setProperty('--y',y(p.price)/height*100+'%');
   plot.setAttribute('aria-valuenow',i);
   plot.setAttribute('aria-valuetext',t+' '+value);
  }
  plot.onpointerdown=plot.onpointermove=e=>{
   const r=plot.getBoundingClientRect();
   const at=((e.clientX-r.left)*width/r.width-1.5)/(width-3)*240;
   let nearest=0;
   for(let i=1;i<points.length;i++)if(Math.abs(points[i].index-at)<=Math.abs(points[nearest].index-at))nearest=i;
   select(nearest);
  };
  plot.onkeydown=e=>{
   const to={ArrowLeft:pos-1,ArrowRight:pos+1,Home:0,End:points.length-1}[e.key];
   if(typeof to==='number'){e.preventDefault();select(to)}
  };
  select(points.length-1);
 }
 async function request(item,signal){
  const r=await fetch('https://proxy.finance.qq.com/ifzqgtimg/appstock/app/minute/query?code='+item.sym,{signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
  if(!r.ok)return null;
  return intraday.parse(await r.json(),item.sym,'');
 }
 let updating=false,checked=0,previousStamp='';
 const paused=reason=>{stamp.textContent=previousStamp?previousStamp+' · '+reason:reason};
 async function updateTape(force=false){
  $('indexTape').hidden=replay();
  if(replay()||updating||document.hidden||$('eventDashboard').hidden||!force&&Date.now()-checked<15000)return;
  if(!navigator.onLine){paused('离线');return}
  updating=true;checked=Date.now();
  const ctl=new AbortController(),limit=setTimeout(()=>ctl.abort(),9500);
  try{
   const rows=await Promise.allSettled(cards.map(item=>request(item,ctl.signal)));
   if(replay())return;
   if(!navigator.onLine){paused('离线');return}
   const fresh=rows.map(r=>r.status==='fulfilled'?r.value:null);
   const dates=fresh.filter(Boolean).map(d=>d.date).sort();
   const latest=dates.at(-1);
   if(!latest&&previousStamp){paused('更新失败');return}
   cards.forEach((item,i)=>{
    const data=fresh[i],el=item.el,price=el.querySelector('b'),line=el.querySelector('.index-spark'),change=el.querySelector('.index-change');
    if(!data||data.date!==latest){
     el.disabled=true;el.className='index-item';price.textContent='—';change.textContent='暂无数据';
     el.removeAttribute('aria-label');item.value=null;line.replaceChildren();return;
    }
    const last=data.points.at(-1),initial=!item.value;
    el.disabled=false;el.className='index-item '+tone(last.move);
    if(!initial&&last.price!==item.value.points.at(-1).price)motion(price,[{opacity:.4},{opacity:1}],270);
    price.textContent=fixed(last.price);change.textContent=pct(last.move);
    el.setAttribute('aria-label',item.name+' '+price.textContent+' '+change.textContent+'，查看分时');
    line.innerHTML=spark(data,'idx'+i);
    if(initial)motion(line,[{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0 0 0)'}],620,i*55);
    item.value=data;
   });
   const current=fresh.filter(v=>v&&v.date===latest).sort((a,b)=>a.points.at(-1).t.localeCompare(b.points.at(-1).t));
   previousStamp=current.length?stampText(current[0]):'';
   stamp.textContent=previousStamp?'腾讯行情 · '+previousStamp+(current.length<4?' · 部分缺失':''):'行情暂不可用';
  }finally{clearTimeout(limit);updating=false}
 }
 $('refresh').addEventListener('click',()=>updateTape(true));
 window.addEventListener('online',()=>updateTape(true));
 window.addEventListener('offline',()=>{paused('离线')});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateTape(true)});
 document.addEventListener('radar-settings',()=>updateTape(true));
 setInterval(()=>{
  if(!settings.rate||document.hidden||$('eventDashboard').hidden||replay())return;
  const t=now().slice(11,16);
  const settling=t==='11:31'||t==='15:01';
  if((period()==='盘中'||settling)&&Date.now()-checked>=Math.max(settings.rate,60)*1000)updateTape();
 },15000);
 window.addEventListener('hashchange',enter);
 enter();
})();
