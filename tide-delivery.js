'use strict';
// T1 and the board share an origin. Commit the selected plan first, then
// ask the paired host for a revision and wait for a matching receipt.
window.TideDelivery=(()=>{
 const $=id=>document.getElementById(id),enc=new TextEncoder(),key='tide:t1-plan',out='tide:outbox:plan';
 const get=k=>{try{return JSON.parse(localStorage.getItem(k))}catch{return null}};
 const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
 const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
 const bytes=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),x=>x.charCodeAt(0));
 let job=null,fetchLib=null,busy=false;
 function show(d,status,ok=false){
  const box=$('tideStatus');if(!box)return;
  const date=d.base.replace(/^(....)(..)(..)$/,'$1-$2-$3');
  box.dataset.ok=ok?'yes':'no';box.hidden=false;
  box.textContent=date+' 收盘 · '+d.items.length+' 只 · '+d.items.slice(0,3).map(r=>r.n).join('、')+(d.items.length>3?' 等':'')+'。'+status
 }
 async function binding(){
  const read=req=>new Promise((yes,no)=>{req.onsuccess=()=>yes(req.result);req.onerror=req.onblocked=()=>no(Error('db'))});
  const req=indexedDB.open('tide-personal-db',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('links');
  const db=await read(req);
  try{
   const store=db.transaction('links').objectStore('links');
   return await Promise.all([read(store.get('viewer')),read(store.get('writer'))])
  }finally{db.close()}
 }
 function library(){
  if(window.mqtt)return Promise.resolve();
  if(!fetchLib)fetchLib=new Promise((yes,no)=>{
   const s=document.createElement('script');s.src='../market-pulse-board/vendor/mqtt.js?v=5141';
   s.onload=yes;s.onerror=()=>{fetchLib=null;s.remove();no(Error('library'))};document.head.append(s)
  });
  return fetchLib
 }
 const current=j=>job===j&&get(key)?.at===j.data.at;
 function end(j,note,ok=false){
  if(job!==j)return;
  clearTimeout(j.timer);j.ctrl.abort();j.client?.end(true);job=null;busy=false;
  if(note&&get(key)?.at===j.data.at)show(j.data,note,ok)
 }
 function receipt(j,rev){
  if(!current(j)||!Number.isSafeInteger(rev)||rev<1)return;
  try{
   if(get(out)?.id===j.req.id)localStorage.removeItem(out);
   put('tide:rev:plan',Math.max(get('tide:rev:plan')||0,rev));
   put('tide:plan-confirmed',j.data.at);
   localStorage.removeItem('tide:local-only')
  }catch{}
  end(j,'观潮主机已确认，已绑定设备会自动更新。',true)
 }
 async function deliver(data,req){
  const j=job={data,req,ctrl:new AbortController(),hello:random()};
  busy=true;
  const later=()=>end(j,'已保存到本机观潮，等待主机确认。联网后自动重试。');
  j.timer=setTimeout(later,17500);
  try{
   const [viewer,writer]=await binding();
   if(!current(j))return end(j);
   if(!viewer||!writer)return end(j,'仅保存到本浏览器的观潮。跨设备发送需要在这个浏览器完成一次观潮双向绑定。');
   if(!req){
    req=j.req={kind:'plan',id:random(),created:data.at,baseRev:get('tide:rev:plan')||0,value:data};
    put(out,req);localStorage.removeItem('tide:local-only')
   }
   await library();
   if(!current(j))return end(j);
   const resp=await fetch('../market-pulse-board/link.json?v=2',{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:j.ctrl.signal});
   if(!resp.ok)throw Error('descriptor');
   const doc=await resp.json();
   const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(doc.iv),additionalData:enc.encode('tide/live/v2')},viewer,bytes(doc.data));
   const desc=JSON.parse(new TextDecoder().decode(raw));
   if(!/^tide\/v2\/[-\w]{43}$/.test(desc.topic))throw Error('descriptor');
   const reader=await crypto.subtle.importKey('raw',bytes(desc.reader),'AES-GCM',false,['encrypt','decrypt']);
   if(!current(j))return end(j);
   const client=j.client=mqtt.connect('wss://broker.emqx.io:8084/mqtt',{clientId:'t1-'+random().slice(0,16),reconnectPeriod:0,timerVariant:'native',connectTimeout:9000,clean:true});
   const channel=desc.topic+'/plans';
   async function send(m,write){
    const route=desc.topic+(write?'/write':'/get'),iv=crypto.getRandomValues(new Uint8Array(12));
    const body=enc.encode(JSON.stringify({...m,at:Date.now()}));
    const packet=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(route)},write?writer:reader,body);
    const msg=new Uint8Array(12+packet.byteLength);msg.set(iv);msg.set(new Uint8Array(packet),12);
    if(current(j)&&client.connected&&get(out)?.id===req.id)client.publish(route,msg,{qos:1,retain:false})
   }
   client.on('connect',()=>client.subscribe(channel,{qos:1},error=>error?later():send({kind:'planStatus',id:j.hello},false).catch(later)));
   client.on('error',later);
   client.on('message',async(route,msg)=>{
    if(!current(j)||route!==channel||msg.length<32||msg.length>1800)return;
    try{
     const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:msg.slice(0,12),additionalData:enc.encode(route)},reader,msg.slice(12));
     const packet=JSON.parse(new TextDecoder().decode(raw));
     if(!current(j)||!Number.isSafeInteger(packet.at)||Math.abs(Date.now()-packet.at)>90000)return;
     if(packet.type==='conflict'&&packet.ack===req.id)return end(j,'本机已有计划，主机未接收。请核对日期和同步版本后重发。');
     if(packet.type!=='planStatus'||!Number.isSafeInteger(packet.rev)||packet.rev<0)return;
     if(packet.request===req.id)return receipt(j,packet.rev);
     if(packet.ack!==j.hello||j.sent||get(out)?.id!==req.id)return;
     if(packet.base>data.base||packet.rev>req.baseRev&&packet.stamp>req.created){
      return end(j,'主机已有更新的计划，请核对后重发。')
     }
     j.sent=true;req.baseRev=packet.rev;put(out,req);
     await send(req,true)
    }catch{}
   })
  }catch{if(!req)end(j,'仅保存到本浏览器的观潮，无法读取绑定状态。');else later()}
 }
 function submit(data){
  if(job)end(job);
  try{
   if(!data.items.length||data.items.some(r=>!r.n.trim()||r.n.length>=30||/[<>\r\n]/.test(r.n)||![r.price,r.low,r.high,r.lots,r.med,r.trigger,r.floor].every(Number.isFinite))){
    show(data,'名单字段不完整，请刷新后重试。');return
   }
   const prev=get(key);
   if(prev?.base>data.base){show(data,'本机已有更新日期的计划，未替换。');return}
   const old=get(out);
   if(old)put('tide:backup:plan',old);
   put('tide:local-only',data.at);
   put(key,data);
   if(get(key)?.at!==data.at)throw Error('storage');
   localStorage.removeItem(out);localStorage.removeItem('tide:compare:plan');
   show(data,'已保存到本机观潮，正在核对主机。');
   deliver(data,null)
  }catch{show(data,'保存失败。请检查浏览器的网站存储权限后重试。')}
 }
 function retry(){
  const req=get(out);
  if(busy||!navigator.onLine||document.hidden||!req?.value||req.kind!=='plan'||get(key)?.at!==req.value.at||
     Date.now()-req.created>72*3600e3||get('tide:compare:plan'))return;
  deliver(req.value,req)
 }
 window.addEventListener('storage',e=>{
  if(e.key==='tide:plan-confirmed'&&!job){
   const d=get(key);if(d?.at===get(e.key))show(d,'观潮主机已确认，已绑定设备会自动更新。',true)
  }
  if(job?.req&&e.key==='tide:plan-confirmed'&&get(e.key)===job.data.at)receipt(job,get('tide:rev:plan'));
  if(job&&e.key===key&&!current(job))end(job)
 });
 window.addEventListener('online',retry);
 window.addEventListener('pageshow',retry);
 document.addEventListener('visibilitychange',retry);
 setInterval(retry,40000);
 return {submit}
})();
