import {useState} from 'react';
import {Link} from 'react-router-dom';
import {command,db,date,text,today,readableError,type Row} from './api';
import {useClinic} from './store';
import {Dialog,Form,Heading,Table,useTask} from './ui';
import {decimal,minor,money} from '../domain/money';
/** Owner sets this payer's price per service (owner decision 19/11/2026). Empty = Family Care price applies. */
function PayerPrices({payer,title,close}:{payer:Row;title:string;close:()=>void}){
 const {rows,name,refresh,capabilities}=useClinic();
 const current=(service:unknown)=>rows('payer_service_prices').find(row=>row.payer_id===payer.id&&row.service_id===service);
 const [specialty,setSpecialty]=useState('');const [search,setSearch]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const [draft,setDraft]=useState<Record<string,string>>({});
 // The payer's own client type list (20261120100100); before that, insurance and unions used Family Care's.
 const baseType=!capabilities.priceMatrix?'family_care_cash':payer.payer_kind==='union'?'syndicate_cash':'insurance_credit';
 const list=rows('price_lists').find(row=>row.client_type_code===baseType);
 const version=rows('price_list_versions').filter(row=>row.list_id===list?.id&&row.published_at&&text(row.effective_from)<=today()).sort((a,b)=>text(b.effective_from).localeCompare(text(a.effective_from)))[0];
 const clinicPrice=(service:unknown)=>rows('service_prices').find(row=>row.version_id===version?.id&&row.service_id===service);
 const services=rows('services').filter(row=>row.active&&!row.internal_followup&&(!specialty||row.specialty_id===specialty)&&text(row.name).includes(search.trim()))
  .sort((a,b)=>name('specialties',a.specialty_id).localeCompare(name('specialties',b.specialty_id),'ar')||text(a.name).localeCompare(text(b.name),'ar'));
 const value=(service:string)=>draft[service]??(current(service)?decimal(current(service)?.price_minor):'');
 const save=async()=>{
  setBusy(true);setError('');
  try{
   const prices=Object.entries(draft).map(([service_id,typed])=>{
    if(!typed.trim())return {service_id,price_minor:null};
    const amount=minor(typed);if(!(amount>0))throw new Error(`اكتب سعر أكبر من صفر لخدمة ${name('services',service_id)}، أو سيبه فاضي.`);
    return {service_id,price_minor:amount};
   });
   if(prices.length){const {error:failure}=await db.rpc('clinic_payer_prices_save',{payload:{payer_id:payer.id,prices}});if(failure)throw failure;await refresh();}
   close();
  }catch(failure){setError(readableError(failure));}finally{setBusy(false);}
 };
 return <Dialog title={`أسعار الخدمات — ${title}`} close={close}>
  <p className="notice">السعر هنا بيتطبق على أي خدمة تتضاف لعميل الجهة دي من دلوقتي. السعر الفاضي معناه سعر {text(list?.name)} من صفحة «الأسعار». الزيارات المسجلة قبل كده أسعارها ما بتتغيرش.</p>
  <div className="filters"><label>التخصص<select value={specialty} onChange={event=>setSpecialty(event.target.value)}><option value="">كل التخصصات</option>{rows('specialties').map(row=><option key={row.id} value={row.id}>{text(row.name)}</option>)}</select></label><label>بحث الخدمة<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label></div>
  <Table rows={services} empty="لا توجد خدمات مطابقة." columns={[
   {label:'الخدمة',render:row=>text(row.name)},{label:'التخصص',render:row=>name('specialties',row.specialty_id)},
   {label:`سعر ${text(list?.name)||'القائمة'}`,numeric:true,render:row=>clinicPrice(row.id)?money(clinicPrice(row.id)?.price_minor):'—'},
   {label:'سعر الجهة بالجنيه',render:row=><input aria-label={`سعر ${text(row.name)} للجهة`} inputMode="decimal" dir="ltr" value={value(row.id)} placeholder="سعر القائمة" onChange={event=>setDraft(current=>({...current,[row.id]:event.target.value}))}/>}
  ]}/>
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="form-actions"><button className="primary" disabled={busy||!Object.keys(draft).length} onClick={()=>void save()}>{busy?'جارٍ الحفظ…':`حفظ الأسعار (${Object.keys(draft).length})`}</button></div>
 </Dialog>;
}
export default function Insurance(){
 const {rows,name,refresh,capabilities}=useClinic();const task=useTask(refresh);const [prices,setPrices]=useState<Row|null>(null);const [edit,setEdit]=useState<Row|null|undefined>();const [unionEdit,setUnionEdit]=useState<Row|null|undefined>();const [settlement,setSettlement]=useState<Row|null>(null);const [key,setKey]=useState('');const [selected,setSelected]=useState('');
 const allocations=rows('settlement_allocations');const settlements=rows('insurance_settlements');
 const invoices=rows('insurance_invoices');
 const invoicedVisits=new Set(invoices.map(row=>text(row.visit_id)));
 const openVisits=rows('visits').filter(row=>row.insurer_id&&row.status!=='void'&&BigInt(text(row.covered_minor))>0n&&!invoicedVisits.has(row.id));
 const visitServices=(visit:unknown)=>rows('visit_lines').filter(line=>line.visit_id===visit).sort((a,b)=>Number(a.sequence)-Number(b.sequence));
 const payers=rows('insurance_companies');const insurers=payers.filter(row=>row.payer_kind!=='union');
 const unionPayer=(union:Row)=>payers.find(row=>row.union_id===union.id);
 const payerName=(payerId:unknown)=>{const payer=payers.find(row=>row.id===payerId);return payer?.payer_kind==='union'?name('unions',payer.union_id):text(payer?.name)||'—';};
 const visibleSettlements=settlements.filter(row=>allocations.some(allocation=>allocation.settlement_id===row.id));
 const settled=(insurer:unknown)=>allocations.filter(row=>invoices.some(invoice=>invoice.id===row.invoice_id&&invoice.insurer_id===insurer)).reduce((sum,row)=>{
   const settlement=settlements.find(item=>item.id===row.settlement_id);
   return sum+(settlement?.reverses_settlement_id?-1n:1n)*BigInt(text(row.amount_minor));
 },0n);
 const billed=(insurer:unknown)=>rows('insurance_invoices').filter(row=>row.insurer_id===insurer&&!row.voided_at).reduce((sum,row)=>sum+BigInt(text(row.billed_minor)),0n);
 const openShare=(payer:unknown)=>openVisits.filter(row=>row.insurer_id===payer).reduce((sum,row)=>sum+BigInt(text(row.covered_minor)),0n);
 const totalShare=(payer:unknown)=>openShare(payer)+billed(payer)-settled(payer);
 const invoicePaid=(invoice:unknown)=>allocations.filter(row=>row.invoice_id===invoice).reduce((sum,row)=>{const settlement=settlements.find(s=>s.id===row.settlement_id);return sum+(settlement?.reverses_settlement_id?-1n:1n)*BigInt(text(row.amount_minor));},0n);
 return <><Heading title="التأمين والنقابات" detail="بيانات الجهات ومديونياتها؛ الاستقبال يدخل نسبة الكارنيه لكل زيارة"><button className="primary" onClick={()=>setEdit(null)}>إضافة شركة تأمين</button><button onClick={()=>setUnionEdit(null)}>إضافة نقابة</button></Heading>{task.feedback}
 <h2>شركات التأمين</h2><p className="muted">إجمالي حصة الجهة يجمع الزيارات المفتوحة مع الفواتير غير المسددة. الزيارة المفتوحة تصبح مديونية قابلة للتسوية بعد إنهائها وإصدار فاتورتها.</p>
 <Table rows={insurers} columns={[{label:'الشركة وحسابها',render:row=><button className="payer-account" onClick={()=>setSelected(row.id)}><strong>{text(row.name)}</strong><span>إجمالي حصة التأمين: {money(totalShare(row.id))}</span></button>},{label:'قيد الزيارة',numeric:true,render:row=>money(openShare(row.id))},{label:'المفوتر',numeric:true,render:row=>money(billed(row.id))},{label:'المسدد',numeric:true,render:row=>money(settled(row.id))},{label:'المتبقي المفوتر',numeric:true,render:row=>money(billed(row.id)-settled(row.id))},{label:'التواصل',render:row=>text(row.contact)||'—'},{label:'ملاحظات الجهة',render:row=>text(row.notes)||'—'},{label:'الإجراء',render:row=><div className="actions"><button onClick={()=>setEdit(row)}>تعديل</button>{capabilities.payerPrices&&<button onClick={()=>setPrices(row)}>أسعار الخدمات</button>}<button disabled={billed(row.id)-settled(row.id)<=0n} title="التسوية متاحة بعد إنهاء الزيارة وإصدار الفاتورة" onClick={()=>{setKey(crypto.randomUUID());setSettlement(row);}}>تسوية</button></div>}]}/>
 <h2>خدمات بانتظار إصدار الفاتورة</h2><p className="muted">تظهر الخدمة هنا فور إضافتها للزيارة، مع اسم العميل وحصة الجهة. عند إنهاء الزيارة تنتقل إلى الفواتير بالأسفل.</p>
 <Table rows={openVisits.filter(row=>!selected||row.insurer_id===selected).sort((a,b)=>text(b.visit_date).localeCompare(text(a.visit_date)))} empty="لا توجد زيارات عليها حصة جهة بانتظار الفاتورة." columns={[{label:'الزيارة',render:row=><div className="pending-payer-visit"><Link to={`/visits/${row.id}`}>{name('patients',row.patient_id)}</Link><span>{payerName(row.insurer_id)} · {date(row.visit_date)}</span><strong>على الجهة {money(row.covered_minor)}</strong></div>},{label:'الخدمات وحصة الجهة',render:row=><div className="pending-payer-services">{visitServices(row.id).map(line=><span key={line.id}>{name('services',line.service_id)}{Number(line.quantity)>1?` × ${text(line.quantity)}`:''} — {money(line.covered_share_minor)}</span>)}</div>},{label:'الإجراء',render:row=><Link to={`/visits/${row.id}`}>فتح الزيارة</Link>}]}/>
 <h2>النقابات</h2><p className="muted">نسبة التحمل يقرأها الاستقبال من الكارنيه؛ حصة النقابة تظهر من الزيارة المفتوحة وحتى الفاتورة والتسوية.</p><Table rows={rows('unions')} columns={[{label:'النقابة وحسابها',render:row=><button className="payer-account" onClick={()=>setSelected(text(unionPayer(row)?.id))}><strong>{text(row.name)}</strong><span>إجمالي حصة النقابة: {money(totalShare(unionPayer(row)?.id))}</span></button>},{label:'قيد الزيارة',numeric:true,render:row=>money(openShare(unionPayer(row)?.id))},{label:'المفوتر',numeric:true,render:row=>money(billed(unionPayer(row)?.id))},{label:'المسدد',numeric:true,render:row=>money(settled(unionPayer(row)?.id))},{label:'المتبقي المفوتر',numeric:true,render:row=>money(billed(unionPayer(row)?.id)-settled(unionPayer(row)?.id))},{label:'التواصل',render:row=>text(row.contact)||'—'},{label:'ملاحظات الجهة',render:row=>text(row.notes)||'—'},{label:'الحالة',render:row=>row.active?'نشطة':'متوقفة'},{label:'الإجراء',render:row=><div className="actions"><button onClick={()=>setUnionEdit(row)}>تعديل</button>{capabilities.payerPrices&&unionPayer(row)&&<button onClick={()=>setPrices(unionPayer(row)!)}>أسعار الخدمات</button>}{unionPayer(row)&&<button disabled={billed(unionPayer(row)?.id)-settled(unionPayer(row)?.id)<=0n} title="التسوية متاحة بعد إنهاء الزيارة وإصدار الفاتورة" onClick={()=>{setKey(crypto.randomUUID());setSettlement(unionPayer(row)!);}}>تسوية</button>}</div>}]}/>
 <h2>الفواتير</h2><div className="filters"><label>الجهة<select value={selected} onChange={event=>setSelected(event.target.value)}><option value="">كل الجهات</option>{payers.map(row=><option key={row.id} value={row.id}>{payerName(row.id)}</option>)}</select></label></div><Table rows={rows('insurance_invoices').filter(row=>!selected||row.insurer_id===selected)} columns={[{label:'الجهة',render:row=>payerName(row.insurer_id)},{label:'التاريخ',render:row=>date(row.invoice_date)},{label:'المفوتر',numeric:true,render:row=>money(row.billed_minor)},{label:'المسدد',numeric:true,render:row=>money(invoicePaid(row.id))},{label:'المتبقي',numeric:true,render:row=>money(row.voided_at?0:BigInt(text(row.billed_minor))-invoicePaid(row.id))},{label:'الحالة',render:row=>row.voided_at?'ملغاة':'مسجلة'},{label:'الإجراء',render:row=><div className="actions"><Link to={`/visits/${text(row.visit_id)}`}>الزيارة</Link>{!row.voided_at&&<button onClick={()=>{if(window.confirm('إلغاء الفاتورة والزيارة؟ يجب عكس التحصيل والتسويات أولاً.'))void task.run(()=>command('invoice_void',{id:row.id}));}}>إلغاء مالي</button>}</div>}]}/>
 <h2>التسويات المسجلة</h2><Table rows={visibleSettlements.filter(row=>!selected||row.insurer_id===selected)} columns={[{label:'الجهة',render:row=>payerName(row.insurer_id)},{label:'التاريخ',render:row=>date(row.received_at)},{label:'المبلغ',numeric:true,render:row=>money(row.amount_minor)},{label:'المرجع',render:row=>row.reverses_settlement_id?'عكس تسوية سابقة':text(row.reference)||'—'},{label:'الإجراء',render:row=>!row.reverses_settlement_id&&!settlements.some(s=>s.reverses_settlement_id===row.id)?<button disabled={task.busy} onClick={()=>{if(window.confirm('عكس التسوية بالكامل مع الحفاظ على سجلها؟'))void task.run(()=>command('insurance_reverse',{id:row.id,idempotency_key:crypto.randomUUID()}));}}>عكس التسوية</button>:row.reverses_settlement_id?'عكس تسوية':'اتعكست'}]}/>
 {edit!==undefined&&<Dialog title={edit?'تعديل شركة التأمين':'شركة تأمين جديدة'} close={()=>setEdit(undefined)}><Form initial={edit??{active:true}} fields={[{key:'name',label:'اسم الشركة',required:true},{key:'contact',label:'بيانات التواصل'},{key:'notes',label:'ملاحظات عن الشركة',type:'textarea'},{key:'active',label:'نشطة',type:'checkbox'}]} submit={async values=>{await command('insurer_save',{...values,...(edit?{id:edit.id}:{})});await refresh();setEdit(undefined);}}/></Dialog>}
 {unionEdit!==undefined&&<Dialog title={unionEdit?'تعديل النقابة':'إضافة نقابة'} close={()=>setUnionEdit(undefined)}><Form initial={unionEdit??{active:true}} fields={[{key:'name',label:'اسم النقابة',required:true},{key:'contact',label:'بيانات التواصل'},{key:'notes',label:'ملاحظات عن النقابة',type:'textarea'},{key:'active',label:'نشطة ومتاحة للاستقبال',type:'checkbox'}]} submit={async values=>{const {error}=await db.rpc('clinic_union_save',{payload:{...values,...(unionEdit?{id:unionEdit.id}:{})}});if(error)throw error;await refresh();setUnionEdit(undefined);}}/></Dialog>}
 {prices&&<PayerPrices payer={prices} title={payerName(prices.id)} close={()=>setPrices(null)}/>}
 {settlement&&<Dialog title={`تسوية — ${payerName(settlement.id)}`} close={()=>setSettlement(null)}><Form fields={[{key:'amount_minor',label:'المبلغ بالجنيه',type:'money',required:true,hint:`رصيد الجهة ${money(billed(settlement.id)-settled(settlement.id))}`},{key:'reference',label:'مرجع التحويل / التسوية'}]} submit={async values=>{await command('insurance_settle',{...values,insurer_id:settlement.id,idempotency_key:key});await refresh();setSettlement(null);}} label="تسجيل التسوية"/></Dialog>}
 </>;
}
