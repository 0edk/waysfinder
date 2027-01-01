const $=id=>document.getElementById(id),cv=$('c'),ctx=cv.getContext('2d');
const HALF=1500,MERGE=60;
let mode='load',R=null,lasso=[],study=[],G=null,V={x:0,y:0,k:.2,r:0},W=0,H=0,drag=null;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const S=p=>{
  const x=p.x-V.x,y=p.y-V.y,c=Math.cos(V.r),n=Math.sin(V.r);
  return[W/2+(x*c-y*n)*V.k,H/2-(x*n+y*c)*V.k]
};
const world=e=>{
  const r=cv.getBoundingClientRect();
  const x=(e.clientX-r.left-W/2)/V.k,y=(H/2-e.clientY+r.top)/V.k,c=Math.cos(V.r),n=Math.sin(V.r);
  return{x:V.x+x*c+y*n,y:V.y-x*n+y*c}
};
const shuffle=a=>{
  for(let i=a.length-1;i>0;i--){
    const j=Math.random()*(i+1)|0;
    [a[i],a[j]]=[a[j],a[i]]
  }
  return a
};
const css=n=>getComputedStyle(document.documentElement).getPropertyValue(n);
const panel=id=>['load','pick','review','play','done'].forEach(x=>$(x).hidden=x!==id);

async function fetchRegion(){
  const m=$('ll').value.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,;\s\/]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if(!m||Math.abs(m[1])>85||Math.abs(m[2])>180)
    return $('msg').textContent="Couldn't parse coordinates";
  if(location.protocol==='file:')
    return $('msg').textContent='Must access game over HTTP(S) to fetch from Overpass';
  const lat=+m[1],lon=+m[2],kx=111320*Math.cos(lat*Math.PI/180),ky=110540;
  const box=[lat-HALF/ky,lon-HALF/kx,lat+HALF/ky,lon+HALF/kx].map(n=>n.toFixed(5)).join();
  const q=`[out:json][timeout:60][bbox:${box}];
way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|road|service|busway)$"][name];out geom;
(nwr[name][building];nwr[name][~"^(amenity|shop|tourism|leisure|office|craft|healthcare|historic)$"~"."][!highway];);out center;
(way[building];relation[building];);out geom;`;
  $('fetch').disabled=true;$('msg').textContent='Fetching map ...';
  try{
    let cache,data;const key=new URL('osm-cache/v2/'+box,location.href).href;
    try{
      cache=await caches.open('situs');
      const hit=await cache.match(key);
      if(hit){const j=await hit.json();if(Date.now()-j.t<6048e5)data=j.d}
    }catch{}
    if(!data){
      const r=await fetch(
        'https://overpass-api.de/api/interpreter',
        {method:'POST',body:new URLSearchParams({data:q})}
      );
      if(!r.ok)throw Error([429,504].includes(r.status)?
        "Overpass API down or ratelimited":
        'HTTP '+r.status);
      data=await r.json();
      if(data.remark)throw Error(data.remark);
      try{await cache.put(key,new Response(JSON.stringify({t:Date.now(),d:data})))}catch{}
    }
    build(data.elements,lat,lon,kx,ky);
    choose();
  }catch(e){$('msg').textContent="Couldn't get map data: "+e.message}
  $('fetch').disabled=false;
}

