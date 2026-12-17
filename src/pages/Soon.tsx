import { Card } from '../components/ui';
export default function Soon({ title }: { title: string }) { return <div className="space-y-4"><h1 className="text-2xl font-bold">{title}</h1><Card><p className="text-sm text-slate-600">This module is built in a later step.</p></Card></div>; }
