'use strict';
const $=id=>document.getElementById(id);
// The dashboard remains readable if a mobile network drops the risk script.
if(typeof riskCheck==='undefined'){
 const unavailable=()=>({status:'unknown',reasons:[],hits:[],missing:['风险模块未载入，请刷新页面']});
 window.riskCheck={ensure:()=>{},readRisk:unavailable,assess:()=>({risk:unavailable(),current:unavailable()}),
  note:()=>'',brief:r=>r.missing[0],tag:()=>'待核实',badge:()=>'待核实',markup:()=>'<p>风险模块未载入，暂停入选。请刷新页面。</p>'};
}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const fixed=(n,d=2)=>Number.isFinite(n)?n.toFixed(d):'--';
const signed=n=>(n>0?'+':'')+fixed(n);
const pct=n=>Number.isFinite(n)?signed(n)+'%':'--';
const tone=n=>n>0?'up':n<0?'down':'flat';
const ink=(n,v=pct(n))=>`<b class="${tone(n)}">${v}</b>`;
const sum=list=>list.reduce((a,b)=>a+b,0);
const empty=msg=>`<div class="empty">${msg}</div>`;
const now=()=>new Date(Date.now()+28800000).toISOString().slice(0,19).replace('T',' ');
const day=()=>now().slice(0,10).replaceAll('-','');
const dt=s=>s?`${s.slice(4,6)}-${s.slice(6,8)} ${s.slice(8,10)}:${s.slice(10,12)}`:'--';
const period=()=>{
 const date=now(), h=date.slice(11,16);
 if([0,6].includes(new Date(date.slice(0,10)).getUTCDay()))return '休市';
 if(h>='09:15'&&h<'09:25')return '竞价';
 if(h>='09:25'&&h<'09:30')return '待开盘';
 if((h>='09:30'&&h<'11:30')||(h>='13:00'&&h<'15:00'))return '盘中';
 if(h>='11:30'&&h<'13:00')return '午休';
 return '休市';
};
function read(key,fallback){
 try{return JSON.parse(localStorage.getItem('t1pages.v1.'+key))??fallback}
 catch(error){console.warn('本机存储读取失败',error);return fallback}
}
function save(key,value){
 try{localStorage.setItem('t1pages.v1.'+key,JSON.stringify(value));return true}
 catch(error){console.warn('本机存储写入失败',error);return false}
}
let toastTimer;
function toast(msg){
 clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').hidden=false;
 toastTimer=setTimeout(()=>$('toast').hidden=true,3600);
}
const defaults={rate:15,threshold:5,low:3,high:6,ratio:1.5,source:'online'};
let settings={...defaults,...read('options',{})}, account=read('holdingsV2',accountSeed);
let custom=read('events',[]), push=read('push',false)&&('Notification'in window)&&Notification.permission==='granted';
let prices=read('quotes',{}), headlines=read('news',[]), logs=read('logs',[]);
let quoteTime=read('time',''), quoteState='wait', newsState='wait', busy=false;
let ranked=[],events=[],feed=[],byCode={},shownDate='';
let intervalNews,intervalMarket,epoch=0;
const filters={eventMode:'全部',mode:'全部',watchMode:'事件推荐'};
const replay=()=>false;
const validCode=v=>/^[036489]\d{5}$/.test(v);
const held=code=>account.positions.find(p=>p.code===code);
const names=Object.fromEntries(watchSeed.map(x=>[x.code,x.name]));
const importance=['','一般','重要','重大'];
const strengths=['','弱关联','中关联','强关联'];
const liveMs=15000;
let lastNews=read('lastNews',''), selectedEvent='', strengthFilter=0;
let newIds=new Set(), newsJob=null, pricesJob=null;
const DAY_MS=86400000,TRACK_MS=3*DAY_MS;
const localTime=s=>Date.parse(s.replace(' ','T')+'+08:00');
const bjStamp=t=>new Date(t+28800000).toISOString().slice(0,19).replace('T',' ');
const stillTracked=e=>{
 const age=Date.now()-localTime(e.stamp);
 return age>=0&&age<TRACK_MS;
};
const tracked=e=>!!e&&!replay()&&e.stars===3&&stillTracked(e);
const activeManual=()=>custom.filter(e=>e.stars!==3||stillTracked(e));
const recentEvent=e=>!replay()&&e.stars===3?stillTracked(e):Math.abs(Date.parse(e.stamp.slice(0,10))-Date.parse(replay()?'2026-12-19':now().slice(0,10)))<=7*DAY_MS;
const cacheKey='threeDays.v1';
const cleanTitle=s=>s.replace(/[\s，。：！、【】]/g,'');
const historyRecords=new Map();
for(const r of read(cacheKey,[])){
 if(r?.story?.stamp&&stillTracked(r.story)&&Array.isArray(r.links)&&r.story.id&&/^\d{12,24}$/.test(r.story.id))historyRecords.set(r.story.id,r);
}
let recordsDirty=true, storageIssue=false, historyState='', historyRun=null, expiresAt=Infinity;
let lastBackfill=Number(read('backfilledAt',0)),lastAttempt=0;
function persistHistory(){
 if(!recordsDirty)return;
 storageIssue=!save(cacheKey,[...historyRecords.values()]);
 recordsDirty=storageIssue;
}
function removeExpired(){
 for(const [id,r] of historyRecords)if(!stillTracked(r.story)){historyRecords.delete(id);recordsDirty=true}
}
function collectMajor(raw){
 if(typeof stockThemes!=='undefined')stockThemes.ingest(raw);
 const seen=new Set([...historyRecords.values()].map(x=>cleanTitle(x.story.title)));
 for(const story of raw){
  if(!story?.id||!stillTracked(story)||historyRecords.has(story.id)||seen.has(cleanTitle(story.title)))continue;
  if(!majorRules.some(([,re])=>re.test(story.title))||classify(story).stars!==3)continue;
  historyRecords.set(story.id,{story,links:[]});seen.add(cleanTitle(story.title));recordsDirty=true;
 }
}
function restoredMajor(){
 if(replay())return [];
 return [...historyRecords.values()].filter(r=>stillTracked(r.story)).map(r=>({...classify(r.story),stars:3}));
}
function registerTracking(){
 expiresAt=Infinity;
 for(const e of [...custom,...[...historyRecords.values()].map(r=>r.story)]){
  if(e.id||e.stars===3){
   const to=localTime(e.stamp)+TRACK_MS;
   if(to>Date.now())expiresAt=Math.min(expiresAt,to);
  }
 }
 persistHistory();
}
function trackingTime(e){
 const dt=localTime(e.stamp),remaining=dt+TRACK_MS-Date.now();
 const days=Math.max(1,Math.min(3,1+Math.floor((Date.now()-dt)/DAY_MS)));
 return `第 ${days} 天 · ${bjStamp(dt+TRACK_MS).slice(5,16)} 到期${remaining<=0?'（已结束）':''}`;
}
function historyStatus(){
 const status=$('historyInfo');
 if(!status)return;
 const n=events.filter(tracked).length;
 status.hidden=replay();
 if(replay())return;
 status.textContent=storageIssue?'浏览器存储不足，本次记录仅保留在此页面':
  historyState==='pending'?'正在补查近 72 小时的重大事件…':
  historyState==='partial'?`已跟踪 ${n} 条 · 早期快讯未取全，稍后重试`:
  `近 72 小时 · ${n} 条重大事件 · 同步跟踪关联股`;
 status.classList.toggle('warn',storageIssue||historyState==='partial');
}
async function fillHistory(force=false){
 if(replay()||historyRun)return;
 const t=Date.now();
 if(!force&&((typeof stockThemes==='undefined'||historyState==='done')&&t-lastBackfill<10*60000&&t>=lastBackfill&&historyRecords.size||t-lastAttempt<60000&&t>=lastAttempt))return;
 lastAttempt=t;
 const run=new AbortController();historyRun=run;
 historyState='pending';historyStatus();
 let cursor='',done=false;
 const oldCodes=codeList(),before=historyRecords.size;
 try{
  for(let page=0;page<30;page++){
   const data=await query('news-page?cursor='+cursor,{signal:run.signal});
   if(run.signal.aborted||replay())return;
   collectMajor(data.rows);
   if(data.complete){done=true;break}
   if(!data.cursor||data.cursor===cursor)break;
   cursor=data.cursor;
  }
 }catch(error){
  if(run.signal.aborted)return;
  console.warn('补查未完成',error.message);
 }finally{
  if(historyRun===run){
   historyRun=null;
   if(!replay()){
    historyState=done?'done':'partial';
    if(done){lastBackfill=Date.now();save('backfilledAt',lastBackfill)}
    if(historyRecords.size!==before)draw();
    if(codeList()!==oldCodes)loadQuotes();
    historyStatus();
    document.dispatchEvent(new Event('themes-news'));
   }
  }
 }
}
function checkDeadline(){
 if(replay()||Date.now()<expiresAt)return;
 const oldCodes=Object.keys(byCode).sort().join(',');
 draw();
 if(oldCodes!==codeList())loadQuotes();
}
const eventKey=e=>e.id||[e.origin,e.stamp,e.title].join('|');
const eventOrder=(a,b)=>b.stars-a.stars||b.stamp.localeCompare(a.stamp)||eventKey(a).localeCompare(eventKey(b));
const eventByKey=k=>events.find(e=>eventKey(e)===k);
const shownLevel=e=>filters.eventMode==='全部'||filters.eventMode===importance[e.stars];
const unique=xs=>[...new Set(xs)];
const universe=()=>unique([...watchSeed.map(s=>s.code),...account.positions.map(s=>s.code),...activeManual().flatMap(e=>e.codes)]);
function stocks(){
 const list=watchSeed.slice(),set=new Set(list.map(x=>x.code));
 const add=(code,name,topic,role,keep=false)=>{
  if(set.has(code)||!validCode(code)||(!keep&&list.length>=100))return;
  set.add(code);list.push({code,name:name||names[code]||code,topic,role});
 };
 for(const row of account.positions)add(row.code,row.name,'自选标的','持仓');
 for(const e of activeManual())for(const code of e.codes)add(code,null,e.topic,'自选',true);
 if(!replay()){
  for(const r of historyRecords.values()){
   if(!stillTracked(r.story))continue;
   for(const l of r.links)add(l.code,l.name,l.topic||'重大事件','三日跟踪',true);
   for(const c of r.story.tickers||[])add(c,null,'重大事件','三日跟踪',true);
  }
  for(const e of feed.slice().sort(eventOrder)){
   if(e.stars===3)continue;
   for(const code of e.tickers)add(code,null,e.topic,'快讯关联');
  }
 }
 return list;
}
const query=liveMarket;
const segments=[
 ['免税零售',/免税店|离岛免税|免税购物/,'601888'],
 ['海南交通',/海南(?:自贸|机场|航空|港口|交通)|琼州海峡|海口美兰|三亚凤凰/,'600515 002320 603069'],
 ['旅游服务',/旅游团|出入境游|入境游|旅游线路|旅行社/,'000796'],
 ['卫星通信',/卫星通信|卫星互联网|卫星导航|北斗系统/,'002465 600118 300762 002792'],
 ['航天电子',/星载电子|航天电子|卫星载荷|航天测控/,'600879 688311 600118'],
 ['种业',/种业|制种|育种|种子产业|种质资源/,'000998 002041 300189 000713'],
 ['农业机械',/农机|拖拉机|农业机械化/,'601038'],
 ['光通信',/光模块|光器件|光通信|光互连|硅光芯片/,'300308 300502 300394 002281'],
 ['服务器',/智算中心|算力中心|算力基础设施|AI服务器|数据中心|服务器集群/i,'601138 000977 603019'],
 ['数据基础设施',/数据基础设施建设|国家数据基础设施体系/,'603019 000977'],
 ['印制电路板',/印制电路板|覆铜板|\bPCB\b/i,'002463 002916'],
 ['语音与大模型',/语音识别|语音合成|大语言模型|大模型应用/,'002230'],
 ['量子通信',/量子通信|量子密钥|量子网络/,'688027'],
 ['信息安全',/网络安全|信息安全|密码迁移|数据安全/,'002268 002439'],
 ['医疗设备',/医疗器械|医疗设备|监护仪|医学影像/,'300760'],
 ['家用检测',/血压计|血糖仪|家用检测|家用医疗/,'002432'],
 ['创新药',/创新药|抗肿瘤药|PD-1|药品获批/i,'600276'],
 ['眼科医疗',/眼科|屈光手术/,'300015'],
 ['晶圆制造',/晶圆厂|晶圆制造|芯片代工/,'688981'],
 ['半导体设备',/刻蚀设备|刻蚀机|半导体设备|薄膜沉积设备/,'002371 688012'],
 ['存储芯片',/存储芯片|闪存芯片|NOR Flash/i,'603986'],
 ['温控设备',/液冷|冷板式散热|数据中心制冷/,'002837 300499'],
 ['工业制冷',/工业制冷|冷链设备|冷冻设备/,'000530 002158'],
 ['新能源整车',/新能源汽车|新能源车销量|纯电动汽车|汽车以旧换新/,'002594 600733 601127 000625'],
 ['智能座舱',/智能座舱|域控制器|智能驾驶系统/,'002920'],
 ['工业自动化',/工业机器人|伺服电机|伺服驱动器/,'002747 300124'],
 ['汽车零部件',/汽车零部件|汽车底盘|汽车轻量化/,'601689']
].map(([label,pattern,codes])=>({label,pattern,codes:codes.split(' ')}));
const sectorTerms=[
 ['海南自贸 / 免税 / 旅游',/海南自贸|海南封关|琼州海峡|离岛免税|海南旅游|入境游/],
 ['商业航天 / 卫星互联网',/商业航天|航天器|载人飞船|运载火箭|卫星互联网|卫星通信|星舰|SpaceX/i],
 ['农业种业 / 乡村振兴',/粮食安全|种业|农业农村|农业科技|农村工作会议|农机|乡村振兴/],
 ['AI / 算力 / 端侧AI',/人工智能|(?:Open)?AI(?![a-z])|光模块|算力|大模型|数据中心|智算中心/i],
 ['网络安全 / 量子科技',/量子|网络安全|信息安全|数据安全/],
 ['医药 / 医疗器械',/医疗器械|医疗设备|创新药|生物医药|药品获批/],
 ['半导体 / 电子材料',/半导体|电子材料|光刻|芯片|晶圆/],
 ['液冷 / 温控',/温控设备|液冷|制冷设备|数据中心制冷/],
 ['汽车 / 智能驾驶',/汽车产业|自动驾驶|智能驾驶|新能源车|新能源汽车|智能座舱/],
 ['机器人 / 智能制造',/机器人|智能制造|具身智能/]
];
const majorRules=[
 ['货币政策变动',/降准|降息|加息|下调存款准备金率|调整存款准备金率|央行.{0,10}(?:调整|下调|上调).{0,6}利率/],
 ['全国性政策或监管举措',/中央经济工作会议|国务院常务会议|(?:国务院|证监会|国家发改委|国家发展改革委|财政部|国家数据局|中国人民银行).{0,18}(?:印发|决定|新规|出台|公布|发布|实施|征求意见|通过)/],
 ['重大公司事项',/重大资产重组|终止上市|强制退市|破产重整/]
];
const caution=/立案|退市|终止上市|处罚|下调评级|终止收购|撤回.{0,10}上市|大幅亏损|减持|风险提示|中止交易|停牌|订单取消|暴跌|爆炸|伤亡|违约|跌幅偏离|涨幅偏离|股价异常|^(\*?ST|退市)|破产重整/i;
const businessNews=/增持|回购|中标|获批|获准|签署|签订|新建|量产|投产|试验|实施方案|行动计划|政策落地|改革方案|收购|突破|扩产|产能|业绩|大订单|涨停|跌停|融资|股价异动|投运|开工|上市申请|新产品|建设阶段|增资|投资.{0,10}亿元|获.{0,8}认定|发行股票|净利润/;
const generalMarket=/A股|ETF|板块|证券|央行|基金|上市|产业|投资|科技|宏观|进出口|经济|消费|业绩|通胀|增速|财政|金融|大宗商品|油价|美联储|原油|黄金|汇率|降准|降息|股票|利率|股市|国债|机构|券商|融资|市场|指数|成交额|交易所|工业增加值|PMI|CPI|PPI/i;
function gradeStory(n,hits,sector){
 const outlook=/看点|押注|是否|有何影响|为什么|为何|倾向于|考虑|不触及|不构成|或涨|[？?]|预计|预测|有望|或将|机构观点|市场展望|传闻|或再|专家称|可能|概率|未决定|尚未|不实|否认|解读|研报|策略周报|机构论市|或降息|或加息|证券[：:]|机构[：:]|中信建投[：:]|分析师|投行观点|券商观点/.test(n.title);
 const major=majorRules.find(([,pattern])=>pattern.test(n.title));
 if(major&&!outlook)return [3,major[0]+' · '+n.title.match(major[1])[0]];
 if(caution.test(n.title))return [2,'涉及风险事项'];
 if(outlook)return [1,'机构观点或预期'];
 const term=n.title.match(businessNews)?.[0];
 if(term)return [2,'产业或经营进展 · '+term];
 if(hits.length||sector)return [2,'涉及跟踪行业 · '+(hits[0]?.label||sector[0].split(' / ')[0])];
 if(n.flagged&&generalMarket.test(n.title))return [2,'资讯源重点市场消息'];
 return [1,'一般市场动态'];
}
function classify(n){
 const content=n.title+' '+n.detail;
 const subject=content.replace(/[\u4e00-\u9fa5]{2,20}(?:股份有限公司|有限责任公司)/g,'');
 const hits=segments.filter(s=>s.pattern.test(subject));
 const sector=sectorTerms.find(([,re])=>re.test(n.title))||sectorTerms.find(([,re])=>re.test(subject));
 const topic=hits.find(s=>s.pattern.test(n.title))?.label||sector?.[0]||hits[0]?.label||'市场动态';
 const tickers=unique((Array.isArray(n.tickers)?n.tickers:[]).filter(validCode));
 const [stars,reason]=gradeStory(n,hits,sector);
 return {...n,topic,stars,reason,tickers,sector:sector?.[0],hits,codes:[],risk:caution.test(n.title),
   origin:n.origin||'东方财富',rule:'自动分级依据公开标题、摘要及来源标记，请核对原文。'};
}
function sortStories(items){
 const seen=new Set(),titles=new Set();
 return items.filter(n=>n&&typeof n.title==='string'&&typeof n.detail==='string'&&typeof n.stamp==='string'&&/^\d{12,24}$/.test(n.id))
 .sort((a,b)=>b.stamp.localeCompare(a.stamp)).filter(n=>{
  const key=n.title.replace(/[\s，。：！、【】]/g,'');
  if(!key||seen.has(n.id)||titles.has(key))return false;
  seen.add(n.id);titles.add(key);return true;
 }).slice(0,80);
}
function makeFeed(){
 if(!replay()){removeExpired();collectMajor(headlines)}
 feed=(replay()?flashSeed:headlines).map(classify);
 if(!replay())feed=feed.filter(e=>e.stars!==3||stillTracked(e));
}
function companyAction(name,text){
 let evidence='';
 const verbs=/^(?:公司|集团|控股股东|参股公司|及其子公司|全资子公司|控股子公司|子公司|近日|已|正式|拟|将|宣布|成功|联合|计划|新增|正在|再次|本次|公告称|公告|于\d+月\d+日|合计|首个|首列|首批|首条|旗下|的|与[^，。；]{1,12}){0,5}(中标|签署|签订|承建|承接|获得|获批|获准|获评|投资|调整收购|收购|增持|减持|实现|回购|投产|量产|建设|推出|研发|入选|开工|交付|终止|完成|启动|披露|参与|提供|供应|成为|被立案|无偿划转|发布(?:产品|业绩|公告|股票|新)|发布.{0,6}方案)/;
 for(const clause of text.split(/[。；！？\n【】]/)){
  const at=clause.indexOf(name);
  if(at<0)continue;
  const left=clause.slice(Math.max(0,at-16),at);
  const right=clause.slice(at+name.length).replace(/^\s*[(（]\d{6}(?:\.[A-Z]+)?[)）]\s*/i,'').trim();
  const context=right.replace(/^[：:，\s]*/,'');
  if(/^(?:公司|公告称|公告|表示|澄清|目前|并|与该项目|已|[，：:\s]){0,5}(?:未中标|未参与|未签订|否认|无关|暂无|没有|不涉及|不参与|尚未|并未|并非)/.test(context))return {deny:true};
  if(/(?:传闻|传言|预计|可能|猜测|有望|否认|澄清).{0,5}$/.test(left))continue;
  const action=verbs.test(context)||/(?:承建方|中标人|中标单位|供应商|承建单位|签约方)(?:为|是|：|:)\s*$/.test(left);
  const companyNotice=/^[：:]/.test(right)&&/(?:业绩预告|归母净利润|签署合同|中标通知书|控股股东拟|项目获批|发行股票申请|回购股份|股份回购|量产|投产|药品获|上市申请|被立案|股权方案)/.test(context);
  if(!evidence&&(action||companyNotice)){
   const start=action&&!verbs.test(context)?Math.max(0,at-8):at;
   const words=clause.slice(start).trim();
   evidence=words.slice(0,33)+(words.length>33?'…':'');
  }
 }
 return evidence?{evidence}:{};
}
function association(e,s){
 const name=s.name,code=s.code,text=e.title+' '+e.detail;
 const mentioned=name&&name!==code&&name.length>1&&text.includes(name);
 const role=mentioned?companyAction(name,e.title+'。'+e.detail):{};
 const direct=e.tickers?.includes(code),manual=!e.id&&e.codes.includes(code);
 const segment=e.hits?.find(t=>t.codes.includes(code));
 const broad=s.topic&&s.topic===e.sector&&!!names[code];
 if(role.deny)return null;
 if(role.evidence)return {level:3,reason:`“${role.evidence}”`,kind:'主体行为'};
 const peripheral=/许可证|员工离职|内部人事|限制.{0,10}使用|人事变动|辞去/.test(e.title)&&!segment?.pattern.test(e.title);
 if(segment&&!peripheral){
  const keyword=text.match(segment.pattern)?.[0]||segment.label;
  return {level:2,reason:`“${keyword}”匹配${segment.label}业务，参与情况待核实`,kind:'业务匹配'};
 }
 if(mentioned||direct||manual||broad){
  const reason=mentioned?'摘要提及公司，未确认具体角色':manual?'手动或复盘关联，待核实具体业务':broad?`同属${e.sector}题材，未确认直接参与`:'资讯源关联代码，未确认具体角色';
  return {level:1,reason,kind:mentioned?'仅提及':broad?'同题材':manual?'手动关联':'来源标签'};
 }
 return null;
}
function linkEvents(list){
 const source=replay()?eventSeed.map(n=>({...n,hits:segments.filter(t=>t.pattern.test(n.title+' '+n.detail))})):
  [...restoredMajor(),...feed.filter(e=>e.stars!==3)];
 const local=activeManual().map(e=>({...e,original:e,risk:caution.test(e.title),hits:segments.filter(t=>t.pattern.test(e.title+' '+e.detail))}));
 const candidates=[...local,...source];
 for(const e of candidates){
  const items=[];
  for(const s of list){
   if(!e.id&&!e.codes.includes(s.code))continue;
   const match=association(e,s);
   if(match)items.push({...match,code:s.code});
  }
  const record=tracked(e)&&e.id?historyRecords.get(e.id):null;
  if(record){
   const associations=new Map(record.links.map(link=>[link.code,link]));
   for(const link of items){
    const stock=list.find(s=>s.code===link.code),known=associations.get(link.code);
    if(!known||link.level>known.level||known.name===link.code&&stock.name!==link.code){
     associations.set(link.code,{...link,name:stock.name,topic:stock.topic});recordsDirty=true;
    }
   }
   record.links=[...associations.values()];
   e.links=record.links.filter(l=>list.some(s=>s.code===l.code));
   const original=feed.find(n=>n.id===e.id);
   if(original){original.links=e.links;original.codes=e.links.map(l=>l.code)}
  }else e.links=items;
  e.links.sort((a,b)=>b.level-a.level);
  e.codes=e.links.map(l=>l.code);
 }
 events=candidates.filter(e=>!e.id||e.codes.length||e.stars>=2||generalMarket.test(e.title)).sort(eventOrder);
 if(selectedEvent&&!events.some(e=>eventKey(e)===selectedEvent)){selectedEvent='';strengthFilter=0;filters.mode='全部'}
 if(!replay())registerTracking();
 if($('watchData')&&!eventByKey($('watchData').dataset.tracking))closeDialog();
}
function matchesFor(code){
 return events.flatMap(e=>{
  if(!recentEvent(e))return [];
  const link=e.links.find(x=>x.code===code);
  return link?[{...link,event:e}]:[];
 }).sort((a,b)=>b.level-a.level||eventOrder(a.event,b.event));
}
function checkWatch(force=false){
 if(replay()||document.hidden)return;
 const eventsVisible=!['#holdings','#board','#launch','#plan'].includes(location.hash);
 const opened=$('dialog').open&&$('stockRiskDetail')?.dataset.code;
 const signals=eventsVisible?ranked.filter(s=>s.stars>0||s.technicalScore>=70):[];
 riskCheck.ensure([...account.positions,byCode[opened],...signals],force);
}
function refreshRiskViews(force=false){
 if(replay()||document.hidden)return;
 checkWatch(force);
 document.dispatchEvent(new CustomEvent('risk-updated',{detail:{force}}));
}
function gateSignals(data){
 for(const s of data){
  const risk=riskCheck.readRisk(s,{base:shownDate});
  s.risk=risk;
  const ok=!replay()&&risk.status==='pass'&&quoteState==='ok'&&s.stamp?.startsWith(shownDate);
  s.allowed=!!ok;
  s.status=ok?s.technicalStatus:risk.status==='block'?'风险剔除':'待核实';
  s.score=ok?s.technicalScore:null;
 }
 const order={通过:0,观察:1,淘汰:2,待核实:3,风险剔除:4};
 ranked=data.sort((a,b)=>order[a.status]-order[b.status]||b.score-a.score||a.i-b.i);
}
function riskMeter(s){
 if(s.allowed)return riskCheck.note(s.risk)+meter(s.score);
 const r=s.risk,block=r.status==='block';
 return `<span class="risk-short rb-${block?'block':'unknown'}">${held(s.code)&&block?'持仓风险':s.status} · ${esc(r.status==='pass'?'行情待更新':riskCheck.brief(r))}</span>`;
}
function recalc(){
 makeFeed();
 const fresh=Object.values(prices).map(q=>q.stamp).sort().pop();
 shownDate=fresh?fresh.slice(0,8):'';
 const onlySnap=false;
 const auction=period()==='竞价'&&!onlySnap&&shownDate===day();
 const data=stocks().map((s,i)=>{
  const code=s.code, fallback=ref[code]||[];
  const q=onlySnap?{price:fallback[0],change:fallback[1]}:prices[code]||{};
  const usable=q.stamp?.startsWith(shownDate);
  const basis=auction?q.bid:q.open;
  const gap=onlySnap?fallback[2]:usable&&basis>0&&q.prev>0?(basis/q.prev-1)*100:null;
  return {...s,...q,i,name:q.name||s.name,gap,positions:fallback.slice(3),auction};
 });
 linkEvents(data);
 const count={};
 for(const s of data){
  s.matches=matchesFor(s.code);
  s.best=s.matches[0];
  // Only direct action or a narrow business match qualifies as an event signal.
  s.stars=Math.max(0,...s.matches.filter(m=>m.level>=2&&!m.event.risk).map(m=>m.event.stars));
  if(s.gap>=2&&s.topic!=='市场动态'&&s.topic!=='自选标的')count[s.topic]=(count[s.topic]||0)+1;
 }
 for(const s of data){
  const range=Number.isFinite(s.gap)&&s.gap>=settings.low&&s.gap<=settings.high;
  const linked=count[s.topic]||0;
  const ok=range&&s.stars>=2&&linked>=2&&s.ratio>=settings.ratio&&s.vol>0;
  const obs=Number.isFinite(s.gap)&&s.gap>=1&&s.gap<=7&&(s.stars>=2||linked>=2);
  s.technicalStatus=ok?'通过':obs?'观察':'淘汰';
  s.technicalScore=Math.round(s.stars*8+(range?26:obs?15:0)+Math.min(16,linked*4)+
   Math.min(16,Math.max(0,s.ratio||0)*4)+Math.min(10,Math.max(0,s.turn||0))+(s.change>0?8:0));
  s.linked=linked;
  s.why=!Number.isFinite(s.gap)?'缺少有效开盘数据，暂不参与筛选':
    [range?'高开在区间内':'高开未在区间内',linked>=2?'板块联动':'联动偏弱',s.ratio>=settings.ratio?'量比达标':s.ratio>0?'量比偏低':'量比待确认'].join('，');
 }
 gateSignals(data);
 byCode=Object.fromEntries(ranked.map(x=>[x.code,x]));
}
function showButtons(key,items){
 const bar=$(key);
 bar.innerHTML=items.map(label=>`<button class="${label===filters[key]?'active':''}" aria-pressed="${label===filters[key]}">${label}</button>`).join('');
}
const accessible='role="button" tabindex="0"';
const tag=c=>`<button class="tag" data-stock="${c}">${esc(byCode[c]?.name||names[c]||c)}</button>`;
const stars=(n,mini=false)=>`<span class="star s${n} ${mini?'mini':''}">${'★'.repeat(n)}</span>`;
const pill=(label,n)=>!Number.isFinite(n)?'':`<span class="pill ${n>=75?'high':n<=25?'low':''}" title="12 月 19 日截图记录，点开个股查看日线">${label}${n>=75?'高':n<=25?'低':'中'}位 ${n}%</span>`;
function levels(s){
 const [short,long]=s.positions;
 if(short!=null&&shownDate==='20261218'&&(s.price!=null||s.gap!=null)){
  return pill('短线',short)+pill('半年',long);
 }
 return `<span class="pill">量比 ${fixed(s.ratio)}</span><span class="pill">换手 ${s.turn==null?'--':fixed(s.turn,1)+'%'}</span>`;
}
const nameCell=s=>`<span class="name">${esc(s.name)}</span><small>${s.code}</small>`;
const category=s=>`<span class="category">${esc(s)}</span>`;
const money=(n,plus=false)=>Number.isFinite(n)?(plus&&n>0?'+':'')+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'--';
const returnText=t=>ink(t.pnl,money(t.pnl,true)+' ('+(t.rate>0?'+':'')+fixed(t.rate,3)+'%)');
function renderPositions(){
 let cost=0,total=0,daily=0,valid=true,hasPrev=true;
 const a=account.statement;
 $('positions').innerHTML=account.positions.map(p=>{
  const s=byCode[p.code],t=p.ticket,price=s.price||t?.price;
  const value=price?p.shares*price:null;
  if(!s.price)valid=false;
  if(!s.prev||!s.price)hasPrev=false;
  cost+=p.shares*p.cost;total+=value||0;daily+=s.prev&&s.price?(s.price-s.prev)*p.shares:0;
  const gain=price&&p.cost>0?(price/p.cost-1)*100:null;
  const pnl=t?'券商盈亏 '+returnText(t):'估算盈亏 '+ink(gain);
  const move=t?t.pnl:s.change;
  return `<button data-stock="${p.code}" class="pos" style="--move:var(--${move>0?'red':move<0?'green':'sub'})">
  <span class="row"><span class="name ${tone(move)}">${esc(s.name)}</span><small>${p.code}</small>${levels(s)}<span class="price end ${tone(s.change)}">${fixed(price,3)}</span></span>
  <span class="line"><span><span class="muted">成本</span> ${fixed(p.cost,3)} · ${pnl}</span>${ink(s.change)}</span>
  <span class="line"><span>持仓 <b>${p.shares}</b> 股 · ${s.price?'':'截图'}市值 <b>${money(value)}</b></span>${t?`<small>可用 ${t.available} 股</small>`:''}</span>
  <span class="line">支撑 ${esc(p.support||'--')}　|　压力 ${esc(p.pressure||'--')}</span>
  ${replay()?'':s.allowed?riskCheck.note(s.risk):riskMeter(s)}
  <span class="line note">${esc(p.note||s.topic)}</span></button>`;
 }).join('')||empty('截图仅在本机识别，核对后保存。');
 if(!account.positions.length){$('assets').textContent='截图识别或手动录入，仅保存在本机';return}
 if(a){
  const pnl=account.positions.reduce((c,p)=>c+Math.round(p.ticket.pnl*100),0)/100;
  const marked=valid&&Math.round(total*100)!==Math.round(a.market*100);
  $('assets').innerHTML=`<span class="category">券商截图${a.time?' '+esc(a.time):''}</span>
  <span>总资产 <b>${money(a.assets)}</b></span><span>总市值 ${money(a.market)}</span><span>可用 ${money(account.cash)}</span>
  <span>仓位 ${fixed(a.exposure,1)}%</span><span>总盈亏 ${ink(a.totalPnl,money(a.totalPnl,true))}</span>
  <span>当日参考盈亏 ${ink(a.dayPnl,money(a.dayPnl,true)+' ('+pct(a.dayRate)+')')}</span>
  <span>持仓盈亏 ${ink(pnl,money(pnl,true))}</span>${marked?`<span>最新估值 ${money(total)}</span>`:''}`;
 }else{
  const assets=total+account.cash, gain=total-cost;
  $('assets').innerHTML=`总资产 ${valid?money(assets):'--'} · 总市值 ${valid?money(total):'--'} · 可用 ${money(account.cash)} · 仓位 ${valid&&assets?fixed(total/assets*100,2)+'%':'--'} · 浮动盈亏估算 ${valid?ink(gain,money(gain,true)):'--'} · 当日估算 ${valid&&hasPrev?ink(daily,money(daily,true)):'--'} · 编辑于 ${esc(account.saved?.slice(5))}`;
 }
}
const linkBadge=level=>`<span class="affinity a${level}">${strengths[level]}</span>`;
const storyTag=(e,link)=>`<button class="tag a${link.level}" title="${esc(link.reason)}" data-stock="${link.code}" data-via="${esc(eventKey(e))}"><span>${strengths[link.level][0]}</span> ${esc(byCode[link.code]?.name||link.code)}</button>`;
function renderStatus(){
 document.dispatchEvent(new Event('radar-status'));
 const when=lastNews?lastNews.slice(11):'--:--:--';
 const last=headlines[0]?.stamp.slice(5,16)||'';
 const offline=newsState==='error';
 $('eventSync').textContent=replay()?'截图复盘 · 暂停更新':offline?'连接失败 · 15 秒后重试':newsState==='wait'?'正在连接快讯…':`15 秒检查 · ${when}`;
 $('eventSync').classList.toggle('error',!replay()&&offline);
 $('ticker').textContent=replay()?'截图复盘 · 12-19':offline?(last?'缓存至 '+last:'快讯暂未连接'):newsState==='wait'?'正在检查更新…':'最新 '+last+' · 15 秒检查';
}
function renderEvents(){
 renderStatus();historyStatus();
 for(const e of events)if(tracked(e))e.shownDay=Math.floor((Date.now()-localTime(e.stamp))/DAY_MS);
 const groups=[3,2,1].map(n=>[n,events.filter(e=>e.stars===n)]);
 $('eventMode').innerHTML=[[0,events],...groups].map(([n,list])=>{
  const label=importance[n]||'全部',active=filters.eventMode===label;
  return `<button data-grade="${label}" class="g${n} ${active?'active':''}" aria-pressed="${active}">${label} <b>${list.length}</b></button>`;
 }).join('');
 $('events').innerHTML=groups.map(([n,items])=>{
  if(!items.length||!shownLevel(items[0]))return '';
  return `<div class="gradebar g${n}"><strong>${'★'.repeat(n)} ${importance[n]}事件</strong><span>${items.length} 条</span></div>`+items.map(e=>{
   const key=esc(eventKey(e)),has=e.links.length>0,chosen=selectedEvent===eventKey(e);
   const fresh=e.id&&newIds.has(e.id);
   const type=has?'data-focus':'data-event';
   return `<article class="story ${n===3?'major':''} ${chosen?'chosen':''}" ${type}="${key}" data-story="${key}" ${accessible}>
    <div class="line"><div class="headline">${fresh?'<span class="fresh">新</span> ':''}${esc(e.title)}</div>${e.risk?'<span class="risk">风险观察</span>':''}</div>
    <div class="story-meta"><time>${esc(e.stamp.slice(5,19))}</time><span>${esc(e.origin)}</span><span>${esc(e.reason||e.topic)}</span></div>
    ${tracked(e)?`<div class="until">${trackingTime(e)}</div>`:''}
    <p>${esc(e.detail.replace('【'+e.title+'】',''))||esc(e.title)}</p>
    ${has?`<div class="tags">${orderedLinks(e).slice(0,5).map(l=>storyTag(e,l)).join('')}${e.links.length>5?category('+'+(e.links.length-5)):''}</div>`:''}
    <div class="story-foot"><button class="text" data-event="${key}">详情${e.id?' / 原文':''}</button>${trackingMarkup(e)}
     ${has?`<button type="button" class="locate" data-focus="${key}">${chosen?'已选中':`查看 ${e.links.length} 只关联股`} →</button>`:'<small>暂无匹配标的</small>'}
    </div></article>`;
  }).join('');
 }).join('')||empty(newsState==='wait'&&!replay()?'正在获取最新事件…':newsState==='error'&&!headlines.length?'快讯源暂未连接，正在重试。':'该等级暂无事件');
}
function renderNews(){
 renderStatus();
 $('feed').innerHTML=feed.map((n,i)=>`<article class="flashcard" data-news="${i}" data-story="${esc(eventKey(n))}" ${accessible}>
  <div class="row"><time>${esc(n.stamp.slice(5,16))}</time>${stars(n.stars,true)}<b>${esc(n.title)}</b></div><p>${esc(n.detail)}</p></article>`).join('')||empty(newsState==='wait'?'正在获取快讯…':'网络暂未连接，正在重试。');
}
function orderedLinks(e){
 const boost=s=>typeof stockThemes!=='undefined'&&s?.allowed&&['通过','观察'].includes(s.status)?stockThemes.priority(s.code):0;
 const stage=s=>s?.status==='通过'?2:s?.status==='观察'?1:0;
 return (e.links||[]).slice().sort((a,b)=>b.level-a.level||stage(byCode[b.code])-stage(byCode[a.code])||boost(byCode[b.code])-boost(byCode[a.code])||(byCode[b.code]?.score||0)-(byCode[a.code]?.score||0)||a.code.localeCompare(b.code));
}
function recommendation(s){
 if(!s?.allowed||riskCheck.readRisk(s,{base:shownDate}).status!=='pass')return;
 return s.matches.find(m=>shownLevel(m.event)&&!m.event.risk&&m.level>=2&&(!selectedEvent||selectedEvent===eventKey(m.event)));
}
function eventGroups(){
 const selected=eventByKey(selectedEvent);
 const groups=[],taken=new Set();
 // Keep one primary event per ticker in the overview. The single-event view always shows every tie.
 const risks=strengthFilter===-1;
 const subset=selected?[selected]:events.filter(e=>shownLevel(e)&&recentEvent(e)&&Boolean(e.risk)===risks);
 for(const e of subset){
  const links=orderedLinks(e).filter(l=>{
   if(strengthFilter>0&&l.level!==strengthFilter)return false;
   if(!selected&&strengthFilter===0&&l.level<2)return false;
   if(!selected&&taken.has(l.code))return false;
   if(!selected&&strengthFilter===0&&recommendation(byCode[l.code])?.event!==e)return false;
   taken.add(l.code);return true;
  });
  if(links.length)groups.push({e,links});
 }
 return groups;
}
function selectEvent(key){
 selectedEvent=key;filters.mode='全部';strengthFilter=0;
 if(key){
  const e=eventByKey(key);
  if(!e){selectedEvent='';toast('这条事件已移出最新列表');return}
  if(!shownLevel(e))filters.eventMode='全部';
 }
 if($('dialog').open)closeDialog();
 renderEvents();renderAuction();renderPool();
 $('auctions').scrollTop=0;
 if(key&&window.innerWidth<=820)document.querySelector('.auction').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});
}
function renderAuction(){
 if(typeof stockThemes!=='undefined'&&!replay()&&!$('eventDashboard').hidden)stockThemes.ensure(ranked.filter(s=>s.allowed&&s.stars&&s.matches.some(m=>m.level>=2)));
 const items=['全部','通过','观察','淘汰'];
 showButtons('mode',items);
 const picked=eventByKey(selectedEvent),groups=eventGroups();
 const rows=groups.flatMap(g=>g.links.map(l=>byCode[l.code]));
 const counts=items.slice(1).map(x=>`<span>${x} <strong>${rows.filter(s=>s.status===x).length}</strong></span>`).join('');
 $('phase').textContent=ranked[0]?.auction?'买一参考 · 待成交确认':
  !shownDate?'等待行情':`${shownDate.slice(4,6)}-${shownDate.slice(6)} 开盘 · ${quoteState==='error'?'缓存 ':'更新 '}${quoteTime.slice(11)}`;
 const controls=[[0,picked?'全部关联':'推荐'],[3,'强关联'],[2,'中关联'],[1,'弱关联']];
 if(!picked)controls.push([-1,'风险观察']);
 $('relations').innerHTML=controls.map(([n,label])=>`<button class="a${n} ${strengthFilter===n?'active':''}" data-strength="${n}" aria-pressed="${strengthFilter===n}">${label}</button>`).join('')+
  (picked?'<button class="back" data-focus="">全部事件 ×</button>':'<button class="text why-link" data-explain>分级依据</button>');
 $('selected').hidden=!picked;
 $('selected').innerHTML=picked?`<button class="text" data-event="${esc(eventKey(picked))}">${stars(picked.stars,true)} ${esc(picked.title)}</button> ${trackingMarkup(picked)}${picked.risk?' <span class="risk">风险观察</span>':''}`:'';
 const withheld=ranked.filter(s=>s.stars&&!s.allowed);
 const flagged=withheld.filter(s=>s.risk.status==='block').length;
 const notice=!picked&&strengthFilter===0&&withheld.length?`<span>风险剔除 ${flagged} · 待核实 ${withheld.length-flagged}</span>`:'';
 $('stats').innerHTML=`${notice}<span>${groups.length} 个事件 · <strong>${rows.length} 只</strong></span>${counts}<span>高开 ${settings.low}%–${settings.high}% <strong>${rows.filter(x=>x.gap!=null&&x.gap>=settings.low&&x.gap<=settings.high).length} 只</strong></span>`;
 $('auctions').innerHTML=groups.map(({e,links})=>{
  const key=esc(eventKey(e));
  const visible=links.filter(l=>filters.mode==='全部'||byCode[l.code].status===filters.mode);
  if(!visible.length)return '';
  const heading=picked?'':`<div class="stock-group" data-event="${key}" ${accessible}>${stars(e.stars,true)}<b>${esc(e.title)}</b><small>${esc(e.stamp.slice(5,16))}</small>${trackingMarkup(e)}<button class="text" data-focus="${key}">展开 ${e.links.length} 只</button></div>`;
  const sections=[3,2,1].map(level=>{
   const matches=visible.filter(l=>l.level===level);
   if(!matches.length)return '';
   const label=picked?`<div class="gradebar a${level}"><strong>${strengths[level]} · ${matches.length} 只</strong><span>${['','仅作线索','业务环节匹配','有具体行为依据'][level]}</span></div>`:'';
   const cards=matches.map(l=>{
    const s=byCode[l.code];
    return `<article class="signal ${s.status==='观察'?'observe':s.status==='通过'?'passed':''}" data-stock="${s.code}" data-level="${level}" data-via="${key}" ${accessible}>
    <div class="row">${nameCell(s)}<span title="集合竞价筛选结果" class="end pill status ${s.status==='通过'?'pass':s.status==='淘汰'?'reject':''}">${s.status}</span></div>
    <div class="row">${linkBadge(level)}<small>${esc(l.kind)}</small></div>
    ${typeof stockThemes!=='undefined'&&s.allowed&&['通过','观察'].includes(s.status)?stockThemes.badge(s.code):''}
    <div class="association" title="${esc(l.reason)}">${esc(l.reason)}</div>
    <div class="line"><span class="big ${tone(s.gap)}">${pct(s.gap)}</span><small>${s.auction?'买一':'开盘'} ${fixed(s.auction?s.bid:s.open)}</small></div>
    <div class="pairs"><span>量比 <b>${fixed(s.ratio)}</b></span><span>换手 <b>${s.turn==null?'--':fixed(s.turn,1)+'%'}</b></span></div>
    ${riskMeter(s)}</article>`;
   }).join('');
   return label+cards;
  }).join('');
  return heading+sections;
 }).join('')||empty(newsState==='wait'&&!replay()?'正在匹配事件和标的…':notice?'暂无通过核查的推荐。点开事件可查看关联股票和风险依据。':'暂无符合条件的标的。可切换事件等级、关联强度或竞价状态。');
}
function meter(score){return `<div class="meter ${score>=70?'hot':''}"><i style="--w:${score}%"></i><span>${score}</span></div>`}
function renderPool(){
 showButtons('watchMode',['事件推荐','全部','持仓','竞价通过','强关注']);
 const mode=filters.watchMode,word=$('search').value.trim().toLowerCase();
 const list=ranked.map(s=>({s,match:mode==='事件推荐'?recommendation(s):s.best})).filter(({s,match})=>{
  const search=(s.code+s.name+s.topic+s.role+s.matches.map(m=>m.event.title).join(' ')).toLowerCase().includes(word);
  return search&&(mode==='事件推荐'&&match||mode==='全部'||mode==='持仓'&&held(s.code)||mode==='竞价通过'&&s.status==='通过'||mode==='强关注'&&s.allowed&&s.score>=70);
 });
 const stage=s=>s.status==='通过'?2:s.status==='观察'?1:0;
 list.sort((a,b)=>mode==='事件推荐'?eventOrder(a.match.event,b.match.event)||b.match.level-a.match.level||stage(b.s)-stage(a.s)||(stage(a.s)&&typeof stockThemes!=='undefined'?stockThemes.byPriority(a.s,b.s):0)||b.s.score-a.s.score:b.s.score-a.s.score);
 $('poolCount').textContent=`${list.length} 只 · ${mode==='事件推荐'?'强 / 中关联':'观察评分'}`;
 $('pool').innerHTML=list.map(({s,match},i)=>`<article class="quote" data-stock="${s.code}" data-via="${match?esc(eventKey(match.event)):''}" ${accessible}>
 <div class="row"><span class="rank ${i>=3?'dim':''}">${i+1}</span>${nameCell(s)}<span class="price end ${tone(s.change)}">${fixed(s.price)}</span></div>
 <div class="row">${match?linkBadge(match.level):category(s.role)} ${match?stars(match.event.stars,true):''} ${held(s.code)?'<span class="pill">持仓</span>':''}<span class="end">${ink(s.change)}</span></div>
 ${mode==='事件推荐'&&stage(s)&&typeof stockThemes!=='undefined'?stockThemes.badge(s.code):''}
 ${match?`<div class="why" title="${esc(match.reason)}">${esc(match.event.title)}</div>`:''}
 <div class="pairs"><span>${esc(s.topic.split(' / ')[0])}</span><span>开盘 ${pct(s.gap)} · 量比 ${fixed(s.ratio)}</span></div>${riskMeter(s)}</article>`).join('')||empty('暂无匹配。可切到「全部」搜索完整关注池。');
}
function renderAlerts(){
 $('clear').hidden=!logs.length;
 $('alerts').innerHTML=logs.map(l=>`<div class="alert"><time>${esc(l.time)}</time>　${esc(l.text)}</div>`).join('')||empty('暂无实时异动。交易时段记录涨跌幅、触及涨停和持仓支撑压力位变化。');
 $('push').textContent=push?'关闭推送':'开启推送';
}
function monitor(old){
 if(!['竞价','盘中'].includes(period()))return;
 const hits=[];
 for(const s of ranked){
  const prev=old[s.code],p=held(s.code);
  if(!s.stamp?.startsWith(day())||!prev?.stamp?.startsWith(day())||s.stamp===prev.stamp)continue;
  const reasons=[];
  if(Math.abs(s.change)>=settings.threshold&&Math.abs(prev.change)<settings.threshold)reasons.push('涨跌幅 '+pct(s.change));
  if(s.cap>0&&s.price>=s.cap&&prev.price<s.cap)reasons.push('触及涨停');
  if(p){
   const points=x=>String(x).split(/[^\d.]+/).map(Number).filter(v=>v>0);
   for(const x of points(p.pressure))if(s.price>=x&&prev.price<x)reasons.push('上穿 '+x);
   for(const x of points(p.support))if(s.price<=x&&prev.price>x)reasons.push('下穿 '+x);
  }
  if(reasons.length)hits.push(s.name+' '+reasons.join(' · '));
 }
 if(!hits.length)return;
 logs=hits.map(text=>({time:now().slice(5),text})).concat(logs).slice(0,80);save('logs',logs);
 if(push&&Notification.permission==='granted'){
  try{new Notification('T-1 事件雷达',{body:hits.slice(0,4).join('\n'),tag:'radar1'})}
  catch(error){console.warn(error);toast('系统通知未送达，异动已记录在页面中')}
 }
}
// A 72-hour window contains three 15:00 checkpoints. Date columns are Beijing sessions.
function watchDates(e){
 const start=localTime(e.stamp);
 let first=localTime(e.stamp.slice(0,10)+' 15:00:00');
 if(first<=start)first+=DAY_MS;
 return [0,1,2].map(k=>bjStamp(first+k*DAY_MS).slice(0,10));
}
const watchMemo=new Map();
async function recentBars(key){
 const memo=watchMemo.get(key);
 if(memo&&Date.now()-memo.at<120000)return memo.value;
 const value=await query(key==='index'?'session-days':'recent-bars?codes='+key);
 watchMemo.set(key,{value,at:Date.now()});return value;
}
function dailyRecord(bars,code,date){
 const q=prices[code];
 if(date===now().slice(0,10)&&q?.stamp?.slice(0,8)===date.replaceAll('-','')&&q.stamp.slice(8,12)>='0930'&&q.vol>0&&q.prev>0&&q.price>0&&Number.isFinite(q.change))return q.change;
 const i=bars.findIndex(b=>b[0]===date);
 if(i<1||!(bars[i][5]>0)||!(bars[i-1][2]>0))return null;
 return (bars[i][2]/bars[i-1][2]-1)*100;
}
function watchView(e,series,indexDays,scope){
 const dates=watchDates(e),links=orderedLinks(e).filter(l=>scope==='core'?l.level>=2:scope==='all'||l.level===Number(scope));
 const today=now().slice(0,10),time=now().slice(11,16);
 const cols=dates.map(date=>{
  const weekend=[0,6].includes(new Date(date).getUTCDay());
  const future=date>today||date===today&&time<'09:30';
  const values=links.map(l=>weekend||future?null:dailyRecord(series.get(l.code)||[],l.code,date));
  const nums=values.filter(Number.isFinite);
  let state=weekend?'周末休市':future?'待开盘':date===today&&time<'15:00'?'盘中':'收盘';
  if(!weekend&&!future&&!nums.length){
   state=indexDays.length&&!indexDays.includes(date)&&indexDays.at(-1)>date?'休市':'暂无行情';
  }
  const avg=nums.length?sum(nums)/nums.length:null;
  return {date,values,state,avg,up:nums.filter(n=>n>0).length,n:nums.length};
 });
 const active=cols.filter(c=>c.n);
 let trend='等待首个有成交的交易日';
 if(active.length===1)trend='已有 1 日行情，等待下一交易日对比';
 if(active.length>=2){
  const [a,b]=active.slice(-2);
  const paired=b.values.flatMap((v,i)=>Number.isFinite(v)&&Number.isFinite(a.values[i])?[[a.values[i],v]]:[]);
  if(paired.length){
   const delta=sum(paired.map(([v,w])=>w-v))/paired.length;
   const change=paired.filter(([,w])=>w>0).length-paired.filter(([v])=>v>0).length;
   trend=`${b.date.slice(5)} 较 ${a.date.slice(5)} · 同一批 ${paired.length} 只的平均涨幅${delta>0?'增加':delta<0?'减少':'持平'}${delta?fixed(Math.abs(delta))+' 个百分点':''}，上涨家数${change===0?'不变':(change>0?'增加':'减少')+Math.abs(change)+' 家'}`;
  }else trend='相邻交易日暂缺可比较的个股';
 }
 return `<div class="watch-head"><b>${links.length} 只关联股</b><span>${esc(trackingTime(e))}</span></div>
 <div class="watch-metrics">${cols.map(c=>`<div><div class="watch-date">${c.date.slice(5)} <small>${c.state}</small></div>
 <strong>${c.n?ink(c.avg):'—'}</strong><small>${c.n?`上涨 ${c.up} / ${c.n} 只`:'无有效样本'}</small></div>`).join('')}</div>
 <div class="watch-change">${esc(trend)}</div>
 <table class="watch-table"><thead><tr><th>个股 / 关联</th>${cols.map(c=>`<th>${c.date.slice(5)}</th>`).join('')}</tr></thead><tbody>
 ${links.map((l,i)=>`<tr><td><button type="button" class="text" data-stock="${l.code}" data-via="${esc(eventKey(e))}">${esc(byCode[l.code]?.name||l.code)}</button> ${linkBadge(l.level)}</td>${cols.map(c=>`<td>${Number.isFinite(c.values[i])?ink(c.values[i]):'—'}</td>`).join('')}</tr>`).join('')}
 </tbody></table>
 <p class="hint">从发布后的首个 15:00 起按北京时间列出 3 个自然日。上方为所选范围内各日有效个股的等权平均涨跌幅，涨跌幅相对前收，盘中发布当日包含发布前走势。休市、未开盘或缺少成交的股票不计入均值。</p>`;
}
function trackingMarkup(e){
 if(!tracked(e)||!e.links?.length)return '';
 return `<button class="watch-open" type="button" data-track="${esc(eventKey(e))}">三日跟踪</button>`;
}
async function showTracking(e){
 if(!e||!tracked(e)){toast('该事件已结束跟踪');return}
 const key=eventKey(e);
 modal('三日跟踪',`<div class="watch-title">${stars(3,true)} <b>${esc(e.title)}</b></div>
 <div class="hint">${esc(e.stamp)} · ${esc(e.origin)} ${e.risk?' · 风险观察':''}</div>
 <div id="watchScope" class="filters" role="group" aria-label="跟踪范围"></div>
 <div id="watchData" aria-live="polite">正在读取交易日行情…</div>
 <div class="action"><button data-event="${esc(key)}">事件详情</button><button data-focus="${esc(key)}">查看关联股</button><button class="accent" data-close>关闭</button></div>`,true);
 const view=$('watchData'), links=orderedLinks(e);
 view.dataset.tracking=key;
 const series=new Map();
 const scopeBar=$('watchScope');
 let scope='all';
 const nCore=links.filter(l=>l.level>=2).length;
 const options=[['all','全部关联',links.length],['core','强、中关联',nCore],...([3,2,1].map(n=>[String(n),strengths[n],links.filter(l=>l.level===n).length]))];
 const choices=options.filter(([key,label,n])=>n&&(key==='all'||(n<links.length&&(key!=='core'||[3,2].every(level=>links.some(l=>l.level===level))))));
 scopeBar.innerHTML=choices.map(([key,label,n])=>`<button data-scope="${key}" class="${key===scope?'active':''}" aria-pressed="${key===scope}">${label} ${n}</button>`).join('');
 scopeBar.hidden=choices.length<2;
 scopeBar.onclick=ev=>{
  const btn=ev.target.closest('[data-scope]');
  if(!btn)return;
  scope=btn.dataset.scope;
  for(const choice of scopeBar.children){
   choice.classList.toggle('active',choice===btn);
   choice.setAttribute('aria-pressed',String(choice===btn));
  }
  view.refreshWatch?.();
 };
 let next=0;
 const failed=[];
 const worker=async()=>{
  while(next<links.length&&view.isConnected&&$('dialog').open){
   const code=links[next++].code;
   try{series.set(code,await recentBars(code))}catch(error){failed.push(code)}
  }
 };
 const history=recentBars('index').catch(()=>[]);
 await Promise.all(Array.from({length:Math.min(4,links.length)},worker));
 const days=await history;
 if(!view.isConnected||!$('dialog').open)return;
 if(!stillTracked(e)){view.textContent='该事件已结束跟踪';return}
 const update=()=>{
  if(!view.isConnected||!$('dialog').open||!stillTracked(e))return;
  view.innerHTML=watchView(e,series,days,scope)+(failed.length?`<p class="hint">${failed.length} 只股票的日线暂未返回。<button class="text" data-track="${esc(key)}">重试</button></p>`:'');
 };
 view.refreshWatch=update;
 update();
}

