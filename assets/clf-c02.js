/* CLF-C02 Flight Plan */
(function(){
  const c=document.getElementById('stars'),x=c.getContext('2d');let w,h,stars=[];
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function size(){w=c.width=innerWidth*devicePixelRatio;h=c.height=innerHeight*devicePixelRatio;stars=[];for(let i=0;i<Math.min(360,(w*h)/10000);i++)stars.push({x:Math.random()*w,y:Math.random()*h,r:Math.random()*1.3+.2,p:Math.random()*6.28,s:.3+Math.random()});}
  function draw(t){x.clearRect(0,0,w,h);for(const s of stars){x.globalAlpha=reduce?.55:.3+.3*Math.sin(t/1400*s.s+s.p);x.fillStyle=s.r>1.1?'#f2a93b':'#e8e2d4';x.beginPath();x.arc(s.x,s.y,s.r*devicePixelRatio,0,6.28);x.fill();}x.globalAlpha=1;if(!reduce)requestAnimationFrame(draw);}
  addEventListener('resize',size);size();draw(0);
})();

(function(){
const {DOMAINS,TOPICS,PLAN,EXAM,Q,CARDS,MIXUPS}=window.CLF;
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
const shuffle=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]];}return a;};
const store={get(k,d){try{const v=localStorage.getItem('clf.'+k);return v==null?d:JSON.parse(v);}catch(e){return d;}},set(k,v){try{localStorage.setItem('clf.'+k,JSON.stringify(v));}catch(e){}}};
const LETTERS='ABCDE';

/* ---------- questions ---------- */
const QS=Q.map((r,i)=>({id:i,topic:r[0],d:TOPICS[r[0]].d,q:r[1],o:r[2],a:Array.isArray(r[3])?r[3]:[r[3]],x:r[4]}));
const multi=q=>q.a.length>1;
let stats=store.get('stats',{});          // id -> {s,c,last}
function record(id,ok){const s=stats[id]||{s:0,c:0,last:null};s.s++;if(ok)s.c++;s.last=ok;stats[id]=s;store.set('stats',stats);}
function acc(ids){let s=0,c=0;for(const id of ids){const t=stats[id];if(t){s+=t.s;c+=t.c;}}return s?{pct:Math.round(100*c/s),s}:{pct:null,s:0};}
const idsBy=f=>QS.filter(f).map(q=>q.id);
const missedIds=()=>QS.filter(q=>stats[q.id]&&stats[q.id].last===false).map(q=>q.id);

/* ---------- dates ---------- */
const tz='America/Toronto';
const todayStr=()=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dayNum=s=>{const [y,m,d]=s.split('-').map(Number);return Date.UTC(y,m-1,d)/864e5;};
const fmt=(s,o)=>{const [y,m,d]=s.split('-').map(Number);return new Date(Date.UTC(y,m-1,d,12)).toLocaleDateString('en-CA',Object.assign({timeZone:'UTC'},o));};
let done=store.get('done',{});

/* ---------- tabs ---------- */
function tab(name){
  document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('on',b.dataset.tab===name));
  document.querySelectorAll('.screen').forEach(s=>s.classList.toggle('on',s.id==='scr-'+name));
  try{history.replaceState(null,'','#'+name);}catch(e){}
  if(name==='today')renderToday();
  if(name==='plan')renderPlan();
  if(name==='drill'&&!drill)renderPicker();
  if(name==='mock')renderMockSetup();
  scrollTo(0,0);
}
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>tab(b.dataset.tab)));

/* ---------- header ---------- */
function renderBar(){
  const t=dayNum(EXAM.date)-dayNum(todayStr());
  $('#s-days').textContent=t>0?t+'d':t===0?'TODAY':'done';
  $('#s-plan').textContent=PLAN.filter(p=>done[p.date]).length+'/'+PLAN.length;
  const a=acc(QS.map(q=>q.id));$('#s-acc').textContent=a.pct==null?'—':a.pct+'%';
}