function build(els,lat,lon,kx,ky){
  const P=(a,o)=>({x:(o-lon)*kx,y:(a-lat)*ky});
  const roads=[],nodes=new Map(),builds=[],streetLabels=new Map(),seen=new Set(),prints=[];
  for(const e of els){
    const t=e.tags||{},id=e.type+e.id;
    if(e.type!=='node'&&!e.center&&!t.highway){
      const lines=(e.geometry?[e.geometry]:(e.members||[]).map(m=>m.geometry).filter(Boolean)).map(
        l=>l.filter(Boolean).map(g=>P(g.lat,g.lon))
      );
      const all=lines.flat();
      if(all.length)prints.push({
        lines,
        x0:Math.min(...all.map(p=>p.x)),
        x1:Math.max(...all.map(p=>p.x)),
        y0:Math.min(...all.map(p=>p.y)),
        y1:Math.max(...all.map(p=>p.y))
      });
      continue;
    }
    if(e.geometry&&t.highway){
      const major=/^(motorway|trunk|primary|secondary|tertiary)$/.test(t.highway);
      const pts=e.geometry.map(g=>P(g.lat,g.lon));roads.push(pts);
      let len=0;pts.forEach((p,i)=>{if(i)len+=dist(p,pts[i-1])});
      if(!(streetLabels.get(t.name)?.len>=len))streetLabels.set(t.name,{len,p:pts[pts.length>>1]});
      e.nodes.forEach((n,i)=>{
        const v=nodes.get(n)||{p:pts[i],names:new Set(),maj:new Set(),deg:0};
        v.names.add(t.name);
        if(major)v.maj.add(t.name);
        v.deg+=i&&i<e.nodes.length-1?2:1;
        nodes.set(n,v);
      });
      continue;
    }
    if(seen.has(id)||!t.name)continue;seen.add(id);
    if(/^(park|garden|pitch|nature_reserve|track)$/.test(t.leisure)||t.tourism==='information')
      continue;
    const c=e.center||e,s=t.name.replace(/\s/g,'');
    if(c.lat!=null&&(s.match(/\p{Nd}/gu)||[]).length*2<s.length)
      builds.push({name:t.name.trim(),p:P(c.lat,c.lon),point:e.type==='node'&&!t.building});
  }
  // degree >= 3 rules out mere changes of street name
  const xs=[...nodes.values()].filter(v=>v.names.size>1&&v.deg>2).map(v=>({
    name:[...v.names].sort().join(' × '),p:v.p,maj:v.maj
  }));
  for(const b of builds)b.inner=b.point&&prints.some(f=>within(b.p,f));
  R={roads,xs,builds,streetLabels};
}

// even-odd ray test over a footprint's outline segments
function within(p,f){
  if(p.x<f.x0||p.x>f.x1||p.y<f.y0||p.y>f.y1)return false;
  let c=false;
  for(const l of f.lines)for(let i=1;i<l.length;i++){
    const a=l[i-1],b=l[i];
    if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)c=!c;
  }
  return c;
}
// Same name within MERGE metres is one site; farther apart, drop every copy.
function unique(list){
  const groups=new Map();
  for(const s of list){
    const k=s.name.toLowerCase();if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s)
  }
  return [...groups.values()].filter(g=>g.every(s=>dist(s.p,g[0].p)<=MERGE)).map(g=>({
    name:g[0].name,err:0,
    cat:g[0].maj?
      'x'+Math.min(2,new Set(g.flatMap(s=>[...s.maj])).size):
      g.every(s=>s.inner)?'f':'b',
    x:g.reduce((a,s)=>a+s.p.x,0)/g.length,
    y:g.reduce((a,s)=>a+s.p.y,0)/g.length
  }));
}
function inside(p){
  let c=false;
  for(let i=0,j=lasso.length-1;i<lasso.length;j=i++){
    const a=lasso[i],b=lasso[j];
    if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)c=!c;
  }
  return c;
}
function select(){
  const f=l=>unique(l.filter(s=>inside(s.p)));
  const on=new Set([...document.querySelectorAll('#pick input:checked')].map(i=>i.value));
  study=[...f(R.xs),...f(R.builds)].filter(s=>on.has(s.cat));
  $('go').disabled=study.length<4;
  if(lasso.length>2)
    $('msg').textContent=`${study.length} sites picked for study`+
      (study.length<4?'. At least four needed.':'');
}
function fit(){resize();V={x:0,y:0,k:Math.min(W,H)/(2*HALF*1.05),r:0}}
function choose(){
  mode='pick';G=null;lasso=[];study=[];panel('pick');$('go').disabled=true;fit();
  $('msg').textContent='Draw the border of the region to study with mouse or finger.';draw();
}

