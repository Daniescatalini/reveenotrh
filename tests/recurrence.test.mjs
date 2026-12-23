import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { monthKey, daysBetween } from '../lib/data.ts';

// Exercise the actual component functions without mounting React or touching live data.
const source = fs.readFileSync(new URL('../components/ReveeNorthApp.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('app.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(['deleteBillOccurrence','restoreBusinessExpenses','addMonths', 'monthDistance', 'daysOverdue', 'isBillOverdue', 'normalizeBillStatus', 'sortByPaymentPriority', 'nextDueDateForMonth', 'fixedRepeatEndMonth', 'billRecurrenceKey', 'stopBillRecurrenceFromMonth', 'removeSelectedBills', 'ensureFixedBillInstances']);
let snippets = [];
function visit(node) {
  if (ts.isFunctionDeclaration(node) && names.has(node.name?.text)) snippets.push(node.getText(ast));
  if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'handleSaveBill') snippets.push(`var handleSaveBill = ${node.initializer.getText(ast)};`);
  ts.forEachChild(node, visit);
}
visit(ast);
const js = ts.transpileModule(snippets.join('\n'), {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function app(bills) {
  const context = { monthKey, daysBetween, getTodayKey: () => '2026-10-29', workspaceMode:'personal', accountCreatedAt:'2026-01-01', bills:structuredClone(bills), persistCloudPatchNow: () => {} };
  context.setBills = callback => { context.bills = callback(context.bills); };
  vm.createContext(context); vm.runInContext(js, context);
  return context;
}
const root = {id:1, name:'Nova despesa', category:'Esporte', dueDate:'2026-09-10', expectedAmount:150, status:'paga', paidDate:'2026-09-12', paidAmount:160, paidLateDays:2, fixed:true, repeatMonths:'indefinido', recurrenceId:'1', notes:''};
const child = { ...root, id:2, generatedFromId:1, dueDate:'2026-10-10', status:'pendente', paidDate:undefined, paidAmount:undefined, paidLateDays:undefined };

test('editing recurring name preserves past payments and individual future amounts, including after reload', () => {
 const future = {...child,id:3,dueDate:'2026-11-10',expectedAmount:180};
 const paidFuture = {...child,id:4,dueDate:'2026-12-10',status:'paga',paidAmount:170};
 const a=app([root,child,future,paidFuture]);
 a.handleSaveBill({...child,name:'Futebol',logoUrl:'new-logo'});
 assert.equal(a.bills.find(b=>b.id===1).name,root.name);
 assert.equal(a.bills.find(b=>b.id===1).paidAmount,160);
 assert.equal(a.bills.find(b=>b.id===3).name,'Futebol');
 assert.equal(a.bills.find(b=>b.id===3).expectedAmount,180);
 assert.equal(a.bills.find(b=>b.id===4).name,paidFuture.name);
 const reloaded=app(JSON.parse(JSON.stringify(a.bills)));
 const generated=reloaded.ensureFixedBillInstances(reloaded.bills,'2026-01-01');
 const jan=generated.find(b=>b.dueDate==='2027-01-10');
 assert.equal(jan.name,'Futebol'); assert.equal(jan.logoUrl,'new-logo');
 assert.equal(jan.paidAmount,undefined); assert.equal(jan.paidLateDays,undefined);
 assert.equal(generated.length,a.bills.length);
});
test('shortening repetition on a generated month does not regenerate deleted future months',()=>{
 const a=app([root,child]); a.handleSaveBill({...child,repeatMonths:2});
 assert.deepEqual(Array.from(a.bills,b=>b.dueDate).sort(),['2026-09-10','2026-10-10','2026-11-10']);
});
test('stopping and deleting recurrence preserves earlier paid history',()=>{
 const a=app([root,child]); a.handleSaveBill({...child,fixed:false});
 assert.equal(a.bills.length,2); assert.equal(a.bills.find(b=>b.id===1).paidAmount,160);
 const b=app([root,child]); const result=b.removeSelectedBills(b.bills,[2],'2026-01-01');
 assert.ok(result.some(b=>b.id===1)); assert.ok(result.some(b=>b.dueDate==="2026-11-10"));
});
test('month-end repetition clamps days and does not duplicate existing instances',()=>{
 const a=app([{...root,dueDate:'2026-08-31'}]);
 const once=a.ensureFixedBillInstances(a.bills,'2026-01-01');
 assert.ok(once.some(b=>b.dueDate==='2026-09-30'));
 assert.equal(a.ensureFixedBillInstances(once,'2026-01-01').length,once.length);
});
test('loading never restores the persisted navigation month or deletes football bills',()=>{
 assert.ok(!source.includes('setSelectedMonth(safeState.selectedMonth)'));
 assert.ok(!source.includes('cleanupStuckFootballBillsOnce'));
});

test('bill summary counts payments in their payment month, including old debts paid now',()=>{
 const billsView=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='BillsView');
 const variables=new Set(['pendingOrOverdueBills','paidThisMonth','totalPaid','totalMissing','totalOverall']);
 const snippets=[];
 function scan(n){if(ts.isVariableDeclaration(n)&&variables.has(n.name.getText(ast)))snippets.push(`var ${n.getText(ast)};`);ts.forEachChild(n,scan);}
 scan(billsView);
 const c={bills:[{id:1,status:'paga',expectedAmount:100,paidAmount:110},{id:2,status:'pendente',expectedAmount:50}],paymentHistoryBills:[{id:3,status:'paga',expectedAmount:200,paidAmount:220}],sum:(rows,fn)=>rows.reduce((n,r)=>n+fn(r),0)};
 vm.createContext(c);vm.runInContext(ts.transpileModule(snippets.join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,c);
 assert.equal(c.totalPaid,220);assert.equal(c.totalMissing,50);assert.equal(c.totalOverall,270);
 assert.equal(c.paidThisMonth.length+c.pendingOrOverdueBills.length,2);
});

test('indefinite series with missing original root continues through all of next year without duplicates',()=>{
 const original=[{...child,id:10,name:'Água',dueDate:'2026-11-22',expectedAmount:254.67},{...child,id:11,name:'Água',dueDate:'2026-12-22',expectedAmount:254.67}];
 const a=app(original);const result=a.ensureFixedBillInstances(a.bills,'2026-01-01');
 assert.equal(result.filter(b=>b.dueDate.startsWith('2027')).length,12);
 assert.ok(result.some(b=>b.dueDate==='2027-12-22'&&b.name==='Água'));
 assert.equal(result.find(b=>b.id===10).expectedAmount,254.67);
 assert.equal(a.ensureFixedBillInstances(result,'2026-01-01').length,result.length);
 const stopped=a.removeSelectedBills(result,[11],'2026-01-01');
 assert.equal(stopped.length,result.length-1);
 assert.equal(a.ensureFixedBillInstances(stopped,'2026-01-01').length,stopped.length);
});
test('existing finite root prevents recovery from extending its children forever',()=>{
 const a=app([{...root,repeatMonths:2},child]);
 const result=a.ensureFixedBillInstances(a.bills,'2026-01-01');
 assert.equal(result.length,2);
});
test('an orphan finite series is not guessed to be indefinite',()=>{
 const a=app([{...child,repeatMonths:2}]);
 assert.equal(a.ensureFixedBillInstances(a.bills,'2026-01-01').length,1);
});

test('indefinite recurrence advances again when the calendar moves to the following year',()=>{
 const a=app([root]); const first=a.ensureFixedBillInstances(a.bills,'2026-01-01');
 a.getTodayKey=()=> '2027-11-02';
 const next=a.ensureFixedBillInstances(first,'2026-01-01');
 assert.equal(next.filter(b=>b.dueDate.startsWith('2028')).length,12);
 assert.equal(new Set(next.map(b=>b.recurrenceId+':'+b.dueDate.slice(0,7))).size,next.length);
});

test('legacy business subscriptions continue once per month across years',()=>{
 const a=app([]);
 const rows=['Canva','Canva','Adobe','Google One'].map((name,i)=>({...root,name,id:i+20,recurrenceId:undefined,dueDate:i===1?'2026-10-19':'2026-09-30'}));
 const result=a.restoreBusinessExpenses(rows,'2026-01-01');
 for(const month of ['2026-10','2026-11','2027-01','2027-12']) assert.equal(result.filter(b=>b.dueDate.startsWith(month)).length,3);
 assert.equal(a.restoreBusinessExpenses(result,'2026-01-01').length,result.length);
 assert.equal(result.filter(b=>b.status==='paga').length,4);
});

test('deleting only December keeps the other water bill and January after reload',()=>{
 const a=app([]), start='2026-01-01';
 const rows=a.ensureFixedBillInstances([{...root,name:'Água'},{id:99,name:'Água',dueDate:'2026-12-10',status:'pendente'}],start);
 const target=rows.find(b=>b.generatedFromId===1&&b.dueDate==='2026-12-10');
 const saved=a.removeSelectedBills(rows,[target.id],start);
 const after=a.ensureFixedBillInstances(JSON.parse(JSON.stringify(saved)),start);
 assert.deepEqual(Array.from(after.filter(b=>b.dueDate==='2026-12-10'),b=>b.id),[99]);
 assert.equal(after.filter(b=>b.dueDate==='2027-01-10').length,1);
 assert.equal(after.find(b=>b.id===1).paidAmount,160);
});
test('removing first month keeps original day and finite end',()=>{
 const a=app([]), start='2026-01-01';
 const saved=a.removeSelectedBills([{...root,dueDate:'2027-01-31',repeatMonths:3}],[1],start);
 const rows=a.ensureFixedBillInstances(saved,start);
 assert.deepEqual(Array.from(rows,b=>b.dueDate).sort(),['2027-02-28','2027-03-31']);
});

test('future deletion protects earlier bills, paid future bills and other series on reload',()=>{
 const a=app([]),start='2026-01-01';
 const rows=[root,child,{...child,id:3,dueDate:'2026-11-10',status:'paga',paidAmount:175},{...child,id:4,dueDate:'2026-12-10'},{...child,id:5,fixed:false,recurrenceId:undefined,generatedFromId:undefined}];
 for(const id of [1,2]){
  const after=a.ensureFixedBillInstances(a.deleteBillOccurrence(rows,id,true,start),start);
  assert.deepEqual(Array.from(after,b=>b.id).sort(),[1,3,5]);
  assert.equal(after.find(b=>b.id===3).paidAmount,175);
 }
 const unpaidRoot={...root,status:'pendente',paidDate:undefined};
 const after=a.ensureFixedBillInstances(a.deleteBillOccurrence([unpaidRoot,...rows.slice(1)],1,true,start),start);
 assert.deepEqual(Array.from(after,b=>b.id).sort(),[3,5]);
});

test('two company subscriptions with the same name stay independent after cancellation',()=>{
 const a=app([]),start='2026-01-01';
 const rows=a.restoreBusinessExpenses([{...root,name:'Canva'},{...root,id:20,name:'Canva',recurrenceId:'20'}],start);
 const target=rows.find(b=>b.recurrenceId==='1'&&b.dueDate==='2026-12-10');
 const after=a.restoreBusinessExpenses(a.deleteBillOccurrence(rows,target.id,true,start),start);
 assert.equal(after.filter(b=>b.recurrenceId==='1'&&b.dueDate>='2026-12').length,0);
 assert.equal(after.filter(b=>b.recurrenceId==='20').length,rows.filter(b=>b.recurrenceId==='20').length);
 assert.equal(after.filter(b=>b.recurrenceId==='1'&&b.dueDate<'2026-12').length,3);
});

for (const mode of ['personal','business']) test(mode+' reactivation updates open months and future years, keeping payments',()=>{
 const paid={...child,id:3,status:'paga',paidAmount:123,dueDate:'2026-12-10'};
 const a=app([root,child,paid,{...child,id:4,dueDate:'2026-11-10'}]);
 a.workspaceMode=mode;
 a.setBusiness=fn=>{a.bills=fn({expenses:a.bills}).expenses};
 a.handleSaveBill({...child,expectedAmount:199.99,dueDate:'2026-10-31'},true);
 assert.equal(a.bills.find(x=>x.id===4).dueDate,'2026-11-30');
 assert.equal(a.bills.find(x=>x.id===4).expectedAmount,199.99);
 assert.equal(a.bills.find(x=>x.id===3).paidAmount,123);
 assert.equal(a.bills.find(x=>x.id===3).dueDate,'2026-12-10');
 assert.equal(a.bills.find(x=>x.id===1).expectedAmount,150);
 a.getTodayKey=()=> '2027-01-01';
 const next=a.ensureFixedBillInstances(JSON.parse(JSON.stringify(a.bills)),'2026-01-01');
 assert.equal(next.find(x=>x.dueDate==='2028-02-29').expectedAmount,199.99);
 assert.ok(next.some(x=>x.dueDate==='2028-03-31'));
});

test('saving disabled first and reactivating later keeps one series and paid months',()=>{
 const a=app([root,child,{...child,id:3,dueDate:'2026-12-10',status:'paga',paidAmount:120}]);
 a.handleSaveBill({...child,fixed:false});
 const paused=a.bills.find(b=>b.id===2);
 a.handleSaveBill({...paused,fixed:true,repeatMonths:'indefinido',dueDate:'2026-10-15',expectedAmount:210},true);
 assert.equal(a.bills.filter(b=>b.dueDate.startsWith('2026-12')).length,1);
 assert.equal(a.bills.find(b=>b.dueDate==='2026-11-15').expectedAmount,210);
});
