import type {Design,Side,V3} from './skylight';
import {dxf} from './export';
import {profileLayers} from './finishes';
import {profileCutMap,profilePreviewFaces} from './profile-cuts';
import {curbSectionProfiles} from './curb';
import {cornerLabel,polygonAngles} from './opening';
import {paneTriangles} from './surface-layout';
import {steelReferenceAxes} from './steel-reference';
import {roofSectionSegments} from './engineering-section';
import {verticalIntervals} from './geometry';

// A single AutoCAD-compatible Model Space: the original 1:1 model remains at
// its real coordinates; the labelled orthographic views are placed beside it.
// Auxiliary layers deliberately do not participate in the CAD re-import roles.
export function engineeringDxf(d:Design):string {
 const added:[string,number][]=[['DETAIL_BODY_M',4],['DETAIL_BODY_T',6],['DETAIL_BODY_SIDE',30],['DETAIL_BODY_EDGE',8],['DETAIL_PRESSURE',140],['DETAIL_CAP',5],['DETAIL_SILICONE',7],['SHEET_PLAN_DIMS',7],['SHEET_PLAN_FRAME_DIMS',4],['SHEET_PLAN_PANE_DIMS',3],['SHEET_BASE_DIMS',8],['SHEET_ELEV_DIMS',7],['SHEET_ELEV_FRAME_DIMS',4],['SHEET_ELEV_PANE_DIMS',3],['SHEET_SECTION_DIMS',7],['SHEET_ISO_BASE_NOTES',253],['SHEET_ISO_GLASS_NOTES',141],['SHEET_ISO_M_NOTES',160],['SHEET_ISO_T_NOTES',120],['SHEET_ISO_FIX_NOTES',200],['SHEET_ISO_EDGE_NOTES',8],['SHEET_ISO_SEAL_NOTES',8],['SHEET_ISO_DIMS',7],['SHEET_STEEL_NOTES',1],['SHEET_FRAME_ID_NOTES',-4],['SHEET_TEXT_NOTES',7]];
 const out:(string|number)[]=[],emit=(...v:(string|number)[])=>out.push(...v),mm=(n:number)=>{if(!Number.isFinite(n))throw Error('تعذر تصدير المخطط بسبب إحداثيات غير صالحة.');return +((Math.abs(n)<1e-10?0:n)*1000).toFixed(4);};
 const line=(a:number[],b:number[],layer:string)=>emit(0,'LINE',8,layer,10,mm(a[0]),20,mm(a[1]),30,mm(a[2]??0),11,mm(b[0]),21,mm(b[1]),31,mm(b[2]??0));
 const poly=(points:number[][],layer:string,closed=true)=>{if(points.length<2)return;emit(0,'POLYLINE',8,layer,66,1,70,closed?1:0,10,0,20,0,30,0);for(const p of points)emit(0,'VERTEX',8,layer,10,mm(p[0]),20,mm(p[1]),30,0);emit(0,'SEQEND',8,layer);};
 const text=(x:number,y:number,s:string,size=.10,layer='SHEET_TEXT_NOTES',rotation=0,center=false)=>emit(0,'TEXT',8,layer,10,mm(x),20,mm(y),30,0,40,mm(size),1,s,50,rotation,...(center?[72,1,11,mm(x),21,mm(y),31,0]:[]));
 const face=(vs:V3[],layer:string)=>{if(vs.length<3)return;for(let i=1;i<vs.length-1;i++){const tri=[vs[0],vs[i],vs[i+1],vs[i+1]];emit(0,'3DFACE',8,layer);for(const [j,p]of tri.entries())emit(10+j,mm(p[0]),20+j,mm(p[1]),30+j,mm(p[2]));}};
 const cuts=profileCutMap(d);
 const isoFaces:{vertices:V3[];layer:string}[]=d.curb.faces.map(vertices=>({vertices,layer:'SHEET_ISO_BASE_NOTES'}));
 for(const p of d.panes)for(const vertices of paneTriangles(p))isoFaces.push({vertices,layer:'SHEET_ISO_GLASS_NOTES'});
 for(const m of d.members)for(const layer of profileLayers(m,d.company.face/100)){
  const name=layer.kind==='body'?`DETAIL_BODY_${m.kind==='fix'?'SIDE':m.kind.toUpperCase()}`:`DETAIL_${layer.kind.toUpperCase()}`;
  for(const f of profilePreviewFaces(m,layer,cuts.get(m.id))){face(f,name);const isoLayer=layer.kind==='silicone'?'SHEET_ISO_SEAL_NOTES':`SHEET_ISO_${m.kind==='fix'?'FIX':m.kind.toUpperCase()}_NOTES`;isoFaces.push({vertices:f,layer:isoLayer});}
 }
 const circle=d.project.opening==='circle'&&!d.project.cad,radius=d.project.circleRadius??d.W/2,curbWidth=d.curb.spec.width/100;
 const maxX=circle?d.W/2+radius+curbWidth:Math.max(...d.curb.outer.map(p=>p[0])),minX=circle?d.W/2-radius-curbWidth:Math.min(...d.curb.outer.map(p=>p[0])),maxY=circle?d.D/2+radius+curbWidth:Math.max(...d.curb.outer.map(p=>p[1])),minY=circle?d.D/2-radius-curbWidth:Math.min(...d.curb.outer.map(p=>p[1]));
 const margin=Math.max(.8,Math.min(2,Math.max(d.W,d.D)*.12)),ox=maxX+margin+1.5-minX,oy=0,tx=ox+minX;
 const dimSize=Math.max(.015,Math.min(.10,Math.min(d.W,d.D)*.022)),dimGap=Math.max(.10,dimSize*2.8);
 const plan=(p:number[])=>[ox+p[0],oy+p[1]],dim=(a:number[],b:number[],dist:number,label:string,layer='SHEET_PLAN_DIMS')=>{
  const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(len<1e-8)return;const nx=-dy/len,ny=dx/len,u=dx/len,v=dy/len,A=[a[0]+nx*dist,a[1]+ny*dist],B=[b[0]+nx*dist,b[1]+ny*dist],tick=Math.min(.08,Math.max(.025,len*.02));
  line(a,A,layer);line(b,B,layer);line(A,B,layer);for(const p of [A,B])line([p[0]-u*tick-nx*tick,p[1]-v*tick-ny*tick],[p[0]+u*tick+nx*tick,p[1]+v*tick+ny*tick],layer);let angle=Math.atan2(dy,dx)*180/Math.PI;if(angle>90||angle<-90)angle+=angle>90?-180:180;const side=dist<0?-1:1;text((A[0]+B[0])/2+nx*side*dimSize*.8,(A[1]+B[1])/2+ny*side*dimSize*.8,label,dimSize,layer,angle,true);
 };
 text(tx,maxY+1.25,'PLAN / OPENING, ROOF GRID AND BASE / mm / 1:1',.17);
 if(circle){for(const r of [radius,radius+curbWidth])emit(0,'CIRCLE',8,'SHEET_BASE_DIMS',10,mm(ox+d.W/2),20,mm(oy+d.D/2),30,0,40,mm(r));}else{poly(d.curb.outer.map(plan),'SHEET_BASE_DIMS');poly(d.curb.inner.map(plan),'SHEET_BASE_DIMS');}
 for(const p of d.panes.filter(p=>p.group==='roof')){poly(p.polygon.map(plan),'SHEET_PLAN_PANE_DIMS');if(d.roofCount<=100){const x=p.polygon.reduce((s,v)=>s+v[0],0)/p.polygon.length,y=p.polygon.reduce((s,v)=>s+v[1],0)/p.polygon.length;text(ox+x,oy+y,p.id,Math.max(.012,dimSize*.7),'SHEET_PLAN_DIMS',0,true);}}
 for(const m of d.members.filter(m=>m.group==='roof')){const path=m.path??[m.a,m.b];poly(path.map(plan),'SHEET_PLAN_FRAME_DIMS',false);if(d.members.length<=300){const a=path[0],b=path.at(-1)!;text(ox+(a[0]+b[0])/2,oy+(a[1]+b[1])/2,`${m.id} L=${mm(m.length)}`,.055,'SHEET_FRAME_ID_NOTES');}const body=profileLayers(m,d.company.face/100).find(layer=>layer.kind==='body');if(body){const visible=profilePreviewFaces(m,body,cuts.get(m.id));for(let i=0;i<visible.length;i+=6)poly(visible[i].map(plan),'SHEET_PLAN_FRAME_DIMS');}}
 const opening=d.openingPolygon,angles=polygonAngles(opening),center=opening.reduce((v,p)=>[v[0]+p[0]/opening.length,v[1]+p[1]/opening.length],[0,0]);const outside=(a:number[],b:number[],c:number[])=>{const dx=b[0]-a[0],dy=b[1]-a[1];return (-dy*(c[0]-(a[0]+b[0])/2)+dx*(c[1]-(a[1]+b[1])/2))>0?-dimGap:dimGap;};if(opening.length<=32)for(let i=0;i<opening.length;i++){const a=opening[i],b=opening[(i+1)%opening.length],pa=plan(a),pb=plan(b);dim(pa,pb,outside(pa,pb,plan(center)),`${cornerLabel(i)}${cornerLabel((i+1)%opening.length)} ${mm(Math.hypot(b[0]-a[0],b[1]-a[1]))} mm`);const towards=[center[0]-a[0],center[1]-a[1]],vlen=Math.hypot(...towards)||1;text(pa[0]+towards[0]/vlen*dimSize*1.8,pa[1]+towards[1]/vlen*dimSize*1.8,`${cornerLabel(i)} ${angles[i].toFixed(3)} deg`,dimSize*.8,'SHEET_PLAN_DIMS');}
 if(d.project.opening==='circle'&&!d.project.cad){const r=d.project.circleRadius??d.W/2,center=[ox+d.W/2,oy+d.D/2];line(center,[center[0]+r,center[1]],'SHEET_PLAN_DIMS');text(center[0]+r/2,center[1]+.08,`R ${mm(r)} mm / DIAMETER ${mm(r*2)} mm`,.1,'SHEET_PLAN_DIMS');}
 if(opening.length===4&&d.project.openingSurvey!=='regular'&&d.project.openingDiagonal!==undefined){line(plan(opening[0]),plan(opening[2]),'SHEET_PLAN_DIMS');const a=opening[0],c=opening[2];text(ox+(a[0]+c[0])/2,oy+(a[1]+c[1])/2,`AC ${mm(Math.hypot(c[0]-a[0],c[1]-a[1]))} mm`,.09,'SHEET_PLAN_DIMS');}
 dim(plan([minX,minY]),plan([maxX,minY]),-dimGap*2.2,`BASE OVERALL X ${mm(maxX-minX)} mm`);dim(plan([minX,minY]),plan([minX,maxY]),dimGap*2.2,`BASE OVERALL Y ${mm(maxY-minY)} mm`);
 text(tx,maxY+.75,`BASE ${d.curb.spec.material.toUpperCase()} / WIDTH ${d.curb.spec.width*10} mm / HEIGHT ${d.curb.spec.height*10} mm`,.11);
 text(tx,maxY+.52,'PANE IDS SHOWN; USE GLASS CUT TEMPLATES / SCHEDULE FOR ACTUAL CUT DIMENSIONS',.09);
 text(tx,maxY+.33,'PROFILE 3D ENVELOPES ARE SCHEMATIC; SECTION GAUGES, CONNECTIONS AND REINFORCEMENT REQUIRE APPROVAL',.09);
 // Colour-filled, editable vector isometric view, projected from exactly the
 // same model geometry. It is an illustrative view; dimensions use real edges.
 const camera=[.48,.91,.72],cn=Math.hypot(...camera),forward=camera.map(v=>v/cn),right=[.91,-.48,0],rn=Math.hypot(...right),rx=right.map(v=>v/rn),up=[rx[1]*forward[2],-rx[0]*forward[2],rx[0]*forward[1]-rx[1]*forward[0]];
 const dot=(p:number[],v:number[])=>p[0]*v[0]+p[1]*v[1]+p[2]*v[2],projection=(p:number[])=>[dot(p,rx),dot(p,up)];
 let iMinX=Infinity,iMinY=Infinity,iMaxY=-Infinity;for(const f of isoFaces)for(const p of f.vertices){const q=projection(p);iMinX=Math.min(iMinX,q[0]);iMinY=Math.min(iMinY,q[1]);iMaxY=Math.max(iMaxY,q[1]);}
 const isoX=ox+maxX+margin+2-iMinX,isoY=minY-iMinY,iso=(p:number[])=>{const q=projection(p);return [q[0]+isoX,q[1]+isoY];};
 const steelAxes=steelReferenceAxes(d);for(const [a,b]of steelAxes){line(a,b,'SHEET_STEEL_NOTES');if(Math.hypot(a[0]-b[0],a[1]-b[1])>1e-8)line(plan(a),plan(b),'SHEET_STEEL_NOTES');}
 text(isoX+iMinX,isoY+iMaxY+.45,'ISOMETRIC VIEW / COLOURED VECTOR / mm',.16,'SHEET_ISO_DIMS');
 text(isoX+iMinX,isoY+iMaxY+.23,'VISUAL PROJECTION - ACTUAL DIMENSIONS IN PLAN AND ELEVATIONS',.09,'SHEET_ISO_DIMS');
 isoFaces.sort((a,b)=>a.vertices.reduce((t,p)=>t+dot(p,forward),0)/a.vertices.length-b.vertices.reduce((t,p)=>t+dot(p,forward),0)/b.vertices.length);
 for(const f of isoFaces){const q=f.vertices.map(iso);for(let i=1;i<q.length-1;i++){const tri=[q[0],q[i],q[i+1],q[i+1]];emit(0,'SOLID',8,f.layer);for(const [j,p]of tri.entries())emit(10+j,mm(p[0]),20+j,mm(p[1]),30+j,0);}}
 for(const [a,b]of steelAxes)line(iso(a),iso(b),'SHEET_STEEL_NOTES');
 if(steelAxes.length)text(isoX+iMinX,isoY+iMaxY+.04,'RED = SCHEMATIC STEEL AXES / SECTION AND CONNECTIONS TO BE ENGINEERED',.09,'SHEET_STEEL_NOTES');
 // The outer roof edges provide an uncluttered boundary to each pane without
 // drawing triangulation diagonals on the glass; profiles cover the joints.
 const isoOpening=d.openingPolygon;if(isoOpening.length<=8)for(let i=0;i<isoOpening.length;i++){const a=isoOpening[i],b=isoOpening[(i+1)%isoOpening.length],A=iso([a[0],a[1],d.curb.top]),B=iso([b[0],b[1],d.curb.top]);dim(A,B,outside(A,B,iso([center[0],center[1],d.curb.top])),`${cornerLabel(i)}${cornerLabel((i+1)%isoOpening.length)} ${mm(Math.hypot(b[0]-a[0],b[1]-a[1]))} mm`,'SHEET_ISO_DIMS');}
 if(d.project.opening==='circle'&&!d.project.cad)text(isoX+iMinX,isoY+iMinY-.25,`OPENING DIAMETER ${mm((d.project.circleRadius??d.W/2)*2)} mm`,.1,'SHEET_ISO_DIMS');
 const zmin=d.curb.bottom,zmax=Math.max(d.curb.top,...d.members.flatMap(m=>(m.path??[m.a,m.b]).map(p=>p[2])),...d.panes.flatMap(p=>p.polygon.map(v=>v[2]))),rowHeight=Math.max(1,zmax-zmin)+1.45;
 let rowY=minY-dimGap*2.2-dimSize*3-.85-(zmax-zmin);
 for(const side of ['low','high','left','right'] as Side[]){
  const alongY=side==='left'||side==='right',members=d.members.filter(m=>m.group===side),panes=d.panes.filter(p=>p.group===side);
  // A single oblique edge needs its own horizontal axis to retain true lengths.
  const edges=opening.map((a,i)=>{const b=opening[(i+1)%opening.length],cx=(a[0]+b[0])/2-d.W/2,cy=(a[1]+b[1])/2-d.D/2,sideOf:Side=Math.abs(cx/d.W)>Math.abs(cy/d.D)?cx<0?'left':'right':cy<0?'low':'high';return {a,b,side:sideOf};}).filter(e=>e.side===side);
  const useTrue=opening.length===4&&edges.length===1&&(Math.abs(edges[0].a[0]-edges[0].b[0])>1e-7&&Math.abs(edges[0].a[1]-edges[0].b[1])>1e-7),edge=edges[0],len=useTrue?Math.hypot(edge.b[0]-edge.a[0],edge.b[1]-edge.a[1]):1,ux=useTrue?(edge.b[0]-edge.a[0])/len:(alongY?0:1),uy=useTrue?(edge.b[1]-edge.a[1])/len:(alongY?1:0),basis=(p:number[])=>p[0]*ux+p[1]*uy,outerPositions=d.curb.outer.map(basis),lo=Math.min(...outerPositions),hi=Math.max(...outerPositions),project=(p:number[])=>[tx+basis(p)-lo,rowY+p[2]-zmin];
  text(tx,rowY+zmax-zmin+.27,`${side.toUpperCase()} ELEVATION / ${useTrue?'TRUE SIDE PLANE':'ORTHOGRAPHIC'} / mm${members.length||panes.length?'':' / NO GLAZED SIDE SELECTED'}`,.13);
  if(d.curb.followsRoof){for(let i=1;i<d.curb.faces.length;i+=4)poly(d.curb.faces[i].map(project),'SHEET_BASE_DIMS');}else poly([[tx,rowY],[tx+hi-lo,rowY],[tx+hi-lo,rowY+d.curb.top-zmin],[tx,rowY+d.curb.top-zmin]],'SHEET_BASE_DIMS');
  for(const p of panes){poly(p.polygon.map(project),'SHEET_ELEV_PANE_DIMS');if(panes.length<=60){const x=p.polygon.reduce((s,v)=>s+basis(v),0)/p.polygon.length,z=p.polygon.reduce((s,v)=>s+v[2],0)/p.polygon.length;text(tx+x-lo,rowY+z-zmin,p.id,Math.max(.012,dimSize*.7),'SHEET_ELEV_DIMS',0,true);}}
  for(const m of members){const path=m.path??[m.a,m.b];poly(path.map(project),'SHEET_ELEV_FRAME_DIMS',false);const body=profileLayers(m,d.company.face/100).find(layer=>layer.kind==='body');if(body){const faces=profilePreviewFaces(m,body,cuts.get(m.id));for(let i=0;i<faces.length;i+=6)poly(faces[i].map(project),'SHEET_ELEV_FRAME_DIMS');}if(members.length<=100){const a=project(path[0]),b=project(path.at(-1)!);text((a[0]+b[0])/2,(a[1]+b[1])/2,`${m.id} L=${mm(m.length)}`,.055,'SHEET_FRAME_ID_NOTES');}}
  dim([tx,rowY],[tx+hi-lo,rowY],-.22,`BASE OVERALL ${mm(hi-lo)} mm`,'SHEET_ELEV_DIMS');
  dim([tx+hi-lo+.17,rowY],[tx+hi-lo+.17,rowY+d.curb.top-zmin],-.15,`BASE MIN H ${mm(d.curb.top-zmin)} mm`,'SHEET_ELEV_DIMS');
  const points=[...members.flatMap(m=>m.path??[m.a,m.b]),...panes.flatMap(p=>p.polygon)];if(points.length){const top=Math.max(...points.map(p=>p[2]));if(top>d.curb.top+1e-8)dim([tx+hi-lo+.47,rowY+d.curb.top-zmin],[tx+hi-lo+.47,rowY+top-zmin],-.13,`MAX ABOVE BASE ${mm(top-d.curb.top)} mm`,'SHEET_ELEV_DIMS');}
  rowY-=rowHeight;
 }
 // Section follows the engine's own section line, with the corresponding curb cut.
 const sx=tx,sy=rowY,cutX=d.sectionPath[0]?.[0]??d.W/2,sections=roofSectionSegments(d,cutX);text(sx,sy+zmax-zmin+.25,'SECTION A-A / TRUE ROOF INTERSECTION / mm',.13);
 for(const [a,b]of verticalIntervals(d.openingPolygon,cutX)){line(plan([cutX,a]),plan([cutX,b]),'SHEET_SECTION_DIMS');text(ox+cutX,a-dimGap*.6,'A',dimSize,'SHEET_SECTION_DIMS',0,true);text(ox+cutX,b+dimGap*.6,'A',dimSize,'SHEET_SECTION_DIMS',0,true);}
 for(const section of curbSectionProfiles(d.curb,cutX))poly(section.map(([y,z])=>[sx+y,sy+z-zmin]),'SHEET_SECTION_DIMS');
 for(const [a,b]of sections)line([sx+a[1],sy+a[2]-zmin],[sx+b[1],sy+b[2]-zmin],'SHEET_SECTION_DIMS');
 if(!sections.length)text(sx,sy+.2,'NO ROOF INTERSECTION AT SECTION LINE',dimSize,'SHEET_SECTION_DIMS');
 const curved=d.imported?undefined:d.members.find(m=>m.group==='roof'&&m.curve)?.curve;if(curved)text(sx,sy-.2,`CURVED ROOF R ${mm(curved.radius)} mm / CHORD TOLERANCE ${curved.sampling} mm`,dimSize,'SHEET_SECTION_DIMS');
 text(sx,sy-.4,d.curb.followsRoof?`BASE MIN HEIGHT ${mm(d.curb.top-d.curb.bottom)} mm / MAX ${mm((d.curb.topMax??d.curb.top)-d.curb.bottom)} mm / BASE WIDTH ${d.curb.spec.width*10} mm`:`BASE HEIGHT ${mm(d.curb.top-d.curb.bottom)} mm / BASE WIDTH ${d.curb.spec.width*10} mm`,.1);
 let raw=dxf(d,true);const marker='0\r\nENDTAB\r\n0\r\nENDSEC\r\n0\r\nSECTION\r\n2\r\nENTITIES\r\n';
 if(!raw.includes(marker))throw Error('تعذر تجهيز طبقات ملف AutoCAD.');const layers=added.flatMap(([name,color])=>[0,'LAYER',2,name,70,0,62,color,6,'CONTINUOUS']).join('\r\n')+'\r\n';
 raw=raw.replace(/(0\r\nTABLE\r\n2\r\nLAYER\r\n70\r\n)(\d+)/,(_,prefix,count)=>prefix+String(Number(count)+added.length)).replace(marker,layers+marker);
 const end='0\r\nENDSEC\r\n0\r\nEOF\r\n';if(!raw.endsWith(end))throw Error('تعذر إكمال ملف AutoCAD.');return raw.slice(0,-end.length)+out.join('\r\n')+'\r\n'+end;
}
