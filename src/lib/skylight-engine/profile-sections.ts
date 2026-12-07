import type {V2} from './skylight';
import type {FinishLayer} from './finishes';
import {signedArea} from './geometry';

export type ProfileSection={outer:V2[];holes:V2[][];triangles:V2[][]};
const sections=new Map<string,ProfileSection>();
// Split at each vertex X coordinate, then triangulate the filled strips. This
// retains the actual extrusion holes without requiring a WebGL/Three.js bundle.
function triangulateSection(loops:V2[][]):V2[][] {
 const xs=[...new Set(loops.flat().map(p=>p[0]))].sort((a,b)=>a-b),triangles:V2[][]=[];
 for(let i=1;i<xs.length;i++){
  const left=xs[i-1],right=xs[i];if(right-left<1e-14)continue;
  const middle=(left+right)/2,edges: {a:V2;b:V2;y:number}[]=[];
  for(const loop of loops)for(let j=0;j<loop.length;j++){
   const a=loop[j],b=loop[(j+1)%loop.length];
   if(middle<=Math.min(a[0],b[0])||middle>=Math.max(a[0],b[0]))continue;
   edges.push({a,b,y:a[1]+(middle-a[0])*(b[1]-a[1])/(b[0]-a[0])});
  }
  edges.sort((a,b)=>a.y-b.y);
  const at=(edge:typeof edges[number],x:number):V2=>[x,edge.a[1]+(x-edge.a[0])*(edge.b[1]-edge.a[1])/(edge.b[0]-edge.a[0])];
  for(let j=0;j+1<edges.length;j+=2){
   const a=at(edges[j],left),b=at(edges[j],right),c=at(edges[j+1],right),d=at(edges[j+1],left);
   for(const triangle of [[a,b,c],[a,c,d]])if(Math.abs(signedArea(triangle))>1e-16)triangles.push(triangle);
  }
 }
 return triangles;
}
function makeSection(outline:V2[],openings:V2[][],width:number,depth:number,key:string):ProfileSection{
 const known=sections.get(key);if(known)return known;
 const scale=(p:V2[]):V2[]=>p.map(([x,y])=>[x*width,y*depth]);
 const orient=(p:V2[],ccw:boolean)=>(signedArea(p)>0)===ccw?p:[...p].reverse();
 const outer=orient(scale(outline),true),holes=openings.map(p=>orient(scale(p),false));
 const triangles=triangulateSection([outer,...holes]).map(p=>orient(p,true));
 const section={outer,holes,triangles};if(sections.size<64)sections.set(key,section);return section;
}
// The photos identify the topology, not wall gauges or a manufacturer section depth.
// Keep the existing model envelope; these proportions are for visual explanation only.
export function mullionSection(width:number,depth:number):ProfileSection{
 const key=`m:${width}:${depth}`,known=sections.get(key);if(known)return known;
 const outline:V2[]=[[-.5,-1],[.5,-1],[.5,-.18],[.40,-.18],[.40,-.20],[.465,-.20],[.465,-.235],[.31,-.235],[.31,-.20],[.36,-.20],[.36,-.18],[.28,-.18],[.28,-.25],[.10,-.25],[.10,0],[.035,0],[.035,-.115],[-.035,-.115],[-.035,0],[-.10,0],[-.10,-.25],[-.28,-.25],[-.28,-.18],[-.36,-.18],[-.36,-.20],[-.31,-.20],[-.31,-.235],[-.465,-.235],[-.465,-.20],[-.40,-.20],[-.40,-.18],[-.5,-.18]];
 const openings:V2[][]=[[[.465,-.28],[-.465,-.28],[-.465,-.97],[.465,-.97]],[[.045,-.15],[-.045,-.15],[-.045,-.23],[.045,-.23]]];
 return makeSection(outline,openings,width,depth,key);
}

// Symmetric pressure extrusion: four upper clip heads, two lower gasket grooves,
// two locating legs and the shallow central V shown in the supplied section.
export function pressureSection(width:number,depth:number):ProfileSection{
 const key=`p:${width}:${depth}`,known=sections.get(key);if(known)return known;
 const left:V2[]=[[0,-.70],[-.014,-.65],[-.19,-.65],[-.19,-.16],[-.17,-.16],[-.17,0],[-.245,0],[-.245,-.16],[-.22,-.16],[-.22,-.50],[-.43,-.50],[-.43,-.16],[-.405,-.16],[-.405,0],[-.475,0],[-.50,-.25],[-.50,-.33],[-.467,-.33],[-.467,-.52],[-.50,-.52],[-.50,-.84],[-.405,-.84],[-.405,-.78],[-.445,-.78],[-.445,-.68],[-.265,-.68],[-.265,-.78],[-.305,-.78],[-.305,-.84],[-.22,-.84],[-.22,-1],[-.19,-1],[-.19,-.84]];
 const outline=[...left,...left.slice(1).reverse().map(([x,y]):V2=>[-x,y])];
 return makeSection(outline,[],width,depth,key);
}

// Open C cover with a thin outer spine, two return legs and internal clip ribs.
// Kept open toward the pressure extrusion in its assembled orientation.
export function capSection(width:number,depth:number):ProfileSection{
 const key=`c:${width}:${depth}`,known=sections.get(key);if(known)return known;
 const outline:V2[]=[[-.48,0],[.48,0],[.495,-.035],[.5,-.10],[.5,-1],[.465,-1],[.465,-.73],[.445,-.70],[.438,-.65],[.445,-.60],[.465,-.58],[.465,-.16],[.45,-.10],[-.45,-.10],[-.465,-.16],[-.465,-.58],[-.445,-.60],[-.438,-.65],[-.445,-.70],[-.465,-.73],[-.465,-1],[-.5,-1],[-.5,-.10],[-.495,-.035]];
 return makeSection(outline,[],width,depth,key);
}

export const layerSection=(layer:FinishLayer)=>layer.section==='mullion'?mullionSection(layer.width,layer.depth):layer.section==='pressure'?pressureSection(layer.width,layer.depth):layer.section==='cap'?capSection(layer.width,layer.depth):null;
