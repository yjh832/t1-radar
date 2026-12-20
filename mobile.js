'use strict';
(()=>{
 const status=$('mobileStatus');
 function sync(){
  const offline=!navigator.onLine;
  const q=quoteState==='ok'?'行情 '+shownDate.slice(4,6)+'-'+shownDate.slice(6)+' · 检查 '+quoteTime.slice(11):quoteState==='wait'?'连接行情中':'行情未更新';
  const n=newsState==='ok'?'快讯 '+lastNews.slice(11):newsState==='wait'?'连接快讯中':'快讯未更新';
  status.textContent=replay()?'截图复盘 · 已暂停联网更新':offline?'网络已断开 · 恢复连接后自动检查':q+'　·　'+n;
  status.classList.toggle('warn',offline||quoteState==='error'||newsState==='error');
 }
 for(const name of ['radar-render','radar-status','radar-settings'])document.addEventListener(name,sync);
 window.addEventListener('offline',sync);window.addEventListener('online',sync);
 sync();
 const jump=document.createElement('div');
 jump.className='phone-jump';
 const targets=[['事件','.events'],['关联股','.auction'],['快讯','.flash'],['关注池','.lower'],['异动','#alerts']];
 for(const [label,selector] of targets){
  const b=document.createElement('button');b.textContent=label;
  b.onclick=()=>document.querySelector(selector).scrollIntoView({behavior:'smooth',block:'start'});
  jump.append(b);
 }
 document.querySelector('.trio').before(jump);
 if(!('Notification'in window)||window.matchMedia('(max-width:820px)').matches)$('push').hidden=true;
 const action=document.createElement('a');
 action.textContent='分析持仓 →';action.href='#holdings';action.className='hold-quick';
 document.querySelector('.holdings h2').after(action);
 const file=document.createElement('input');
 file.type='file';file.accept='application/json,.json';file.hidden=true;
 $('myPositions').append(file);
 const more=document.createElement('details');more.className='private-tools';
 more.innerHTML='<summary>在设备间转移持仓</summary><p>持仓仅存在本浏览器。可将备份隔空投送到另一设备，再选择导入。备份包含股数、成本和可用资金，请妥善保管。导入后核对并保存才会替换当前持仓。</p><div class="row"><button id="importPositions">导入文件</button><button id="exportPositions">导出持仓</button></div>';
 $('myPositions').append(more);
 $('importPositions').onclick=()=>file.click();
 $('exportPositions').onclick=()=>{
  if(!account.positions.length){toast('当前没有持仓');return}
  const payload={positions:account.positions.map(({code,name,cost,shares})=>({code,name,cost,shares})),cash:account.cash};
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(payload)],{type:'application/json'}));
  a.download='T1-持仓-'+day()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
 };
 file.onchange=async()=>{
  const f=file.files[0];file.value='';if(!f)return;
  try{
   if(f.size>300000)throw Error();
   const x=JSON.parse(await f.text());
   if(!Array.isArray(x.positions)||!x.positions.length||x.positions.length>100||!Number.isFinite(x.cash)||x.cash<0)throw Error();
   const rows=x.positions.map(({code,name,cost,shares})=>{
    if(typeof code!=='string'||!validCode(code)||!Number.isInteger(shares)||shares<=0||!Number.isFinite(cost)||cost<0)throw Error();
    return {code,name:typeof name==='string'?name.slice(0,18):names[code]||code,shares,cost};
   });
   editor([],null,{positions:rows,cash:x.cash});
   $('heading').textContent='核对导入持仓';
   $('editForm').querySelector('.hint').textContent='保存将用以下内容替换本机持仓，取消可保留原记录。';
  }catch{toast('请使用本网站导出的持仓文件')}
 };
})();
