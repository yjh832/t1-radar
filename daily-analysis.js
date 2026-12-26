'use strict';
// A bar and its predecessors are the entire input. Never inspect later rows.
const dailyAnalysis=(()=>{
 const high=bars=>Math.max(...bars.map(x=>x.h));
 const low=bars=>Math.min(...bars.map(x=>x.l));
 const mean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
 const vol=bars=>mean(bars.map(x=>x.v));
 const size=b=>Math.abs(b.c-b.o);
 const span=b=>b.h-b.l;
 const top=b=>Math.max(b.c,b.o),bottom=b=>Math.min(b.c,b.o);
 const up=b=>b.c>b.o,down=b=>b.c<b.o;
 const body=b=>size(b)/(span(b)||1);
 const frac=n=>Math.round(n*100)+'%';
 const fmt=n=>Number.isFinite(n)?n.toFixed(2):'—';
 function candle(rows){
  const b=rows.at(-1),p=rows.at(-2),a=rows.at(-3);
  const width=span(b),part=body(b),upper=width?(b.h-top(b))/width:0,lower=width?(bottom(b)-b.l)/width:0;
  const trend=n=>{
   const before=rows.slice(0,-n);
   if(before.length<6)return 0;
   const run=before.at(-1).c/before.at(-6).c-1;
   return run>.025?1:run<-.025?-1:0;
  };
  const prior=trend(1),triple=trend(3),pair=trend(2);
  const match=(name,bias,desc,count=1)=>({name,bias,desc,count,part,upper,lower});
  if(!width)return match('一字线',0,'全天同价，缺少价格交锋信息，先核实是否能成交。');
  const long=x=>body(x)>=.55&&size(x)>=x.o*.009;
  const inside=(price,x)=>price>=bottom(x)&&price<=top(x);
  if(a&&long(a)&&long(p)&&long(b)&&inside(p.o,a)&&inside(b.o,p)){
   const three=[a,p,b];
   if(three.every(x=>up(x)&&x.h-x.c<=.25*span(x))&&a.c<p.c&&p.c<b.c)
    return match('红三兵',1,'三根阳线逐日收高，后两日开在前一日实体内，均接近最高价。'+(triple>0?'此前已有涨幅，留意冲高回落。':'买盘连续占优，观察前高能否转成支撑。'),3);
   if(three.every(x=>down(x)&&x.c-x.l<=.25*span(x))&&a.c>p.c&&p.c>b.c)
    return match('三只乌鸦',-1,'三根阴线逐日收低，开盘反抽后卖压仍占优。',3);
  }
  if(a&&long(a)&&size(p)<=size(a)*.38&&long(b)){
   const mid=(a.o+a.c)/2;
   if(triple<0&&down(a)&&top(p)<=a.c&&up(b)&&b.c>mid)return match('早晨之星',1,'下跌后小实体止跌，第三日阳线收复首日阴线的一半。',3);
   if(triple>0&&up(a)&&bottom(p)>=a.c&&down(b)&&b.c<mid)return match('黄昏之星',-1,'上涨后小实体停顿，第三日阴线回吐首日阳线的一半以上。',3);
  }
  if(part<=.1){
   if(upper>=.8&&lower<=.1)return match('墓碑线',prior>0?-1:0,'开收价都接近日低，上冲后回吐。'+(prior>0?'此前上涨，跌破日低会加重见顶风险。':'上方有抛压，仍需后续方向确认。'));
   if(lower>=.8&&upper<=.1)return match('蜻蜓十字',prior<0?1:0,'探低后收回，开收盘接近日高，观察承接能否延续。');
   return match(Math.min(upper,lower)>.35?'长脚十字':'十字星',0,'开收盘接近，等待区间被突破。');
  }
  if(p&&body(p)>.16&&body(b)>.45&&size(b)>size(p)&&inside(p.o,b)&&inside(p.c,b)){
   if(down(p)&&up(b))return match('看涨吞没',1,'阳线覆盖前一日阴线实体，买方收回失地。'+(pair<0?'下跌后出现，留意反转。':'趋势反转仍待确认。'),2);
   if(up(p)&&down(b))return match('看跌吞没',-1,'阴线覆盖前一日阳线实体，反弹抛压增加。',2);
  }
  if(p&&long(p)){
   const mid=(p.o+p.c)/2;
   if(pair<0&&down(p)&&up(b)&&b.o<=p.l&&b.c>mid&&b.c<p.o)return match('刺透形态',1,'低开后收复前一日阴线过半，出现承接。',2);
   if(pair>0&&up(p)&&down(b)&&b.o>=p.h&&b.c<mid&&b.c>p.o)return match('乌云盖顶',-1,'高开后跌入前一日阳线下半部，上涨动能减弱。',2);
   if(inside(b.o,p)&&inside(b.c,p)&&size(b)<size(p)*.5&&up(p)!==up(b))
    return match('孕线',0,'小实体落在前一日大实体内部，原方向暂缓。',2);
  }
  if(upper>=.57&&upper>=2*part&&lower<=.15)
   return match(prior>0?'射击之星':prior<0?'倒锤头':'长上影线',prior>0?-1:0,prior>0?'上涨后冲高受阻，关注低点是否失守。':'上冲遭遇抛压，需要下一根阳线收复上影。');
  if(lower>=.57&&lower>=2*part&&upper<=.15)
   return match(prior<0?'锤头线':prior>0?'上吊线':'长下影线',prior<0?1:prior>0?-1:0,prior>0?'上涨后盘中曾大幅回落，留意低点是否被跌破。':'低位有承接，突破日高才更有说服力。');
  if(part>=.88)return match(up(b)?'近光头光脚阳线':'近光头光脚阴线',long(b)?(up(b)?1:-1):0,'上下影较短，日内走势较为单向。');
  if(part>=.6&&size(b)/b.o>=.03)return match(up(b)?'大阳线':'大阴线',up(b)?1:-1,up(b)?'阳线实体较大，买盘占优。':'阴线实体较大，卖盘占优。');
  if(Math.min(upper,lower)>.23&&part<=.32)return match('纺锤线',0,'上下影明显，买卖分歧较大。');
  return match(up(b)?'普通阳线':'普通阴线',0,'没有明确反转组合，优先看趋势和量能。');
 }
 function boxSetup(past,price){
  if(past.length<60)return null;
  const r=past.slice(-60),ceil=high(r),floor=low(r),width=ceil/floor-1;
  if(!(width>0&&width<=.22)||Math.abs(r.at(-1).c/r[0].c-1)>.1)return null;
  const days=r.slice(-20),green=[],red=[];
  for(let i=0;i<20;i++){
   const d=days[i],last=r[i+39].c;
   if(d.c>last)red.push(d.v);
   if(d.c<last)green.push(d.v);
  }
  const ratio=red.length>=4&&green.length>=4&&mean(green)>0?mean(red)/mean(green):0;
  const stable=low(days)>=low(r.slice(0,40))*.99;
  const distance=ceil/price-1;
  const active=stable&&ratio>=1.2&&price>=(ceil+floor)/2&&distance>=0&&distance<=.07;
  return {ceil,floor,width,ratio,distance,active,stable};
 }
 function sequence(rows,shape){
  const b=rows.at(-1),past=rows.slice(0,-1),p=past.at(-1);
  const prior=past.slice(-20),top20=high(prior),low20=low(prior);
  if(!p||prior.length<20)return {name:'历史不足 20 日',bias:0};
  const level=(name,bias,price)=>({name,bias,price});
  if(b.h>top20&&b.c<top20&&shape.upper>.35)return level('冲高回落，未守住前高',-1,top20);
  if(b.l<low20&&b.c>low20&&shape.lower>.35)return level('下探后收回前低',1,low20);
  const box=boxSetup(past,b.c);
  if(b.c>top20)return level(box&&b.c>box.ceil?'突破 60 日箱顶':'突破 20 日高点',1,box&&b.c>box.ceil?box.ceil:top20);
  if(b.c<low20)return level(box&&b.c<box.floor?'跌破 60 日箱底':'跌破 20 日低点',-1,box&&b.c<box.floor?box.floor:low20);
  if(box?.active)return level('横盘蓄势，接近箱顶',0,box.ceil);
  if(b.l>p.h)return level('向上跳空',1,p.h);
  if(b.h<p.l)return level('向下跳空',-1,p.l);
  const ma=b.ma||{};
  if(p.ma?.[10]&&p.ma[5]<=p.ma[10]&&ma[5]>ma[10])return level('5 日线上穿 10 日线',1,ma[10]);
  if(p.ma?.[10]&&p.ma[5]>=p.ma[10]&&ma[5]<ma[10])return level('5 日线下穿 10 日线',-1,ma[10]);
  if(ma[20]&&b.c>ma[5]&&ma[5]>ma[10]&&ma[10]>ma[20])return level('短期均线多头排列',1,ma[5]);
  if(ma[20]&&b.c<ma[5]&&ma[5]<ma[10]&&ma[10]<ma[20])return level('短期均线空头排列',-1,ma[5]);
  return {name:box?'60 日箱体内震荡':'20 日区间内整理',bias:0};
 }
 function analyze(history,index=history.length-1,partial=false){
  const rows=history.slice(Math.max(0,index-120),index+1),b=rows.at(-1);
  if(!b||!(b.l>0&&b.v>0))return null;
  const shape=candle(rows),structure=sequence(rows,shape),prior=rows.slice(0,-1);
  const avg=prior.length>=5?vol(prior.slice(-5)):null;
  const ratio=avg>0?b.v/avg:null;
  const unusual=ratio>=1.5,thin=ratio!=null&&ratio<=.7&&!partial;
  const ma=b.ma||{},prev=prior.at(-1);
  const trend=ma[20]?(b.c>ma[20]&&ma[5]>ma[10]?1:b.c<ma[20]&&ma[5]<ma[10]?-1:0):0;
  const flow=unusual&&prev&&b.c!==prev.c?(b.c>prev.c?1:-1):0;
  const bias=2*shape.bias+structure.bias+trend+flow;
  const conflict=shape.bias!==0&&(shape.bias*structure.bias<0||shape.bias*trend<0||shape.bias*flow<0);
  const flat=!span(b),short=prior.length<20;
  const verdict=short?'样本不足':flat?'等待打开':conflict?'多空分歧':bias>=2?'偏多':bias<=-2?'偏空':'震荡待确认';
  const last=rows.slice(-5);
  const support=low(last),resistance=high(last);
  const trigger=structure.name.includes('接近箱顶')?Math.max(structure.price,b.h):b.h;
  const direction=verdict==='偏多'?1:verdict==='偏空'?-1:0;
  return {b,shape,structure,ratio,unusual,thin,trend,support,resistance,trigger,verdict,direction,partial,short,flat,conflict};
 }

 function thumbnail(bars,count){
  const highPrice=high(bars),range=highPrice-low(bars)||1;
  const y=n=>5+47*(highPrice-n)/range;
  return `<svg class="shape-thumb" viewBox="0 0 94 58" role="img" aria-label="截至所选日期最近 ${bars.length} 根日 K，高亮当前组合">
   <rect x="${94-count*13-1}" y="1" rx="4" width="${count*13}" height="56" fill="#69dffc17"/>
   ${bars.map((b,i)=>{
    const x=94-(bars.length-i)*13+5,col=up(b)?'#ff7788':down(b)?'#44dfa5':'#bbd6ef';
    return `<g opacity="${i<bars.length-count ? .62 : 1}" stroke="${col}" fill="${col}"><path d="M${x} ${y(b.h)}V${y(b.l)}"/><rect x="${x-3}" y="${y(top(b))}" width="6" height="${Math.max(.6,size(b)*47/range)}"/></g>`
   }).join('')}</svg>`;
 }
 function render(box,history,index,context){
  const b=history[index],partial=b.date===now().slice(0,10)&&now().slice(11,16)<'15:01';
  const a=analyze(history,index,partial);
  if(!a){box.innerHTML='<div class="hint">该日缺少有效成交，暂停研判。</div>';return null}
  const {shape,structure,trend,ratio,direction,verdict,trigger,support,resistance}=a;
  const recent=history.slice(Math.max(0,index-6),index+1);
  const dateKey=b.date.replaceAll('-',''),old=index<history.length-1||context.review;
  const volume=ratio==null?'量能样本不足':(partial?'截至当前':a.unusual?'放量':a.thin?'缩量':'成交量')+' · 前 5 日均量的 '+fmt(ratio)+' 倍';
  const trendText=b.ma?.[20]?trend>0?'站上 20 日线，5 日线高于 10 日线':trend<0?'处于 20 日线下，5 日线低于 10 日线':'均线方向不一致':'均线样本不足';
  const title=structure.name+(structure.price&&!structure.name.includes('排列')?' '+fmt(structure.price):'');
  const hold=held(context.stock.code);
  const highPoint=fmt(trigger),lowPoint=fmt(b.l);
  const forecasts=a.short?'可用历史不足 20 个交易日，暂不推断后续方向。':a.flat?'同价成交时难判断承接，等价格打开后再看换手与方向。':
   a.conflict?'形态和趋势或量价信号有分歧，先看哪一侧被收盘价确认。':direction>0?'上行动能占优，跌破所选日低点会削弱这一判断。':
   direction<0?'下行压力较大，放量收复所选日高点会削弱这一判断。':'暂看区间整理，等价格走出区间后再判断方向。';
  const setup=context.stock.setup&&context.stock.stamp?.startsWith(dateKey)?context.stock.setup:null;
  const focus=[];
  if(hold)focus.push(['持仓观察',`先看 ${fmt(support)} 附近的 5 日支撑。若放量跌破且反抽收不回，重新核对持仓理由和风险上限。`]);
  if(context.board===dateKey)focus.push(['首板观察',`次日先看回落时能否守住 ${fmt((b.o+b.c)/2)}（实体中点），再看放量突破前高或回封。一字封死时成交机会有限。`]);
  if(setup)focus.push([setup.name,setup.detail]);
  if(!setup&&context.board!==dateKey&&(!hold||context.launch||context.board))focus.push([context.launch?'低位观察':context.board?'一进二观察':'选股观察',a.thin?'量能偏低，留意缩量整理后能否放量越过前高。':`关注 ${fmt(resistance)} 附近的 5 日压力。冲高后又收回区间，突破仍待确认。`]);
  const book='https://chartschool.stockcharts.com/table-of-contents/';
  const links=[['蜡烛图谱','chart-analysis/candlestick-charts/candlestick-pattern-dictionary'],['影线与趋势','chart-analysis/candlestick-charts/introduction-to-candlesticks'],['支撑与阻力','chart-analysis/support-and-resistance'],['移动平均线','technical-indicators-and-overlays/technical-overlays/moving-averages-simple-and-exponential']];
  const open=box.querySelector('details')?.open;
  box.innerHTML=`<div class="shape-head"><b>日 K 研判</b><span>${b.date} · ${partial?'未收盘':old?'历史复盘':'日线快照'}</span><button type="button" class="text" data-show-minute>查看分时 ↑</button></div>
   <div class="shape-lead">${thumbnail(recent,shape.count)}<div><strong>${shape.name}</strong><div>${title}</div></div></div>
   <div class="shape-story">${shape.desc}</div>
   <div class="shape-metrics"><span>实体 ${frac(shape.part)}</span><span>上影 ${frac(shape.upper)}</span><span>下影 ${frac(shape.lower)}</span></div>
   <div class="shape-story">${trendText}。${volume}${partial?'，全天量尚未形成':''}。</div>
   <div class="shape-summary"><div class="shape-head"><b>后续 1～3 个交易日</b><strong class="${tone(direction)}">${verdict}${partial?' · 暂定':''}</strong></div>
   ${forecasts}
   ${a.short?'':`<div class="shape-up"><b>走强</b> 放量收在 ${highPoint} 上方，回踩守住。</div>
   <div class="shape-down"><b>转弱</b> 收盘跌破 ${lowPoint}，反抽未能收回。</div>`}</div>
   <div class="shape-levels">近 5 日低点 <b>${index>=4?fmt(support):'—'}</b>　近 5 日高点 <b>${index>=4?fmt(resistance):'—'}</b></div>
   <div class="shape-risk"></div>
   ${!a.short?focus.map(([k,v])=>`<div class="shape-focus"><b>${esc(k)}</b> ${esc(v)}</div>`).join(''):''}
   <small>日线判断只用截至所选日的数据。${context.basis.includes('前复权')?'日线为前复权，分时为当时实际价格，数值可能不同。':'除权除息可能影响形态和涨幅。'}${partial?'收盘前形态会变。':''}</small>
   <details ${open?'open':''}><summary>判断方法和公开资料</summary>
    <p>优先展示符合条件的多日组合。红三兵要求连续三根实体占振幅至少 55% 的阳线，收盘价逐日上升且靠近日高，后两日开在前一日实体内。墓碑线要求实体与下影各不超过振幅的 10%，上影至少占 80%。结合此前 5 日走势判断长影线位置，再用前 20 日高低点、60 日箱体、5／10／20 日均线和前 5 日均量交叉核对。</p>
    <p>方向按形态正负 2 分、区间或均线结构正负 1 分、均线趋势正负 1 分、放量涨跌正负 1 分综合。成交量达到均量 1.5 倍算放量。总分达到 2 或 −2 分才倾向看多或看空，形态与其他方向相反时标为分歧。阈值为经验设定，没有经过胜率验证。形态不改变风险剔除或一进二评分。</p>
    <div class="shape-links">${links.map(([name,url])=>`<a target="_blank" rel="noopener noreferrer" href="${book+url}">${name} ↗</a>`).join('')}</div>
   </details>`;
  return a;
 }
 function risk(box,stock){
  const node=box.querySelector('.shape-risk');
  if(!node)return;
  const r=riskCheck.readRisk(stock);
  node.textContent=r.status==='block'?'当前风险剔除 · '+riskCheck.brief(r)+'。优先核实公告。':r.status!=='pass'?'当前公告或财报待核实，暂停入选。':'';
  node.hidden=r.status==='pass';
 }
 return {analyze,render,risk,boxSetup,candle};
})();