/* ---------- today ---------- */
function btn(label,fn,ghost){const b=document.createElement(ghost?'button':'button');b.className='btn'+(ghost?' ghost':'');b.textContent=label;b.addEventListener('click',fn);return b;}
function renderToday(){
  const t=todayStr(),p=PLAN.find(d=>d.date===t),acts=$('#today-actions');acts.textContent='';
  const first=PLAN[0].date;
  if(p){
    $('#today-eyebrow').textContent=fmt(t,{weekday:'long',month:'long',day:'numeric'})+' · day '+(PLAN.indexOf(p)+1)+' of '+PLAN.length;
    $('#today-title').textContent=p.title;$('#today-desc').textContent=p.desc;
    if(p.topics.length)acts.append(btn('Drill today’s topics',()=>{tab('drill');startDrill(idsBy(q=>p.topics.includes(q.topic)),p.title);}));
    if(p.kind==='mock')acts.append(btn('Start mock exam',()=>{tab('mock');startMock();}));
    if(p.kind==='review'&&!p.topics.length)acts.append(btn('Drill weak spots',()=>{tab('drill');startWeak();}));
    if(p.kind==='rest'||p.kind==='review')acts.append(btn('Flashcards',()=>tab('cards'),true));
    if(p.kind!=='exam')acts.append(btn(done[t]?'✓ Done — undo':'Mark today done',()=>{done[t]=!done[t];store.set('done',done);renderToday();renderBar();},true));
  }else if(t<first){
    $('#today-eyebrow').textContent='Pre-flight';$('#today-title').textContent='The plan starts '+fmt(first,{month:'long',day:'numeric'});$('#today-desc').textContent='Warm up with a drill or the flashcards.';
  }else{
    $('#today-eyebrow').textContent='Mission complete';$('#today-title').textContent='Exam done.';$('#today-desc').textContent='Everything here still works for review.';
  }
  // readiness
  const r=$('#readiness');r.textContent='';
  for(const d of DOMAINS){
    const a=acc(idsBy(q=>q.d===d.id));
    const el=document.createElement('div');el.className='dom';
    el.innerHTML=`<div class="top"><span>${d.id}. ${esc(d.name)} <span class="note">[${d.weight}%]</span></span><span>${a.pct==null?'no answers yet':a.pct+'% · '+a.s+' answered'}</span></div><div class="meter"><i></i></div>`;
    const m=el.querySelector('.meter');if(a.pct!=null){m.classList.add(a.pct>=80?'good':a.pct<65?'bad':'mid');m.querySelector('i').style.width=a.pct+'%';}
    r.append(el);
  }
  // mocks
  const hist=store.get('mocks',[]),hh=$('#mock-history');hh.textContent='';
  if(!hist.length)hh.innerHTML='<span class="note">No mock exams yet. The first one is on Oct 24.</span>';
  hist.forEach((m,i)=>{const e=document.createElement('div');e.className='hist '+(m.pct>=75?'pass':'fail');e.innerHTML=`<small>#${i+1} · ${esc(m.when)}</small><b>${m.pct}%</b>`;hh.append(e);});
  // exam log
  $('#exam-log').innerHTML=[
    'AWS Certified Cloud Practitioner (CLF-C02)',
    esc(EXAM.label)+' · arrive by '+esc(EXAM.arrive),
    '65 questions (50 scored) · 90 minutes · pass = 700/1000',
    'Bring government photo ID · no penalty for guessing, so answer everything'
  ].map(s=>'<li>'+s+'</li>').join('');
}