let cands=[],chosen=[];
function review(){
  mode='review';panel('review');cv.hidden=true;$('list').hidden=false;
  cands=[...study].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  $('items').replaceChildren(...cands.map(s=>{
    const row=document.createElement('label'),box=document.createElement('input');
    box.type='checkbox';box.onchange=()=>{s.manual=box.checked;refresh()};
    row.append(box,' '+s.name);s.row=row;s.box=box;return row;
  }));
  refresh();
}
// rows are updated in place, so a click that blurs a textarea still lands on a live element
function refresh(){
  const bad=[];
  const read=id=>$(id).value.split('\n').filter(l=>l.trim()).flatMap(l=>{
    try{return[new RegExp(l,'iu')]}catch{bad.push(l);return[]}
  });
  const inc=read('inc'),exc=read('exc');
  for(const s of cands){
    s.row.hidden=exc.some(r=>r.test(s.name));
    s.box.checked=s.manual??inc.some(r=>r.test(s.name));
  }
  chosen=cands.filter(s=>!s.row.hidden&&s.box.checked);
  $('begin').disabled=chosen.length<4;
  $('msg').textContent=`${chosen.length} sites picked for study`+
    (chosen.length<4?'. At least four needed.':'')+
    (bad.length?` Invalid regexps: ${bad.join(', ')}`:'');
}
function showMap(){$('list').hidden=true;cv.hidden=false;resize()}
function back(){
  mode='pick';panel('pick');showMap();$('msg').textContent=`${study.length} sites picked for study`;draw()
}
function start(){
  study=chosen;showMap();
  $('names').replaceChildren(...study.map(s=>new Option(s.name)));
  let D=0;for(const a of study)for(const b of study)D=Math.max(D,dist(a,b));
  const rest=shuffle([...study]),active=rest.splice(0,4);
  G={D:D||1,rest,active,start:active[Math.random()*3|0],prev:[]};
  mode='play';panel('play');round();
}
function round(){
  const opts=G.active.filter(s=>s!==G.start&&!G.prev.includes(s));
  Object.assign(G,{
    dest:opts[Math.random()*opts.length|0],
    guess:null,named:null,shown:false,added:null,next:null,miss:null,fade:1
  });
  const near=G.active.filter(s=>s!==G.start&&s!==G.dest).sort(
    (a,b)=>dist(a,G.start)-dist(b,G.start)
  ).slice(0,3);
  G.cues=shuffle(near).slice(0,1);
  V={x:G.start.x,y:G.start.y,k:V.k,r:Math.random()*2*Math.PI};
  $('ok').disabled=true;
  $('ans').value='';
  $('ans').disabled=false;
  $('msg').textContent=`Where's ${G.dest.name} relative to ${G.start.name}?`;
  draw();
}
function submit(){
  if(mode!=='play'||G.shown||!(G.guess||G.named))return;
  const g=G,d=dist(g.start,g.dest);
  let right;
  if(g.named)right=dist(g.named,{x:(g.start.x+g.dest.x)/2,y:(g.start.y+g.dest.y)/2})<=d/4;
  else{
    const ang=p=>Math.atan2(p.x-g.start.x,p.y-g.start.y),
      turn=ang(g.guess)-ang(g.dest),r=dist(g.start,g.guess)/d;
    right=Math.abs(Math.atan2(Math.sin(turn),Math.cos(turn)))<=Math.PI/9&&r>=.5&&r<=2;
  }
  g.shown=true;$('ok').disabled=true;$('ans').disabled=true;g.prev=[g.start,g.dest];
  if(right){g.added=g.rest.pop()||null;if(g.added)g.active.push(g.added);g.next=g.added}
  else{
    for(const q of[g.start,g.dest,...g.cues])q.err++;
    g.next=g.dest;g.miss=g.named||study.reduce((a,b)=>dist(b,g.guess)<dist(a,g.guess)?b:a);
    if(g.miss===g.dest)g.miss=null
  }
  $('msg').textContent=(right?'Correct!':'Wrong.')+
    (g.added?` New site: ${g.added.name}.`:'')+
    (g.miss?` ${g.miss.name} was closest to your guess.`:'');
  draw();
  setTimeout(()=>{if(G!==g||mode!=='play')return;g.next?slide(g):end()},g.miss?5000:2000);
}
function slide(g){
  const from=g.start,t0=performance.now(),
    T=matchMedia('(prefers-reduced-motion:reduce)').matches?1:700;
  const step=now=>{
    if(G!==g||mode!=='play')return;
    const t=Math.max(0,Math.min(1,(now-t0)/T)),e=t*t*(3-2*t);
    V.x=from.x+(g.next.x-from.x)*e;V.y=from.y+(g.next.y-from.y)*e;g.fade=1-t;draw();
    if(t<1)requestAnimationFrame(step);else{g.start=g.next;round()}
  };
  requestAnimationFrame(step);
}
function end(){
  mode='done';panel('done');fit();
  $('msg').textContent=`${G.active.length} sites studied. Circled numbers show how many mistakes you made with each site.`;draw();
}

