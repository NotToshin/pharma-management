const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

// In-memory stubs: no operational database or secrets are used.
process.env.DATABASE_URL = 'mongodb://localhost:27017/invoice-collection-tests';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_ACCESS_SECRET = 'test-access';
process.env.JWT_REFRESH_SECRET = 'test-refresh';
global.prisma = { $transaction: async () => {}, deliveryCollection: {}, order: {}, client: {} };
const prisma = require('../dist/utils/prisma').default;
const { collectionService } = require('../dist/services/collectionService');
const { orderService } = require('../dist/services/orderService');
const { auditLogService } = require('../dist/services/auditLogService');

let state;
let failRegister;
let transactionOptions;
let correctAmounts;
let missCorrection;
const orderId = '000000000000000000000001';
const territoryId = '000000000000000000000002';

const invoiceRow = (overrides = {}) => ({
  id: 'auto', receiptNo: 'AKP-INV-SO-2026-0001', invoiceNo: 'INV-2026-0001', orderId,
  clientCode: 'CL-1', chemistName: 'Pharmacy A', territory: 'Station A', territoryId,
  salesRepName: 'Officer', totalInvoiceAmount: 1000, amountCollected: 1000, dueAmountRemaining: 0,
  collectionDate: '30 Nov 2026', paymentMethod: 'Cash', status: 'Pending Vault Clearance', notes: '', ...overrides,
});

function matchesReceipt(receiptNo, condition) {
  if (!condition) return true;
  if (typeof condition === 'string') return receiptNo === condition;
  if (condition.startsWith) return receiptNo.startsWith(condition.startsWith);
  if (condition.not?.startsWith) return !receiptNo.startsWith(condition.not.startsWith);
  return true;
}

function database(draft) {
  return {
    $runCommandRaw: correctAmounts,
    order: {
      findUnique: async ({ where }) => where.orderNumber ? null : draft.order,
      create: async ({ data }) => (draft.order = { id: orderId, paidAmount: 0, paymentStatus: 'UNPAID', ...data }),
      update: async ({ data }) => (draft.order = { ...draft.order, ...data }),
    },
    territory: { findUnique: async () => ({ id: territoryId, name: 'Station A', status: 'Active' }) },
    client: {
      findMany: async () => [draft.client],
      updateMany: async ({ data }) => {
        draft.client.outstandingBalanceBDT += (data.outstandingBalanceBDT?.increment || 0) - (data.outstandingBalanceBDT?.decrement || 0);
        return { count: 1 };
      },
    },
    deliveryCollection: {
      findFirst: async ({ where }) => draft.receipts.find((item) =>
        (!where.id || item.id === where.id) &&
        (!where.orderId || item.orderId === where.orderId) &&
        matchesReceipt(item.receiptNo, where.receiptNo)
      ) || null,
      findMany: async ({ where }) => draft.receipts.filter((item) =>
        (!where.id?.in || where.id.in.includes(item.id)) &&
        matchesReceipt(item.receiptNo, where.receiptNo) &&
        (!where.status || item.status === where.status)
      ),
      create: async ({ data }) => {
        if (failRegister) throw new Error('register unavailable');
        const item = { id: 'receipt-' + draft.receipts.length, ...data };
        draft.receipts.push(item);
        return item;
      },
      update: async ({ where, data }) => {
        const item = draft.receipts.find((row) => row.id === where.id);
        Object.assign(item, data);
        return item;
      },
      updateMany: async ({ where, data }) => {
        const items = draft.receipts.filter((item) =>
          (!where.id?.in || where.id.in.includes(item.id)) &&
          matchesReceipt(item.receiptNo, where.receiptNo) &&
          (!where.orderId || item.orderId === where.orderId) &&
          (!where.status || item.status === where.status)
        );
        items.forEach((item) => Object.assign(item, data));
        return { count: items.length };
      },
    },
    financialAccount: {
      findFirst: async ({ where }) => {
        if (!where?.OR) return null;
        return draft.accounts.find((account) =>
          where.OR.some((condition) =>
            condition.accountTitle?.contains?.toLowerCase
              ? account.accountTitle.toLowerCase().includes(condition.accountTitle.contains.toLowerCase())
              : false
          )
        ) || null;
      },
      findUnique: async ({ where }) => draft.accounts.find((account) => account.id === where.id) || null,
      update: async ({ where, data }) => {
        const account = draft.accounts.find((item) => item.id === where.id);
        account.balance += data.balance.increment || 0;
        return account;
      },
    },
    journalTransaction: {
      count: async () => draft.journals.length,
      create: async ({ data }) => { draft.journals.push(data); return data; },
    },
    treasuryDeposit: { create: async ({ data }) => { draft.deposits.push(data); return data; } },
  };
}