function clock(){
 $('clock').textContent=now().slice(11)+' 北京时间';
 $('session').textContent=replay()?'复盘':period();
}
function draw(){
 const snapshots=['events','feed','auctions'].map(id=>{
  const pane=$(id),offset=pane.scrollTop;
  if(offset<10)return {id,offset:0};
  const edge=pane.getBoundingClientRect().top;
  const node=[...pane.querySelectorAll('[data-story],[data-stock]')].find(n=>n.getBoundingClientRect().bottom>edge);
  return {id,offset,key:node?.dataset.story||node?.dataset.stock,y:node?.getBoundingClientRect().top-edge};
 });
 recalc();checkWatch();clock();renderPositions();renderEvents();renderNews();renderAuction();renderPool();renderAlerts();
 for(const {id,offset,key,y} of snapshots){
  const pane=$(id);
  const anchor=key&&[...pane.querySelectorAll('[data-story],[data-stock]')].find(n=>(n.dataset.story||n.dataset.stock)===key);
  if(anchor)pane.scrollTop+=anchor.getBoundingClientRect().top-pane.getBoundingClientRect().top-y;
  else pane.scrollTop=offset;
 }
 document.dispatchEvent(new Event('radar-render'));
 $('light').classList.toggle('on',!replay()&&quoteState==='ok');
 $('source').textContent=replay()?'截图复盘 · 2026-12-19':quoteState==='ok'?
  '腾讯行情 · '+dt(shownDate+'000000').slice(0,5)+' · '+Object.keys(prices).length+' 只':
  (quoteState==='wait'?'连接中 · ':'暂未更新 · ')+(Object.keys(prices).length?'缓存 '+quoteTime.slice(5,16):'等待行情');
}
const codeList=()=>stocks().map(s=>s.code).sort().join(',');
function loadQuotes(){
 if(pricesJob)return pricesJob;
 const seq=epoch,old=prices,codes=codeList();
 const chunks=codes.match(/(?:\d{6},){0,79}\d{6}/g)||[];
 pricesJob=Promise.allSettled(chunks.map(key=>query('quotes?codes='+key))).then(parts=>{
  const loaded=parts.filter(r=>r.status==='fulfilled').map(r=>r.value);
  if(!loaded.length)throw Error('没有可用行情');
  return Object.assign({},...loaded);
 }).then(data=>{
  if(seq!==epoch)return;
  prices=data;quoteTime=now();quoteState='ok';save('quotes',prices);save('time',quoteTime);
 },()=>{if(seq===epoch)quoteState='error'}).then(()=>{
  if(seq!==epoch)return;
  pricesJob=null;draw();
  if(quoteState==='ok'){monitor(old);renderAlerts();$('watchData')?.refreshWatch?.()}
  if(codes!==codeList())return loadQuotes();
 });
 return pricesJob;
}
function loadNews(){
 if(newsJob)return newsJob;
 const seq=epoch;
 newsJob=query('news').then(items=>{
  if(seq!==epoch)return;
  const sorted=sortStories(items);
  if(!sorted.length)throw Error('快讯未返回有效记录');
  const changed=JSON.stringify(headlines)!==JSON.stringify(sorted);
  const previous=new Set(headlines.map(n=>n.id)),was=newsState;
  newsState='ok';lastNews=now();save('lastNews',lastNews);
  if(!changed&&was==='ok'){renderStatus();return}
  const codes=codeList();
  newIds=new Set(previous.size?sorted.filter(n=>!previous.has(n.id)).map(n=>n.id):[]);
  headlines=sorted;save('news',headlines);
  draw();
  if(codes!==codeList())return loadQuotes();
 }).catch(error=>{
  if(seq!==epoch)return;
  newsState='error';renderStatus();
  if(!headlines.length){renderEvents();renderNews();renderAuction()}
 }).finally(()=>{if(seq===epoch)newsJob=null});
 return newsJob;
}
async function refresh(part='all',manual=false){
 if(replay()){draw();if(manual)toast('已重新载入截图复盘，可在设置中切换联网行情');return}
 if(part==='news')return loadNews();
 if(part==='quotes')return loadQuotes();
 if(busy)return;
 const seq=epoch;busy=true;
 $('refresh').disabled=true;$('refreshText').textContent='更新中';
 try{
  await Promise.all([loadQuotes(),loadNews()]);
  if(manual&&seq===epoch)toast(quoteState==='error'?'行情暂未更新，已保留可用数据':newsState==='error'?'行情已更新，快讯暂未连接':'已检查事件、快讯和行情');
 }finally{
  if(seq===epoch){busy=false;$('refresh').disabled=false;$('refreshText').textContent='刷新'}
 }
}
function start(){
 epoch++;busy=false;newsJob=null;pricesJob=null;
 document.dispatchEvent(new Event('radar-settings'));
 if(replay()&&historyRun){historyRun.abort();historyRun=null;lastAttempt=0;historyState=''}
 clearInterval(intervalNews);clearInterval(intervalMarket);
 $('refresh').disabled=false;$('refreshText').textContent='刷新';draw();
 if(!replay()){
  refresh();fillHistory();
  intervalNews=setInterval(()=>{
   if(document.hidden)return;
   checkDeadline();loadNews();
   if(historyState==='partial')fillHistory();
   if(!replay()&&events.some(e=>tracked(e)&&e.shownDay!==Math.floor((Date.now()-localTime(e.stamp))/DAY_MS))){renderEvents();$('watchData')?.refreshWatch?.()}
  },liveMs);
  intervalMarket=setInterval(()=>{
   if(document.hidden)return;
   if(settings.rate&&(['盘中','竞价','待开盘'].includes(period())||now().slice(11,16)==='15:01'||quoteState==='error'||shownDate!==day()&&period()==='午休'))loadQuotes();
  },(settings.rate||60)*1000);
 }
}
function resumeFeed(){
 if(!replay()&&!document.hidden){
  const missed=Date.now()-localTime(lastNews||'1970-01-01 00:00:00')>300000;
  checkDeadline();loadNews();loadQuotes();if(missed)fillHistory(true);
 }
}
document.addEventListener('visibilitychange',resumeFeed);
window.addEventListener('online',resumeFeed);
window.addEventListener('pageshow',e=>{if(e.persisted)resumeFeed()});
function modal(title,body,wide=false){
 const dlg=$('dialog');stopChart();stopChart=()=>{};
 $('heading').textContent=title;$('content').innerHTML=body;dlg.classList.toggle('wide',wide);
 if(!dlg.open)dlg.showModal();dlg.scrollTop=0;
}
function closeDialog(){$('dialog').close()}
$('dialog').addEventListener('close',()=>{if(!$('dialog').open){stopChart();stopChart=()=>{}}});
const metric=(k,v)=>`<div class="metric">${esc(k)}<strong>${v}</strong></div>`;
function explain(){
 modal('数据与评分说明',`<h3>行情与时间</h3><p>${replay()?'当前为 2026-12-19 截图复盘。未展示的字段保留为空。':'行情来自腾讯公开报价，可能有延迟。最近一次成功请求为 '+(quoteTime||'暂无')+'。快讯来自东方财富，联网时每 15 秒检查最新 80 条，按编号和标题去重。后台标签页可能被浏览器限速，返回页面时会重新检查。'} </p><h3>持仓与券商记录</h3><p>券商截图中的总盈亏和当日参考盈亏是账户数据，持仓盈亏为当前持有股票的逐笔盈亏之和。截图未注明日期，所示时刻来自截图。卡片价格和市值随行情更新，券商盈亏保留截图值。变更股数、成本或资金后，页面按行情与持仓估算盈亏，无法计入当天交易和费用。</p>
 <h3 id="eventCriteria">事件等级与个股关联</h3>
 <p><b>★★★ 重大</b>　降准降息、全国性政策或监管举措、重大资产重组、终止上市等。预测或传闻不按重大处理。</p>
 <p><b>★★ 重要</b>　行业动向、公司中标、投产、回购、业绩进展或风险事项等，也参考资讯源的重点市场标记。</p>
 <p><b>★ 一般</b>　常规市场数据、机构观点及其他动态。同级按发布时间倒序。手动录入的事件使用你选择的星级。</p>
 <p>强关联需要报道中的公司名称与具体行为对应，例如签约、中标或投资。中关联表示事件涉及的业务环节与本地行业标签匹配。仅提到名称、同属宽泛题材或资讯源标注代码时列为弱关联。自动匹配可能遗漏或误判，请核对原文。</p>
 <p><b>三日跟踪</b>　重大事件及关联股从发布时刻起保留 72 小时，按北京时间计算，包含周末。手动新增的重大事件按录入时刻起算。事件离开最新 80 条快讯后仍可查看，到期自动退出，独立持仓与其他事件的关联不受影响。跟踪记录保存在当前浏览器。</p>
 <p>推荐、竞价通过与强关注均需先完成一进二页面所列的公告和基本面筛查。财报亏损和预亏只作提示，资料不全时暂不推荐。默认推荐只显示保留期内的强、中关联，风险关键词命中的事件单列。每只股票优先归入关联最强的事件，强度相同时比较事件等级、时间。同一事件按关联强度、竞价状态、主线概念和盘面观察评分排列。点开单个事件可看全部关联。事件重要性和关联强度均不代表股价方向。</p>
 <p>候选股票来自本地关注池、持仓、手动记录和快讯关联的 A 股代码，常规池上限 100 只，三日跟踪标的额外保留。仅有题材联系不等于参与具体项目。</p>
 <h3>竞价观察</h3><p>北京时间工作日 09:15–09:25 使用买一价作参考，其余时段使用行情源的开盘价，均相对昨收计算。交易时段按工作日估算，以行情日期为准。量比和换手取当时的行情快照，无法反推历史竞价金额。</p>
 <p>默认通过条件为高开 ${settings.low}%–${settings.high}%、量比 ≥ ${settings.ratio}、至少两只同题材股票高开 2% 及以上、关联事件 ≥ 2 星，且有成交。高开 1%–7% 并有事件或板块联动的其余股票列入观察。</p>
 <h3>观察评分 · 满分 100</h3><p>取有效强、中关联事件的最高星级，每星 8 分。高开达标 26 分，其他符合观察条件的 15 分。板块联动每只 4 分，最高 16 分。量比乘 4，最高 16 分。换手率每 1% 计 1 分，最高 10 分。上涨加 8 分。强关注门槛为 70 分。</p>
 <p>个股详情按实际日线计算。历史事件保留用于复盘，新闻与股票的关键词关联需自行核实。</p>
 <h3>本机数据</h3><p>持仓、成本、交易记录及参数保存在当前设备的浏览器中。截图只在本机识别。查询行情时仅向行情源发送股票代码。保持网页打开才能持续监测异动。</p><div class="action"><button data-settings>调整设置</button><button class="accent" data-close>知道了</button></div>`);
}
function detailEvent(e){
 if(!e)return;
 const blocks=[3,2,1].map(level=>{
  const items=orderedLinks(e).filter(l=>l.level===level);
  if(!items.length)return '';
  return `<div class="link-block"><h3>${linkBadge(level)}　${items.length} 只</h3>${items.map(l=>`<div class="link-reason">${storyTag(e,l)}<span>${esc(l.reason)}</span></div>`).join('')}</div>`;
 }).join('');
 modal(e.title,`<div class="row">${stars(e.stars)} <b>${importance[e.stars]}</b> ${e.risk?'<span class="risk">风险观察</span>':''}<span class="muted">${esc(e.stamp)} · ${esc(e.origin)}</span></div>
 <p>${esc(e.detail)}</p>${e.id?`<a href="https://finance.eastmoney.com/a/${esc(e.id)}.html" target="_blank" rel="noopener noreferrer">查看东方财富原文 ↗</a>`:''}
 ${tracked(e)?`<div class="watch-head"><span>${trackingTime(e)}</span>${trackingMarkup(e)}</div>`:''}
 <div class="rule">${esc(e.reason||e.topic)} · ${esc(e.rule)}</div>${blocks||'<p class="hint">暂未找到足够的个股关联依据。</p>'}
 <div class="action">${e.origin==='手动记录'?'<button id="delEvent" class="remove">移除此事件</button>':''}<button data-new>新增事件</button>${e.links?.length?`<button class="accent" data-focus="${esc(eventKey(e))}">查看关联股</button>`:'<button data-close class="accent">关闭</button>'}</div>`);
 if($('delEvent'))$('delEvent').onclick=()=>{custom=custom.filter(item=>item!==(e.original||e));save('events',custom);closeDialog();start()};
}
function newEvent(){
 modal('新增观察事件',`<form id="newEvent"><label>事件标题<input name="title" maxlength="80" required></label>
 <div class="details"><label>重要性<select name="stars"><option value="3">★★★</option><option value="2">★★</option><option value="1">★</option></select></label><label>题材<input name="topic" maxlength="22" required></label></div>
 <label>相关股票代码，用空格或逗号隔开<input name="codes" required placeholder="000572，002320"></label><p></p>
 <label>事件内容<textarea name="detail" rows="3" maxlength="1000" required></textarea></label>
 <label>观察条件<input name="rule" maxlength="150"></label>
 <div class="error" id="issue"></div><div class="action"><button type="button" data-close>取消</button><button class="accent">保存事件</button></div></form>`);
 $('newEvent').onsubmit=e=>{
  e.preventDefault();const row=Object.fromEntries(new FormData(e.target));
  const codes=[...new Set(row.codes.trim().split(/[,，、\s]+/))];
  if(!row.title.trim()||!row.topic.trim()||!codes.every(validCode)||new Set([...universe(),...codes]).size>100){$('issue').textContent='核对标题、题材和六位代码。关注池最多 100 只。';return}
  const next=[{...row,codes,origin:'手动记录',stamp:now(),stars:Number(row.stars),rule:row.rule||'关注开盘表现与板块联动'},...custom];
  if(!save('events',next)){$('issue').textContent='浏览器存储不可用';return}
  custom=next;filters.eventMode='全部';selectedEvent='';strengthFilter=0;closeDialog();start();$('events').scrollTop=0;toast('事件已保存');
 };
}
// Keep the extra history before the visible window for moving-average warm-up.
const ranges=[60,120,250];
const averages=[[5,'#ac6405'],[10,'#296aa0'],[20,'#8651a4'],[60,'#a43429'],[120,'#197566'],[250,'#ae4075']];
let chartRange=read('klineRange',120);
if(!ranges.includes(chartRange))chartRange=120;
let stopChart=()=>{};

