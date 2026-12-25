const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

// Isolated database stubs: these tests never connect to MongoDB.
process.env.DATABASE_URL = 'mongodb://localhost:27017/order-edit-tests';
process.env.JWT_SECRET = 'order-edit-test-secret';
process.env.JWT_ACCESS_SECRET = 'order-edit-test-access';
process.env.JWT_REFRESH_SECRET = 'order-edit-test-refresh';
global.prisma = { $transaction: async () => { throw new Error('Unexpected transaction'); } };
const prisma = require('../dist/utils/prisma').default;
const { orderService } = require('../dist/services/orderService');
const { auditLogService } = require('../dist/services/auditLogService');
const batches = require('../dist/services/productBatchService');
const { createOrderSchema, updateOrderSchema } = require('../dist/validations/orderValidation');
const id = '000000000000000000000001';
const territoryId = '000000000000000000000002';
let state;
let stockWrites;
const input = (overrides = {}) => ({
  pharmacyName: 'Test Pharmacy', territoryId, territory: 'Test Territory', assignedMio: 'Officer',
  contactNo: '01700 123456',
  itemsDetail: [{ description: 'Product A', quantity: 5, unitCost: 20, total: 100 }],
  discountPercent: 0, comments: 'Corrected', deliveryMethod: 'Sales Representative', ...overrides,
});

beforeEach(() => {
  stockWrites = 0;
  state = {
    order: { id, orderNumber: 'SO-TEST', invoiceNumber: 'INV-TEST', challanNumber: 'DC-TEST',
      orderDate: '2026-11-16', status: 'FEFO Allocated', pharmacyName: 'Test Pharmacy',
      territoryId, territory: 'Test Territory', assignedMio: 'Officer', paymentTerms: '30 days',
      itemsDetail: [{ no: 1, description: 'Product A', quantity: 5, unitCost: 20, total: 100 }],
      stockLots: [{ description: 'product a', batchId: 'batch-a', batchNumber: 'LOT-A', productKey: JSON.stringify([null, 'sku-a', 'product a', 'generic']), quantity: 5 }],
      orderValue: 100, paidAmount: 0, discount: 0 },
    stock: [{ id: 'batch-a', skuCode: 'SKU-A', batchNumber: 'LOT-A', genericName: 'Generic', brandName: 'Product A', availableUnits: 20, expiryDate: '2030-01-01', warehouseBin: 'A1' }],
    clients: [{ id: 'client-a', pharmacyName: 'Test Pharmacy', outstandingBalanceBDT: 100 }],
    collections: [],
  };
  mock.method(auditLogService, 'recordAuditEvent', async () => undefined);
  mock.method(batches, 'mirrorBatchQuantity', async () => undefined);
  mock.method(prisma, '$transaction', async callback => {
    const draft = structuredClone(state);
    const result = await callback({
      order: {
        findUnique: async () => draft.order,
        update: async ({ data }) => (draft.order = { ...draft.order, ...data }),
      },
      territory: { findUnique: async () => ({ id: territoryId, name: 'Test Territory', status: 'Active' }) },
      deliveryCollection: { findMany: async () => draft.collections, findFirst: async () => null, updateMany: async () => ({ count: 0 }) },
      inventoryBatch: {
        findMany: async ({ where }) => draft.stock.filter(batch => where.OR.some(filter =>
          filter.id?.in.includes(batch.id) || batch.brandName.toLowerCase() === filter.brandName?.equals
        )).map(batch => ({ ...batch })),
        update: async ({ where, data }) => {
          stockWrites++;
          const batch = draft.stock.find(batch => batch.id === where.id);
          batch.availableUnits += (data.availableUnits.increment || 0) - (data.availableUnits.decrement || 0);
          return batch;
        },
      },
      client: {
        findMany: async ({ where }) => draft.clients.filter(client => client.pharmacyName.toLowerCase() === where.pharmacyName.equals.toLowerCase()),
        update: async ({ where, data }) => {
          const client = draft.clients.find(client => client.id === where.id);
          client.outstandingBalanceBDT += data.outstandingBalanceBDT.increment;
          return client;
        },
      },
    });
    state = draft;
    return result;
  });
});
afterEach(() => mock.restoreAll());

