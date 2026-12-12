import type {Design,V3} from './skylight';
import {centroid} from './geometry';
// Reference axes only: the illustration does not specify a steel section,
// depth, joints, loads or anchorage. Never count these axes as aluminium.
export function steelReferenceAxes(d:Design):[V3,V3][]{
 if(d.project.systemId!=='pyramid-steel-grid'||d.project.heightMode!=='pyramid'||d.project.cad)return [];
 const boundary=d.openingPolygon,c=centroid(boundary),apex:V3=[c[0],c[1],d.project.high/100],points=new Map<string,V3>();
 // Red rays in the drawing terminate at corners and the 2nd, 3rd and 4th
 // of six divisions, rather than at every grid division.
 for(let i=0;i<boundary.length;i++){const a=boundary[i],b=boundary[(i+1)%boundary.length];for(const t of [0,2/6,3/6,4/6]){
  const p:V3=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,d.project.low/100];points.set(`${p[0].toFixed(6)},${p[1].toFixed(6)}`,p);
 }}
 const axes:[V3,V3][]=[];for(const p of points.values()){axes.push([apex,p]);if(!d.curb.followsRoof&&p[2]>d.curb.top+1e-7)axes.push([p,[p[0],p[1],d.curb.top]]);}return axes;
}