function prepareDaily(rows,until){
 const sorted=new Map();
 for(const row of rows){
  if(!Array.isArray(row))continue;
  const [date,o,c,h,l,v]=row;
  if(!/^\d{4}-\d\d-\d\d$/.test(date)||date>until)continue;
  if(![o,c,h,l,v].every(Number.isFinite)||l>Math.min(o,c)||h<Math.max(o,c)||v<0)continue;
  sorted.set(date,{date,o,c,h,l,v,ma:{}});
 }
 const bars=[...sorted.values()].sort((a,b)=>a.date.localeCompare(b.date));
 for(const [n] of averages){
  let total=0;
  for(let i=0;i<bars.length;i++){
   total+=bars[i].c;
   if(i>=n)total-=bars[i-n].c;
   if(i>=n-1)bars[i].ma[n]=total/n;
  }
 }
 for(let i=1;i<bars.length;i++){
  const prev=bars[i-1].c;
  if(prev>0)bars[i].move=(bars[i].c/prev-1)*100;
 }
 return bars;
}
const volumeLabel=v=>v>=1e8?fixed(v/1e8)+' 亿手':v>=1e4?fixed(v/1e4)+' 万手':Math.round(v).toLocaleString('zh-CN')+' 手';
function pricePosition(bars,n){
 if(bars.length<n)return '--';
 const recent=bars.slice(-n);
 const lo=Math.min(...recent.map(b=>b.l)),hi=Math.max(...recent.map(b=>b.h));
 return hi>lo?Math.round((recent.at(-1).c-lo)/(hi-lo)*100)+'%':'--';
}
function mountDaily(root,stock,offline,through,extra={}){
 const request=new AbortController();
 if(typeof stockThemes!=='undefined')stockThemes.mount(root,stock,offline,through,extra,request.signal);
 let observer=null,history=[],windowBars=[],focus=-1,chosen='',drag=null;
 const context={stock,...extra,basis:''};
 const visible=new Set([5,10,20]);
 stopChart=()=>{request.abort();observer?.disconnect()};
 root.innerHTML=`<div class="k-heading">
  <div class="k-label"><strong>日 K 线</strong><span></span></div>
  <div class="k-ranges" role="group" aria-label="显示交易日数">${ranges.map(n=>`<button type="button" data-days="${n}" aria-pressed="${chartRange===n}">${n}日</button>`).join('')}</div>
 </div>
 <div class="k-jump" hidden><button type="button" data-prev-day aria-label="前一交易日">‹ 前一天</button>
 <select aria-label="选择日 K 交易日" class="k-date"></select>
 <button type="button" data-next-day aria-label="后一交易日">后一天 ›</button>
 <button type="button" data-last-day>最新</button></div>
 <div class="k-body"></div><section class="shape-panel" aria-label="日 K 形态与短期趋势" hidden></section>`;
 const body=root.querySelector('.k-body');
 root.setAttribute('aria-label','当日分时与日 K 线');
 const minute=typeof intraday!=='undefined'?intraday.mount(root,stock,offline,through,request.signal):null;
 const nav=root.querySelector('.k-jump'),picker=root.querySelector('.k-date'),analysis=root.querySelector('.shape-panel');
 const prev=nav.querySelector('[data-prev-day]'),next=nav.querySelector('[data-next-day]'),latest=nav.querySelector('[data-last-day]');
 latest.textContent=extra.review?'复盘日':offline?'最后一天':'最新';
 function jump(target){
  if(!target)return;
  const dialog=$('dialog'),top=dialog.getBoundingClientRect().top+dialog.querySelector('.modalHead').offsetHeight;
  dialog.scrollTop+=target.getBoundingClientRect().top-top-6;
 }
 function riskUpdate(){if(typeof dailyAnalysis!=='undefined')dailyAnalysis.risk(analysis,stock)}
 document.addEventListener('risk-updated',riskUpdate,{signal:request.signal});
 analysis.onclick=e=>{if(e.target.closest('[data-show-minute]'))jump(root.querySelector('.minute-box'))};
 const minuteHead=root.querySelector('.minute-head');
 if(minuteHead){
  const link=document.createElement('button');
  link.type='button';link.className='text to-analysis';link.textContent='看研判 ↓';link.hidden=true;
  link.onclick=()=>jump(analysis);minuteHead.insertBefore(link,minuteHead.lastElementChild);
 }
 function report(){
  const index=history.findIndex(b=>b.date===chosen);
  if(index<0)return;
  picker.value=chosen;prev.disabled=chosen===windowBars[0].date;
  next.disabled=latest.disabled=index===history.length-1;
  const days=history.slice(0,index+1);
  body.querySelector('.k-positions').textContent=`20 日位置 ${pricePosition(days,20)} · 半年位置 ${pricePosition(days,120)}`;
  if(typeof dailyAnalysis==='undefined'){analysis.hidden=false;analysis.textContent='形态研判模块未加载，请刷新页面。';return}
  analysis.hidden=false;
  const summary=dailyAnalysis.render(analysis,history,index,context);
  riskUpdate();
  const shortcut=body.querySelector('.k-report');
  shortcut.textContent=summary?summary.shape.name+' · '+summary.verdict+' ↓':'查看研判 ↓';
  if(minuteHead)minuteHead.querySelector('.to-analysis').hidden=false;
 }
 for(const el of root.querySelectorAll('[data-days]')){
  el.onclick=()=>{
   chartRange=Number(el.dataset.days);save('klineRange',chartRange);
   for(const peer of root.querySelectorAll('[data-days]'))peer.setAttribute('aria-pressed',String(peer===el));
   if(history.length)plot();
  };
 }
 function message(label,action){
  body.innerHTML=`<div class="k-message" role="status">${label} ${action?`<button type="button">${action}</button>`:''}</div>`;
  if(action)body.querySelector('button').onclick=fetchDaily;
 }
 async function fetchDaily(){
  message('正在读取日线…');
  try{
   const series=await query('daily?codes='+stock.code+'&info=1',{signal:request.signal});
   if(request.signal.aborted)return;
   const rows=Array.isArray(series)?series:series.rows;
   context.basis=series.source||'腾讯 · 前复权';
   root.querySelector('.k-label span').textContent=context.basis;
   history=prepareDaily(rows,through||(offline?'2026-12-18':now().slice(0,10)));
   if(!history.length){message('暂无可用日线','重新加载');return}
  }catch(error){
   if(!request.signal.aborted)message('暂时无法获取日线','重试');
   return;
  }
  body.innerHTML=`<div class="k-readout"></div>
  <div class="k-legend" role="group" aria-label="显示或隐藏均线">${averages.map(([n,color])=>`<button type="button" style="--ma:${color}" data-ma="${n}" aria-pressed="${visible.has(n)}" title="切换 ${n} 日均线">MA${n}<span></span></button>`).join('')}</div>
  <div class="k-hint"><span>点日 K 看当天分时 ↑</span><button type="button" class="text k-report">看研判 ↓</button></div>
  <div class="k-canvas" role="slider" aria-label="${esc(stock.name)} 日 K 线，点选或用左右方向键查看对应分时及研判" tabindex="0" aria-valuemin="1"></div>
  <div class="k-info"><span class="k-length"></span><span class="k-positions"></span></div>`;
  body.querySelector('.k-report').onclick=()=>jump(analysis);
  nav.hidden=false;
  if(through&&through!==history.at(-1).date)minute?.select(history.at(-1).date);
  for(const el of body.querySelectorAll('[data-ma]')){
   const n=Number(el.dataset.ma);
   el.disabled=history.length<n;
   el.onclick=()=>{
    if(visible.has(n))visible.delete(n);else visible.add(n);
    el.setAttribute('aria-pressed',String(visible.has(n)));plot();
   };
  }
  const panel=body.querySelector('.k-canvas');
  plot();
  observer=new ResizeObserver(()=>plot());
  observer.observe(panel);
 }
 function plot(){
  const panel=body.querySelector('.k-canvas');
  const w=panel.clientWidth,h=panel.clientHeight;
  if(w<140||h<125)return;
  windowBars=history.slice(-chartRange);
  const count=windowBars.length;
  const last=windowBars.at(-1).date;
  if(picker.length!==count||picker.options[0]?.value!==last){
   picker.innerHTML=windowBars.slice().reverse().map(b=>`<option value="${b.date}">${b.date}</option>`).join('');
  }
  if(chosen&&!windowBars.some(b=>b.date===chosen)){
   chosen=last;minute?.select(offline?last:null);
  }
  if(!chosen)chosen=last;
  const active=averages.filter(([n])=>visible.has(n));
  const vals=windowBars.flatMap(b=>[b.l,b.h,...active.map(([n])=>b.ma[n]).filter(Number.isFinite)]);
  const bottom=Math.min(...vals),top=Math.max(...vals);
  const pad=Math.max(.015,(top-bottom)*.085,top===bottom?Math.abs(top)*.015:0);
  const hi=top+pad,lo=bottom-pad;
  const x0=5,x1=w-(hi>=1000?65:53),topY=10,base=Math.round(h*.70);
  const volumeTop=base+15,volumeBottom=h-22;
  const step=(x1-x0)/count,bw=Math.max(.78,Math.min(14,step*.68));
  const maxVolume=Math.max(1,...windowBars.map(b=>b.v));
  const px=i=>x0+(i+.5)*step;
  const py=v=>topY+(hi-v)/(hi-lo)*(base-topY);
  const axis=Array.from({length:5},(_,i)=>{
   const y=topY+i*(base-topY)/4;
   return `<path class="k-guide" d="M${x0},${y}H${x1}"/><text x="${w-2}" y="${y+4}" text-anchor="end">${fixed(hi-i*(hi-lo)/4)}</text>`;
  });
  const ticks=Math.min(count,w<480?3:5);
  for(let i=0;i<ticks;i++){
   const idx=ticks===1?0:Math.round(i*(count-1)/(ticks-1));
   const x=i===0?x0:i===ticks-1?x1:px(idx);
   const date=windowBars[idx].date;
   axis.push(`<path class="k-guide" d="M${x} ${topY}V${volumeBottom}"/><text x="${x}" y="${h-5}" text-anchor="${i===0?'start':i===ticks-1?'end':'middle'}">${i===0||i===ticks-1?date:date.slice(5)}</text>`);
  }
  const candlesticks=windowBars.map((b,i)=>{
   const x=px(i),open=py(b.o),close=py(b.c);
   const y=Math.min(open,close),height=Math.abs(open-close);
   const volH=b.v?Math.max(1,b.v/maxVolume*(volumeBottom-volumeTop)):0;
   const color=b.c>b.o?'#c5352e':b.c<b.o?'#217f60':'#8a7064';
   return `<g class="k-bar" data-date="${b.date}" fill="${color}">
    <path stroke="${color}" stroke-width="${Math.min(1,bw)}" d="M${x} ${py(b.h)}V${py(b.l)}"/>
    <rect x="${x-bw/2}" y="${height<1?(close+open-1)/2:y}" width="${bw}" height="${Math.max(1,height)}"/>
    <rect x="${x-bw/2}" y="${volumeBottom-volH}" width="${bw}" height="${volH}" opacity=".76"/></g>`;
  });
  const lines=active.map(([n,color])=>{
   const points=windowBars.map((bar,i)=>bar.ma[n]===undefined?'':px(i)+','+py(bar.ma[n])).filter(Boolean);
   return points.length>1?`<polyline class="k-ma" data-period="${n}" points="${points.join(' ')}" stroke="${color}" fill="none" stroke-width="1.15" stroke-linejoin="round"/>`:'';
  });
  panel.innerHTML=`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
   ${axis.join('')}<path class="k-guide" d="M${x0} ${volumeBottom}H${x1}"/>
   <text x="${w-2}" y="${volumeTop+10}" text-anchor="end">成交量</text>
   <rect class="k-pinned" y="${topY}" height="${volumeBottom-topY}" width="${Math.max(4,step)}" fill="#aa4931" opacity=".15"/>
   ${candlesticks.join('')}${lines.join('')}
   <path class="k-cross"/><g class="k-mark"><rect width="${w-x1-1}" height="17" rx="3"/><text x="${(w-x1-1)/2}" y="12" text-anchor="middle"></text></g>
  </svg>`;
  const cross=panel.querySelector('.k-cross'),mark=panel.querySelector('.k-mark');
  panel.setAttribute('aria-valuemax',count);
  body.querySelector('.k-length').textContent=count<chartRange?`仅有 ${count} 个交易日`:`${count} 个交易日`;
  function inspect(index,pointerY){
   focus=Math.min(count-1,Math.max(0,index));
   const b=windowBars[focus],x=px(focus);
   const cursor=Number.isFinite(pointerY)&&pointerY>=topY&&pointerY<=base;
   const y=cursor?pointerY:py(b.c);
   const price=cursor?hi-(y-topY)/(base-topY)*(hi-lo):b.c;
   cross.setAttribute('d',`M${x0} ${y}H${x1} M${x} ${topY}V${volumeBottom}`);
   mark.setAttribute('transform',`translate(${x1} ${y-8.5})`);
   mark.querySelector('text').textContent=fixed(price);
   const info=body.querySelector('.k-readout');
   info.innerHTML=`<strong>${b.date}</strong> <span>开 <b>${fixed(b.o)}</b></span><span>高 <b>${fixed(b.h)}</b></span><span>低 <b>${fixed(b.l)}</b></span><span>收 <b class="${tone(b.c-b.o)}">${fixed(b.c)}</b></span>${ink(b.move)} <span>量 <b>${volumeLabel(b.v)}</b></span>`;
   for(const el of body.querySelectorAll('[data-ma]'))el.firstElementChild.textContent=' '+fixed(b.ma[el.dataset.ma]);
   panel.setAttribute('aria-valuenow',focus+1);
   panel.setAttribute('aria-valuetext',info.innerText);
  }
  const indexOfDate=()=>windowBars.findIndex(b=>b.date===chosen);
  function choose(index,reveal=false,reset=false){
   const i=Math.min(count-1,Math.max(0,index)),bar=windowBars[i];
   if(!bar)return;
   chosen=bar.date;
   inspect(i);
   panel.querySelector('.k-pinned').setAttribute('x',px(i)-Math.max(4,step)/2);
   panel.dataset.selected=chosen;
   report();
   if(reveal||reset)minute?.select(!offline&&reset&&(!through||through===chosen)?null:chosen);
   if(reveal===true)jump(root.querySelector('.minute-box'));
  }
  function at(e){
   const x=e.clientX-panel.getBoundingClientRect().left;
   return Math.max(0,Math.min(count-1,Math.floor((x-x0)/step)));
  }
  prev.onclick=()=>choose(indexOfDate()-1,'step');
  next.onclick=()=>choose(indexOfDate()+1,'step');
  latest.onclick=()=>choose(count-1,'step',true);
  picker.onchange=()=>choose(windowBars.findIndex(b=>b.date===picker.value),true);
  panel.onpointerdown=e=>{
   if(!e.isPrimary||e.button!==0)return;
   drag=e.pointerId;
   inspect(at(e));
  };
  panel.onpointermove=e=>{
   if(drag===e.pointerId)inspect(at(e),e.clientY-panel.getBoundingClientRect().top);
   else if(e.pointerType==='mouse')inspect(at(e),e.clientY-panel.getBoundingClientRect().top);
  };
  panel.onpointercancel=()=>{drag=null;inspect(indexOfDate())};
  panel.onpointerleave=e=>{if(e.pointerType==='mouse'){drag=null;inspect(indexOfDate())}};
  panel.onpointerup=e=>{
   if(drag!==e.pointerId)return;
   drag=null;choose(at(e),true);
  };
  panel.onkeydown=e=>{
   const pos=indexOfDate();
   const target={ArrowLeft:pos-1,ArrowRight:pos+1,Home:0,End:count-1,Enter:pos,' ':pos}[e.key];
   if(typeof target==='number'){e.preventDefault();choose(target,e.key==='Enter'||e.key===' '?true:'step')}
  };
  choose(indexOfDate());
 }
 if(offline)message('截图复盘截至 2026-12-18','联网查看历史 K 线');
 else fetchDaily();
}