/* ---------- plan ---------- */
function renderPlan(){
  const t=todayStr(),L=$('#plan-list');L.textContent='';let wk=-1;
  PLAN.forEach((p,i)=>{
    const w=Math.floor(i/7);if(w!==wk){wk=w;const h=document.createElement('div');h.className='week';h.textContent=w<5?'Week '+(w+1):'Final stretch';if(w<=5)L.append(h);}
    const row=document.createElement('div');
    row.className='day'+(p.date===t?' today':'')+(done[p.date]?' done':'')+(!done[p.date]&&p.date<t&&p.kind!=='rest'?' missed':'');
    const chk=document.createElement('button');chk.className='chk'+(done[p.date]?' on':'');chk.setAttribute('aria-label','Mark '+p.title+' done');chk.textContent=done[p.date]?'✓':'';
    chk.addEventListener('click',()=>{done[p.date]=!done[p.date];store.set('done',done);renderPlan();renderBar();});
    const date=document.createElement('div');date.className='date';date.textContent=fmt(p.date,{weekday:'short',month:'short',day:'numeric'});
    const body=document.createElement('div');body.className='body';
    body.innerHTML=`<div class="ttl">${esc(p.title)}${p.kind!=='study'?`<span class="kind k-${p.kind}">${p.kind}</span>`:''}</div><div class="ds">${esc(p.desc)}</div>`;
    const go=document.createElement('div');go.className='go';
    if(p.topics.length)go.append(Object.assign(btn('Drill',()=>{tab('drill');startDrill(idsBy(q=>p.topics.includes(q.topic)),p.title);},true),{className:'btn ghost sm'}));
    if(p.kind==='mock')go.append(Object.assign(btn('Mock',()=>{tab('mock');startMock();},true),{className:'btn ghost sm'}));
    row.append(chk,date,body,go);L.append(row);
  });
}

/* ---------- question card ---------- */
function cardHTML(q,meta){
  return `<div class="meta"><span>${esc(meta)}</span><span>D${q.d} · ${esc(TOPICS[q.topic].name)}</span></div><p class="q">${esc(q.q)}</p><div class="opts"></div>`;
}
function optButtons(box,q,order,onPick){
  const opts=box.querySelector('.opts');
  order.forEach((oi,k)=>{const b=document.createElement('button');b.className='opt';b.dataset.oi=oi;b.innerHTML=`<span class="key">${LETTERS[k]}</span><span>${esc(q.o[oi])}</span>`;b.addEventListener('click',()=>onPick(oi,b));opts.append(b);});
  return opts;
}