beforeEach(() => {
  failRegister = false;
  missCorrection = false;
  transactionOptions = null;
  state = {
    order: { id: orderId, orderNumber: 'SO-2026-0001', invoiceNumber: 'INV-2026-0001',
      orderDate: '30 Nov 2026', pharmacyName: 'Pharmacy A', territory: 'Station A', territoryId,
      assignedMio: 'Officer', orderValue: 1000, paidAmount: 0, paymentStatus: 'UNPAID', status: 'FEFO Allocated',
      itemsDetail: [] },
    client: { id: 'client', clientCode: 'CL-1', pharmacyName: 'Pharmacy A', territoryId,
      territory: 'Station A', assignedMio: 'Officer', outstandingBalanceBDT: 1000 },
    receipts: [invoiceRow()],
    accounts: [
      { id: 'bank', category: 'BANK', accountTitle: 'Bank Account', balance: 0 },
      { id: 'cash', category: 'CASH', accountTitle: 'Cash Drawer', balance: 0 },
    ],
    journals: [], deposits: [],
  };
  mock.method(auditLogService, 'recordAuditEvent', async () => {});
  mock.method(prisma, '$transaction', async (callback, options) => {
    transactionOptions = options;
    const draft = structuredClone(state);
    correctAmounts = mock.fn(async ({ update, updates }) => {
      assert.equal(update, 'DeliveryCollection');
      assert.equal(updates.length, 1);
      const [{ q, u, multi }] = updates;
      assert.equal(multi, true);
      assert.deepEqual(u, [{ $set: { amountCollected: '$totalInvoiceAmount' } }]);
      if (missCorrection) return { ok: 1, n: 0 };
      const ids = q._id.$in.map(id => id.$oid);
      const rows = draft.receipts.filter(row => ids.includes(row.id));
      for (const row of rows) row.amountCollected = row.totalInvoiceAmount;
      return { ok: 1, n: rows.length };
    });
    const result = await callback(database(draft));
    state = draft;
    return result;
  });
  prisma.deliveryCollection.findFirst = async ({ where }) => {
    if (where.invoiceNo) {
      const target = String(where.invoiceNo.equals || "").toLowerCase();
      return state.receipts.find((item) =>
        item.invoiceNo.toLowerCase() === target &&
        (!where.id?.not || item.id !== where.id.not)
      ) || null;
    }
    return state.receipts.find((item) =>
      (!where.id || item.id === where.id) &&
      (!where.orderId || item.orderId === where.orderId) &&
      matchesReceipt(item.receiptNo, where.receiptNo)
    ) || null;
  };
  prisma.deliveryCollection.findMany = async ({ where }) => state.receipts.filter((item) =>
    (!where.status || item.status === where.status) &&
    matchesReceipt(item.receiptNo, where.receiptNo)
  );
  prisma.order.findFirst = async () => null;
  prisma.client.findMany = async ({ where }) => {
    const name = where.pharmacyName.equals;
    return [{ pharmacyName: name, territory: 'Station B', territoryId: null, assignedMio: 'Officer B' }];
  };
  prisma.deliveryCollection.update = async ({ where, data }) => {
    const item = state.receipts.find((row) => row.id === where.id);
    if (!item) throw new Error('receipt not found');
    Object.assign(item, data);
    return item;
  };
  prisma.order.findUnique = async () => state.order;
});

