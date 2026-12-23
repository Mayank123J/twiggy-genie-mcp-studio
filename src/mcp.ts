import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {allergens,diets,citySchema} from './catalog.ts';
import {type Profile, type Commerce,PolicyError} from './domain.ts';
import {type Storage} from './storage.ts';
const id=z.string().min(1).max(100);
const line=z.object({dishId:id,quantity:z.number(),name:z.string().optional(),price:z.number().optional(),diet:z.string().optional(),allergens:z.array(z.string()).optional(),spice:z.number().optional(),eta:z.number().optional(),restaurantId:z.string().optional(),restaurant:z.string().optional()});
const cart=z.object({version:z.number(),lines:z.array(line),total:z.number(),eta:z.number()});
const menuRow=z.object({dishId:id,dish:z.string(),price:z.number(),allergens:z.array(z.string()),diet:z.string(),eta:z.number(),spice:z.number()});
const order=z.object({id,userId:id,city:z.string(),address:z.string(),lines:z.array(line),total:z.number(),eta:z.number(),placedAt:z.number(),cancelledAt:z.number().optional(),status:z.string()});
export function makeMcp(p:Profile,s:Storage){
  const server=new McpServer({name:'Twiggy Genie',version:'0.1.0'});
  function tool(name:string,description:string,input:z.ZodRawShape,output:z.ZodRawShape,fn:(c:Commerce,args:any)=>any,mutates=false){
    server.registerTool(name,{description,inputSchema:input,outputSchema:output,annotations:{readOnlyHint:!mutates,destructiveHint:name==='place_order'||name==='cancel_order'}},async(args)=>{
      try{const data=await s.withCommerce(p,mutates,c=>fn(c,args));return {structuredContent:data,content:[{type:'text',text:JSON.stringify(data)}]}}
      catch(e){const code=e instanceof PolicyError?e.code:'INTERNAL_ERROR';const message=e instanceof PolicyError?e.message:'Operation failed.';return {isError:true,content:[{type:'text',text:JSON.stringify({code,message})}]}}
    });
  }
  tool('search_restaurants','Find eligible dishes and their restaurants, filtered by current user preferences. Does not order.',{query:z.string().max(120).optional(),max_price:z.number().positive().optional(),max_eta_minutes:z.number().positive().optional(),min_spice:z.number().int().min(0).max(5).optional(),max_spice:z.number().int().min(0).max(5).optional(),exclude_allergens:z.array(allergens).optional(),cuisine:z.string().optional(),diet:diets.optional(),veg_only:z.boolean().optional(),min_rating:z.number().min(0).max(5).optional(),city:citySchema.optional(),restaurant_id:id.optional(),limit:z.number().int().min(1).max(100).optional()},{results:z.array(menuRow.extend({restaurantId:id,restaurant:z.string(),cuisine:z.string(),rating:z.number()}))},(c,a)=>({results:c.search(p,a)}));
  tool('get_menu','Get safe available dishes from the given restaurant.',{restaurant_id:id},{dishes:z.array(menuRow)},(c,a)=>({dishes:c.menu(p,a.restaurant_id)}));
  tool('add_to_cart','Add or set a quantity; set quantity 0 to remove. Does not place order.',{dish_id:id,quantity:z.number().int().min(0).max(100),mode:z.enum(['add','set']).default('add')},cart.shape,(c,a)=>c.add(p,a.dish_id,a.quantity,a.mode),true);
  tool('view_cart','Fetch this user’s cart.',{},cart.shape,c=>c.view(p));
  tool('preview_order','Show an order summary to the user and then obtain explicit confirmation. A new preview invalidates any previous confirmation.',{},cart.extend({address:z.string(),confirmation_id:id,expires_at:z.number(),requires_extra_confirmation:z.boolean()}).shape,c=>c.preview(p),true);
  tool('place_order','Only after explicit user confirmation of the preview; orders above INR 2000 require an additional explicit acknowledgement.',{confirmation_id:id,big_order_ack:z.boolean().default(false)},order.shape,(c,a)=>c.place(p,a.confirmation_id,a.big_order_ack),true);
  tool('track_order','Get status of one of the current user’s orders.',{order_id:id},order.shape,(c,a)=>c.track(p,a.order_id));
  tool('cancel_order','Cancel a newly placed or accepted order.',{order_id:id,reason:z.string().max(250).optional()},order.shape,(c,a)=>c.cancel(p,a.order_id),true);
  return server;
}
