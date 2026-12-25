// Run with node --test scripts/integration-stock.cjs after building the backend.
// Requires mongodb-memory-server 10 on NODE_PATH. Never use an external database.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
let server, db, orders, adjustments, procurement, territoryId;
before(async () => {
  server = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
  process.env.DATABASE_URL = server.getUri('stock_test');
  process.env.JWT_ACCESS_SECRET = 'local-test';
  process.env.JWT_REFRESH_SECRET = 'local-test-refresh';
  db = require('../dist/utils/prisma').default;
  orders = require('../dist/services/orderService').orderService;
  adjustments = require('../dist/services/stockAdjustmentService').stockAdjustmentService;
  procurement = require('../dist/services/purchaseOrderService').purchaseOrderService;
  require('../dist/services/auditLogService').auditLogService.recordAuditEvent = async () => {};
  territoryId = (await db.territory.create({ data: { name: 'Test' } })).id;
});
after(async () => { await db?.$disconnect(); await server?.stop(); });
beforeEach(async () => {
  for (const table of ['deliveryCollection','order','stockAdjustment','inventoryBatch','purchaseOrder','productBatch','product','mutationReceipt','journalTransaction','treasuryDeposit','financialAccount','client','reportJob']) {
    await db[table].deleteMany();
  }
});
const lot = (batchNumber, fields = {}) => db.inventoryBatch.create({ data: {
  batchNumber, brandName: 'Sample', genericName: 'Generic', skuCode: 'SKU-1', category: 'Test',
  mfgDate: '2020-01-01', expiryDate: '2090-01-01', availableUnits: 5,
  warehouseBin: 'A', storageCondition: 'Ambient', unitPrice: 10, ...fields,
}});
const balances = async () => (await db.inventoryBatch.findMany({orderBy:{batchNumber:'asc'}})).map(b => b.availableUnits);
const input = (quantity, description = 'Sample') => ({
  orderNumber: 'SO-1', contactNo: '01700000000', pharmacyName: 'Test', territoryId, assignedMio: 'Officer',
  itemsDetail: [{ description, quantity, unitCost: 10, total: quantity * 10 }], orderValue: quantity * 10,
  discountAmount: 0, deliveryMethod: 'Sales Representative',
});
test('AK-01 expired, invalid and quarantined stock cannot cover a shortage', async () => {
  await lot('A',{expiryDate:'2021-01-01'});
  await lot('B',{warehouseBin:'Q-1'});
  await lot('C',{expiryDate:'2090-02-31'});
  await lot('D',{availableUnits:2});
  await assert.rejects(orders.createOrder(input(5)), /Insufficient stock/);
  assert.deepEqual(await balances(),[5,5,5,2]);
  assert.equal(await db.order.count(),0);
  assert.equal(await db.deliveryCollection.count(),0);
});
test('AK-03 no substring or generic substitutions and no ambiguous brand', async () => {
  await lot('A',{brandName:'Sample Plus'});
  for(const name of ['Sample','Generic']) await assert.rejects(orders.createOrder(input(1,name)));
  await lot('B',{brandName:'Sample Plus',skuCode:'SKU-2'});
  await assert.rejects(orders.createOrder(input(1,'Sample Plus')), /ambiguous/i);
  await orders.createOrder(input(1,'SKU-2'));
  assert.deepEqual(await balances(),[5,4]);
});
test('AK-02 FEFO split survives quantity edits and repeated cancellation', async () => {
  await lot('A',{expiryDate:'2095-01-01'});
  await lot('B',{availableUnits:2});
  const order = await orders.createOrder(input(5));
  assert.deepEqual(await balances(),[2,0]);
  await orders.updateOrder(order.id,input(3));
  assert.deepEqual(await balances(),[4,0]);
  await orders.updateOrder(order.id,input(6));
  assert.deepEqual(await balances(),[1,0]);
  await orders.updateOrderStatus(order.id,'Cancelled');
  await orders.updateOrderStatus(order.id,'Cancelled');
  assert.deepEqual(await balances(),[5,2]);
});
test('AK-02 a missing original lot aborts all returns', async () => {
  const a = await lot('A',{availableUnits:1});
  await lot('B');
  const order = await orders.createOrder(input(3));
  await db.inventoryBatch.delete({where:{id:a.id}});
  await assert.rejects(orders.updateOrderStatus(order.id,'Cancelled'));
  assert.deepEqual(await balances(),[3]);
  assert.equal((await db.order.findUnique({where:{id:order.id}})).status,'FEFO Allocated');
});
test('AK-07 receipt requires the printed batch and real dates', async () => {
  const po = await db.purchaseOrder.create({data:{poNumber:'PO',poDate:'2026-01-01',status:'Approved',
    wholesalerName:'Test',items:[{no:1,drugName:'Sample',quantityOrdered:10,unitCostBDT:2,totalCostBDT:20}]}});
  const receive = fields => procurement.receiveStock(po.id,{updateInventoryBatches:true,receivedItems:[
    {drugName:'Sample',quantityToReceive:2,batchNumber:'B',mfgDate:'2020-01-01',expiryDate:'2090-01-01',...fields}]});
  for(const bad of [{batchNumber:' '},{mfgDate:undefined},{expiryDate:undefined},{expiryDate:'2025-02-30'},
    {expiryDate:'2021-01-01'},{mfgDate:'2091-01-01'}]) await assert.rejects(receive(bad));
  assert.deepEqual(await balances(),[]);
  await receive({});
  assert.deepEqual(await balances(),[2]);
});
async function pending() {
  await lot('A',{availableUnits:10});
  return db.stockAdjustment.create({data:{adjustmentRef:'A',date:'2026-01-01',skuCode:'SKU-1',
    batchNumber:'A',formulationName:'Sample',warehouseLocation:'A',type:'Test',quantity:-3,
    unitCostBDT:10,totalImpactBDT:-30,reasonCode:'test',authorizedBy:'test',approvalStatus:'Pending Review'}});
}
test('AK-09 approval cannot be reopened, edited or applied twice', async () => {
  const {id} = await pending();
  await adjustments.updateStatus(id,'Approved & Adjusted');
  await assert.rejects(adjustments.updateStatus(id,'Rejected'));
  await assert.rejects(adjustments.updateAdjustment(id,{approvalStatus:'Pending Review'}));
  await assert.rejects(adjustments.deleteAdjustment(id));
  await assert.rejects(adjustments.updateStatus(id,'Approved & Adjusted'), /final/);
  assert.deepEqual(await balances(),[7]);
});
test('AK-09 concurrent approvals only affect the batch once', async () => {
  const {id} = await pending();
  await Promise.allSettled([adjustments.updateStatus(id,'Approved & Adjusted'),
    adjustments.updateAdjustment(id,{approvalStatus:'Approved & Adjusted'})]);
  assert.deepEqual(await balances(),[7]);
  assert.equal((await db.stockAdjustment.findUnique({where:{id}})).approvalStatus,'Approved & Adjusted');
});
test('AK-09 shortage rolls back approval', async () => {
  const {id} = await pending();
  await assert.rejects(adjustments.updateAdjustment(id,{quantity:-12,approvalStatus:'Approved & Adjusted'}));
  assert.deepEqual(await balances(),[10]);
  assert.equal((await db.stockAdjustment.findUnique({where:{id}})).approvalStatus,'Pending Review');
});