/* ---------- drill ---------- */
let drill=null;
function renderPicker(){
  $('#drill-setup').hidden=false;$('#drill-play').hidden=true;$('#drill-done').hidden=true;drill=null;
  const P=$('#drill-picker');P.textContent='';
  const add=(label,sub,ids,title,hot)=>{const b=document.createElement('button');b.className='pick'+(hot?' hot':'');b.innerHTML=`<b>${esc(label)}</b><small>${esc(sub)}</small>`;if(!ids.length)b.disabled=true;b.addEventListener('click',()=>startDrill(ids,title));P.append(b);};
  const head=t=>{const h=document.createElement('div');h.className='pickhead';h.textContent=t;P.append(h);};
  const sub=ids=>{const a=acc(ids);return ids.length+' questions'+(a.pct!=null?' · '+a.pct+'%':' · new');};
  head('Quick');
  const t=PLAN.find(p=>p.date===todayStr());
  if(t&&t.topics.length){const ids=idsBy(q=>t.topics.includes(q.topic));add('Today: '+t.title,sub(ids),ids,t.title,true);}
  const m=missedIds();add('Review pile',m.length+' missed, not yet fixed',m,'Review pile',m.length>0);
  const weak=weakIds();add('Weak spots',weak.length?'your lowest-accuracy topics':'answer some questions first',weak,'Weak spots');
  const all=QS.map(q=>q.id);add('Mixed, all domains',sub(all),all,'Mixed');
  for(const d of DOMAINS){head(`Domain ${d.id} · ${d.name} (${d.weight}%)`);
    const ids=idsBy(q=>q.d===d.id);add('All of domain '+d.id,sub(ids),ids,d.name);
    for(const [k,tp] of Object.entries(TOPICS))if(tp.d===d.id){const ids=idsBy(q=>q.topic===k);add(tp.name,sub(ids),ids,tp.name);}
  }
}
function weakIds(){
  const rows=Object.keys(TOPICS).map(k=>{const ids=idsBy(q=>q.topic===k);return {k,ids,a:acc(ids)};}).filter(r=>r.a.s>=3).sort((a,b)=>a.a.pct-b.a.pct).slice(0,3);
  return rows.flatMap(r=>r.ids);
}
function startWeak(){const w=weakIds();const m=missedIds();const ids=[...new Set([...m,...w])];if(ids.length)startDrill(ids,'Weak spots');else startDrill(QS.map(q=>q.id),'Mixed');}
function pickSession(ids,n){
  // unseen first, then wrong-last-time, then lowest accuracy; random within each
  const score=id=>{const s=stats[id];if(!s)return 0;if(s.last===false)return 1;return 2+s.c/s.s;};
  return shuffle(ids).sort((a,b)=>score(a)-score(b)).slice(0,n);
}
function startDrill(ids,title){
  drill={title,pool:ids,ids:pickSession(ids,10),i:0,right:0,log:[]};
  $('#drill-setup').hidden=true;$('#drill-done').hidden=true;$('#drill-play').hidden=false;drillQ();
}
function drillQ(){
  const q=QS[drill.ids[drill.i]],card=$('#drill-card');
  $('#drill-prog').style.width=(100*drill.i/drill.ids.length)+'%';
  card.innerHTML=cardHTML(q,`${drill.title} · ${drill.i+1}/${drill.ids.length}`+(multi(q)?' · choose '+q.a.length:''));
  const order=shuffle(q.o.map((_,i)=>i)),sel=new Set();let answered=false;
  const opts=optButtons(card,q,order,(oi,b)=>{
    if(answered)return;
    if(sel.has(oi)){sel.delete(oi);b.classList.remove('sel');return;}
    sel.add(oi);b.classList.add('sel');
    if(sel.size<q.a.length)return;
    answered=true;const ok=q.a.length===sel.size&&q.a.every(a=>sel.has(a));
    record(q.id,ok);if(ok)drill.right++;drill.log.push({id:q.id,ok});
    opts.querySelectorAll('.opt').forEach(o=>{const i=+o.dataset.oi;o.disabled=true;if(q.a.includes(i))o.classList.add('right');else if(sel.has(i))o.classList.add('wrong');});
    const why=document.createElement('div');why.className='why '+(ok?'ok':'no');why.innerHTML=`<b>${ok?'Correct':'Not quite'}</b>${esc(q.x)}`;card.append(why);
    const a=document.createElement('div');a.className='actions';
    const nx=btn(drill.i+1<drill.ids.length?'Next':'Finish',()=>{drill.i++;if(drill.i<drill.ids.length)drillQ();else drillDone();});
    a.append(nx,btn('Quit',renderPicker,true));card.append(a);nx.focus();renderBar();
  });
}
function drillDone(){
  $('#drill-play').hidden=true;const D=$('#drill-done');D.hidden=false;
  const pct=Math.round(100*drill.right/drill.ids.length);
  D.innerHTML=`<div class="eyebrow">${esc(drill.title)}</div><h2>${drill.right}/${drill.ids.length} · ${pct}%</h2><p class="lead">${pct>=80?'Solid. Move on or run another set.':pct>=60?'Close. Read the explanations for the misses, then go again.':'This topic needs another pass through the notes before more questions.'}</p><ul class="log">${drill.log.map(l=>`<li class="${l.ok?'':'no'}">${l.ok?'✓':'✗'} ${esc(QS[l.id].q.slice(0,90))}${QS[l.id].q.length>90?'…':''}</li>`).join('')}</ul><div class="actions"></div>`;
  const pool=drill.title==='Review pile'?missedIds():drill.pool,title=drill.title;
  D.querySelector('.actions').append(btn('Another set',()=>startDrill(pool.length?pool:drill.pool,title)),btn('Pick a topic',renderPicker,true));
}

