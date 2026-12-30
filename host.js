// «Сервер» игры живёт прямо на странице табло: принимает нажатия и решает, кто первый.
function qrMatrix(text){
  const data=[...te.encode(text)],v=[[53,29,55,15],[78,33,80,20],[106,37,108,26]].find(x=>data.length<=x[0]);if(!v)throw Error('длинный адрес');
  const[,n,K,E]=v,b8=x=>x.toString(2).padStart(8,'0');let bits='0100'+b8(data.length)+data.map(b8).join('');
  bits+='0'.repeat(Math.min(4,K*8-bits.length));bits+='0'.repeat((8-bits.length%8)%8);
  const cw=bits.match(/.{8}/g).map(x=>parseInt(x,2));for(let i=0,k=K-cw.length;i<k;i++)cw.push(i%2?17:236);
  const exp=[],log=[];let x=1;for(let i=0;i<255;i++){exp[i]=x;log[x]=i;x<<=1;if(x&256)x^=285}for(let i=255;i<512;i++)exp[i]=exp[i-255];
  const mul=(a,b)=>a&&b?exp[log[a]+log[b]]:0;let gen=[1];
  for(let i=0;i<E;i++){const nx=[...gen,0];gen.forEach((g,j)=>nx[j+1]^=mul(g,exp[i]));gen=nx}
  const rem=[...cw,...Array(E).fill(0)];for(let i=0;i<K;i++){const f=rem[i];if(f)gen.forEach((g,j)=>rem[i+j]^=mul(g,f))}
  const st=[...cw,...rem.slice(K)].map(b8).join('')+'0000000',m=Array.from({length:n},()=>Array(n).fill(null));
  for(const[r,c]of[[0,0],[0,n-7],[n-7,0]])for(let i=-1;i<8;i++)for(let j=-1;j<8;j++)if(r+i>=0&&r+i<n&&c+j>=0&&c+j<n)
    m[r+i][c+j]=+(i>=0&&i<=6&&j>=0&&j<=6&&(i===0||i===6||j===0||j===6||i>=2&&i<=4&&j>=2&&j<=4));
  for(let i=-2;i<3;i++)for(let j=-2;j<3;j++)m[n-7+i][n-7+j]=+(Math.max(Math.abs(i),Math.abs(j))!==1);
  for(let i=8;i<n-8;i++)m[6][i]=m[i][6]=+(i%2===0);
  const f='111011111000100',a=[[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
  const b=[...Array(7).keys()].map(i=>[n-1-i,8]).concat([...Array(8).keys()].map(i=>[8,n-8+i]));
  for(let k=0;k<15;k++)m[a[k][0]][a[k][1]]=m[b[k][0]][b[k][1]]=+f[k];m[n-8][8]=1;
  let pos=0,up=true;for(let c=n-1;c>0;c-=2){if(c===6)c--;for(let q=0;q<n;q++){const r=up?n-1-q:q;for(const cc of[c,c-1])if(m[r][cc]===null)m[r][cc]=+st[pos++]^+((r+cc)%2===0)}up=!up}
  return m;
}
function qrSvg(t){const m=qrMatrix(t),w=m.length+8;return`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${w}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${w}v${w}H0z"/><path d="${m.map((r,y)=>r.map((v,x)=>v?`M${x+4} ${y+4}h1v1h-1z`:'').join('')).join('')}"/></svg>`}

const Net=(()=>{
  const LATE=3000,WINDOW=450;let onhost=()=>{},room,st={stage:'lobby',seq:'',players:[],blocked:[]},presses=[],decided=null,waiting=null,phones=new Map(),last='';
  let pin='';try{pin=localStorage.getItem('svoyak-pin')||''}catch{}
  if(!/^\d{6}$/.test(pin)){pin=String(100000+crypto.getRandomValues(new Uint32Array(1))[0]%900000);try{localStorage.setItem('svoyak-pin',pin)}catch{}}
  const tabs='BroadcastChannel'in self?new BroadcastChannel('svoyak-board'):null,me=rnd(4);
  let vn=0;const ver=()=>vn=Math.max(vn+1,Date.now()); // чтобы запоздавшее сообщение не вернуло старый экран
  const order=()=>presses.length&&decided===st.seq?presses.map((p,k)=>({id:p.id,ms:k?Math.max(1,Math.round(p.at-presses[0].at)):0})):[];
  const roster=()=>onhost({t:'roster',list:[...phones].map(([id,p])=>({id,n:p.n,on:p.on}))});
  // на телефоны уходит вопрос, но не ответ и не чужие ставки
  function pub(){const u=st.sup;return{t:'state',v:ver(),stage:st.stage,seq:st.seq,head:st.head||'',q:st.q||'',order:order(),by:st.by,players:st.players.map(p=>({id:p.id,n:p.n,s:p.s})),blocked:st.blocked,round:st.round,
    sup:u?{step:u.step,name:u.name,q:u.q||'',el:u.el,bet:u.el.filter(i=>st.priv?.[i]?.bet!==undefined),ans:u.el.filter(i=>st.priv?.[i]?.ans!==undefined)}:null,left:st.end?Math.max(0,st.end-Date.now()):0}}
  // первое сообщение уходит сразу, частые следующие склеиваются: иначе ретранслятор режет поток при большой компании
  const calm=(f,ms)=>{let t=0,again=false;const go=()=>{if(t){again=true;return}f();t=setTimeout(()=>{t=0;if(again){again=false;go()}},ms)};return go};
  const tell=calm(()=>room.send(pub()),120);
  function press(id,at){
    const now=Date.now();if(st.stage!=='ask'&&!presses.length)return;if(st.blocked.includes(id)||!st.players.some(p=>p.id===id)||presses.some(p=>p.id===id))return;
    if(presses.length&&(now-presses[0].got>LATE||!['ask','listen'].includes(st.stage)))return;
    presses.push({id,got:now,at:Number.isFinite(at)?Math.min(now,Math.max(now-1500,at)):now});
    if(decided===st.seq)return result();if(waiting!==st.seq){const s=waiting=st.seq;setTimeout(()=>{if(st.seq!==s||decided===s||!presses.length)return;presses.sort((a,b)=>a.at-b.at);decided=s;result()},[...phones.values()].some(p=>p.on)?WINDOW:0)}
  }
  function result(){onhost({t:'buzz',seq:st.seq,order:order()});tell()}
  function take(d){
    const id='p'+String(d.id||'').slice(0,16);if(!/^p[0-9a-f]{12}$/.test(id))return;const now=Date.now(),p=phones.get(id);
    if(d.t==='hello')return room.send({t:'here',to:d.id,host:!!hostId&&hostId!==d.id});
    if(d.t==='sync')return room.send({t:'sync',to:d.id,a:d.a,now});
    if(d.t==='host'){ // ведущий один: роль занята, пока её не отдадут или не сменят на табло
      if(hostId&&hostId!==d.id)return room.send({t:'err',to:d.id,code:'host'});
      setHost(d.id);if(phones.delete(id)){onhost({t:'gone',id});roster()}
      return room.send({t:'hostok',to:d.id,key:hkey});
    }
    if(d.t==='leave'){if(p){p.on=false;roster()}return}
    if(d.t==='join'){
      if(hostId===d.id)hostReset();
      const n=String(d.name||'').replace(/\s+/g,' ').trim().slice(0,18);if(!n)return;const same=[...phones].find(([i,x])=>i!==id&&x.n.toLowerCase()===n.toLowerCase());
      if(same&&same[1].on)return room.send({t:'err',to:d.id,code:'taken'});
      if(same)phones.delete(same[0]);phones.set(id,{n,on:true,at:now});if(!p)onhost({t:'seen'});roster();room.send({t:'ok',to:d.id});return tell();
    }
    if(!p)return room.send({t:'err',to:d.id,code:'join'});p.at=now;if(!p.on){p.on=true;roster()}
    if(d.t==='buzz'&&d.seq===st.seq)press(id,d.at);
    if(d.t==='super'&&st.stage==='super'&&st.sup?.step===d.step&&['bet','q'].includes(d.step))onhost({t:'super',id,step:d.step,v:String(d.v??'').slice(0,80)});
  }
  // окно ведущего: отдельный ключ и отдельный канал
  let hostId='';try{hostId=localStorage.getItem('svoyak-hostid')||''}catch{}
  const setHost=v=>{hostId=v;try{localStorage.setItem('svoyak-hostid',v)}catch{}count()};
  let hkey='',hroom=null,hst=null;const hosts=new Map(),done=new Set();
  const newKey=()=>{hkey=[...crypto.getRandomValues(new Uint32Array(12))].map(x=>x%10).join('');try{localStorage.setItem('svoyak-host',hkey)}catch{}};
  try{hkey=localStorage.getItem('svoyak-host')||''}catch{}if(!/^\d{12}$/.test(hkey))newKey();
  const tellHost=calm(()=>{if(hst&&hroom)hroom.send({t:'host',v:ver(),...hst})},120);
  const count=()=>onhost({t:'hosts',n:hosts.size,taken:!!hostId});
  function hostTake(d){
    const id=String(d.id||'').slice(0,16);if(!id)return;const nw=!hosts.has(id);hosts.set(id,Date.now());if(nw)count();
    if(d.t==='hello')tellHost();
    if(d.t==='free')return hostReset();
    if(d.t==='act'){const n=String(d.n);if(!done.has(n)){done.add(n);onhost(d)}hroom.send({t:'did',n});}
  }
  function hostStart(){hroom?.close();hroom=new Room('host'+hkey,'h',hostTake)}
  function hostReset(){const old=hroom;hroom=null;old?.send({t:'gone'});setTimeout(()=>old?.close(),1500);hosts.clear();newKey();hostStart();setHost('')}
  function start(){hostStart();room=new Room(pin,'h',take,()=>onhost({t:'link'}))}
  function post(p,d){
    if(p==='state'){if(d.seq!==st.seq)presses=[];st=d;tell()}
    if(p==='host'){hst=d;tellHost()}
    if(p==='buzz')press(d.id);
    if(p==='kick'){phones.delete(d.id);room.send({t:'kick',to:d.id.slice(1)});roster()}
    return Promise.resolve({});
  }
  function on(f){
    onhost=f;start();roster();count();
    setInterval(()=>{const now=Date.now();let ch=false;for(const p of phones.values())if(p.on&&now-p.at>13000){p.on=false;ch=true}if(ch)roster();tell();let g=false;for(const[i,t]of hosts)if(now-t>13000){hosts.delete(i);g=true}if(g)count();tellHost()},4000);
    if(tabs){tabs.onmessage=e=>{if(e.data!==me){room.close();hroom.close();onhost({t:'bye'})}};tabs.postMessage(me)}
  }
  function info(){const base=new URL('p.html',location.href);base.search=base.hash='';const url=base.href+'?k='+pin,n=room?room.count():0;return{url,qr:qrSvg(url),pin,addr:base.host+base.pathname,up:n>0}}
  return{post,on,info,hostReset};
})();
