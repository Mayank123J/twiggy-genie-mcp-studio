const $=id=>document.getElementById(id),code=new URL(location.href).searchParams.get('code')||'';
const text=(tag,t,cls)=>{const e=document.createElement(tag);e.textContent=t;if(cls)e.className=cls;return e};
async function api(path,opt){const r=await fetch(path,opt);const d=await r.json();if(!r.ok)throw Error(d.message||d.error||'Link unavailable');return d}
try{
 const d=await api('/api/group/'+encodeURIComponent(code));
 $('group-note').textContent=d.city+' · '+d.note;
 for(const x of d.options){const card=text('article','','group-dish');card.append(text('h3',x.dish),text('p',x.restaurant+' · '+x.eta+' min','muted'),text('strong','₹'+x.price));const b=text('button','Add one','primary');b.onclick=async()=>{try{await api('/api/group/'+encodeURIComponent(code)+'/add',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dish_id:x.dishId,quantity:1})});$('group-status').textContent=x.dish+' was added. The owner must confirm the order.'}catch(e){$('group-status').textContent=e.message}};card.append(b);$('group-menu').append(card)}
}catch(e){$('group-note').textContent=e.message}