/* ---------- mock exam ---------- */
let mock=store.get('mockRun',null),timerH=null;
const MOCK_MIN=90,MIX={1:16,2:20,3:22,4:7};
function renderMockSetup(){
  if(mock&&!mock.finished){$('#mock-resume').hidden=false;}else $('#mock-resume').hidden=true;
  if(!$('#mock-play').hidden||!$('#mock-done').hidden)return;
  $('#mock-setup').hidden=false;
}
function startMock(){
  if(mock&&!mock.finished&&!confirmNew())return;
  let ids=[];for(const d of DOMAINS)ids=ids.concat(shuffle(idsBy(q=>q.d===d.id)).slice(0,MIX[d.id]));
  ids=shuffle(ids);
  mock={ids,order:ids.map(id=>shuffle(QS[id].o.map((_,i)=>i))),ans:{},flags:{},i:0,end:Date.now()+MOCK_MIN*60e3,finished:false};
  store.set('mockRun',mock);openMock();
}
function confirmNew(){ // no browser dialogs: second click on Start within 4s confirms
  const b=$('#mock-start');if(b.dataset.arm){delete b.dataset.arm;b.textContent='Start mock exam';return true;}
  b.dataset.arm='1';b.textContent='Discard current and restart?';setTimeout(()=>{delete b.dataset.arm;b.textContent='Start mock exam';},4000);return false;
}
function openMock(){
  $('#mock-setup').hidden=true;$('#mock-done').hidden=true;$('#mock-play').hidden=false;
  $('#mock-total').textContent=mock.ids.length;buildGrid();mockQ();tick();clearInterval(timerH);timerH=setInterval(tick,1000);
}
function tick(){
  const left=Math.max(0,mock.end-Date.now()),m=Math.floor(left/60e3),s=Math.floor(left/1e3)%60,t=$('#mock-timer');
  t.textContent=String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');t.classList.toggle('low',left<5*60e3);
  if(left<=0)finishMock();
}
function buildGrid(){
  const G=$('#mock-grid');G.textContent='';
  mock.ids.forEach((_,i)=>{const b=document.createElement('button');b.className='gq';b.textContent=i+1;b.addEventListener('click',()=>{mock.i=i;mockQ();});G.append(b);});
}
function paintGrid(){
  $('#mock-grid').querySelectorAll('.gq').forEach((b,i)=>{b.className='gq'+((mock.ans[i]||[]).length?' ans':'')+(mock.flags[i]?' flag':'')+(i===mock.i?' cur':'');});
}
function mockQ(){
  const i=mock.i,q=QS[mock.ids[i]],card=$('#mock-card');
  $('#mock-n').textContent=i+1;
  card.innerHTML=cardHTML(q,'Question '+(i+1)+(multi(q)?' · choose '+q.a.length:''));
  const cur=new Set(mock.ans[i]||[]);
  const opts=optButtons(card,q,mock.order[i],(oi,b)=>{
    if(multi(q)){if(cur.has(oi))cur.delete(oi);else{if(cur.size>=q.a.length)return;cur.add(oi);}}
    else{cur.clear();cur.add(oi);}
    mock.ans[i]=[...cur];store.set('mockRun',mock);
    opts.querySelectorAll('.opt').forEach(o=>o.classList.toggle('sel',cur.has(+o.dataset.oi)));paintGrid();
  });
  opts.querySelectorAll('.opt').forEach(o=>o.classList.toggle('sel',cur.has(+o.dataset.oi)));
  const f=$('#mock-flag');f.textContent=mock.flags[i]?'Flagged':'Flag';f.classList.toggle('flagged',!!mock.flags[i]);
  $('#mock-prev').disabled=i===0;$('#mock-next').disabled=i===mock.ids.length-1;
  const un=mock.ids.length-Object.values(mock.ans).filter(a=>a.length).length;
  $('#mock-submit').textContent=un?`Submit (${un} unanswered)`:'Submit exam';
  paintGrid();
}
$('#mock-start').addEventListener('click',startMock);
$('#mock-resume').addEventListener('click',()=>{if(mock&&!mock.finished)openMock();});
$('#mock-prev').addEventListener('click',()=>{if(mock.i>0){mock.i--;mockQ();}});
$('#mock-next').addEventListener('click',()=>{if(mock.i<mock.ids.length-1){mock.i++;mockQ();}});
$('#mock-flag').addEventListener('click',()=>{mock.flags[mock.i]=!mock.flags[mock.i];store.set('mockRun',mock);mockQ();});
$('#mock-submit').addEventListener('click',function(){
  const un=mock.ids.length-Object.values(mock.ans).filter(a=>a.length).length;
  if(un&&!this.dataset.arm){this.dataset.arm='1';this.textContent='Really submit? Click again';setTimeout(()=>{delete this.dataset.arm;if(!mock.finished)mockQ();},4000);return;}
  delete this.dataset.arm;finishMock();
});
function finishMock(){
  if(!mock||mock.finished)return;clearInterval(timerH);mock.finished=true;
  const by={1:[0,0],2:[0,0],3:[0,0],4:[0,0]},res=[];let right=0;
  mock.ids.forEach((id,i)=>{const q=QS[id],a=mock.ans[i]||[];const ok=a.length===q.a.length&&q.a.every(v=>a.includes(v));
    by[q.d][1]++;if(ok){by[q.d][0]++;right++;}res.push(ok);if(a.length)record(id,ok);else record(id,false);});
  mock.res=res;
  const pct=Math.round(100*right/mock.ids.length);
  const hist=store.get('mocks',[]);hist.push({when:new Date().toLocaleDateString('en-CA',{month:'short',day:'numeric'}),pct,by});store.set('mocks',hist);
  store.set('mockRun',mock);showMockResult(pct,by,right);renderBar();
}
function showMockResult(pct,by,right){
  $('#mock-play').hidden=true;$('#mock-setup').hidden=true;const D=$('#mock-done');D.hidden=false;
  const pass=pct>=75;
  D.innerHTML=`<div class="eyebrow">Mock exam result</div><div class="verdict ${pass?'pass':'fail'}">${pct>=80?'Comfortable pass':pass?'Likely pass':'Not yet'}</div>
  <div class="tally"><div><div class="l">Score</div><div class="v">${pct}%</div></div><div><div class="l">Correct</div><div class="v">${right}/${mock.ids.length}</div></div><div><div class="l">Weakest</div><div class="v" id="weakest"></div></div></div>
  <div class="domains" id="mock-doms"></div><h3 class="sub">Review (misses first)</h3><div class="actions"><button class="btn" id="mock-again">New mock exam</button><button class="btn ghost" id="mock-drillmiss">Drill these misses</button></div><div class="review" id="mock-review"></div>`;
  let worst=null;
  for(const d of DOMAINS){const [c,t]=by[d.id],p=t?Math.round(100*c/t):0;if(!worst||p<worst.p)worst={d,p};
    const el=document.createElement('div');el.className='dom';el.innerHTML=`<div class="top"><span>${d.id}. ${esc(d.name)}</span><span>${c}/${t} · ${p}%</span></div><div class="meter ${p>=80?'good':p<65?'bad':''}"><i></i></div>`;el.querySelector('i').style.width=p+'%';$('#mock-doms').append(el);}
  $('#weakest').textContent='D'+worst.d.id;
  const R=$('#mock-review'),idx=mock.ids.map((_,i)=>i).sort((a,b)=>mock.res[a]-mock.res[b]);
  for(const i of idx){const q=QS[mock.ids[i]],a=mock.ans[i]||[],ok=mock.res[i];
    const cd=document.createElement('div');cd.className='card';cd.innerHTML=cardHTML(q,'Q'+(i+1)+(ok?' · correct':a.length?' · wrong':' · unanswered'));
    const opts=cd.querySelector('.opts');mock.order[i].forEach((oi,k)=>{const o=document.createElement('div');o.className='opt'+(q.a.includes(oi)?' right':a.includes(oi)?' wrong':'');o.innerHTML=`<span class="key">${LETTERS[k]}</span><span>${esc(q.o[oi])}</span>`;opts.append(o);});
    const why=document.createElement('div');why.className='why '+(ok?'ok':'no');why.innerHTML=`<b>Why</b>${esc(q.x)}`;cd.append(why);R.append(cd);}
  $('#mock-again').addEventListener('click',()=>{mock=null;store.set('mockRun',null);startMock();});
  const missIds=mock.ids.filter((_,i)=>!mock.res[i]);
  $('#mock-drillmiss').disabled=!missIds.length;
  $('#mock-drillmiss').addEventListener('click',()=>{tab('drill');startDrill(missIds,'Mock misses');});
}

