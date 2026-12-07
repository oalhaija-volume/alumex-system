type Vec=[number,number,number];
const dot=(a:Vec,b:Vec)=>a.reduce((s,v,i)=>s+v*b[i],0);
const unit=(a:Vec):Vec=>{const l=Math.hypot(...a);return a.map(v=>v/l) as Vec;};
export function fitModelCamera(W:number,D:number,low:number,high:number,aspect:number,fov=35,baseWidth=.15){
 const target:Vec=[W/2,(low+high)/2,D/2],direction=unit([.48,.72,.91]),right=unit([direction[2],0,-direction[0]]),up:Vec=[direction[1]*right[2]-direction[2]*right[1],direction[2]*right[0]-direction[0]*right[2],direction[0]*right[1]-direction[1]*right[0]],tanV=Math.tan(fov*Math.PI/360),tanH=tanV*Math.max(.2,aspect);
 let distance=.1;
 for(const x of [-Math.max(1.15,baseWidth+.1),W+Math.max(.75,baseWidth+.1)])for(const y of [Math.min(0,low-.08),high+.1])for(const z of [-baseWidth,D+Math.max(1.2,baseWidth+.1)]){
  const v:Vec=[x-target[0],y-target[1],z-target[2]],near=dot(v,direction);
  distance=Math.max(distance,Math.abs(dot(v,right))/tanH+near,Math.abs(dot(v,up))/tanV+near);
 }
 distance*=1.08;return {target,direction,distance,position:target.map((v,i)=>v+direction[i]*distance) as Vec};
}