test('price and discount edits recalculate totals, adjust receivables and preserve invoice identity without allocating stock again', async () => {
  const saved = await orderService.updateOrder(id, input({
    itemsDetail: [{ description: 'Product A', quantity: 5, unitCost: 30, total: 1 }], discountPercent: 10,
  }));
  assert.equal(saved.itemsDetail[0].total, 150);
  assert.equal(saved.discount, 15);
  assert.equal(saved.orderValue, 135);
  assert.equal(saved.contactNo, '01700 123456');
  assert.equal(state.clients[0].outstandingBalanceBDT, 135);
  assert.equal(stockWrites, 0);
  for (const [field, value] of Object.entries({ orderNumber: 'SO-TEST', invoiceNumber: 'INV-TEST', challanNumber: 'DC-TEST', orderDate: '2026-11-16', paymentTerms: '30 days', status: 'FEFO Allocated' })) {
    assert.equal(saved[field], value);
  }
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 1);
});

test('fixed-amount discounts are applied exactly and cannot exceed the subtotal', async () => {
  const saved = await orderService.updateOrder(id, input({ discountPercent: undefined, discountAmount: 25 }));
  assert.equal(saved.discount, 25);
  assert.equal(saved.orderValue, 75);
  await assert.rejects(
    orderService.updateOrder(id, input({ discountPercent: undefined, discountAmount: 101 })),
    /cannot exceed the order subtotal/
  );
});

test('increased quantity consumes only the extra units across FEFO batches and mirrors their quantities', async () => {
  state.stock[0].availableUnits = 2;
  state.stock.push({ ...state.stock[0], id: 'batch-b', availableUnits: 10, expiryDate: '2031-01-01' });
  await orderService.updateOrder(id, input({ itemsDetail: [{ description: 'Product A', quantity: 9, unitCost: 20 }] }));
  assert.deepEqual(state.stock.map(batch => batch.availableUnits), [0, 8]);
  assert.equal(batches.mirrorBatchQuantity.mock.callCount(), 2);
  assert.equal(state.order.orderValue, 180);
});

test('reducing a quantity returns only the difference to a single unambiguous batch', async () => {
  await orderService.updateOrder(id, input({ itemsDetail: [{ description: 'Product A', quantity: 2, unitCost: 20 }] }));
  assert.equal(state.stock[0].availableUnits, 23);
  assert.equal(state.clients[0].outstandingBalanceBDT, 40);
});

test('split duplicate product rows do not allocate stock twice', async () => {
  await orderService.updateOrder(id, input({ itemsDetail: [
    { description: 'Product A', quantity: 2, unitCost: 20 },
    { description: 'Product A', quantity: 3, unitCost: 20 },
  ] }));
  assert.equal(stockWrites, 0);
  assert.equal(state.order.orderValue, 100);
});

test('insufficient stock rolls back earlier stock changes and leaves the order and balance intact', async () => {
  state.stock.push({ id: 'batch-b', skuCode: 'SKU-B', batchNumber: 'LOT-B', genericName: 'Other', brandName: 'Product B', availableUnits: 1, expiryDate: '2030-01-01', warehouseBin: 'A1' });
  const prior = structuredClone(state);
  await assert.rejects(orderService.updateOrder(id, input({ itemsDetail: [
    { description: 'Product A', quantity: 6, unitCost: 20 },
    { description: 'Product B', quantity: 2, unitCost: 20 },
  ] })), /Insufficient stock/);
  assert.equal(stockWrites, 0, 'validate every line before writing stock');
  assert.deepEqual(state, prior);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 0);
});

test('ambiguous historical batch returns are rejected without modifying stock', async () => {
  delete state.order.stockLots;
  state.stock.push({ ...state.stock[0], id: 'batch-b' });
  await assert.rejects(orderService.updateOrder(id, input({ itemsDetail: [{ description: 'Product A', quantity: 2, unitCost: 20 }] })), /no batch allocation history/);
  assert.equal(stockWrites, 0);
});

test('expired and quarantined stock cannot supply extra order quantities', async () => {
  state.stock[0].expiryDate = '2000-01-01';
  state.stock.push({ ...state.stock[0], id: 'batch-b', expiryDate: '2030-01-01', warehouseBin: 'Q-1' });
  await assert.rejects(orderService.updateOrder(id, input({ itemsDetail: [{ description: 'Product A', quantity: 6, unitCost: 20 }] })), /Insufficient stock/);
  assert.equal(stockWrites, 0);
});

test('recorded collections prevent undercutting paid amounts or changing the pharmacy', async () => {
  state.collections = [{ amountCollected: 80 }];
  await assert.rejects(orderService.updateOrder(id, input({ discountPercent: 50 })), /less than the amount already collected/);
  await assert.rejects(orderService.updateOrder(id, input({ pharmacyName: 'Other Pharmacy' })), /cannot be moved/);
  const saved = await orderService.updateOrder(id, input());
  assert.equal(saved.paidAmount, 80);
  assert.equal(saved.paymentStatus, 'PARTIALLY_PAID');
});