/* ---------- flashcards ---------- */
let known=store.get('known',{}),cat='All',deck=[],flipped=false;
const cats=['All','Unknown',...new Set(CARDS.map(c=>c[0]))];
function buildDeck(){
  let d=CARDS.filter(c=>cat==='All'||cat==='Unknown'||c[0]===cat);
  if(cat==='Unknown')d=d.filter(c=>!known[c[1]]);
  deck=shuffle(d).sort((a,b)=>(known[a[1]]?1:0)-(known[b[1]]?1:0));flipped=false;showCard();
}
function renderFilters(){const F=$('#card-filters');F.textContent='';for(const c of cats){const b=document.createElement('button');b.className='filt'+(c===cat?' on':'');b.textContent=c;b.addEventListener('click',()=>{cat=c;renderFilters();buildDeck();});F.append(b);}}
function showCard(){
  const f=$('#flash'),k=Object.keys(known).filter(n=>known[n]).length;
  $('#card-count').textContent=`${k}/${CARDS.length} known`;
  if(!deck.length){f.innerHTML='<span class="front">Deck clear</span><span class="hint">Pick another filter.</span>';return;}
  const [c,n,d]=deck[0];
  f.innerHTML=flipped?`<span class="cat">${esc(c)}</span><span class="front">${esc(n)}</span><span class="back">${esc(d)}</span>`:`<span class="cat">${esc(c)}${known[n]?' · known':''}</span><span class="front">${esc(n)}</span><span class="hint">What does it do? Tap to flip.</span>`;
}
$('#flash').addEventListener('click',()=>{flipped=!flipped;showCard();});
$('#card-got').addEventListener('click',()=>{if(!deck.length)return;known[deck[0][1]]=true;store.set('known',known);deck.shift();flipped=false;showCard();});
$('#card-again').addEventListener('click',()=>{if(!deck.length)return;known[deck[0][1]]=false;store.set('known',known);const c=deck.shift();deck.splice(Math.min(deck.length,4),0,c);flipped=false;showCard();});

