import type {Project,Side} from './skylight';

export const enclosureSideOrder:Side[]=['left','right','high','low'];
export function selectedEnclosureSides(p:Project):Side[]{
 if(p.cad?.mode==='model')return enclosureSideOrder.filter(side=>[...p.cad!.members,...p.cad!.panes].some(part=>part.group===side));
 // Existing glazed-base projects keep the perimeter that was actually displayed.
 // Once edited, the four choices are authoritative, including an empty selection.
 return p.glassBaseHeight!==undefined&&p.sideSelection!=='manual'?[...enclosureSideOrder]:enclosureSideOrder.filter(side=>Array.isArray(p.sides)&&p.sides.includes(side));
}
export function setEnclosureSide(p:Project,side:Side,enabled:boolean):Project{
 if(p.cad?.mode==='model')return p;
 const sides=new Set(selectedEnclosureSides(p));if(enabled)sides.add(side);else sides.delete(side);
 return {...p,sideSelection:'manual',sides:enclosureSideOrder.filter(side=>sides.has(side))};
}