test('moving an unpaid order transfers the receivable to the new pharmacy', async () => {
  state.clients.push({ id: 'client-b', pharmacyName: 'Other Pharmacy', outstandingBalanceBDT: 40 });
  await orderService.updateOrder(id, input({ pharmacyName: 'Other Pharmacy' }));
  assert.deepEqual(state.clients.map(client => client.outstandingBalanceBDT), [0, 140]);
});

test('missing and cancelled orders cannot be edited', async () => {
  state.order.status = 'Cancelled';
  await assert.rejects(orderService.updateOrder(id, input()), /Cancelled orders/);
  state.order = null;
  await assert.rejects(orderService.updateOrder(id, input()), /Order not found/);
});

test('validation rejects empty items, invalid quantities, negative prices, excessive discounts and identity/status overrides', () => {
  for (const overrides of [
    { itemsDetail: [] }, { itemsDetail: [{ description: 'Product A', quantity: 0, unitCost: 1 }] },
    { itemsDetail: [{ description: 'Product A', quantity: 1.5, unitCost: 1 }] },
    { itemsDetail: [{ description: 'Product A', quantity: 1, unitCost: -1 }] },
    { itemsDetail: [{ description: 'Product A', quantity: 1, unitCost: 0 }] },
    { discountPercent: 101 }, { invoiceNumber: 'REPLACED' }, { status: 'Cancelled' }, { orderValue: 1 },
  ]) assert.equal(updateOrderSchema.safeParse({ params: { id }, body: input(overrides) }).success, false);
  assert.equal(updateOrderSchema.safeParse({ params: { id }, body: input() }).success, true);
  assert.equal(updateOrderSchema.safeParse({ params: { id }, body: input({ discountAmount: 10 }) }).success, false);
  assert.equal(updateOrderSchema.safeParse({ params: { id }, body: input({ discountPercent: undefined }) }).success, false);
  assert.equal(updateOrderSchema.safeParse({ params: { id }, body: input({ discountPercent: undefined, discountAmount: 10 }) }).success, true);
});

test('the edit route requires authentication and Sales Orders edit permission before validation or writes', async () => {
  const router = require('../dist/routes/orderRoutes').default;
  const authLayer = router.stack.find(layer => !layer.route && typeof layer.handle === 'function');
  const route = router.stack.find(layer => layer.route?.path === '/:id' && layer.route.methods.patch).route;
  const run = (middleware, req) => new Promise(resolve => middleware(req, {}, resolve));

  // Authentication is router-level (`router.use(authGuard)`), so it is not part
  // of the per-route stack any more.
  const missingAuth = await run(authLayer.handle, { headers: {}, cookies: {} });
  assert.equal(missingAuth.statusCode, 401);

  const permissionLayer = route.stack[0].handle;
  const forbidden = await run(permissionLayer, { user: { role: { code: 'VIEWER', permissions: [{ module: 'Sales Orders', read: true, edit: false }] } } });
  assert.equal(forbidden.statusCode, 403);
  const allowed = await run(permissionLayer, { user: { role: { code: 'EDITOR', permissions: [{ module: 'Sales Orders', edit: true }] } } });
  assert.equal(allowed, undefined);
});

test('create and edit require contact numbers as strings without imposing a phone pattern', () => {
  for (const schema of [createOrderSchema, updateOrderSchema]) {
    for (const contactNo of [undefined, '', '   ', 1700123456]) {
      assert.equal(schema.safeParse({ params: { id }, body: input({ contactNo }) }).success, false);
    }
    const parsed = schema.parse({ params: { id }, body: input({ contactNo: '  +880 1700-123456 ext 2  ' }) });
    assert.equal(parsed.body.contactNo, '+880 1700-123456 ext 2');
  }
});

test('creating an order persists a fixed discount amount independently of percentage', async () => {
  mock.method(prisma, '$transaction', async callback => callback({
    order: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id, ...data }),
    },
    deliveryCollection: { create: async ({ data }) => ({ id: "collection-a", ...data }), updateMany: async () => ({ count: 0 }) },
    territory: { findUnique: async () => ({ id: territoryId, name: 'Test Territory', status: 'Active' }) },
    client: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    mioZoneAllocation: { findMany: async () => [] },
    territoryTarget: { findMany: async () => [] },
  }));
  const created = await orderService.createOrder({
    ...input(), orderNumber: 'SO-DISCOUNT', itemsDetail: [],
    discountPercent: undefined, discountAmount: 25, orderValue: 75,
  });
  assert.equal(created.discount, 25);
  assert.equal(created.orderValue, 75);
});