function updateStockRisk(){
 const box=$('stockRiskDetail');
 if(!box||!$('dialog').open)return;
 const s=byCode[box.dataset.code];
 if(!s){box.textContent='该股已移出当前列表，请重新核对。';$('stockVerdict').textContent='待核实';return}
 $('stockVerdict').textContent=s.allowed?s.score+' · '+s.status:s.status;
 const html=riskCheck.markup(s.risk);
 if(box.lastView!==html){box.innerHTML=html;box.lastView=html}
}
function detailStock(s,via=''){
 if(!s)return;
 const p=held(s.code),snap=replay();
 const matched=events.filter(e=>e.codes.includes(s.code)).sort((a,b)=>Number(eventKey(b)===via)-Number(eventKey(a)===via));
 modal(s.name+'  '+s.code,`<div class="line"><div class="row"><span class="big ${tone(s.change)}">${fixed(s.price)}</span>${ink(s.change)} ${category(s.topic)}</div><small>${snap?'截图参考':dt(s.stamp)}</small></div>
 <div class="factset">${[['今开',fixed(s.open)],['昨收',fixed(s.prev)],['开盘涨幅',ink(s.gap)],['量比',fixed(s.ratio)],['换手率',s.turn!=null?fixed(s.turn)+'%':'--'],['观察评分','<span id="stockVerdict"></span>']].map(x=>metric(...x)).join('')}</div>
 <div id="stockRiskDetail" data-code="${s.code}"></div>
 <div class="rule">${s.why}。${s.stars?`计分事件 ${s.stars} 星`:'暂无可计分事件'}，板块内 ${s.linked} 只高开 2% 以上。</div>
 <section id="trend" aria-label="日 K 线"></section>
 ${p?`<h3>持仓 ${p.shares} 股 · 成本 ${fixed(p.cost,3)}</h3>${p.ticket?`<div class="hint">券商截图 ${esc(account.statement?.time)} · 可用 ${p.ticket.available} 股 · 现价 ${fixed(p.ticket.price,3)} · 市值 ${money(p.ticket.value)}<br>券商盈亏 ${returnText(p.ticket)} · 账户可取 ${money(account.statement.withdrawable)} 元</div>`:''}<p>支撑 ${esc(p.support||'--')}　压力 ${esc(p.pressure||'--')}</p><p class="muted">${esc(p.note)}</p>`:''}
 <h3>相关事件 · 关联依据</h3>${matched.map((e,i)=>{
   const match=e.links.find(l=>l.code===s.code);
   return `<div class="noteLine"><div class="row">${linkBadge(match.level)} ${stars(e.stars,true)} ${e.risk?'<span class="risk">风险观察</span>':''}<button class="text" data-related="${i}">${esc(e.title)}</button>${trackingMarkup(e)}</div><div class="hint">${esc(match.reason)}</div></div>`;
  }).join('')||'暂无关联事件'}
 <div class="action"><button data-close>关闭</button><button class="accent" id="stockEdit">${p?'编辑持仓':'添加到持仓'}</button></div>`,true);
 $('stockEdit').onclick=()=>editor(p?[]:[{code:s.code,name:s.name,cost:s.price||'',shares:''}]);
 for(const button of $('content').querySelectorAll('[data-related]'))button.onclick=()=>detailEvent(matched[Number(button.dataset.related)]);
 riskCheck.ensure([s]);updateStockRisk();
 mountDaily($('trend'),s,snap);
}
function options(){
 modal('设置',`<form id="options"><div class="details">
 <input type="hidden" name="source" value="online">
 <label>交易时段刷新<select id="rate" name="rate">${[15,30,60,180,0].map(n=>`<option value="${n}">${n?n+' 秒':'仅手动'}</option>`).join('')}</select></label>
 ${[['low','高开下限（%）',0,29],['high','高开上限（%）',0.1,30],['ratio','最低量比',0,100],['threshold','涨跌幅提醒（%）',0.1,30]].map(([key,label,min,max])=>`<label>${label}<input name="${key}" type="number" min="${min}" max="${max}" step="0.1" value="${settings[key]}" required></label>`).join('')}</div>
 <p class="hint">行情按北京时间估算交易时段。联网时每 15 秒检查一次事件和快讯，从后台返回时重新检查行情。</p>
 <div class="line"><button type="button" class="text" data-new>＋ 新增观察事件</button><button type="button" class="text" data-explain>查看评分规则</button></div>
 <div class="error" id="issue"></div><div class="action"><button type="button" data-close>取消</button><button class="accent">保存设置</button></div></form>`);
 $('rate').value=settings.rate;
 $('options').onsubmit=e=>{
  e.preventDefault();const next=Object.fromEntries(new FormData(e.target));
  for(const k of ['rate','low','high','ratio','threshold'])next[k]=Number(next[k]);
  if(next.low>=next.high){$('issue').textContent='高开上限须高于下限';return}
  if(!save('options',next)){$('issue').textContent='请允许浏览器保存本机数据';return}
  if(next.source!==settings.source){selectedEvent='';strengthFilter=0;filters.eventMode='全部';filters.mode='全部'}
  settings=next;closeDialog();start();toast('设置已更新');
 };
}

