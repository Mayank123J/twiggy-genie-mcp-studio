import express from 'express';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {loadCatalog,profileSchema,allergens,diets,citySchema} from './catalog.ts';
import {createStore} from './storage.ts';
import {makeMcp} from './mcp.ts';
import {PolicyError} from './domain.ts';
import {z} from 'zod';
import {runGenie} from './genie.ts';
import {resolve} from 'node:path';
const c=loadCatalog(),store=createStore(c);
const app=express();
app.disable('x-powered-by');
const rateBuckets=new Map<string,{count:number;until:number}>();
function rateLimit(max:number){return (req:any,res:any,next:any)=>{const now=Date.now();const key=req.path+':'+req.ip; if(rateBuckets.size>10000){for(const [k,v] of rateBuckets)if(v.until<now)rateBuckets.delete(k)}let b=rateBuckets.get(key);if(!b||b.until<=now){b={count:0,until:now+60000};rateBuckets.set(key,b)}if(++b.count>max)return res.status(429).json({error:'RATE_LIMIT'});next()}}
app.use(express.json({limit:'32kb'}));
app.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");next()});
const email=z.email().max(254),password=z.string().min(8).max(128);
const tokens=(req:any)=>String(req.headers.authorization??'').match(/^Bearer (\S+)$/i)?.[1]??'';
async function auth(req:any,res:any,next:any){const p=await store.auth(tokens(req));if(!p)return res.status(401).json({error:'UNAUTHORIZED'});req.profile=p;next()}
function safe(fn:(req:any,res:any)=>any){return async (req:any,res:any)=>{try{await fn(req,res)}catch(e){if(e instanceof z.ZodError)return res.status(400).json({error:'INVALID_INPUT',details:e.issues.map(i=>i.path.join('.'))});if(e instanceof PolicyError)return res.status(400).json({error:e.code,message:e.message});console.error(e);return res.status(500).json({error:'INTERNAL_ERROR'})}}}
app.get('/api/health',(_,res)=>res.json({status:'ok',restaurants:c.restaurants.size,dishes:c.dishes.size}));
app.post('/api/eval/token',rateLimit(150),safe(async(req,res)=>{const {token}=await store.create(profileSchema.parse(req.body));res.json({token})}));
app.post('/api/auth/signup',rateLimit(30),safe(async(req,res)=>{const x=z.object({email,password,profile:profileSchema}).strict().parse(req.body);res.status(201).json(await store.create(x.profile,x.email,x.password))}));
app.post('/api/auth/login',rateLimit(30),safe(async(req,res)=>{const x=z.object({email,password}).strict().parse(req.body);res.json(await store.login(x.email,x.password))}));
app.post('/api/group/create',auth,safe(async(req,res)=>res.json({code:await store.makeGroup(req.profile),expires_in:3600})));
app.delete('/api/group',auth,safe(async(req,res)=>{await store.revokeGroup(req.profile);res.json({ok:true})}));
app.get('/api/group/:code',rateLimit(100),safe(async(req,res)=>{
 const code=z.string().regex(/^[A-Za-z0-9_-]{32}$/).parse(req.params.code);
 const data=await store.groupAction(code,false,(c,p)=>{const cart=c.view(p);const remaining=(p.budget??Infinity)-cart.total;return {city:p.city,options:remaining>0?c.search(p,{limit:30,restaurant_id:cart.lines[0]?.restaurantId,max_price:remaining}):[],note:'Simulated group cart. Add items only; only the owner can place an order.'}});
 res.json(data);
}));
app.post('/api/group/:code/add',rateLimit(100),safe(async(req,res)=>{
 const code=z.string().regex(/^[A-Za-z0-9_-]{32}$/).parse(req.params.code),input=z.object({dish_id:z.string().min(1).max(20),quantity:z.number().int().min(1).max(5)}).strict().parse(req.body);
 const out=await store.groupAction(code,true,(c,p)=>{c.add(p,input.dish_id,input.quantity);return{ok:true}});
 res.json(out);
}));
app.get('/api/profile',auth,(req:any,res)=>res.json(req.profile));
const itemInput=z.object({dish_id:z.string().min(1).max(100),quantity:z.number().int().min(0).max(100),mode:z.enum(['add','set']).default('add')}).strict();
app.get('/api/restaurants',auth,safe(async(req,res)=>{
 const q=z.object({query:z.string().max(120).optional(),cuisine:z.string().optional(),diet:diets.optional(),city:citySchema.optional(),restaurant_id:z.string().optional(),veg_only:z.enum(['true','false']).transform(v=>v==='true').optional(),min_rating:z.coerce.number().min(0).max(5).optional(),max_price:z.coerce.number().positive().optional(),max_eta_minutes:z.coerce.number().positive().optional(),min_spice:z.coerce.number().min(0).max(5).optional(),max_spice:z.coerce.number().min(0).max(5).optional(),limit:z.coerce.number().int().min(1).max(100).optional(),exclude_allergens:z.string().transform(s=>s.split(',')).pipe(z.array(allergens)).optional()}).strict().parse(req.query);
 res.json({results:await store.withCommerce(req.profile,false,c=>c.search(req.profile,q))});
}));
app.get('/api/restaurants/:id/menu',auth,safe(async(req,res)=>res.json({dishes:await store.withCommerce(req.profile,false,c=>c.menu(req.profile,req.params.id))})));
app.post('/api/cart/items',auth,safe(async(req,res)=>{const a=itemInput.parse(req.body);res.json(await store.withCommerce(req.profile,true,c=>c.add(req.profile,a.dish_id,a.quantity,a.mode)))}));
app.post('/api/orders/preview',auth,safe(async(req,res)=>res.json(await store.withCommerce(req.profile,true,c=>c.preview(req.profile)))));
app.post('/api/orders',auth,safe(async(req,res)=>{const a=z.object({confirmation_id:z.string().min(1).max(100),big_order_ack:z.boolean().default(false)}).strict().parse(req.body);res.status(201).json(await store.withCommerce(req.profile,true,c=>c.place(req.profile,a.confirmation_id,a.big_order_ack)))}));
app.get('/api/orders/:id',auth,safe(async(req,res)=>res.json(await store.withCommerce(req.profile,false,c=>c.track(req.profile,req.params.id)))));
app.post('/api/orders/:id/cancel',auth,safe(async(req,res)=>res.json(await store.withCommerce(req.profile,true,c=>c.cancel(req.profile,req.params.id)))));
app.get('/api/cart',auth,safe(async(req,res)=>res.json(await store.withCommerce(req.profile,false,c=>c.view(req.profile)))));
app.get('/api/orders',auth,safe(async(req,res)=>res.json(await store.withCommerce(req.profile,false,c=>[...c.orders.values()].filter(o=>o.userId===req.profile.id).map(o=>c.track(req.profile,o.id))))));
app.get('/api/orders/:id/events',auth,safe(async(req,res)=>{
  const get=()=>store.withCommerce(req.profile,false,c=>c.track(req.profile,req.params.id));await get();
  const send=async()=>{try{const order=await get();if(!res.destroyed){res.write('data: '+JSON.stringify(order)+'\n\n');if(['DELIVERED','CANCELLED'].includes(order.status))res.end()}}catch{res.end()}};
  res.setHeader('Content-Type','text/event-stream');res.setHeader('Cache-Control','no-store');res.setHeader('X-Accel-Buffering','no');res.flushHeaders();send();const timer=setInterval(send,2000);res.on('close',()=>clearInterval(timer));
}));
app.post('/mcp',auth,async(req:any,res)=>{
  const server=makeMcp(req.profile,store);
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  try{await server.connect(transport);await transport.handleRequest(req,res,req.body)}
  catch(e){console.error(e);if(!res.headersSent)res.status(500).json({jsonrpc:'2.0',error:{code:-32603,message:'Internal error'},id:null})}
  finally{res.on('close',()=>{void server.close()});if(res.writableEnded)await server.close()}
});
app.get('/mcp',auth,(_,res)=>res.sendStatus(405));
app.delete('/mcp',auth,(_,res)=>res.sendStatus(405));
app.post('/api/chat',auth,async(req:any,res)=>{
  const parsed=z.object({text:z.string().trim().min(1).max(1200)}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'INVALID_INPUT'});
  res.setHeader('Content-Type','text/event-stream');res.setHeader('Cache-Control','no-store');res.setHeader('X-Accel-Buffering','no');res.flushHeaders();
  const emit=(e:any)=>{if(!res.destroyed)res.write('data: '+JSON.stringify(e)+'\n\n')};
  await runGenie({profile:req.profile,token:tokens(req),text:parsed.data.text,emit,store});res.end();
});
app.use(express.static(resolve('public')));
app.use((error:any,req:any,res:any,next:any)=>{console.error(error?.message??'Request failure');if(res.headersSent){res.end();return}res.status(500).json({error:'INTERNAL_ERROR'})});
export default app;
if(!process.env.VERCEL)app.listen(Number(process.env.PORT??3000),'0.0.0.0',()=>console.log('Twiggy listening'));
