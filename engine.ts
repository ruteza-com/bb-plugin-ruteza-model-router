export interface Model {
 id:string; model:string; displayName:string; description?:string;
 supportedReasoningEfforts:readonly {reasoningEffort:string;description?:string}[];
 supportedServiceTiers?:readonly {id:string;label?:string;description?:string}[];
 isDefault?:boolean; defaultReasoningEffort?:string;
}
export interface Preferences {model:string;effort:string;speed:string}
export const initial:Preferences={model:'auto',effort:'auto',speed:'default'};
export const effortNames:Record<string,string>={auto:'Авто',none:'Без рассуждений',low:'Низкая',medium:'Средняя',high:'Высокая',xhigh:'Очень высокая',max:'Максимальная',ultra:'Ультра · делегирование',ultracode:'Ultracode'};
export const speedNames:Record<string,string>={default:'Обычная',fast:'Быстрая',priority:'Быстрая',ultrafast:'Сверхбыстрая'};
export function tiers(m:Model){return ['default',...new Set((m.supportedServiceTiers??[]).map(t=>t.id))];}