function field(label,key,value,attr=''){
 return `<label>${label}<input name="${key}" value="${esc(value)}" ${attr}></label>`;
}
function record(p={}){
 return `<div class="record"><div class="fields">
 ${field('代码','code',p.code,'inputmode="numeric" maxlength="6" pattern="[036489][0-9]{5}" required')}
 ${field('名称','name',p.name,'maxlength="18" placeholder="可自动填写"')}
 ${field('股数','shares',p.shares,'type="number" step="1" min="1" max="999999999" required')}
 ${field('成本价','cost',p.cost,'type="number" step="0.0001" min="0" max="1000000" required')}
 <button class="remove" type="button" data-remove>移除</button></div>
 <details><summary>支撑、压力与备注</summary><div class="details">${field('支撑位','support',p.support,'maxlength="60"')}${field('压力位','pressure',p.pressure,'maxlength="60"')}</div>${field('备注','note',p.note,'maxlength="140"')}</details></div>`;
}
function editor(add=[],detected=null,base=account){
 const rows=detected?.rows||base.positions.concat(add);
 const source=detected?.statement?detected:detected?null:base;
 const cash=detected?.cash??base.cash;
 modal(detected?'核对截图持仓':'编辑持仓',`<form id="editForm"><p class="hint">${detected?esc(detected.hint):'修改股数、成本或可用资金后，页面改为按行情估算盈亏。修改只保存在当前浏览器。'}</p>
 <div id="records">${rows.map(record).join('')}</div>
 <div class="line"><button type="button" id="add">＋ 新增持仓</button>${field('可用资金（元）','cash',cash,'type="number" step="0.01" min="0" required')}</div>
 ${detected?`<details><summary>查看截图识别文字</summary><p class="hint">${esc(detected.text)}</p></details>`:''}
 <p class="error" id="issue"></p><div class="action"><button type="button" data-close>取消</button><button class="accent" type="submit">保存持仓</button></div></form>`,true);
 $('add').onclick=()=>{$('records').insertAdjacentHTML('beforeend',record());$('records').lastElementChild.querySelector('input').focus()};
 $('records').onclick=e=>{if(e.target.hasAttribute('data-remove'))e.target.closest('.record').remove()};
 $('records').oninput=e=>{
  if(e.target.name==='code'&&e.target.value.length===6){
   e.target.closest('.record').querySelector('[name=name]').value=byCode[e.target.value]?.name||'';
  }
 };
 $('editForm').onsubmit=e=>{
  e.preventDefault();
  const positions=[...$('records').children].map(r=>{
   const entry=Object.fromEntries([...r.querySelectorAll('input')].map(x=>[x.name,x.value.trim()]));
   entry.shares=Number(entry.shares);entry.cost=Number(entry.cost);entry.name=entry.name||byCode[entry.code]?.name||names[entry.code]||entry.code;return entry;
  });
  const codes=positions.map(p=>p.code);
  if(new Set(codes).size!==codes.length){$('issue').textContent='代码重复，请合并同一只股票的持仓';return}
  if(new Set([...Object.keys(names),...activeManual().flatMap(e=>e.codes),...codes]).size>100){$('issue').textContent='关注池最多 100 只股票';return}
  const next={positions,cash:Number(e.target.elements.cash.value),saved:now().slice(0,16)};
  const initial=source?.rows||source?.positions;
  if(source?.statement&&next.cash===source.cash&&initial.length===positions.length&&positions.every(p=>initial.some(q=>q.code===p.code&&q.shares===p.shares&&q.cost===p.cost&&q.ticket))){
   next.statement=source.statement;
   for(const p of positions)p.ticket=initial.find(q=>q.code===p.code).ticket;
  }
  if(!save('holdingsV2',next)){$('issue').textContent='浏览器存储不可用，请检查隐私设置';return}
  account=next;closeDialog();start();toast('持仓已保存在本机');
 };
}
// The broker uses two lines per security and shows no six-digit codes.
function readBrokerTable(lines){
 const clean=s=>s.replace(/[\s,，]/g,'').replace(/[−－–]/g,'-');
 const items=lines.map(l=>({...l,v:clean(l.text)})).sort((a,b)=>a.y-b.y);
 const header=items.find(l=>/持仓[\/／]可用/.test(l.v));
 if(!header||!items.some(l=>/成本[\/／]现价/.test(l.v)))return null;
 const end=items.find(l=>l.y>header.y&&l.v.startsWith('隐藏'))?.y??1;
 const num=s=>s&&/^[+-]?\d+(\.\d+)?%?$/.test(s)?Number(s.replace('%','')):null;
 function cell(y,left,right){
  const hit=items.filter(l=>l.x>=left&&l.x<right&&Math.abs(l.y-y)<.009).sort((a,b)=>Math.abs(a.y-y)-Math.abs(b.y-y))[0];
  return num(hit?.v);
 }
 function summary(re,index=0){
  const label=items.find(l=>l.y<header.y&&re.test(l.v));
  if(!label)return null;
  const value=items.find(l=>l.y>label.y+.006&&l.y<label.y+.075&&Math.abs(l.x-label.x)<.085&&/^[+-]?\d/.test(l.v));
  return num(value?.text.replace(/[,，]/g,'').match(/[+\-−]?\d+(?:\.\d+)?%?/g)?.[index]?.replace('−','-'));
 }
 const clock=items.find(l=>l.y<header.y&&/^\d{1,2}:\d{2}$/.test(l.v));
 const statement={time:clock?.v||'',assets:summary(/^总资产/),market:summary(/^总市值/),withdrawable:summary(/^可取/),
  exposure:num(items.find(l=>/^仓位/.test(l.v))?.v.slice(2)),totalPnl:summary(/^总盈亏/),dayPnl:summary(/^当日参考盈亏/),dayRate:summary(/^当日参考盈亏/,1)};
 const cash=summary(/^可用/);
 const rows=[];
 const table=items.filter(l=>l.y>header.y+.008&&l.y<end);
 for(const l of table){
  if(l.x>.24||!/[一-龥]/.test(l.v))continue;
  const shares=cell(l.y,.53,.78),cost=cell(l.y,.78,1),pnl=cell(l.y,.24,.53);
  if(!Number.isInteger(shares)||shares<=0||cost===null||cost<0)continue;
  const next=table.find(n=>n.x<.24&&n.y>l.y+.008&&n.y<l.y+.05&&num(n.v)!==null);
  if(!next)continue;
  const match=Object.values(byCode).find(s=>s.name===l.v)||watchSeed.find(s=>s.name===l.v);
  const code=match?.code||'', prior=held(code);
  const available=cell(next.y,.53,.78),price=cell(next.y,.78,1),rate=cell(next.y,.24,.53),value=num(next.v);
  const row={...prior,code,name:l.v,shares,cost,ticket:null};
  if([available,price,rate,pnl,value].every(Number.isFinite)&&available>=0&&available<=shares&&Math.abs(price*shares-value)<.011)
   row.ticket={available,price,rate,pnl,value};
  rows.push(row);
 }
 const complete=rows.length>0&&rows.every(r=>r.ticket)&&Number.isFinite(cash)&&
  Object.entries(statement).every(([k,v])=>k==='time'||Number.isFinite(v))&&
  Math.abs(sum(rows.map(r=>r.ticket.value))-statement.market)<.011&&Math.abs(statement.market+cash-statement.assets)<.011;
 const merged=complete?rows:account.positions.filter(p=>!rows.some(r=>r.code===p.code)).concat(rows);
 return {recognized:rows.length,rows:merged,cash:cash??account.cash,statement:complete?statement:null,
  text:items.filter(x=>x.y>=header.y&&x.y<end).map(x=>x.text).join(' '),
  hint:complete?`已核对 ${rows.length} 只持仓，市值 ${money(statement.market)} 元。保存将按本图更新持仓，请核对名称、代码和成本。`:
  `识别到 ${rows.length} 只持仓，汇总未核对完整。已保留其余持仓，请核对可用资金并移除已清仓股票后保存。`};
}
function recognize(lines){
 const broker=readBrokerTable(lines);
 if(broker?.rows?.length&&broker.recognized)return broker;
 const ordered=lines.slice().sort((a,b)=>a.y-b.y||a.x-b.x), candidates=[];
 const full=ordered.map(o=>o.text).join('\n');
 const title=ordered.find(o=>/我的持仓|总资产/.test(o.text));
 const bottom=title?ordered.find(o=>o.y>title.y&&/集合竞价筛选|7.?24.*快讯|按重要性分级/.test(o.text))?.y:null;
 const active=ordered.filter(o=>!bottom||o.y<bottom);
 for(const l of active){
  const code=l.text.match(/(?:^|[^\d.])([034689]\d{5})(?![\d.])/)?.[1]||Object.keys(names).find(c=>l.text.trim()===names[c]);
  if(code&&!candidates.some(x=>x.code===code))candidates.push({...l,code});
 }
 const rows=account.positions.map(p=>({...p}));let count=0;
 for(const l of candidates.slice(0,24)){
  const nextX=Math.min(1,...candidates.filter(x=>x.x>l.x+.03&&Math.abs(x.y-l.y)<.02).map(x=>x.x));
  const nextY=Math.min(l.y+.13,...candidates.filter(x=>x.y>l.y+.02&&Math.abs(x.x-l.x)<.05).map(x=>x.y));
  const block=active.filter(x=>x.x>=l.x-.025&&x.x<nextX-.005&&x.y>=l.y-.015&&x.y<nextY-.002).map(x=>x.text).join(' ').replaceAll(',','');
  const cost=block.match(/成本(?:价)?\s*[：:]?\s*(\d+(?:\.\d+)?)/)?.[1];
  const shares=block.match(/(?:持仓|数量|持有)\s*[：:]?\s*(\d+)\s*(?:股|[^\d.]|$)/)?.[1]||block.match(/(\d+)\s*股/)?.[1];
  const row=rows.find(x=>x.code===l.code);
  const values={code:l.code,name:byCode[l.code]?.name||'',shares:shares||'',cost:cost||''};
  if(row){
   if(cost)row.cost=cost;
   if(shares)row.shares=shares;
  }else rows.push(values);
  if(cost||shares)count++;
 }
 return {rows,text:full,hint:`找到 ${Math.min(candidates.length,24)} 个股票代码，其中 ${count} 个读到股数或成本。未识别的字段保留原值或空白，请核对后保存。`};
}
$('upload').onclick=()=>$('picture').click();
$('picture').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 e.target.value='';
 if(f.size>16*1024*1024||!f.type.startsWith('image/')){toast('请选择 16 MB 以内的图片');return}
 $('upload').disabled=true;$('upload').textContent='本机识别中…';
 try{
  const result=await readLocalImage(f);
  editor([],result);
 }catch(error){toast(error.message||'识别失败，请手动编辑')}
 finally{$('ocrProgress').hidden=true;$('upload').disabled=false;$('upload').textContent='上传持仓截图'}
};
$('search').oninput=renderPool;
$('edit').onclick=()=>editor();
$('refresh').onclick=()=>refresh('all',true);
$('settings').onclick=options;
$('source').onclick=explain;
$('explain').onclick=explain;
$('clear').onclick=()=>{logs=[];save('logs',logs);renderAlerts()};
$('push').onclick=async()=>{
 if(push){push=false;toast('已关闭此页面通知')}
 else{
  if(!('Notification'in window)){toast('当前浏览器不支持系统通知，请查看页面内异动');return}
  try{push=await Notification.requestPermission()==='granted'}
  catch(err){console.warn('无法获取通知权限',err);push=false}
  toast(push?'网页打开期间，将在交易时段推送异动':'浏览器未授权通知，仍可查看页面内异动');
 }
 save('push',push);renderAlerts();
};
$('eventMode').onclick=e=>{
 const button=e.target.closest('[data-grade]');if(!button)return;
 filters.eventMode=button.dataset.grade;selectedEvent='';strengthFilter=0;filters.mode='全部';
 renderEvents();renderAuction();renderPool();$('events').scrollTop=0;$('auctions').scrollTop=0;
};
$('relations').onclick=e=>{
 const button=e.target.closest('[data-strength]');if(!button)return;
 strengthFilter=Number(button.dataset.strength);filters.mode='全部';renderAuction();$('auctions').scrollTop=0;
};
for(const key of ['mode','watchMode'])$(key).onclick=e=>{
 if(!e.target.matches('button'))return;
 filters[key]=e.target.textContent;
 if(key==='mode'){renderAuction();$('auctions').scrollTop=0}
 if(key==='watchMode')renderPool();
};
document.addEventListener('click',e=>{
 const t=e.target.closest('[data-track],[data-close],[data-event],[data-focus],[data-stock],[data-news],[data-new],[data-explain],[data-settings]');
 if(!t)return;
 const d=t.dataset;
 if('track' in d)showTracking(eventByKey(d.track));
 else if('stock' in d)detailStock(byCode[d.stock],d.via);
 else if('focus' in d)selectEvent(d.focus);
 else if('event' in d)detailEvent(eventByKey(d.event));
 else if('news' in d)detailEvent(feed[Number(d.news)]);
 else if('new' in d)newEvent();
 else if('explain' in d){explain();if(t.matches('.why-link,#gradeHelp'))$('eventCriteria')?.scrollIntoView({block:'center'})}
 else if('settings' in d)options();
 else closeDialog();
});
document.addEventListener('keydown',e=>{
 if((e.key===' '||e.key==='Enter')&&e.target.matches('[role=button]')){e.preventDefault();e.target.click()}
});
$('dialog').addEventListener('click',e=>{
 if(e.target===$('dialog')){
  const r=$('dialog').getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog();
 }
});
document.addEventListener('risk-updated',()=>{
 if(replay())return;
 gateSignals(ranked);renderPositions();updateStockRisk();
 if(!['#board','#holdings','#launch','#plan'].includes(location.hash)){renderAuction();renderPool()}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshRiskViews(true)});
window.addEventListener('pageshow',e=>{if(e.persisted)refreshRiskViews(true)});
window.addEventListener('online',()=>refreshRiskViews(true));
window.addEventListener('offline',()=>refreshRiskViews());
window.addEventListener('hashchange',()=>refreshRiskViews());
$('refresh').addEventListener('click',()=>refreshRiskViews(true));
document.addEventListener('themes-updated',()=>{
 if(!replay()&&!$('eventDashboard').hidden){renderEvents();renderAuction();renderPool()}
});
setInterval(()=>refreshRiskViews(),30000);
setInterval(()=>{clock();checkDeadline()},1000);
start();
