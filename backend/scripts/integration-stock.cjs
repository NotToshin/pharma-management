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
  for (const table of ['deliveryCollection','order','stockAdjustment','inventoryBatch','purchaseOrder','productBatch','product']) {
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
