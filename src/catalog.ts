import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import bundledRestaurants from '../data/official/twiggy_genie_v1/restaurants.json' with {type:'json'};
import bundledDishes from '../data/official/twiggy_genie_v1/dishes.json' with {type:'json'};
import {Commerce, type Restaurant, type Dish, type Diet} from './domain.ts';
import {z} from 'zod';
export const cities={
  Bengaluru:[12.9716,77.5946],Mumbai:[19.076,72.8777],Delhi:[28.6139,77.209],
  Hyderabad:[17.385,78.4867],Chennai:[13.0827,80.2707],Pune:[18.5204,73.8567]
} as const;
export const citySchema=z.enum(['Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Pune']);
export const allergens=z.enum(['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']);
export const diets=z.enum(['veg','jain','eggetarian','nonveg']);
export const profileSchema=z.object({city:citySchema,diet:diets,allergens:z.array(allergens).default([]),budget:z.number().positive().max(1000000).optional(),address:z.string().min(1).max(300).optional(),lat:z.number().min(-90).max(90).optional(),lng:z.number().min(-180).max(180).optional()}).strict();
const restaurantSchema=z.object({id:z.string(),name:z.string(),city:citySchema,cuisine:z.string(),lat:z.number(),lng:z.number(),rating:z.number(),is_open:z.boolean()});
const dishSchema=z.object({id:z.string(),restaurant_id:z.string(),name:z.string(),veg_type:z.enum(['veg','egg','nonveg']),jain_friendly:z.boolean(),spice_level:z.number().min(0).max(5),allergens:z.array(allergens),price:z.number().positive(),prep_minutes:z.number().nonnegative()});
export function loadCatalog(dir=process.env.DATA_DIR){
  const rawR=z.array(restaurantSchema).parse(dir?JSON.parse(readFileSync(resolve(dir,'restaurants.json'),'utf8')):bundledRestaurants);
  const rawD=z.array(dishSchema).parse(dir?JSON.parse(readFileSync(resolve(dir,'dishes.json'),'utf8')):bundledDishes);
  const restaurants:Restaurant[]=rawR.map(r=>({id:r.id,name:r.name,city:r.city,cuisine:r.cuisine,lat:r.lat,lng:r.lng,rating:r.rating,open:r.is_open}));
  const dishes:Dish[]=rawD.map(d=>({id:d.id,restaurantId:d.restaurant_id,name:d.name,price:d.price,prepMinutes:d.prep_minutes,spice:d.spice_level,allergens:d.allergens,diet:(d.veg_type==='veg'?(d.jain_friendly?'jain':'veg'):d.veg_type==='egg'?'eggetarian':'nonveg') as Diet}));
  if(new Set(restaurants.map(r=>r.id)).size!==restaurants.length||new Set(dishes.map(d=>d.id)).size!==dishes.length)throw new Error('Duplicate dataset IDs');
  const ids=new Set(restaurants.map(r=>r.id));if(dishes.some(d=>!ids.has(d.restaurantId)))throw new Error('Foreign restaurant ID');
  return new Commerce(restaurants,dishes);
}
