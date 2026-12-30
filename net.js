// Связь табло и телефонов через публичные MQTT-ретрансляторы.
// Сообщения идут сразу через все доступные, лишние копии отбрасываются.
const BROKERS=['wss://mqtt.eclipseprojects.io:443/mqtt','wss://broker.emqx.io:8084/mqtt','wss://broker.hivemq.com:8884/mqtt'];
const te=new TextEncoder(),td=new TextDecoder();
const rnd=n=>[...crypto.getRandomValues(new Uint8Array(n))].map(x=>x.toString(16).padStart(2,'0')).join('');
const mstr=s=>{const b=te.encode(s);return[b.length>>8,b.length&255,...b]};
function pack(type,body){let n=body.length;const l=[];do{let b=n%128;n=n>>7;if(n)b|=128;l.push(b)}while(n);const o=new Uint8Array(1+l.length+body.length);o[0]=type;o.set(l,1);o.set(body,1+l.length);return o}
class Relay{ // одно соединение MQTT 3.1.1
  constructor(url,sub,onmsg,onstate){Object.assign(this,{url,sub,onmsg,onstate,up:false,dead:false,wait:1000});this.open()}
  open(){
    if(this.dead)return;clearTimeout(this.re);let ws;try{ws=this.ws=new WebSocket(this.url,'mqtt')}catch{return this.lost(null)}
    ws.binaryType='arraybuffer';let buf=new Uint8Array(0);
    const slow=setTimeout(()=>{if(!this.up)ws.close()},9000);
    ws.onopen=()=>ws.send(pack(0x10,[...mstr('MQTT'),4,2,0,40,...mstr('sv'+rnd(8))]));
    ws.onmessage=e=>{
      const a=new Uint8Array(e.data),j=new Uint8Array(buf.length+a.length);j.set(buf);j.set(a,buf.length);buf=j;
      for(;;){
        let n=0,m=1,i=1,b;do{if(i>=buf.length)return;b=buf[i++];n+=(b&127)*m;m*=128}while(b&128);
        if(buf.length<i+n)return;const type=buf[0]>>4,p=buf.subarray(i,i+n);buf=buf.slice(i+n);
        if(type===2){if(p[1])return ws.close();ws.send(pack(0x82,[0,1,...mstr(this.sub),0]))}
        else if(type===9){clearTimeout(slow);if(p[2]===128)return ws.close();this.up=true;this.wait=1000;this.seen=Date.now();clearInterval(this.ping);this.ping=setInterval(()=>{if(Date.now()-this.seen>45000)return ws.close();if(ws.readyState===1)ws.send(pack(0xc0,[]))},15000);this.onstate()}
        else if(type===3){this.seen=Date.now();const t=p[0]<<8|p[1];this.onmsg(p.slice(2+t))}
        else this.seen=Date.now();
      }};
    ws.onclose=()=>{clearTimeout(slow);this.lost(ws)};
  }
  lost(ws){if(ws!==null&&ws!==this.ws)return;clearInterval(this.ping);const was=this.up;this.up=false;if(was)this.onstate();if(!this.dead){this.re=setTimeout(()=>this.open(),this.wait);this.wait=Math.min(15000,this.wait*2)}}
  send(topic,b){if(this.up&&this.ws.readyState===1){this.ws.send(pack(0x30,new Uint8Array([...mstr(topic),...b])));return true}return false}
  close(){this.dead=true;clearTimeout(this.re);clearInterval(this.ping);this.up=false;this.ws?.close()}
}
class Room{ // side: 'h' табло, 'p' телефон
  constructor(code,side,onmsg,onstate){
    this.seen=new Map();this.relays=[];this.onmsg=onmsg;this.onstate=onstate||(()=>{});
    this.ready=(async()=>{
      const base=await crypto.subtle.importKey('raw',te.encode('svoyak'+code),'PBKDF2',false,['deriveBits']);
      const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:te.encode('svoyak-room-1'),iterations:100000},base,384));
      this.key=await crypto.subtle.importKey('raw',bits.slice(0,32),'AES-GCM',false,['encrypt','decrypt']);
      const t='svoyak1/'+[...bits.slice(32)].map(x=>x.toString(16).padStart(2,'0')).join('');
      this.out=t+(side==='h'?'/p':'/h');if(this.closed)return;
      this.relays=BROKERS.map(u=>new Relay(u,t+'/'+side,b=>this.take(b),()=>this.onstate(this.count())));
    })();
  }
  count(){return this.relays.filter(r=>r.up).length}
  async take(b){
    let d;try{d=JSON.parse(td.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},this.key,b.slice(12))))}catch{return}
    if(this.closed||this.seen.has(d.i))return;this.seen.set(d.i,1);if(this.seen.size>3000)this.seen.delete(this.seen.keys().next().value);
    this.onmsg(d);
  }
  async send(d){
    await this.ready;const iv=crypto.getRandomValues(new Uint8Array(12)),c=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},this.key,te.encode(JSON.stringify({...d,i:rnd(6)}))));
    const b=new Uint8Array(12+c.length);b.set(iv);b.set(c,12);return this.relays.map(r=>r.send(this.out,b)).some(Boolean);
  }
  close(){this.closed=true;this.relays.forEach(r=>r.close())}
}