test('creating an order persists its contact number independently of the client master', async () => {
  mock.method(prisma, '$transaction', async callback => callback({
    order: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id, ...data }),
    },
    deliveryCollection: { create: async ({ data }) => ({ id: "collection-a", ...data }), updateMany: async () => ({ count: 0 }) },
    territory: { findUnique: async () => ({ id: territoryId, name: 'Test Territory', status: 'Active' }) },
    client: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    mioZoneAllocation: { findMany: async () => [] },
    territoryTarget: { findMany: async () => [] },
  }));
  const created = await orderService.createOrder({ ...input(), orderNumber: 'SO-CONTACT', itemsDetail: [], contactNo: '  01700 123456  ' });
  assert.equal(created.contactNo, '01700 123456');
});

test('creating an order allocates FEFO stock once per touched batch with atomic decrements and audits after commit', async () => {
  const stock = [
    { id: 'batch-a', brandName: 'Product A', warehouseBin: 'A', batchNumber: 'LOT-A', genericName: 'Paracetamol', skuCode: 'SKU-A', availableUnits: 3, expiryDate: '2030-01-01' },
    { id: 'batch-b', brandName: 'Product A', warehouseBin: 'A', batchNumber: 'LOT-B', genericName: 'Paracetamol', skuCode: 'SKU-A', availableUnits: 10, expiryDate: '2031-01-01' },
  ];
  const updates = [];
  const mirrors = [];
  const clientUpdates = [];
  let transactionOptions;
  let committed = false;
  let auditAfterCommit = false;
  let inventoryQueries = 0;
  let attributionQueries = 0;

  mock.method(batches, 'mirrorBatchQuantity', async (_db, batchId, quantity) => {
    mirrors.push({ batchId, quantity });
  });
  mock.method(auditLogService, 'recordAuditEvent', async () => {
    auditAfterCommit = committed;
  });
  mock.method(prisma, '$transaction', async (callback, options) => {
    transactionOptions = options;
    const result = await callback({
      order: {
        findUnique: async () => null,
        create: async ({ data }) => ({ id, ...data }),
      },
      deliveryCollection: { create: async ({ data }) => ({ id: "collection-a", ...data }), updateMany: async () => ({ count: 0 }) },
    territory: { findUnique: async () => ({ id: territoryId, name: 'Test Territory', status: 'Active' }) },
      client: {
        findMany: async () => [{ id: 'client-a', pharmacyName: 'Test Pharmacy', territoryId, territory: 'Test Territory', assignedMio: 'Officer' }],
        updateMany: async args => { clientUpdates.push(args); return { count: 1 }; },
      },
      mioZoneAllocation: { findMany: async () => { attributionQueries++; return []; } },
      territoryTarget: { findMany: async () => { attributionQueries++; return []; } },
      inventoryBatch: {
        findMany: async () => {
          inventoryQueries++;
          return stock.map(batch => ({ ...batch }));
        },
        update: async ({ where, data }) => {
          const batch = stock.find(item => item.id === where.id);
          const decrement = data.availableUnits.decrement;
          batch.availableUnits -= decrement;
          updates.push({ id: where.id, decrement });
          return { ...batch };
        },
      },
    });
    committed = true;
    return result;
  });

  const created = await orderService.createOrder(input({
    orderNumber: 'SO-STOCK',
    itemsDetail: [{ description: 'Product A', quantity: 8, unitCost: 20, total: 160 }],
    orderValue: 160,
    totalBoxes: 8,
  }));

  assert.deepEqual(transactionOptions, { maxWait: 10000, timeout: 15000 });
  assert.equal(created.orderValue, 160);
  assert.equal(inventoryQueries, 1);
  assert.equal(attributionQueries, 0);
  assert.deepEqual(updates, [
    { id: 'batch-a', decrement: 3 },
    { id: 'batch-b', decrement: 5 },
  ]);
  assert.deepEqual(stock.map(batch => batch.availableUnits), [0, 5]);
  assert.deepEqual(mirrors, [
    { batchId: 'batch-a', quantity: 0 },
    { batchId: 'batch-b', quantity: 5 },
  ]);
  assert.equal(clientUpdates.length, 1);
  assert.deepEqual(clientUpdates[0].where, { id: { in: ['client-a'] } });
  assert.equal(clientUpdates[0].data.outstandingBalanceBDT.increment, 160);
  assert.equal(auditAfterCommit, true);
});

