import type {Design,V3} from './skylight';
import {profileCutMap,profilePreviewFaces} from './profile-cuts';
import {profileLayers} from './finishes';
import {profileDisplayColor} from './profile-colors';
import {paneTriangles} from './surface-layout';
export type SoftwareShape={key:string;points:V3[];fill:string;opacity:number;kind:string;id?:string};
// Short surface patches keep painter ordering local while each physical member stays continuous.
function renderPatches(face:V3[],m:Design['members'][number]):V3[][]{
 if(m.curved||m.path&&m.path.length>2)return[face];
 const axis=m.b.map((v,i)=>(v-m.a[i])/m.length) as V3,at=(v:V3)=>v.reduce((s,x,i)=>s+(x-m.a[i])*axis[i],0),lo=Math.min(...face.map(at)),hi=Math.max(...face.map(at)),n=Math.min(4,Math.ceil((hi-lo)/1.5));if(n<=1)return[face];
 const clip=(poly:V3[],bound:number,sign:number)=>{const out:V3[]=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=(at(a)-bound)*sign,db=(at(b)-bound)*sign;if(da>=-1e-9)out.push(a);if(da*db< -1e-16){const t=da/(da-db);out.push(a.map((v,j)=>v+t*(b[j]-v)) as V3);}}return out;};
 return Array.from({length:n},(_,i)=>clip(clip(face,lo+(hi-lo)*i/n,1),lo+(hi-lo)*(i+1)/n,-1)).filter(p=>p.length>=3);
}
export function buildSoftwareShapes(d:Design):SoftwareShape[]{
 const all:SoftwareShape[]=[];
   for(const p of d.panes)for(const [i,points]of (p.curve||p.verticalCurve?paneTriangles(p):[p.polygon]).entries())all.push({key:`${p.id}-${i}`,points,fill:'#a7d6de',opacity:.6,kind:'glass',id:p.id});
   const cuts=profileCutMap(d);
   for(const m of d.members)for(const layer of profileLayers(m,d.company.face/100,(d.company.face-d.company.bite)/100)){
    const color=profileDisplayColor(m,layer.kind);
    for(const [index,face]of profilePreviewFaces(m,layer,cuts.get(m.id)).entries())for(const [piece,points]of renderPatches(face,m).entries()){
     const fill=layer.kind==='cap'&&index%6!==0?'#24438a':color;
     all.push({key:`${m.id}-${layer.kind}-${index}-${piece}`,points,id:m.id,fill,opacity:1,kind:layer.kind});
    }
   }
   for(const [i,points]of d.curb.faces.entries()){const id=`B${String(Math.floor(i/4)+1).padStart(3,'0')}`;all.push({key:`base-${i}`,points,id,fill:d.curb.spec.material==='concrete'?'#a4a59f':d.curb.spec.material==='steel'?'#333c43':'#596b73',opacity:1,kind:'base'});}
   return all;
}