test('AK-01 named quarantine bins stay excluded until release', async () => {
  const inv = require('../dist/services/inventoryService').inventoryService;
  const b = await lot('Q');
  await inv.quarantineBatch(b.id,'QUARANTINE','hold','Dock 1');
  await assert.rejects(orders.createOrder(input(2)), /Insufficient stock/);
  await inv.quarantineBatch(b.id,'RELEASE','verified','Shelf 2');
  await orders.createOrder(input(2));
  assert.deepEqual(await balances(),[3]);
});
test('AK-01 competing orders cannot both reserve the last units', async () => {
  await lot('A');
  const results = await Promise.allSettled(['SO-A','SO-B'].map(orderNumber =>
    orders.createOrder({...input(4),orderNumber})));
  assert.equal(results.filter(r => r.status === 'fulfilled').length,1);
  assert.deepEqual(await balances(),[1]);
  assert.equal(await db.deliveryCollection.count(),1);
});
test('AK-02 legacy orders without lot records never infer returns', async () => {
  await lot('A');
  const order = await orders.createOrder(input(2));
  await db.$runCommandRaw({update:'Order',updates:[{q:{_id:{$oid:order.id}},u:{$unset:{stockLots:''}}}]});
  await assert.rejects(orders.updateOrderStatus(order.id,'Cancelled'), /no batch allocation history/);
  assert.deepEqual(await balances(),[3]);
  assert.equal((await db.order.findUnique({where:{id:order.id}})).status,'FEFO Allocated');
});

