
(function(){
'use strict';
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const DATA=window.GUIDE_DATA||JSON.parse($('#guide-data').textContent);
// citation tooltips: the source's name, taken from the sources list
$$('sup a').forEach(a=>{const h=a.getAttribute('href')||'';if(h.indexOf('#src-')===0){const li=document.getElementById(h.slice(1));if(li)a.title=li.textContent.trim();}});
// copy buttons
$$('pre').forEach(p=>{const b=document.createElement('button');b.className='cp';b.type='button';b.textContent='Copy';
 b.addEventListener('click',()=>{const t=p.querySelector('code')?p.querySelector('code').innerText:p.innerText;
  (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>{b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1200)},()=>{b.textContent='Select and copy';});});p.appendChild(b);});
// ---------- training-style menu: hamburger, unit drawer, progress, unit footers
const store={get(k){try{return window.localStorage.getItem(k);}catch(e){return null;}},set(k,v){try{window.localStorage.setItem(k,v);}catch(e){}}};
const hamb=$('#hamb'), drawer=$('#drawer'), scrim=$('#scrim');
const unitLinks=$$('#drawer .units a'), UNITS=unitLinks.map(a=>a.dataset.unit);
const TITLES={};unitLinks.forEach(a=>{TITLES[a.dataset.unit]=$('.ut',a).firstChild.textContent.trim();});
const wide=window.matchMedia?window.matchMedia('(min-width: 1200px)'):{matches:true,addEventListener(){}};
let done=new Set();try{done=new Set(JSON.parse(store.get('mrl400.done')||'[]').filter(u=>UNITS.indexOf(u)>=0));}catch(e){}
function isOpen(){return document.body.classList.contains('menu-open');}
function setOpen(o,focus){
 const overlay=!wide.matches;
 document.body.classList.toggle('menu-open',o);
 hamb.setAttribute('aria-expanded',String(o));hamb.setAttribute('aria-label',o?'Close the module menu':'Open the module menu');
 scrim.hidden=!(o&&overlay);document.body.classList.toggle('lock',o&&overlay);
 drawer.inert=!o;if(!o)drawer.setAttribute('aria-hidden','true');else drawer.removeAttribute('aria-hidden');
 if(!overlay)store.set('mrl400.dock',o?'1':'0');
 if(o&&focus&&overlay){const c=$('#dr-close');if(c)c.focus();}
 if(!o&&focus)hamb.focus();
}
if(hamb&&drawer){
 hamb.addEventListener('click',()=>setOpen(!isOpen(),true));
 $('#dr-close').addEventListener('click',()=>setOpen(false,true));
 scrim.addEventListener('click',()=>setOpen(false,true));
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen()&&!wide.matches)setOpen(false,true);});
 drawer.addEventListener('keydown',e=>{if(e.key!=='Tab'||wide.matches||!isOpen())return;
  const f=$$('a[href],button,input',drawer).filter(x=>x.offsetParent!==null);if(!f.length)return;
  const first=f[0], last=f[f.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}});
 const onWide=()=>setOpen(wide.matches&&store.get('mrl400.dock')!=='0',false);
 if(wide.addEventListener)wide.addEventListener('change',onWide);else if(wide.addListener)wide.addListener(onWide);
 onWide();
 unitLinks.forEach(a=>a.addEventListener('click',()=>{if(!wide.matches)setTimeout(()=>setOpen(false,false),0);}));
 $('#dr-filter').addEventListener('input',e=>{const q=e.target.value.trim().toLowerCase();$$('#drawer .units li').forEach(li=>{li.hidden=!!q&&li.textContent.toLowerCase().indexOf(q)<0;});});
 function paint(){
  unitLinks.forEach(a=>a.classList.toggle('done',done.has(a.dataset.unit)));
  $$('.unitnav .mark').forEach(b=>{const d=done.has(b.dataset.unit);b.setAttribute('aria-pressed',String(d));b.textContent=d?'Completed':'Mark complete';});
  const pc=Math.round(100*done.size/UNITS.length);
  $('#tb-fill').style.width=pc+'%';$('#dr-fill').style.width=pc+'%';$('#tb-pct').textContent=pc+'% complete';
  $('#dr-count').textContent=done.size+' of '+UNITS.length+' units complete';
 }
 function save(){store.set('mrl400.done',JSON.stringify(Array.from(done)));paint();}
 function complete(id){if(id&&!done.has(id)){done.add(id);save();}}
 $$('.unitnav .mark').forEach(b=>b.addEventListener('click',()=>{const id=b.dataset.unit;if(done.has(id))done.delete(id);else done.add(id);save();}));
 $$('.unitnav .next').forEach(a=>a.addEventListener('click',()=>complete(a.dataset.from)));
 $('#dr-reset').addEventListener('click',()=>{done.clear();save();});
 // current unit: highlight in the drawer, label and Next button in the top bar
 let cur=null;
 function setCurrent(id){if(!id||id===cur)return;cur=id;const i=UNITS.indexOf(id);
  unitLinks.forEach(a=>{if(a.dataset.unit===id)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current');});
  $('#tb-unit').textContent='Unit '+(i+1)+' of '+UNITS.length+': '+TITLES[id];
  const nx=$('#tb-next');if(i+1<UNITS.length){nx.href='#'+UNITS[i+1];nx.textContent='Next unit';nx.title=TITLES[UNITS[i+1]];}else{nx.href='#'+UNITS[0];nx.textContent='Back to unit 1';nx.title=TITLES[UNITS[0]];}
  nx.dataset.from=id;
  const act=unitLinks[i];if(act&&isOpen()){const box=$('.units',drawer);const r=act.getBoundingClientRect(), b=box.getBoundingClientRect();if(r.top<b.top||r.bottom>b.bottom)box.scrollTop+=r.top-b.top-b.height/3;}}
 $('#tb-next').addEventListener('click',e=>complete(e.currentTarget.dataset.from));
 const secs=UNITS.map(id=>document.getElementById(id)).filter(Boolean);
 if('IntersectionObserver' in window){
  const io=new IntersectionObserver(es=>{es.forEach(e=>{if(e.isIntersecting)setCurrent(e.target.id);});},{rootMargin:'-45% 0px -50% 0px'});secs.forEach(s=>io.observe(s));
  // a unit counts as complete once its footer has stayed in view for 1.2 s
  const timers=new Map();
  const fo=new IntersectionObserver(es=>{es.forEach(e=>{const id=e.target.closest('section').id;
   if(e.isIntersecting){if(!timers.has(id))timers.set(id,setTimeout(()=>{timers.delete(id);complete(id);},1200));}
   else if(timers.has(id)){clearTimeout(timers.get(id));timers.delete(id);}});},{threshold:0.6});
  $$('section .unitnav').forEach(n=>fo.observe(n));
 }
 const h=(location.hash||'').slice(1);setCurrent(UNITS.indexOf(h)>=0?h:UNITS[0]);
 paint();
 // reading progress across the whole page
 const rf=$('#readfill');let ticking=false;
 function rp(){ticking=false;const d=document.documentElement;const max=d.scrollHeight-window.innerHeight;rf.style.width=(max>0?Math.min(100,100*window.scrollY/max):0)+'%';}
 window.addEventListener('scroll',()=>{if(!ticking){ticking=true;window.requestAnimationFrame(rp);}},{passive:true});rp();
}
// ---------- tours
const tabs=$$('.tourtabs .btn');
function showTour(id){tabs.forEach(b=>b.setAttribute('aria-pressed',b.dataset.tour===id?'true':'false'));$$('.tour').forEach(t=>t.classList.toggle('on',t.id==='tour-'+id));}
tabs.forEach(b=>b.addEventListener('click',()=>showTour(b.dataset.tour)));
$$('.tour').forEach(tour=>{
 const slides=$$('.slide',tour), count=$('.count',tour), dbox=$('.dots',tour);
 // dots and numbered markers are built here from the step lists (data-x / data-y in percent), which keeps the HTML small
 slides.forEach((s,j)=>{const d=document.createElement('button');d.type='button';d.setAttribute('aria-label','Screenshot '+(j+1));dbox.appendChild(d);
  const fr=$('.frame',s);$$('.steps li',s).forEach(li=>{const m=document.createElement('button');m.className='mk';m.type='button';m.dataset.k=li.dataset.k;
   m.style.left=li.dataset.x+'%';m.style.top=li.dataset.y+'%';m.setAttribute('aria-label','Step '+li.dataset.k);m.textContent=li.dataset.k;fr.appendChild(m);});});
 const dots=$$('.dots button',tour); let i=0, timer=null;
 function mark(sl,k){$$('.mk',sl).forEach(m=>m.classList.toggle('on',m.dataset.k===String(k)));$$('.steps li',sl).forEach(l=>l.classList.toggle('on',l.dataset.k===String(k)));}
 function go(n){i=(n+slides.length)%slides.length;slides.forEach((s,j)=>s.classList.toggle('on',j===i));dots.forEach((d,j)=>d.classList.toggle('on',j===i));count.textContent=(i+1)+' / '+slides.length;mark(slides[i],0);}
 $('.prev',tour).addEventListener('click',()=>{stop();go(i-1)});$('.next',tour).addEventListener('click',()=>{stop();go(i+1)});
 dots.forEach((d,j)=>d.addEventListener('click',()=>{stop();go(j)}));
 slides.forEach(sl=>{
  $$('.mk',sl).forEach(m=>{m.addEventListener('click',e=>{e.stopPropagation();mark(sl,m.dataset.k)});m.addEventListener('mouseenter',()=>mark(sl,m.dataset.k));});
  $$('.steps li',sl).forEach(l=>{l.addEventListener('click',()=>mark(sl,l.dataset.k));l.addEventListener('mouseenter',()=>mark(sl,l.dataset.k));});
  const fr=$('.frame',sl);fr.addEventListener('click',()=>{const z=fr.parentElement.classList.toggle('zoomed');document.body.style.overflow=z?'hidden':'';});
 });
 const play=$('.play',tour);
 function stop(){if(timer){clearInterval(timer);timer=null;play.setAttribute('aria-pressed','false');play.textContent='Play';}}
 play.addEventListener('click',()=>{if(timer){stop();return;}play.setAttribute('aria-pressed','true');play.textContent='Pause';let k=0;
  timer=setInterval(()=>{const sl=slides[i];const n=$$('.mk',sl).length;k++;if(k>n){k=0;go(i+1);if(i===0){stop();}return;}mark(sl,k);},1800);});
 tour.addEventListener('keydown',e=>{if(e.key==='ArrowRight'){stop();go(i+1);}if(e.key==='ArrowLeft'){stop();go(i-1);}});
 go(0);
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){$$('.zoomed').forEach(z=>z.classList.remove('zoomed'));document.body.style.overflow='';}});
// ---------- architecture flows
const svg=$('svg.arch'), fp=$('.flowpanel');
if(svg&&fp){
 const F=DATA.flows; let cur=null, st=0, ft=null;
 function render(){const f=F[cur], s=f.steps[st];svg.classList.add('dim');
  $$('.nd,.eg',svg).forEach(el=>el.classList.remove('hl'));
  s.n.forEach(n=>$$('[data-n="'+n+'"]',svg).forEach(el=>el.classList.add('hl')));s.e.forEach(e=>$$('[data-e="'+e+'"]',svg).forEach(el=>el.classList.add('hl')));
  $('.stepno',fp).textContent=f.title+' - step '+(st+1)+' of '+f.steps.length;$('h4',fp).textContent=s.t;$('p',fp).textContent=s.d;
  $$('.flowlist li',fp).forEach((li,j)=>li.classList.toggle('on',j===st));}
 function pick(k){cur=k;st=0;$$('.flowtabs .btn').forEach(b=>b.setAttribute('aria-pressed',b.dataset.flow===k?'true':'false'));
  const ol=$('.flowlist',fp);ol.innerHTML='';F[k].steps.forEach((s,j)=>{const li=document.createElement('li');li.textContent=s.t;li.addEventListener('click',()=>{halt();st=j;render();});ol.appendChild(li);});render();}
 function halt(){if(ft){clearInterval(ft);ft=null;$('.fplay',fp).textContent='Play';}}
 $$('.flowtabs .btn').forEach(b=>b.addEventListener('click',()=>{halt();pick(b.dataset.flow);}));
 $('.fprev',fp).addEventListener('click',()=>{halt();st=(st-1+F[cur].steps.length)%F[cur].steps.length;render();});
 $('.fnext',fp).addEventListener('click',()=>{halt();st=(st+1)%F[cur].steps.length;render();});
 $('.fplay',fp).addEventListener('click',()=>{if(ft){halt();return;}$('.fplay',fp).textContent='Pause';ft=setInterval(()=>{st=(st+1)%F[cur].steps.length;render();if(st===F[cur].steps.length-1)halt();},2600);});
 $('.freset',fp).addEventListener('click',()=>{halt();svg.classList.remove('dim');$$('.nd,.eg',svg).forEach(el=>el.classList.remove('hl'));});
 pick('s2');
}
// ---------- advisor
const A=DATA.advisor, CATS=['simple','extraction','math','code','reasoning','analysis'], TG=DATA.targets;
const adv=$('#adv');
if(adv){
 const inputs=CATS.map(c=>$('#w-'+c));
 function calc(){
  const w=inputs.map(x=>+x.value);const tot=w.reduce((a,b)=>a+b,0)||1;
  inputs.forEach((x,j)=>{$('#v-'+CATS[j]).textContent=Math.round(100*w[j]/tot)+'%';});
  const floor=+$('#a-floor').value, lat=+$('#a-lat').value;
  const base=A['gpt-sol'];const rows=TG.map(t=>{let s=0,c=0,p=0,mx=0,bs=0;CATS.forEach((k,j)=>{const f=w[j]/tot, a=A[t][k];s+=f*a.score;c+=f*a.cost;p+=f*a.p50;bs+=f*base[k].score;if(w[j]>0)mx=Math.max(mx,a.max);});
   const worst=CATS.reduce((m,k,j)=>w[j]/tot>=0.1?Math.min(m,A[t][k].score-base[k].score):m,0);
   return {t,s,c,p,mx,gap:s-bs,worst};});
  const ok=r=>r.t!=='gpt-sol'&&r.gap>=-floor&&r.worst>=-(floor+1)&&(lat===0||r.p<=lat);
  const cands=rows.filter(ok).sort((a,b)=>a.c-b.c);const best=cands.length?cands[0].t:'gpt-sol';
  const tb=$('#adv-rows');tb.innerHTML='';rows.slice().sort((a,b)=>a.c-b.c).forEach(r=>{const tr=document.createElement('tr');
   tr.className=(r.t===best?'best ':'')+(r.t!=='gpt-sol'&&!ok(r)?'fail ':'')+(DATA.sc[r.t]);
   const cells=[r.t,r.s.toFixed(2),(r.gap>=0?'+':'')+r.gap.toFixed(2),(r.worst>=0?'+':'')+r.worst.toFixed(2),'$'+(r.c*1000).toFixed(2),r.p.toFixed(1)+' s',r.mx.toFixed(0)+' s'];
   cells.forEach((v,j)=>{const td=document.createElement('td');td.textContent=v;if(j>0)td.className='num';tr.appendChild(td);});
   const td=document.createElement('td');const sp=document.createElement('span');sp.className='pill '+(r.t==='gpt-sol'?'':(ok(r)?'ok':'no'));
   sp.textContent=r.t===best?'pick':(r.t==='gpt-sol'?'baseline':(ok(r)?'meets':'misses'));td.appendChild(sp);tr.appendChild(td);tb.appendChild(tr);});
  const b=rows.find(r=>r.t===best);
  $('#adv-out').textContent=best==='gpt-sol'?'No routed alias meets these limits on this data: stay on the baseline or widen the limits.':
   ('Cheapest alias that meets your limits: '+best+' - expected score '+b.s.toFixed(2)+' ('+(b.gap>=0?'+':'')+b.gap.toFixed(2)+' vs the baseline), about $'+(b.c*1000).toFixed(2)+' per 1,000 requests, typical latency '+b.p.toFixed(1)+' s.');
 }
 $$('input,select',adv).forEach(x=>x.addEventListener('input',calc));calc();
}
// ---------- calculator
const cc=$('#calc');
if(cc){
 function run(){const n=+$('#c-req').value||0, fee=+$('#c-fee').value||0;const tb=$('#calc-rows');tb.innerHTML='';
  const baseC=DATA.cost['gpt-sol'].req*n;
  TG.forEach(t=>{const d=DATA.cost[t];const model=d.req*n;const rf=t.startsWith('router-')?fee*d.pin/1e6*n:0;const tot=model+rf;
   const tr=document.createElement('tr');tr.className=DATA.sc[t];
   [t,'$'+model.toFixed(2),t.startsWith('router-')?('$'+rf.toFixed(2)):'none (preview)','$'+tot.toFixed(2),t==='gpt-sol'?'-':(Math.round(100*(1-tot/baseC))+'% less')].forEach((v,j)=>{const td=document.createElement('td');td.textContent=v;if(j>0)td.className='num';tr.appendChild(td);});tb.appendChild(tr);});}
 $$('input',cc).forEach(x=>x.addEventListener('input',run));run();
}
// ---------- cache and affinity calculator (mirrors conv_cost() in the page builder)
function convCost(S,u,a,T,r,pin,pc,pw){
 const MIN=1024;let usd=0,read=0,wr=0,plain=0,tok=0;
 for(let t=1;t<=T;t++){
  const P=S+u+(t-1)*(u+a);tok+=P;
  const Rs=S>=MIN?S:0, prev=P-u-a;
  const cases=t===1?[[1,Rs]]:[[r,prev>=MIN?prev:0],[1-r,Rs]];
  cases.forEach(([p,R])=>{if(p<=0)return;const N=P-R, w=P>=MIN;usd+=p*(R*pc+N*(w?pw:pin))/1e6;read+=p*R;if(w)wr+=p*N;else plain+=p*N;});
 }
 return {usd,read,write:wr,plain,tok};
}
const kc=$('#kcalc');
if(kc){
 const num=id=>Math.max(0,+$('#'+id).value||0);
 const money=v=>'$'+v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
 function krun(){
  const S=Math.round(num('k-S')),u=Math.round(num('k-u')),a=Math.round(num('k-a')),T=Math.max(1,Math.min(200,Math.round(num('k-T')))),n=num('k-n'),r=num('k-r')/100;
  const pin=num('k-pin'),pc=num('k-pc'),pw=num('k-pw');
  $('#k-rv').textContent=Math.round(r*100)+'%';
  const none=convCost(S,u,a,T,0,pin,pin,pin);
  const noneUsd=none.tok*pin/1e6;
  const rows=[['No prompt caching',noneUsd,0,''],['Caching, every turn moves to another model',convCost(S,u,a,T,0,pin,pc,pw),null,''],
   ['Caching, '+Math.round(r*100)+'% of turns stay on the previous model',convCost(S,u,a,T,r,pin,pc,pw),null,'hl'],['Caching, every turn stays on the same model',convCost(S,u,a,T,1,pin,pc,pw),null,'']];
  const tb=$('#k-rows');tb.innerHTML='';
  rows.forEach(([label,c,_,cls])=>{const usd=(typeof c==='number'?c:c.usd)*n, share=typeof c==='number'?0:c.read/c.tok;
   const tr=document.createElement('tr');if(cls)tr.className=cls;
   [label,money(usd),noneUsd>0?(Math.round(100*(1-usd/(noneUsd*n)))+'% less'):'-',Math.round(100*share)+'%'].forEach((v,j)=>{const td=document.createElement('td');td.textContent=(j===2&&usd===noneUsd*n)?'-':v;if(j>0)td.className='num';tr.appendChild(td);});
   tb.appendChild(tr);});
  const last=S+u+(T-1)*(u+a);
  $('#k-note').textContent=(S<1024?'The shared prefix alone is under 1,024 tokens, so it is only cached as part of a longer conversation. ':'')+
   'The last turn sends '+last.toLocaleString('en-US')+' prompt tokens. Input side only; output tokens cost the same in every case.';
 }
 $$('input',kc).forEach(x=>x.addEventListener('input',krun));krun();
}
})();
