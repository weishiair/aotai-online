// Record only local presentation timings. No room identifiers, user names,
// tokens, navigation history, hardware identifiers or network requests.
const round=n=>Math.round(n*10)/10;
const maxEntries=16384, width=9;
function summarise(entries) {
  if(!entries.length) return null;
  const durations=entries.map(r=>r[1]).sort((a,b)=>a-b);
  const percentile=(values,p)=>round(values[Math.ceil(p*values.length)-1]);
  const sum=durations.reduce((a,b)=>a+b,0);
  const cpu=entries.map(r=>r[2]).sort((a,b)=>a-b);
  return {
    frames:entries.length, seconds:round(sum/1000), fps:round(entries.length*1000/sum),
    medianMs:percentile(durations,.5), p95Ms:percentile(durations,.95),
    p99Ms:percentile(durations,.99), worstMs:round(durations.at(-1)),
    frameLimits:[...new Set(entries.map(r=>r[8] || 'unlimited'))],
    over25Ms:durations.filter(n=>n>25).length, over50Ms:durations.filter(n=>n>50).length,
    mainThreadP95Ms:percentile(cpu,.95), maxDrawCalls:Math.max(...entries.map(r=>r[3])),
    maxTriangles:Math.max(...entries.map(r=>r[4])),
    settings:[...new Set(entries.map(r=>r[7]+' / '+r[5]+'×'+r[6]))],
  };
}
export function frameHistory(){
  // Fixed-size arrays, copied only on report generation. Keep the first
  // five seconds even on long walks. The window uses visible gameplay time.
  const ring=new Float32Array(maxEntries*width), first=new Float32Array(3072*width);
  let idx=0,count=0,early=0,elapsed=0;
  function clear(){idx=count=early=elapsed=0}
  function record(interval,cpu,draw,canvas,quality,limit=0){
    if(!(interval>0 && Number.isFinite(interval)))return;
    const base=idx*width;
    elapsed+=interval;
    ring[base]=elapsed;ring[base+1]=interval;ring[base+2]=cpu;
    ring[base+3]=draw.calls;ring[base+4]=draw.triangles;
    ring[base+5]=canvas.width;ring[base+6]=canvas.height;ring[base+7]=quality;ring[base+8]=limit;
    if(elapsed-interval<5000 && early*width<first.length) {
      for(let i=0;i<width;i++)first[early*width+i]=ring[base+i];
      early++;
    }
    idx=(idx+1)%maxEntries;
    if(count<maxEntries)count++;
  }
  function read(){
    const recent=[],start=[];
    for(let i=0;i<early;i++)start.push(first.subarray(i*width,(i+1)*width));
    for(let i=0;i<count;i++){
      const base=(idx+maxEntries-i-1)%maxEntries*width;
      if(elapsed-ring[base]>=30000)break;
      recent.push(ring.subarray(base,base+width));
    }
    const spikes=recent.filter(r=>r[1]>(r[8]===30?42:25)).sort((a,b)=>b[1]-a[1]).slice(0,10)
      .map(([at,dt,cpu,calls,triangles,w,h,q,limit])=>({
        atSecond:round(at/1000),frameMs:round(dt),mainThreadMs:round(cpu),calls,triangles,resolution:[w,h],quality:q,frameLimit:limit,
      }));
    return {activeSeconds:round(elapsed/1000),first5s:summarise(start),last30s:summarise(recent),spikes};
  }
  return {clear,record,read};
}

function environment(){
  const ua=navigator.userAgent;
  const browser=ua.match(/Edg(?:A|iOS)?\/\d+/)?.[0] || ua.match(/(?:Chrom(?:e|ium)|Firefox|Version)\/\d+/)?.[0] || 'other';
  const platform=['Windows','Android','iPhone','iPad','Macintosh','Linux'].find(s=>ua.includes(s))||'other';
  return {browser,platform};
}

export function bindHistory(world,version,gpu) {
  const history=frameHistory(), canvas=world.renderer.domElement;
  const $=id=>document.getElementById(id);
  const feedback=$('performanceFeedback');
  let previous=null,previousCost=0,clicked=null,firstFrame=null,warm=null,warmed=false,link=null;
  function pause(){previous=null}
  function begin() {
    history.clear();pause();
    clicked=performance.now();firstFrame=null;warmed=warm!==null;link=null;
    feedback.textContent='';$('performanceSummary').textContent='';
  }
  function sample(now,cpu,offline,ping) {
    if(firstFrame===null) {
      firstFrame={
        fromDepartureMs:clicked===null?null:round(performance.now()-clicked),
        mainThreadMs:round(cpu),calls:world.renderer.info.render.calls,
        triangles:world.renderer.info.render.triangles,quality:world.quality,
        resolution:[canvas.width,canvas.height],prewarmed:warmed,
      };
    }
    if(previous!==null){
      // The interval ending now covers the previous frame's work.
      history.record(now-previous,previousCost,lastDraw,lastSize,lastQuality,world.frameGate.limit);
    }
    link=offline?'offline':'online'; lastPing=offline?null:ping;
    previous=now;previousCost=cpu;
    lastDraw.calls=world.renderer.info.render.calls;
    lastDraw.triangles=world.renderer.info.render.triangles;
    lastSize.width=canvas.width;lastSize.height=canvas.height;lastQuality=world.quality;
  }
  const lastDraw={},lastSize={};
  let lastQuality=0,lastPing=null;
  function report(){
    const memory=world.renderer.info.memory;
    return {
      game:version,...environment(),gpu:gpu||'unavailable',link,roundTripMs:lastPing,
      viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,renderSize:[canvas.width,canvas.height],
      frameLimit:world.frameGate.limit,renderMode:world.budget.mode,quality:world.quality,qualityLevels:['流畅','标准','高画质','极致'],
      geometries:memory.geometries,textures:memory.textures,
      firstFrame,...history.read(),
      notes:'仅统计前台游戏画面。时间单位为毫秒，主线程耗时含绘制提交，不代表显卡耗时。联机首帧含连接等待。帧率上限 0 表示不限，30 FPS 时超过 42 毫秒才计入尖峰。',
    };
  }
  function refresh(){
    const {first5s:first,last30s:last}=history.read();
    const line=(label,r)=>{
      const cap=r.frameLimits.length>1?'多档混合':r.frameLimits[0]==='unlimited'?'不限':'上限 '+r.frameLimits[0];
      return label+'（'+cap+'） · '+r.fps+' FPS · P95 '+r.p95Ms+' ms · 最慢 '+r.worstMs+' ms';
    };
    $('performanceSummary').textContent=last?
      line('开局 '+first.seconds+' 秒',first)+(first.frames===last.frames?'':'\n'+line('最近 '+last.seconds+' 秒',last)):'出发后在前台行走几秒即可查看。';
  }
  new MutationObserver(()=>{
    if(!$('guideModal').hidden) {
      pause();feedback.textContent='';refresh();
    }
  }).observe($('guideModal'),{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',pause);
  $('savePerformance').addEventListener('click',()=>{
    const text=JSON.stringify(report(),null,2);
    const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='aotai-performance-'+version+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),15000);
    feedback.textContent='已生成本机报告';
  });
  $('copyPerformance').addEventListener('click',async()=>{
    const text=JSON.stringify(report(),null,2);
    try{
      await navigator.clipboard.writeText(text);
      feedback.textContent='已复制';
    } catch {
      // Plain HTTP in a LAN may not permit clipboard writes.
      feedback.textContent='浏览器未允许复制，可保存报告';
    }
  });
  return {begin,pause,sample,report,prewarmed(){warm=performance.now()}};
}