test('retry-safe booking and bulk deposit, partial reversal, permissions and cancellation replay', async () => {
  const {collectionService} = require('../dist/services/collectionService');
  await lot('A',{availableUnits:10});
  await db.client.create({data:{clientCode:'C',pharmacyName:'Test',phone:'01700000000',territoryId}});
  const bank = await db.financialAccount.create({data:{accountTitle:'Test',category:'BANK',
    accountNumber:'01',institution:'Test',branch:'Test',accountClass:'Test'}});
  const key = {id:'sale1',bodyHash:'same'};
  const one = await orders.createOrder(input(2),undefined,key);
  assert.equal((await orders.createOrder(input(2),undefined,key)).id,one.id);
  await assert.rejects(orders.createOrder(input(3),undefined,{...key,bodyHash:'other'}),/different data/);
  await orders.createOrder({...input(3),orderNumber:'SO-2'});
  const data = {collectionIds:(await db.deliveryCollection.findMany()).map(c=>c.id),
    destinationType:'Bank Account',destinationName:'Test',financialAccountId:bank.id};
  for(let i=0;i<2;i++) await collectionService.settleAndClearCollections(data,'Finance',{id:'deposit',bodyHash:'same'});
  await assert.rejects(orders.updateOrderStatus(one.id,'Cancelled'),/grant/);
  assert.equal((await db.financialAccount.findFirst()).balance,50);
  for(let i=0;i<2;i++) await orders.updateOrderStatus(one.id,'Cancelled',undefined,true);
  assert.equal((await db.financialAccount.findFirst()).balance,30);
  assert.equal((await db.client.findFirst()).outstandingBalanceBDT,30);
  assert.equal((await db.journalTransaction.count()),2);
  assert.equal((await db.journalTransaction.findFirst({where:{flowType:'OUTFLOW'}})).amount,20);
  assert.equal((await db.treasuryDeposit.aggregate({_sum:{amount:true}}))._sum.amount,30);
  assert.deepEqual(await balances(),[7]);
  const row = await db.deliveryCollection.findFirst({where:{orderId:one.id}});
  assert.equal(row.totalInvoiceAmount,0);
  assert.ok(row.reversalRef);
  assert.equal((await collectionService.getCollectionMetrics()).totalRealizedBDT,30);
  assert.equal((await orders.getOrderStats()).grossValue,30);
});

test('backup round trip, tamper rejection and seven UTC dates retained', async () => {
  const {snapshot,seal,unseal,expired} = require('../dist/services/backup');
  const key = require('node:crypto').randomBytes(32);
  const row = await lot('ARCHIVE');
  const {data} = await snapshot(process.env.DATABASE_URL);
  const bytes = seal(data,key);
  const decoded = unseal(bytes,key);
  assert.ok(decoded.equals(data));
  const {BSON} = require('mongodb');
  const records = decoded.toString().trim().split('\n').map(s=>BSON.EJSON.parse(s));
  assert.ok(records.some(r=>r.document?._id?.toString()===row.id && r.document.batchNumber==='ARCHIVE'));
  bytes[bytes.length-1] ^= 1;
  assert.throws(()=>unseal(bytes,key));
  assert.deepEqual(expired(['ak-daily/2026-12-18.enc','ak-daily/2026-12-19.enc','other/file'],Date.parse('2026-12-25')),['ak-daily/2026-12-18.enc']);
});

test('only one report worker owns an eligible job and a failed dependency opens the circuit', async () => {
  const {runReport,dashboardReport} = require('../dist/services/reportQueue');
  const {dashboardService} = require('../dist/services/dashboardService');
  const original = dashboardService.getDashboardTelemetry;
  const id = 'dashboard-v1';
  await db.reportJob.create({data:{id,state:'pending',dueAt:new Date(0)}});
  try {
    let calls=0;
    dashboardService.getDashboardTelemetry = async()=>{calls++;return {count:1}};
    await Promise.allSettled([runReport(),runReport()]);
    assert.equal(calls,1);
    assert.equal((await dashboardReport()).count,1);
    dashboardService.getDashboardTelemetry = async()=>{throw Error('offline')};
    for(let i=0;i<3;i++){
      await db.reportJob.update({where:{id},data:{dueAt:new Date(0)}});
      await assert.rejects(runReport(),/offline/);
    }
    assert.equal((await db.reportJob.findUnique({where:{id}})).state,'open');
    assert.equal(await runReport(),undefined);
  } finally {dashboardService.getDashboardTelemetry=original}
});
