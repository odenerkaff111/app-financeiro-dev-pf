export type RuleAction='expense'|'income'|'loan'|'review';
export type Rule={id?:string;pattern:string;match_mode:'exact'|'contains';direction:'CREDIT'|'DEBIT';action:RuleAction;alias:string;category_id:string|null;priority:number;enabled:boolean};
export const normalizeBankLabel=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
export function suggestRule(rules:Rule[],label:string,direction:Rule['direction']):Rule|null {
 const normalized=normalizeBankLabel(label);
 const matched=rules.filter(r=>r.enabled&&r.direction===direction&&normalizeBankLabel(r.pattern).length>=3&&(r.match_mode==='exact'?normalizeBankLabel(r.pattern)===normalized:(' '+normalized+' ').includes(' '+normalizeBankLabel(r.pattern)+' '))).sort((a,b)=>Number(b.match_mode==='exact')-Number(a.match_mode==='exact')||b.priority-a.priority||normalizeBankLabel(b.pattern).length-normalizeBankLabel(a.pattern).length);
 if(matched.length>1&&matched[0].match_mode===matched[1].match_mode&&matched[0].priority===matched[1].priority&&normalizeBankLabel(matched[0].pattern).length===normalizeBankLabel(matched[1].pattern).length&&(matched[0].action!==matched[1].action||matched[0].alias!==matched[1].alias||matched[0].category_id!==matched[1].category_id))return null;
 return matched[0]??null;
}
