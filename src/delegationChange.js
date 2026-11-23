import {ACTION_TYPES,LEVELS} from './policy.js';
const rank=level=>level==='L4'?-1:LEVELS.indexOf(level);
export function delegationChange(previous={},patch={}){
 if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('Invalid autonomy settings');
 for(const[type,level]of Object.entries(patch)){
  const meta=ACTION_TYPES[type];if(!meta||!LEVELS.includes(level))throw Error('Invalid autonomy setting');
  if(level!=='L4'&&LEVELS.indexOf(level)>LEVELS.indexOf(meta.maxLevel))throw Error('Autonomy ceiling exceeded');
 }
 const levels={...previous,...patch};
 const loosens=Object.entries(patch).some(([type,level])=>rank(level)>rank(previous[type]||ACTION_TYPES[type].defaultLevel));
 return{levels,loosens};
}
export function hasFreshStepUp(session,now=Date.now()){
 const at=Date.parse(session?.stepUpAt);return Number.isFinite(at)&&now-at>=0&&now-at<=300000;
}
