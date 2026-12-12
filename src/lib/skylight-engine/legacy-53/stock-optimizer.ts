import type {StockPlan,StockPattern} from './skylight';

// Search is bounded so a large model cannot lock the UI or a Worker request.
export function optimizedStock(cuts:number[],stockLength:number,threshold:number,kerf=.004):StockPlan{
 const clean=cuts.filter(c=>Number.isFinite(c)&&c>1e-9),invalid=clean.filter(c=>c+kerf>stockLength+1e-9),valid=clean.filter(c=>c+kerf<=stockLength+1e-9);
 const pack=(ordered:number[])=>{const bins:number[][]=[];for(const cut of ordered){let at=-1,best=Infinity;for(let i=0;i<bins.length;i++){const remaining=stockLength-bins[i].reduce((s,c)=>s+c+kerf,0);if(remaining+1e-9>=cut+kerf&&remaining<best){at=i;best=remaining;}}if(at<0)bins.push([cut]);else bins[at].push(cut);}return bins;};
 const descending=[...valid].sort((a,b)=>b-a),standard=pack(descending),alternate=pack([...descending.filter(c=>c+kerf>stockLength/2),...descending.filter(c=>c+kerf<=stockLength/2).reverse()]);
 let bins=alternate.length<standard.length?alternate:standard,nodes=0,exhaustive=true;
 const capacity=Math.round(stockLength*1e6),weights=descending.map(c=>(c+kerf)*1e6),lowerBound=Math.ceil((weights.reduce((s,w)=>s+w,0)-1e-5)/capacity);
 if(bins.length>lowerBound&&weights.length<=70){
  for(let target=lowerBound;target<bins.length;target++){
   const used=Array(target).fill(0),trial:number[][]=Array.from({length:target},()=>[]);
   const fit=(i:number):boolean=>{if(++nodes>70000){exhaustive=false;return false;}if(i===weights.length)return true;const seen=new Set<number>();for(let b=0;b<target;b++){if(seen.has(used[b])||used[b]+weights[i]>capacity+1e-3)continue;seen.add(used[b]);used[b]+=weights[i];trial[b].push(descending[i]);if(fit(i+1))return true;trial[b].pop();used[b]-=weights[i];if(!exhaustive||used[b]===0)break;}return false;};
   if(fit(0)){bins=trial;break;}if(!exhaustive)break;
  }
 }else if(bins.length>lowerBound)exhaustive=false;
 const patterns=new Map<string,StockPattern>();
 for(const rod of [...bins,...invalid.map(c=>[c])]){const pieces=[...rod].sort((a,b)=>b-a),used=pieces.reduce((s,c)=>s+c+kerf,0),fits=used<=stockLength+1e-9,waste=fits?Math.max(0,stockLength-used):0,key=pieces.map(c=>c.toFixed(6)).join('|'),prior=patterns.get(key);if(prior)prior.quantity++;else patterns.set(key,{cuts:pieces,quantity:1,waste,countsAsFull:fits&&waste<threshold-1e-9,fits});}
 return{stockLength,threshold,kerf,patterns:[...patterns.values()],optimization:{rods:bins.length+invalid.length,lowerBound:lowerBound+invalid.length,optimal:invalid.length===0&&(bins.length===lowerBound||exhaustive),searchNodes:nodes}};
}