/* ---------- mix-ups ---------- */
$('#mix-table').innerHTML=MIXUPS.map(([a,b,wa,wb])=>`<div class="mx"><div><b>${esc(a)}</b><span>${esc(wa)}</span></div><div><b>${esc(b)}</b><span>${esc(wb)}</span></div></div>`).join('');

/* ---------- keyboard: 1-5 / A-E pick, Enter = next ---------- */
addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey)return;
  const scr=document.querySelector('.screen.on');if(!scr)return;
  const card=scr.id==='scr-drill'&&!$('#drill-play').hidden?$('#drill-card'):scr.id==='scr-mock'&&!$('#mock-play').hidden?$('#mock-card'):null;
  if(!card)return;
  const k=e.key.toUpperCase(),n='12345'.indexOf(k)>-1?'12345'.indexOf(k):LETTERS.indexOf(k);
  const opts=card.querySelectorAll('.opt');
  if(n>-1&&opts[n]&&!opts[n].disabled){opts[n].click();e.preventDefault();}
  else if(e.key==='ArrowRight'&&scr.id==='scr-mock'){$('#mock-next').click();}
  else if(e.key==='ArrowLeft'&&scr.id==='scr-mock'){$('#mock-prev').click();}
});

/* ---------- boot ---------- */
renderBar();renderFilters();buildDeck();
const start=(location.hash||'').slice(1);
tab(['today','plan','drill','mock','cards','mix'].includes(start)?start:'today');
if(mock&&!mock.finished&&start==='mock')openMock();
setInterval(renderBar,60e3);
})();
