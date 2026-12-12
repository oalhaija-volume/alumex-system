import type {Member} from './skylight';
import type {FinishLayer} from './finishes';

// Diagram colours identify profile types; actual finish specifications stay in finishes.ts.
export const profileColors:Record<Member['kind'],string>={m:'#2563eb',t:'#059669',fix:'#9333ea',edge:'#64748b'};
export const selectedProfileColor='#eb962a';
export function profileDisplayColor(member:Pick<Member,'kind'>,layer:FinishLayer['kind']='body'){
 if(member.kind==='m'&&layer==='pressure')return '#60a5fa';
 if(layer==='silicone')return '#20272b';
 return profileColors[member.kind];
}
