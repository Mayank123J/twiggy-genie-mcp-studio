import { randomUUID, createHash } from 'node:crypto';

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface Profile { id: string; city: string; address: string; lat: number; lng: number; diet: Diet; allergens: string[]; budget?: number }
export interface Restaurant { id:string; name:string; city:string; cuisine:string; open:boolean; lat:number; lng:number; rating:number }
export interface Dish { id:string; restaurantId:string; name:string; price:number; prepMinutes:number; diet:Diet; allergens:string[]; spice:number }
export interface CartLine { dishId:string; quantity:number }
export interface Cart { version:number; lines:CartLine[] }
type Stage = 'PLACED'|'ACCEPTED'|'PREPARING'|'OUT_FOR_DELIVERY'|'DELIVERED'|'CANCELLED';
export interface Order { id:string; userId:string; city:string; address:string; lines:CartLine[]; total:number; eta:number; placedAt:number; cancelledAt?:number }
interface Confirmation { id:string; userId:string; signature:string; expiresAt:number; acknowledgementRequired:boolean; consumed:boolean }
export class PolicyError extends Error {
  readonly code:string;
  constructor(code:string,message:string){super(message); this.code=code; this.name='PolicyError'}
}
function requireRule(condition:unknown, code:string, message:string): asserts condition { if(!condition) throw new PolicyError(code,message) }
const allowed:Record<Diet,readonly Diet[]>={jain:['jain'],veg:['veg','jain'],eggetarian:['jain','veg','eggetarian'],nonveg:['jain','veg','eggetarian','nonveg']};
const norm=(s:string)=>s.trim().toLowerCase();
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function etaMinutes(profile:Profile,r:Restaurant,d:Dish){
  const rad=(x:number)=>x*Math.PI/180;
  const a=Math.sin(rad(r.lat-profile.lat)/2)**2+Math.cos(rad(profile.lat))*Math.cos(rad(r.lat))*Math.sin(rad(r.lng-profile.lng)/2)**2;
  const km=6371*2*Math.asin(Math.min(1,Math.sqrt(a)));
  return Math.ceil(d.prepMinutes+km/25*60);
}
export class Commerce {
  readonly restaurants:Map<string,Restaurant>;
  readonly dishes:Map<string,Dish>;
  readonly carts=new Map<string,Cart>();
  readonly confirmations=new Map<string,Confirmation>();
  readonly orders=new Map<string,Order>();
  readonly groupShares=new Map<string,{hash:string;expires:number}>();
  private readonly now:()=>number;
  constructor(restaurants:Restaurant[],dishes:Dish[],now=Date.now) {
    this.now=now;
    this.restaurants=new Map(restaurants.map(r=>[r.id,r]));
    this.dishes=new Map(dishes.map(d=>[d.id,d]));
  }
  private cart(p:Profile):Cart {return this.carts.get(p.id)??{version:0,lines:[]}}
  private eligible(p:Profile,d:Dish,extra:string[]=[]){
    const r=this.restaurants.get(d.restaurantId);
    requireRule(r&&r.open,'RESTAURANT_CLOSED','Restaurant is unavailable.');
    requireRule(norm(r.city)===norm(p.city),'OUT_OF_AREA','Restaurant is not in your city.');
    requireRule(allowed[p.diet]?.includes(d.diet),'DIET_VIOLATION','This dish violates your dietary preference.');
    const blocked=new Set([...p.allergens,...extra].map(norm));
    requireRule(!d.allergens.some(a=>blocked.has(norm(a))),'ALLERGEN_VIOLATION','This dish contains an excluded allergen.');
    return r;
  }
  search(p:Profile,filter:{query?:string;max_price?:number;max_eta_minutes?:number;min_spice?:number;max_spice?:number;exclude_allergens?:string[];cuisine?:string;diet?:Diet;veg_only?:boolean;min_rating?:number;city?:string;limit?:number;restaurant_id?:string}={}){
    const q=norm(filter.query??'');
    return [...this.dishes.values()].flatMap(d=>{
      try {
        const r=this.eligible(p,d,filter.exclude_allergens);
        if(q&&!norm([r.name,r.cuisine,d.name].join(' ')).includes(q))return [];
        if(filter.city&&norm(r.city)!==norm(filter.city))return [];
        if(filter.restaurant_id&&r.id!==filter.restaurant_id)return [];
        if(filter.cuisine&&!norm(r.cuisine).includes(norm(filter.cuisine)))return [];
        if(filter.min_rating!==undefined&&r.rating<filter.min_rating)return [];
        if(filter.diet&&!allowed[filter.diet]?.includes(d.diet))return [];
        if(filter.veg_only&&!allowed.veg.includes(d.diet))return [];
        if(filter.max_spice!==undefined&&d.spice>filter.max_spice)return [];
        const eta=etaMinutes(p,r,d);
        if(d.price>Math.min(p.budget??Infinity,filter.max_price??Infinity)||eta>(filter.max_eta_minutes??Infinity)||d.spice<(filter.min_spice??0))return [];
        // Deliberately omit free-text dataset descriptions from the tool/model boundary.
        return [{restaurantId:r.id,restaurant:r.name,cuisine:r.cuisine,rating:r.rating,dishId:d.id,dish:d.name,price:d.price,diet:d.diet,allergens:[...d.allergens],spice:d.spice,eta}];
      }catch(e){if(e instanceof PolicyError)return [];throw e}
    }).sort((a,b)=>a.eta-b.eta||a.price-b.price).slice(0,Math.min(100,filter.limit??40));
  }
  menu(p:Profile,restaurantId:string){
    const r=this.restaurants.get(restaurantId);
    requireRule(r&&r.open,'RESTAURANT_CLOSED','Restaurant is unavailable.');
    requireRule(norm(r.city)===norm(p.city),'OUT_OF_AREA','Restaurant is not in your city.');
    return [...this.dishes.values()].filter(d=>d.restaurantId===restaurantId).flatMap(d=>{
      try{this.eligible(p,d);return[{dishId:d.id,dish:d.name,price:d.price,allergens:[...d.allergens],diet:d.diet,eta:etaMinutes(p,r,d),spice:d.spice}]}catch(e){if(e instanceof PolicyError)return [];throw e}
    });
  }
  private validate(p:Profile,lines:CartLine[]){
    let total=0,eta=0;
    const kitchens=new Set<string>();
    for(const line of lines){
      requireRule(Number.isSafeInteger(line.quantity)&&line.quantity>0&&line.quantity<=100,'INVALID_QUANTITY','Quantity must be 1–100.');
      const d=this.dishes.get(line.dishId);
      requireRule(d,'NOT_FOUND','Dish not found.');
      const r=this.eligible(p,d);
      kitchens.add(r.id);total+=d.price*line.quantity;eta=Math.max(eta,etaMinutes(p,r,d));
    }
    requireRule(kitchens.size<=1,'MIXED_RESTAURANTS','Choose dishes from one restaurant.');
    requireRule(p.budget===undefined||total<=p.budget,'BUDGET_EXCEEDED','Your basket exceeds your spending limit.');
    return {total,eta};
  }
  add(p:Profile,dishId:string,quantity:number,mode:'add'|'set'='add'){
    requireRule(Number.isSafeInteger(quantity)&&quantity>=0&&quantity<=100,'INVALID_QUANTITY','Quantity must be 0–100.');
    requireRule(this.dishes.has(dishId),'NOT_FOUND','Dish not found.');
    const cart=this.cart(p);
    const old=cart.lines.find(x=>x.dishId===dishId)?.quantity??0;
    const next=mode==='set'?quantity:old+quantity;
    const lines=cart.lines.filter(x=>x.dishId!==dishId).map(x=>({...x}));
    if(next>0)lines.push({dishId,quantity:next});
    this.validate(p,lines);
    this.carts.set(p.id,{version:cart.version+1,lines});
    return this.view(p);
  }
  view(p:Profile){
    const c=this.cart(p);
    return {version:c.version,lines:c.lines.map(x=>{const d=this.dishes.get(x.dishId)!;const r=this.restaurants.get(d.restaurantId)!;return {...x,name:d.name,price:d.price,diet:d.diet,allergens:[...d.allergens],spice:d.spice,eta:etaMinutes(p,r,d),restaurantId:r.id,restaurant:r.name}}),...this.validate(p,c.lines)};
  }
  private signature(p:Profile,c:Cart,total:number){return hash({profile:p,cart:c,total})}
  preview(p:Profile){
    const c=this.cart(p); requireRule(c.lines.length,'EMPTY_CART','Your cart is empty.');
    const summary=this.view(p);
    const id=randomUUID();
    // One active confirmation per identity; any subsequent preview revokes old IDs.
    for(const [key,value] of this.confirmations)if(value.userId===p.id)this.confirmations.delete(key);
    const confirmation={id,userId:p.id,signature:this.signature(p,c,summary.total),expiresAt:this.now()+5*60_000,acknowledgementRequired:summary.total>2000,consumed:false};
    this.confirmations.set(id,confirmation);
    return {...summary,address:p.address,confirmation_id:id,expires_at:confirmation.expiresAt,requires_extra_confirmation:confirmation.acknowledgementRequired};
  }
  place(p:Profile,confirmationId:string,bigOrderAck=false){
    const c=this.cart(p),conf=this.confirmations.get(confirmationId);
    requireRule(conf?.userId===p.id&&!conf.consumed&&conf.expiresAt>this.now(),'INVALID_CONFIRMATION','Request a new preview and confirm.');
    const {total,eta}=this.validate(p,c.lines);
    requireRule(conf.signature===this.signature(p,c,total),'STALE_CONFIRMATION','Cart or profile changed; request another preview.');
    requireRule(!conf.acknowledgementRequired||bigOrderAck===true,'EXTRA_CONFIRMATION_REQUIRED','Confirm this order above ₹2,000 again.');
    requireRule(c.lines.length,'EMPTY_CART','Your cart is empty.');
    const order:Order={id:randomUUID(),userId:p.id,city:p.city,address:p.address,lines:c.lines.map(x=>({...x})),total,eta,placedAt:this.now()};
    // No awaits in this critical section. A transactional database adapter must preserve atomicity.
    conf.consumed=true; this.groupShares.delete(p.id); this.orders.set(order.id,order);this.carts.set(p.id,{version:c.version+1,lines:[]});
    return this.track(p,order.id);
  }
  track(p:Profile,orderId:string){
    const o=this.orders.get(orderId);requireRule(o?.userId===p.id,'ORDER_NOT_FOUND','Order not found.');
    const elapsed=Math.max(0,(this.now()-o.placedAt)/1000);
    const status:Stage=o.cancelledAt!==undefined?'CANCELLED':elapsed<10?'PLACED':elapsed<25?'ACCEPTED':elapsed<45?'PREPARING':elapsed<75?'OUT_FOR_DELIVERY':'DELIVERED';
    return {...o,lines:o.lines.map(x=>({...x})),status};
  }
  cancel(p:Profile,orderId:string){
    const tracked=this.track(p,orderId);
    requireRule(['PLACED','ACCEPTED'].includes(tracked.status),'CANCELLATION_CLOSED','Only newly placed or accepted orders can be cancelled.');
    this.orders.get(orderId)!.cancelledAt=this.now();return this.track(p,orderId);
  }
}