// vector from b to a, as "bearing, compass point, distance"
function vec(a,b){
  const deg=Math.round((Math.atan2(a.x-b.x,a.y-b.y)*180/Math.PI+360)%360)%360;
  return `${deg}° ${['N','NE','E','SE','S','SW','W','NW'][Math.round(deg/45)%8]}, ${(dist(a,b)/1000).toFixed(2)} km`;
}
function dot(p,color,r=6){
  const[x,y]=S(p);ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.fill()
}
function line(pts,color,w=1){
  ctx.strokeStyle=color;ctx.lineWidth=w;ctx.beginPath();pts.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](...S(p)));ctx.stroke()
}
let boxes=[];
function label(text,p,color,force,size=15,off=10){
  let[x,y]=S(p);ctx.font=`${force?700:400} ${size}px sans-serif`;
  const w=ctx.measureText(text).width;
  x=Math.max(2,Math.min(W-w-2,x+off+w>W?x-w-off:x+off));y=Math.max(size,y-8);
  const b=[x,y-size,x+w,y+3];
  if(!force&&boxes.some(o=>b[0]<o[2]&&b[2]>o[0]&&b[1]<o[3]&&b[3]>o[1]))return;
  boxes.push(b);
  ctx.lineWidth=4;
  ctx.strokeStyle=css('--bg');
  ctx.strokeText(text,x,y);
  ctx.fillStyle=color;
  ctx.fillText(text,x,y);
}
function draw(){
  ctx.clearRect(0,0,W,H);boxes=[];
  if(!R)return;
  const ink=css('--ink'),faint=css('--faint'),sel=css('--sel'),
    red=css('--guess'),green=css('--truth');
  if(mode==='play'){
    V.k=Math.min(W,H)/(2*G.D);
    const g=G,a=g.fade,keep=g.next||g.start;
    ctx.globalAlpha=a;
    const gold=css('--cue');
    for(const q of g.cues){dot(q,gold,5);label(q.name,q,gold,true)}
    if(g.guess){
      line([g.start,g.guess],red,2);
      const[x,y]=S(g.guess),[x0,y0]=S(g.start),t=Math.atan2(y-y0,x-x0);
      ctx.fillStyle=red;ctx.beginPath();ctx.moveTo(x,y);
      for(const s of[-.45,.45])ctx.lineTo(x-12*Math.cos(t+s),y-12*Math.sin(t+s));
      ctx.fill();label(vec(g.guess,g.start),g.guess,red,true);
    }
    if(g.shown){
      for(const s of[g.start,g.dest,g.added])if(s&&s!==keep&&!g.cues.includes(s)){
        dot(s,s===g.start?ink:green);label(s.name,s,s===g.start?ink:green,true)
      }
      if(g.miss&&![g.start,...g.cues,keep].includes(g.miss)){
        dot(g.miss,red);label(g.miss.name,g.miss,red,true)
      }
    }
    ctx.globalAlpha=1;
    dot(keep,g.shown?sel:ink,7);label(keep.name,keep,g.shown?sel:ink,true);
    return;
  }
  for(const r of R.roads)line(r,faint,2);
  const done=mode==='done',act=done?G.active:[],named=new Set(act.map(s=>s.name));
  for(const s of act){const[x,y]=S(s);boxes.push([x-11,y-11,x+11,y+11])}
  if(!done)for(const s of study)dot(s,sel,4);
  for(const b of R.builds)if(!named.has(b.name)){dot(b.p,faint,2.5);label(b.name,b.p,ink,false,12)}
  for(const[name,v]of R.streetLabels)label(name,v.p,sel,false,13);
  for(const s of act)label(s.name,s,ink,true,16,14);
  const max=Math.max(1,...act.map(s=>s.err));
  for(const s of act){
    const t=s.err/max;dot(s,`hsl(${50-50*t} 85% ${72-37*t}%)`,11);
    const[x,y]=S(s);
    ctx.font='700 13px sans-serif';
    ctx.fillStyle=t>.6?'#fff':'#000'
    ;ctx.textAlign='center';
    ctx.fillText(s.err,x,y+4.5);
    ctx.textAlign='left';
  }
  if(lasso.length>1)line([...lasso,lasso[0]],red,2);
}
function resize(){
  const r=cv.getBoundingClientRect(),d=devicePixelRatio||1;
  W=r.width;H=r.height;cv.width=W*d;cv.height=H*d;ctx.setTransform(d,0,0,d,0,0);
}