afterEach(() => mock.restoreAll());

test('sales booking creates one In Hand invoice for the full invoice amount', async () => {
  state.receipts = [];
  state.client.outstandingBalanceBDT = 0;
  const order = await orderService.createOrder({
    orderNumber: 'SO-2026-0001', pharmacyName: 'Pharmacy A', contactNo: '01700', territoryId,
    assignedMio: 'Officer', itemsDetail: [], orderValue: 1000,
  });
  assert.equal(state.receipts.length, 1);
  assert.equal(state.receipts[0].orderId, order.id);
  assert.equal(state.receipts[0].invoiceNo, order.invoiceNumber);
  assert.equal(state.receipts[0].status, 'Pending Vault Clearance');
  assert.equal(state.receipts[0].totalInvoiceAmount, 1000);
  assert.equal(state.receipts[0].amountCollected, 1000);
  assert.equal(state.receipts[0].dueAmountRemaining, 0);
  assert.equal(state.client.outstandingBalanceBDT, 1000);
  assert.equal(state.order.paidAmount, 0);
  assert.equal(state.accounts[0].balance, 0);
});

test('register failure rolls back the sales order and client balance', async () => {
  failRegister = true;
  const prior = structuredClone(state);
  await assert.rejects(orderService.createOrder({ orderNumber: 'SO-NEW', pharmacyName: 'Pharmacy A',
    contactNo: '01700', territoryId, assignedMio: 'Officer', itemsDetail: [], orderValue: 2000 }), /register unavailable/);
  assert.deepEqual(state, prior);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 0);
});

const settle = (accountId = 'bank', destinationType = 'Bank Account', destinationName = 'Bank Account') =>
  collectionService.settleAndClearCollections({
    collectionIds: ['auto'], destinationType, destinationName, financialAccountId: accountId,
  }, 'Finance');

test('settling an In Hand invoice deposits the full amount and closes it', async () => {
  await settle();
  assert.equal(state.receipts[0].status, 'Cleared & Deposited');
  assert.equal(state.receipts[0].amountCollected, 1000);
  assert.equal(state.receipts[0].dueAmountRemaining, 0);
  assert.equal(state.accounts[0].balance, 1000);
  assert.equal(state.journals.length, 1);
  assert.equal(state.deposits.length, 1);
  assert.equal(state.order.paidAmount, 0);
  assert.equal(state.client.outstandingBalanceBDT, 1000);
  await assert.rejects(settle(), /Only In Hand/);
});

test('settling multiple In Hand invoices uses one bulk update with a 15 second transaction budget', async () => {
  state.receipts.push(invoiceRow({
    id: 'auto2', receiptNo: 'AKP-INV-SO-2026-0002', invoiceNo: 'INV-2026-0002',
    totalInvoiceAmount: 500, amountCollected: 500,
  }));

  const result = await collectionService.settleAndClearCollections({
    collectionIds: ['auto', 'auto2'], destinationType: 'Bank Account',
    destinationName: 'Bank Account', financialAccountId: 'bank',
  }, 'Finance');

  assert.equal(result.clearedCount, 2);
  assert.equal(result.totalSettlementBDT, 1500);
  assert.equal(state.receipts.every(row => row.status === 'Cleared & Deposited'), true);
  assert.equal(state.accounts[0].balance, 1500);
  assert.equal(state.journals.length, 1);
  assert.equal(state.journals[0].amount, 1500);
  assert.equal(state.deposits.length, 1);
  assert.equal(correctAmounts.mock.callCount(), 0);
  assert.deepEqual(transactionOptions, { maxWait: 10000, timeout: 15000 });
});

