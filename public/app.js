const $=id=>document.getElementById(id);
let token=sessionStorage.getItem('twiggyToken')||'',profile=null,busy=false,speak=false,tracked=new Map();
const text=(tag,content,cls)=>{const e=document.createElement(tag);e.textContent=content;if(cls)e.className=cls;return e};
const button=(label,fn,cls='secondary')=>{const e=text('button',label,cls);e.type='button';e.addEventListener('click',fn);return e};
function scroll(){const m=$('messages');m.scrollTop=m.scrollHeight}
function bubble(type,content){$('messages').append(text('div',content,'bubble '+type));scroll()}
function authHeaders(){return {Authorization:'Bearer '+token,'Content-Type':'application/json'}}
async function req(path,opt={}){const r=await fetch(path,{...opt,headers:{...authHeaders(),...(opt.headers||{})}});const data=await r.json();if(!r.ok)throw Error(data.message||data.error||'Request failed');return data}
const rupees=n=>'₹'+Number(n).toLocaleString('en-IN');
function newProfile(){const p={city:$('city').value,diet:$('diet').value,allergens:[...$('allergies').selectedOptions].map(x=>x.value)};if($('budget').value)p.budget=Number($('budget').value);if($('address').value.trim())p.address=$('address').value.trim();return p}
async function showWorkspace(){
 profile=await req('/api/profile');$('auth').hidden=true;$('workspace').hidden=false;$('signout').hidden=false;
 const box=$('profile');box.replaceChildren(text('strong',profile.city),text('div','Diet: '+profile.diet),text('div','Allergies: '+(profile.allergens.join(', ')||'None')),text('div','Budget: '+(profile.budget?rupees(profile.budget):'Not set')));
 $('config-text').value=JSON.stringify({mcpServers:{twiggy:{url:location.origin+'/mcp',headers:{Authorization:'Bearer '+token}}}},null,2);
 await refreshCart();const orders=await req('/api/orders');if(orders.length)renderOrder(orders.at(-1),false);
}
async function authenticate(path,body){$('auth-error').textContent='';try{const d=await req(path,{method:'POST',body:JSON.stringify(body)});token=d.token;sessionStorage.setItem('twiggyToken',token);await showWorkspace()}catch(e){$('auth-error').textContent=e.message}}
$('profile-form').addEventListener('submit',e=>{e.preventDefault();authenticate('/api/eval/token',newProfile())});
$('account-form').addEventListener('submit',e=>{e.preventDefault();const mode=e.submitter.value;const body={email:$('email').value,password:$('password').value};if(mode==='signup')body.profile=newProfile();authenticate('/api/auth/'+mode,body)});
$('signout').addEventListener('click',()=>{sessionStorage.removeItem('twiggyToken');location.reload()});
$('copy-config').onclick=()=>{$('mcp-config').hidden=!$('mcp-config').hidden};
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('config-text').value);$('copy').textContent='Copied'}catch{$('config-text').select()}};
async function refreshCart(){try{const c=await req('/api/cart');const items=$('cart-items');items.replaceChildren();if(!c.lines.length)items.append(text('p','Nothing in your cart yet.','muted'));for(const l of c.lines){const row=text('div','','item');const left=text('div',l.name);left.append(text('span',' × '+l.quantity));row.append(left,text('strong',rupees(l.quantity*l.price)));items.append(row)}$('count').textContent=c.lines.reduce((n,l)=>n+l.quantity,0);$('total').textContent=rupees(c.total);$('eta').textContent=c.lines.length?'Approx. '+c.eta+' min delivery':'Delivery time appears here.';$('preview-btn').disabled=!c.lines.length}catch(e){$('cart-items').textContent=e.message}}
function trace(d){$('messages').append(text('div','⚙ '+d.name+' · '+d.status,'trace '+(d.status==='blocked'?'blocked':'')));scroll()}
function choices(list){const box=text('div','','choices');list.forEach((c,i)=>{const b=button('',()=>send(['first','second','third'][i]),'choice');b.append(text('span',c.dish+' · '+c.restaurant),text('strong',rupees(c.price)+' · '+c.eta+'m'));box.append(b)});$('messages').append(box);scroll()}
function preview(data){
 const card=text('div','','preview');card.append(text('h3','Review your order'),text('div',data.lines.map(l=>l.quantity+' × '+l.name).join('\n')),text('p',rupees(data.total)+' · '+data.eta+' min'),text('small','Delivery: '+data.address));const actions=text('div','','action');actions.append(button('Yes, confirm',()=>send('yes'),'primary'),button('Not now',()=>send('no')));card.append(actions);$('messages').append(card);scroll();
}
function orderCard(o,box){
 box.replaceChildren(text('h3','Order #'+o.id.slice(0,8)),text('p',o.status.replaceAll('_',' ').toLowerCase(),'status'),text('p',rupees(o.total)+' · simulated delivery'));
 const stages=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'],bar=text('div','','progress');stages.forEach((_,n)=>{bar.append(text('i','',n<=stages.indexOf(o.status)?'on':''))});box.append(bar);if(['PLACED','ACCEPTED'].includes(o.status))box.append(button('Cancel order',()=>send('cancel order')));
}
async function stream(path,options,onEvent){
 const response=await fetch(path,options);if(!response.ok)throw Error('Request failed: '+response.status);
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
 try{while(true){const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let split;while((split=buffer.indexOf('\n\n'))!==-1){const part=buffer.slice(0,split);buffer=buffer.slice(split+2);if(part.startsWith('data: '))onEvent(JSON.parse(part.slice(6)))}}} finally{reader.releaseLock()}
}
function renderOrder(o,inChat=true){
 let v=tracked.get(o.id);if(v){orderCard(o,v.card);orderCard(o,v.side);return}
 const card=text('div','','order-card'),side=text('div','','order-card');if(inChat)$('messages').append(card);$('orders').append(side);orderCard(o,card);orderCard(o,side);
 const controller=new AbortController();tracked.set(o.id,{card,side,controller});
 if(['DELIVERED','CANCELLED'].includes(o.status))return;
 stream('/api/orders/'+encodeURIComponent(o.id)+'/events',{headers:authHeaders(),signal:controller.signal},data=>{orderCard(data,card);orderCard(data,side);if(['DELIVERED','CANCELLED'].includes(data.status))controller.abort()}).catch(()=>{});scroll();
}
function audio(msg){if(speak&&'speechSynthesis'in window){speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(msg);u.lang='en-IN';speechSynthesis.speak(u)}}
async function send(value){
 if(busy||!value.trim())return;busy=true;$('text').value='';$('composer').querySelector('[type=submit]').disabled=true;bubble('user',value);
 try{await stream('/api/chat',{method:'POST',headers:authHeaders(),body:JSON.stringify({text:value})},e=>{if(e.type==='trace')trace(e.data);if(e.type==='message'){bubble('genie',e.data);audio(e.data)}if(e.type==='preview')preview(e.data);if(e.type==='choices')choices(e.data);if(e.type==='order')renderOrder(e.data)})}catch(e){bubble('genie','I couldn’t complete that request. '+e.message)}finally{busy=false;$('composer').querySelector('[type=submit]').disabled=false;await refreshCart();$('text').focus()}
}
$('composer').onsubmit=e=>{e.preventDefault();send($('text').value)};
$('text').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send($('text').value)}});
$('preview-btn').onclick=()=>send('review cart');
$('share-group').onclick=async()=>{try{const d=await req('/api/group/create',{method:'POST'});$('share-link').value=location.origin+'/group.html?code='+encodeURIComponent(d.code);$('share-tools').hidden=false;$('share-link').select();}catch(e){bubble('genie',e.message)}};
$('revoke-group').onclick=async()=>{try{await req('/api/group',{method:'DELETE'});$('share-tools').hidden=true;$('share-link').value=''}catch(e){bubble('genie',e.message)}};
setInterval(()=>{if(token&&!busy&&!$('workspace').hidden)refreshCart()},3500);
document.querySelectorAll('.prompts button').forEach(b=>b.onclick=()=>send(b.textContent));
$('voice-toggle').onclick=()=>{speak=!speak;$('voice-toggle').textContent=speak?'🔊 Voice on':'🔈 Voice off';if(!speak&&'speechSynthesis'in window)speechSynthesis.cancel()};
$('mic').onclick=()=>{const R=window.SpeechRecognition||window.webkitSpeechRecognition;if(!R){bubble('genie','Speech input is not supported in this browser. You can type instead.');return}const r=new R();r.lang='en-IN';r.onresult=e=>{$('text').value=e.results[0][0].transcript;$('text').focus()};r.onerror=()=>bubble('genie','Couldn’t capture speech. You can type instead.');r.start()};
if(token)showWorkspace().catch(()=>{sessionStorage.removeItem('twiggyToken');token=''});