cv.onpointerdown=e=>{
  cv.setPointerCapture(e.pointerId);
  if(mode==='pick'){drag=true;lasso=[world(e)]}
  else if(mode==='done')drag={x:e.clientX,y:e.clientY};
  else if(mode==='play'&&!G.shown){
    const p=world(e);G.guess=p;G.named=null;$('ans').value='';$('ok').disabled=false;draw();
  }
};
cv.onpointermove=e=>{
  if(!drag)return;
  if(mode==='pick')lasso.push(world(e));
  else if(mode==='done'){
    V.x-=(e.clientX-drag.x)/V.k;V.y+=(e.clientY-drag.y)/V.k;drag={x:e.clientX,y:e.clientY}
  }
  draw();
};
cv.onpointerup=cv.onpointercancel=()=>{if(drag&&mode==='pick'){select();draw()}drag=null};
const zoom=f=>{V.k*=f;draw()};
cv.onwheel=e=>{if(mode==='done'){e.preventDefault();zoom(e.deltaY<0?1.2:1/1.2)}};
$('zin').onclick=()=>zoom(1.5);$('zout').onclick=()=>zoom(1/1.5);
$('fetch').onclick=fetchRegion;
$('ll').onkeydown=e=>{if(e.key==='Enter'&&!$('fetch').disabled)fetchRegion()};
$('pick').onchange=()=>{select();draw()};
$('ans').oninput=()=>{
  const v=$('ans').value.trim().toLowerCase();
  G.named=study.find(s=>s.name.toLowerCase()===v)||null;
  if(v)G.guess=null;
  $('ok').disabled=!(G.named||G.guess);draw();
};
$('ans').onkeydown=e=>{if(e.key==='Enter')submit()};
$('go').onclick=review;
$('back').onclick=back;
$('begin').onclick=start;
$('inc').onblur=$('exc').onblur=refresh;
$('ok').onclick=submit;
$('quit').onclick=end;
$('again').onclick=choose;
new ResizeObserver(()=>{resize();draw()}).observe(cv);