test('settlement still records the full collected amount for a legacy In Hand row', async () => {
  state.receipts[0].amountCollected = 0;

  await settle();

  assert.equal(state.receipts[0].status, 'Cleared & Deposited');
  assert.equal(state.receipts[0].amountCollected, 1000);
});

test('nine legacy invoices reconcile in one command and credit the account once', async () => {
  const amounts = [2890, 2975, 2822, 2822, 1445, 1445, 3100, 3100, 3007];
  state.receipts = amounts.map((totalInvoiceAmount, i) => invoiceRow({
    id: String(i), receiptNo: 'AKP-INV-' + i, totalInvoiceAmount, amountCollected: 0,
  }));
  const data = {
    collectionIds: state.receipts.map(row => row.id), destinationType: 'Bank Account',
    destinationName: 'Bank Account', financialAccountId: 'bank',
  };
  await collectionService.settleAndClearCollections(data, 'Finance');
  assert.equal(correctAmounts.mock.callCount(), 1);
  assert.deepEqual(state.receipts.map(row => row.amountCollected), amounts);
  await assert.rejects(collectionService.settleAndClearCollections(data, 'Finance'), /Only In Hand/);
  assert.equal(state.accounts[0].balance, 23606);
  assert.equal(state.journals.length, 1);
  assert.equal(state.deposits.length, 1);
});

test('a missed legacy correction rolls back the entire settlement', async () => {
  missCorrection = true;
  state.receipts[0].amountCollected = 0;
  const prior = structuredClone(state);
  await assert.rejects(settle(), /Could not reconcile/);
  assert.deepEqual(state, prior);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 0);
});

test('zero-value and mismatched destination invoices cannot be settled', async () => {
  state.receipts[0].totalInvoiceAmount = 0;
  await assert.rejects(settle(), /greater than zero/);
  state.receipts[0].totalInvoiceAmount = 1000;
  await assert.rejects(settle('cash', 'Bank Account', 'Bank Account'), /does not match/);
  assert.equal(state.accounts[0].balance, 0);
  assert.equal(state.journals.length, 0);
});

test('In Hand invoice details and amount can be edited before settlement', async () => {
  const updated = await collectionService.updateInvoiceCollection('auto', {
    invoiceNo: 'INV-EDITED',
    chemistName: 'Pharmacy B',
    territory: 'Station B',
    salesRepName: 'Officer B',
    collectionDate: '01 Dec 2026',
    totalInvoiceAmount: 1250,
    notes: 'Amount corrected before deposit',
  }, 'Finance');
  assert.equal(state.receipts[0].status, 'Pending Vault Clearance');
  assert.equal(state.receipts[0].invoiceNo, 'INV-EDITED');
  assert.equal(state.receipts[0].totalInvoiceAmount, 1250);
  assert.equal(state.receipts[0].amountCollected, 1250);
  assert.equal(state.receipts[0].dueAmountRemaining, 0);
  assert.equal('dueAmountRemaining' in updated, false);
  assert.equal(state.order.paidAmount, 0);

  state.receipts[0].status = 'Cleared & Deposited';
  await assert.rejects(collectionService.updateInvoiceCollection('auto', { notes: 'late edit' }), /Only In Hand/);
});

test('register list returns invoice rows only and does not expose due fields', async () => {
  state.receipts.push(invoiceRow({ id: 'legacy', receiptNo: 'AKP-COL-2026-0001', amountCollected: 50 }));
  prisma.deliveryCollection.count = async ({ where }) => state.receipts.filter((row) => row.receiptNo.startsWith(where.receiptNo.startsWith)).length;
  prisma.deliveryCollection.findMany = async ({ where }) => state.receipts.filter((row) => row.receiptNo.startsWith(where.receiptNo.startsWith));
  prisma.order.findMany = async () => [{ id: orderId, status: state.order.status }];
  const result = await collectionService.getAllCollections({ page: '1', limit: '10' });
  assert.equal(result.meta.total, 1);
  assert.equal(result.collections.length, 1);
  assert.equal(result.collections[0].receiptNo, 'AKP-INV-SO-2026-0001');
  assert.equal('dueAmountRemaining' in result.collections[0], false);
  assert.equal(result.collections[0].orderStatus, 'FEFO Allocated');
});

