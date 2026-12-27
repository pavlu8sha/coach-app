import type { ReactNode } from 'react';
import { lang, tr } from '../src/i18n';
const text=()=>lang()==='en'?'Unavailable in demo':'Недоступно в демо';
export default function DayChange(_props: unknown){return <p role="status">{text()}</p>;}
export function DayChangeGate({canChange,children}:{gid:string;date:string;canChange:boolean;onOpen:()=>void;children:ReactNode}) {
 return <>{canChange&&<p className="muted">{tr('Изменить время на этот день')} · {text()}</p>}{children}</>;
}
