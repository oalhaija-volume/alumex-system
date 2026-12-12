import type {Project,Member,Pane} from './skylight';
import {normalizeSideFix} from './side-fix';
export type GlassBase={heightCm:number;bottom:number;minimumTop:number;maximumTop:number;generated:boolean;glassArea:number;paneCount:number};
// Missing height is retained for old CAD/history calculations; every new UI design opts in.
export const glassBaseHeight=(p:Project)=>p.glassBaseHeight??Math.max(30,p.low);
export const withGlassBase=(p:Project):Project=>({...normalizeSideFix(p),glassBaseHeight:glassBaseHeight(p)});
export function validateGlassBase(p:Project){if(p.glassBaseHeight!==undefined&&(!Number.isFinite(p.glassBaseHeight)||p.glassBaseHeight<10||p.glassBaseHeight>2000))throw Error('ارتفاع القاعدة الزجاجية بين 10 و2000 سم. هذا ارتفاع القاعدة، ولا يفرض حداً أدنى لقص الزجاج.');}
export function glassBaseReport(p:Project,bottom:number,eaves:number[],members:Member[],panes:Pane[],generated:boolean):GlassBase|undefined{
 if(p.glassBaseHeight===undefined)return;
 const glass=panes.filter(p=>p.group!=='roof');if(!generated&&!glass.length)return;
 const roofTops=members.filter(m=>m.group==='roof').flatMap(m=>[m.a[2],m.b[2]]),tops=generated?eaves:roofTops;
 const minimumTop=Math.min(...tops),maximumTop=generated?Math.max(...tops):Math.max(...glass.flatMap(p=>p.polygon.map(v=>v[2])));
 return{heightCm:generated?p.glassBaseHeight:(minimumTop-bottom)*100,bottom,minimumTop,maximumTop,generated,glassArea:glass.reduce((s,p)=>s+p.area,0),paneCount:glass.length};
}
