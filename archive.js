'use strict';
// This page runs only in an opaque sandbox. Sina's utility checks for storage.
let localStorage;
(()=>{
 if(window===parent||window.origin!=='null')return;
 const parts=/^#((?:sh|sz|bj)\d{6})-(20\d\d)(0[1-9]|1[0-2])$/.exec(location.hash);
 if(!parts)return;
 const [,sym,year,month]=parts;
 const base='https://finance.sina.com.cn/';
 const send=rows=>parent.postMessage({type:'minute-archive',sym,month:year+month,rows},'*');
 function script(path){
  return new Promise((resolve,reject)=>{
   const node=document.createElement('script');
   node.src=base+path;node.referrerPolicy='no-referrer';
   node.onload=resolve;node.onerror=reject;
   document.head.append(node);
  });
 }
 let create;
 window.xh5_define=(name,deps,factory)=>{if(name==='utils.util')create=factory};
 async function collect(){
  const field='MLC_'+sym+'_'+year+'_'+month;
  await Promise.all([
   script('sinafinancesdk/js/utils/util.js'),
   script('realstock/company/'+sym+'/hisdata/'+year+'/'+month+'.js')
  ]);
  const Archive=create(),reader=new Archive(),records=[];
  const raw=window[field];
  if(typeof raw!=='string'||raw.length>180000)return [];
  for(const chunk of raw.split(',').slice(0,31)){
   try{
    const [head,...samples]=reader.xh5_S_KLC_D(chunk);
    const date=head.date.toISOString().slice(0,10).replaceAll('-','');
    if(!date.startsWith(year+month)||samples.length!==242)continue;
    records.push([date,head.prevclose,samples.map(row=>[row.price,row.avg_price,row.volume])]);
   }catch{}
  }
  return records;
 }
 collect().then(send,()=>send([]));
})();