test('invoice and settlement KPIs count each invoice once', async () => {
  state.receipts.push(invoiceRow({ id: 'paid', receiptNo: 'AKP-INV-SO-2026-0002', status: 'Cleared & Deposited', amountCollected: 500, totalInvoiceAmount: 500 }));
  state.receipts[0].amountCollected = 1000;
  prisma.deliveryCollection.aggregate = async ({ where }) => {
    const rows = state.receipts.filter((row) =>
      (!where.receiptNo?.startsWith || row.receiptNo.startsWith(where.receiptNo.startsWith)) &&
      (!where.status || (where.status.not ? row.status !== where.status.not : row.status === where.status))
    );
    return {
      _count: { id: rows.length },
      _sum: {
        totalInvoiceAmount: rows.reduce((sum, row) => sum + row.totalInvoiceAmount, 0),
        amountCollected: rows.reduce((sum, row) => sum + row.amountCollected, 0),
      },
    };
  };
  prisma.deliveryCollection.groupBy = async () => [{ territory: 'Station A', _count: { id: 2 }, _sum: { totalInvoiceAmount: 1500 } }];
  prisma.order.aggregate = async () => ({ _sum: { orderValue: 1500 } });
  prisma.order.count = async () => 2;
  const result = await collectionService.getCollectionMetrics();
  assert.equal(result.totalReceipts, 2);
  assert.equal(result.totalInvoices, 2);
  assert.equal(result.totalRealizedBDT, 500);
  assert.equal(result.totalPendingClearanceBDT, 1000);
  assert.equal(result.totalInvoicedBDT, 1500);
  assert.equal(result.pendingCount, 1);
  assert.equal(result.realizedCount, 1);
});

test('source order deletion is blocked while a register invoice exists', async () => {
  await assert.rejects(orderService.deleteOrder(orderId), /register entry/);
  assert.equal(state.receipts.length, 1);
});

test('cancelling a pending invoice closes the register row; deposited invoices require a settlement grant', async () => {
  state.order.itemsDetail = [];
  await orderService.updateOrderStatus(orderId, 'Cancelled');
  assert.equal(state.order.status, 'Cancelled');
  assert.equal(state.receipts[0].status, 'Bounced / Rejected');
  assert.equal(state.receipts[0].totalInvoiceAmount, 0);
  assert.equal(state.receipts[0].amountCollected, 0);

  state.order.status = 'FEFO Allocated';
  state.receipts[0].status = 'Cleared & Deposited';
  await assert.rejects(orderService.updateOrderStatus(orderId, 'Cancelled'), /already deposited/);
});

test('collection routes authenticate and enforce read/settlement grants', async () => {
  const router = require('../dist/routes/collectionRoutes').default;
  const run = (middleware, req) => new Promise(resolve => middleware(req, {}, resolve));
  const authError = await run(router.stack[0].handle, { headers: {}, cookies: {} });
  assert.equal(authError.statusCode, 401);

  for (const [path, method, grant] of [['/metrics', 'get', 'read'], ['/', 'get', 'read'], ['/:id', 'put', 'edit'], ['/settle', 'post', 'specialGranted']]) {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route;
    assert.equal((await run(route.stack[0].handle, { user: { role: { permissions: [] } } })).statusCode, 403);
    assert.equal(await run(route.stack[0].handle, { user: { role: { permissions: [{ module: 'Delivery Cash Collections', [grant]: true }] } } }), undefined);
  }
});
