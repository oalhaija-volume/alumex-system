export const DEFAULT_CURVE_TOLERANCE_MM=1;
export function curveTolerance(value:number|undefined){const mm=value??DEFAULT_CURVE_TOLERANCE_MM;if(!Number.isFinite(mm)||mm<.1||mm>5)throw Error('دقة المنحنيات بين 0.1 و5 ملم.');return mm;}
export function arcSegments(radius:number,angle:number,toleranceMm=DEFAULT_CURVE_TOLERANCE_MM){
 const tolerance=toleranceMm/1000;if(!Number.isFinite(tolerance)||tolerance<=0)throw Error('سماحية منحنى غير صالحة.');if(radius<=0||!Number.isFinite(radius+angle))throw Error('منحنى غير صالح.');
 const step=2*Math.acos(Math.max(-1,1-Math.min(radius,tolerance)/radius));
 return Math.max(4,Math.ceil(Math.abs(angle)/step));
}
