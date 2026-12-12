import type {Design,Member} from './skylight';
import {localPlane} from './geometry';
import {cornerLabel,polygonAngles} from './opening';
export const memberInclination=(m:Member)=>m.curved||m.path&&m.path.length>2?null:Math.atan2(Math.abs(m.b[2]-m.a[2]),Math.hypot(m.b[0]-m.a[0],m.b[1]-m.a[1]))*180/Math.PI;
export function openingCorners(d:Design){return d.project.opening==='circle'&&!d.project.cad?[]:polygonAngles(d.openingPolygon).map((angle,i)=>({label:cornerLabel(i),point:d.openingPolygon[i],angle,edge:Math.hypot(d.openingPolygon[i][0]-d.openingPolygon[(i+1)%d.openingPolygon.length][0],d.openingPolygon[i][1]-d.openingPolygon[(i+1)%d.openingPolygon.length][1])}));}
export function roofInclinations(d:Design){
 const faces=new Map<string,{angle:number;count:number;example:string;min?:number;max?:number;curved?:boolean}>();
 for(const p of d.panes.filter(p=>p.group==='roof')){const c=p.curve,range=c?{min:c.theta0<=0&&c.theta1>=0?0:Math.min(Math.abs(c.theta0),Math.abs(c.theta1))*180/Math.PI,max:Math.max(Math.abs(c.theta0),Math.abs(c.theta1))*180/Math.PI}:undefined,n=c?undefined:localPlane(p.polygon).normal,angle=c?Math.abs((c.theta0+c.theta1)/2)*180/Math.PI:Math.acos(Math.min(1,Math.abs(n![2])))*180/Math.PI,key=c?`${range!.min.toFixed(5)}:${range!.max.toFixed(5)}`:angle.toFixed(5),entry=faces.get(key);if(entry)entry.count++;else faces.set(key,{angle,count:1,example:p.id,...range,curved:Boolean(c)});}
 return [...faces.values()].sort((a,b)=>a.angle-b.angle);
}
