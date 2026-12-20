'use strict';
// Offline recognition: only the local worker, its language data and the application are loaded.
async function readLocalImage(file){
 const progress=$('ocrProgress');
 const report=s=>{progress.hidden=false;progress.textContent=s};
 const asset=key=>new URL('ocr/'+key,document.baseURI).href;
 let worker;
 const address=URL.createObjectURL(file);
 try{
  report('正在准备识别工具，首次使用需下载约 6 MB。图片留在本机。');
  const image=new Image();
  image.src=address;
  try{await image.decode()}catch{throw Error('此设备无法读取该图片，请改用 PNG 或 JPEG 截图')}
  if(!window.Tesseract)await new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src=asset('tesseract.min.js');script.onload=resolve;
   script.onerror=()=>reject(Error('识别工具加载失败，请检查网络后重试'));
   document.head.append(script);
  });
  const canvas=document.createElement('canvas');
  const scale=Math.min(1400/image.width,3500/image.height,1.7);
  canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const img=ctx.getImageData(0,0,canvas.width,canvas.height),pixels=img.data;
  let light=0;
  for(let i=0;i<pixels.length;i+=128)if(pixels[i+1]>160)light++;
  const inverted=light<pixels.length/256;
  for(let i=0;i<pixels.length;i+=4){
   const ink=inverted?Math.max(pixels[i],pixels[i+1],pixels[i+2])>130:Math.min(pixels[i],pixels[i+1],pixels[i+2])<180;
   pixels[i]=pixels[i+1]=pixels[i+2]=ink?0:255;
  }
  ctx.putImageData(img,0,0);
  worker=await Tesseract.createWorker('chi_sim',1,{
   workerPath:asset('worker.min.js'),corePath:asset('tesseract-core-lstm.wasm.js'),
   langPath:asset('').slice(0,-1),workerBlobURL:false,logger:m=>{
    if(m.status==='recognizing text')report('本机识别中 · '+Math.round(m.progress*100)+'%　请保持页面打开');
   }
  });
  await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
  const {data}=await worker.recognize(canvas,{}, {blocks:true});
  const lines=(data.blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines));
  const parts=[];
  for(const line of lines){
   let last=-Infinity,cell;
   for(const word of line.words){
    const {x0,y0,y1,x1}=word.bbox;
    if(!cell||x0-last>Math.max(canvas.width*.022,(y1-y0)*.9)){
     cell={text:'',x:x0/canvas.width,y:(line.bbox.y0+line.bbox.y1)/2/canvas.height,h:(y1-y0)/canvas.height};
     parts.push(cell);
    }
    cell.text+=word.text.trim();last=x1;
   }
  }
  for(const p of parts){
   p.text=p.text.replace(/^[”’“"'·]+/,'').replace(/[，,]/g,'').replace(/[−－]/g,'-');
   if(/^[+-]?\d{1,3}(\.\d{3})+\.\d{2}$/.test(p.text))p.text=p.text.replace(/\.(?=\d{3}\.)/g,'');
  }
  const result=recognize(parts);
  const raw=lines.map(l=>l.text.trim()).join('\n');
  if(!result.rows.length||!result.rows.some(r=>r.shares&&r.cost)){
   result.hint='未能完整识别，请裁剪至表头和持仓明细后重试，或手动填写。';
   result.text=raw;
  }
  if(result.cash==null)result.cash=account.cash;
  return result;
 }catch(e){
  if(/此设备|加载失败/.test(e.message))throw e;
  throw Error('识别未完成，请重试或在「编辑」中手动录入。');
 }finally{
  URL.revokeObjectURL(address);
  if(worker)await worker.terminate();
 }
}