test('split product rows deduct each touched batch exactly once', async () => {
  const stock = [
    { id: 'batch-a', brandName: 'Product A', warehouseBin: 'A', batchNumber: 'LOT-A', genericName: 'Paracetamol', skuCode: 'SKU-A', availableUnits: 10, expiryDate: '2030-01-01' },
  ];
  const updates = [];
  const mirrors = [];

  mock.method(batches, 'mirrorBatchQuantity', async (_db, batchId, quantity) => {
    mirrors.push({ batchId, quantity });
  });
  mock.method(prisma, '$transaction', async callback => callback({
    order: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id, ...data }),
    },
    deliveryCollection: { create: async ({ data }) => ({ id: "collection-a", ...data }), updateMany: async () => ({ count: 0 }) },
    territory: { findUnique: async () => ({ id: territoryId, name: 'Test Territory', status: 'Active' }) },
    client: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    inventoryBatch: {
      findMany: async () => stock.map(batch => ({ ...batch })),
      update: async ({ where, data }) => {
        const batch = stock.find(item => item.id === where.id);
        const decrement = data.availableUnits.decrement;
        batch.availableUnits -= decrement;
        updates.push({ id: where.id, decrement });
        return { ...batch };
      },
    },
  }));

  await orderService.createOrder(input({
    orderNumber: 'SO-SPLIT',
    itemsDetail: [
      { description: 'Product A', quantity: 2, unitCost: 20 },
      { description: 'Product A', quantity: 3, unitCost: 20 },
    ],
  }));

  assert.deepEqual(updates, [{ id: 'batch-a', decrement: 5 }]);
  assert.deepEqual(mirrors, [{ batchId: 'batch-a', quantity: 5 }]);
});

test('stock deduction failures abort order creation and never audit a partial order', async () => {
  mock.method(prisma, '$transaction', async callback => callback({
    order: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id, ...data }),
    },
    deliveryCollection: { create: async ({ data }) => ({ id: "collection-a", ...data }), updateMany: async () => ({ count: 0 }) },
    territory: { findUnique: async () => ({ id: territoryId, name: 'Test Territory', status: 'Active' }) },
    client: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    inventoryBatch: {
      findMany: async () => [{ id: 'batch-a', brandName: 'Product A', warehouseBin: 'A', batchNumber: 'LOT-A', genericName: 'Paracetamol', skuCode: 'SKU-A', availableUnits: 10, expiryDate: '2030-01-01' }],
      update: async () => ({ id: 'batch-a', availableUnits: -1 }),
    },
  }));

  await assert.rejects(
    orderService.createOrder(input({ orderNumber: 'SO-ROLLBACK' })),
    /Stock changed/
  );
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 0);
});

test('an unresolved MIO reads only the assigned territory instead of every attribution source', async () => {
  let allocationQuery;
  let targetQuery;

  mock.method(prisma, '$transaction', async callback => callback({
    order: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id, ...data }),
    },
    deliveryCollection: { create: async ({ data }) => ({ id: "collection-a", ...data }), updateMany: async () => ({ count: 0 }) },
    territory: { findUnique: async () => ({ id: territoryId, name: 'Test Territory', status: 'Active' }) },
    client: {
      findMany: async () => [{ id: 'client-a', pharmacyName: 'Test Pharmacy', territoryId, territory: 'Test Territory', assignedMio: null }],
      updateMany: async () => ({ count: 1 }),
    },
    mioZoneAllocation: {
      findMany: async args => {
        allocationQuery = args;
        return [{ id: 'allocation-a', territoryId, territory: 'Test Territory', mioName: 'Scoped Officer' }];
      },
    },
    territoryTarget: {
      findMany: async args => {
        targetQuery = args;
        return [];
      },
    },
  }));

  const created = await orderService.createOrder(input({
    orderNumber: 'SO-ATTRIBUTION',
    assignedMio: '',
    itemsDetail: [],
  }));

  assert.equal(created.assignedMio, 'Scoped Officer');
  assert.equal(allocationQuery.where.OR[0].territoryId, territoryId);
  assert.equal(allocationQuery.where.OR[1].AND[1].territory.equals, 'Test Territory');
  assert.equal(targetQuery.where.OR[0].territoryId, territoryId);
});

