const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL ||= 'mongodb://localhost:27017/payment-scope-tests';
process.env.JWT_ACCESS_SECRET ||= 'payment-scope-access';
process.env.JWT_REFRESH_SECRET ||= 'payment-scope-refresh';

const unexpected = async () => { throw new Error('Unexpected database operation in test'); };
global.prisma = {
  expenseVoucher: Object.fromEntries(
    ['findUnique', 'findFirst', 'findMany', 'count', 'create', 'update', 'updateMany', 'delete'].map(method => [method, unexpected])
  ),
  financialAccount: Object.fromEntries(
    ['findUnique', 'findFirst', 'update'].map(method => [method, unexpected])
  ),
  journalTransaction: Object.fromEntries(
    ['count', 'create'].map(method => [method, unexpected])
  ),
  journalTransactionFindMany: null,
  auditLog: { findMany: unexpected },
  systemUser: { findMany: unexpected },
  $transaction: unexpected,
};
global.prisma.journalTransaction.findMany = async () => [];

const prisma = require('../dist/utils/prisma').default;
const { paymentService } = require('../dist/services/paymentService');
const { resolveCreatorScope } = require('../dist/services/dataScopeService');
const { auditLogService } = require('../dist/services/auditLogService');
const { createVoucherSchema } = require('../dist/validations/paymentValidation');

const normalize = value => (value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const HIDDEN_ACCOUNT_FIELDS = [
  'fundingSource',
  'sourceDetail',
  'financialAccountId',
  'paymentMethod',
  'chequeNumber',
];
const voucher = (overrides = {}) => ({
  id: 'v1',
  voucherNo: 'AKP-EXP-TEST-0001',
  payeeName: 'Test Payee',
  payeeType: 'General / Other',
  category: 'Office & Administration',
  fundingSource: 'Cash Safe',
  sourceDetail: 'Head Office Cash Safe',
  financialAccountId: 'account-old',
  paymentMethod: 'Cash',
  chequeNumber: 'CHQ-1',
  amount: 100,
  paymentDate: '16 Dec 2026',
  status: 'Disbursed',
  preparedBy: 'Alice',
  approvedBy: null,
  approvedAt: null,
  disbursedBy: null,
  disbursedAt: null,
  createdAt: new Date('2026-12-16T00:00:00Z'),
  ...overrides,
});

const creatorFilter = where => {
  const clauses = Array.isArray(where?.AND) ? where.AND : [];
  for (const clause of clauses) {
    if (clause?.preparedBy?.equals) return clause.preparedBy.equals;
  }
  return null;
};

let vouchers;

beforeEach(() => {
  vouchers = [voucher()];

  mock.method(prisma.expenseVoucher, 'findMany', async (args = {}) => {
    const owner = creatorFilter(args.where);
    return vouchers.filter(item => !owner || normalize(item.preparedBy) === normalize(owner));
  });
  mock.method(prisma.expenseVoucher, 'count', async (args = {}) => {
    const owner = creatorFilter(args.where);
    return vouchers.filter(item => !owner || normalize(item.preparedBy) === normalize(owner)).length;
  });
  mock.method(prisma.expenseVoucher, 'findUnique', async ({ where }) => {
    if (where.id) return vouchers.find(item => item.id === where.id) || null;
    if (where.voucherNo) return vouchers.find(item => item.voucherNo === where.voucherNo) || null;
    return null;
  });
  mock.method(prisma.expenseVoucher, 'create', async ({ data }) => {
    const created = { id: `new-${vouchers.length + 1}`, ...data };
    vouchers.push(created);
    return created;
  });
  mock.method(prisma.expenseVoucher, 'update', unexpected);
  mock.method(prisma.expenseVoucher, 'delete', unexpected);
  mock.method(prisma.financialAccount, 'findUnique', unexpected);
  mock.method(prisma.financialAccount, 'findFirst', unexpected);
  mock.method(prisma.financialAccount, 'update', unexpected);
  mock.method(prisma.journalTransaction, 'count', unexpected);
  mock.method(prisma.journalTransaction, 'create', unexpected);
  mock.method(prisma, '$transaction', async callback => callback(prisma));
  mock.method(auditLogService, 'recordAuditEvent', async () => undefined);
});

afterEach(() => mock.restoreAll());

test('creator scope is unrestricted only for administrators and super administrators', () => {
  assert.deepEqual(
    resolveCreatorScope({
      name: 'Super Administrator',
      role: { code: 'SUPER_ADMIN', name: 'Super Administrator' },
    }),
    { unrestricted: true, ownerName: null }
  );
  assert.deepEqual(
    resolveCreatorScope({
      name: 'Administrator',
      role: { code: 'ADMIN', name: 'Administrator' },
    }),
    { unrestricted: true, ownerName: null }
  );
  assert.deepEqual(
    resolveCreatorScope({
      name: '  Yeasin  ',
      role: { code: 'MIO_FIELD', name: 'Medical Information Officer' },
    }),
    { unrestricted: false, ownerName: 'Yeasin' }
  );
  assert.deepEqual(
    resolveCreatorScope({
      name: 'Normal User',
      role: { code: 'USER', name: 'Normal User' },
    }),
    { unrestricted: false, ownerName: 'Normal User' }
  );
  assert.throws(() => resolveCreatorScope({ name: '', role: { code: 'USER', name: 'User' } }), /operator name/);
});

test('voucher lists and metrics exclude account details for creators but remain complete for administrators', async () => {
  vouchers = [
    voucher({ id: 'v1', voucherNo: 'AKP-EXP-TEST-0001', preparedBy: 'Alice', amount: 100 }),
    voucher({ id: 'v2', voucherNo: 'AKP-EXP-TEST-0002', preparedBy: 'Bob', amount: 200 }),
  ];

  const alice = { unrestricted: false, ownerName: 'alice' };
  const admin = { unrestricted: true, ownerName: null };

  const ownList = await paymentService.getAllVouchers({}, alice);
  const allList = await paymentService.getAllVouchers({}, admin);
  assert.deepEqual(ownList.vouchers.map(item => item.id), ['v1']);
  assert.equal(ownList.meta.total, 1);
  assert.deepEqual(allList.vouchers.map(item => item.id), ['v1', 'v2']);
  assert.equal(allList.meta.total, 2);
  for (const field of HIDDEN_ACCOUNT_FIELDS) {
    assert.equal(Object.hasOwn(ownList.vouchers[0], field), false, `creator response exposes ${field}`);
    assert.equal(Object.hasOwn(allList.vouchers[0], field), true, `admin response lost ${field}`);
  }

  const ownMetrics = await paymentService.getVoucherMetrics(alice);
  const allMetrics = await paymentService.getVoucherMetrics(admin);
  assert.equal(ownMetrics.totalVouchers, 1);
  assert.equal(ownMetrics.totalDisbursedBDT, 100);
  assert.deepEqual(ownMetrics.fundingSourceBreakdown, []);
  assert.equal(allMetrics.totalVouchers, 2);
  assert.equal(allMetrics.totalDisbursedBDT, 300);
  assert.ok(allMetrics.fundingSourceBreakdown.length > 0);
});

test('creator list queries cannot filter or search by hidden account fields', async () => {
  const alice = { unrestricted: false, ownerName: 'Alice' };
  const admin = { unrestricted: true, ownerName: null };

  await paymentService.getAllVouchers({ fundingSource: 'Cash Safe', search: 'CHQ-1' }, alice);
  const creatorArgs = prisma.expenseVoucher.findMany.mock.calls.at(-1).arguments[0];
  assert.equal(creatorArgs.where.fundingSource, undefined);
  assert.equal(JSON.stringify(creatorArgs.where).includes('chequeNumber'), false);
  assert.equal(JSON.stringify(creatorArgs.where).includes('sourceDetail'), false);

  await paymentService.getAllVouchers({ fundingSource: 'Cash Safe', search: 'CHQ-1' }, admin);
  const adminArgs = prisma.expenseVoucher.findMany.mock.calls.at(-1).arguments[0];
  assert.equal(adminArgs.where.fundingSource, 'Cash Safe');
  assert.equal(JSON.stringify(adminArgs.where).includes('chequeNumber'), true);
});

test('non-admin detail, update, and delete access is limited to the creator and pending records', async () => {
  vouchers = [voucher({ id: 'v1', preparedBy: 'Alice' })];
  const bob = { unrestricted: false, ownerName: 'Bob' };
  const admin = { unrestricted: true, ownerName: null };

  await assert.rejects(paymentService.getVoucherById('v1', bob), error => error.statusCode === 404);
  await assert.rejects(
    paymentService.updateVoucher('v1', { amount: 200 }, 'Bob', bob),
    error => error.statusCode === 404
  );
  await assert.rejects(
    paymentService.deleteVoucher('v1', 'Bob', bob),
    error => error.statusCode === 404
  );

  const adminVoucher = await paymentService.getVoucherById('v1', admin);
  assert.equal(adminVoucher.id, 'v1');
});

test('creators can edit pending basic fields but cannot change payment, status, or settled records', async () => {
  const alice = { unrestricted: false, ownerName: 'Alice' };
  vouchers = [voucher({ status: 'Pending Approval' })];

  await assert.rejects(
    paymentService.updateVoucher('v1', { fundingSource: 'Bank Account' }, 'Alice', alice),
    /Only an administrator can change payment/
  );
  await assert.rejects(
    paymentService.updateVoucher('v1', { status: 'Disbursed' }, 'Alice', alice),
    /Only an administrator can change payment/
  );

  prisma.expenseVoucher.update.mock.mockImplementation(async ({ data }) => ({
    ...vouchers[0],
    ...data,
  }));
  const updated = await paymentService.updateVoucher(
    'v1',
    { amount: 250, grossAmount: 250 },
    'Alice',
    alice
  );
  assert.equal(updated.amount, 250);
  for (const field of HIDDEN_ACCOUNT_FIELDS) {
    assert.equal(Object.hasOwn(updated, field), false);
  }

  vouchers = [voucher({ status: 'Disbursed' })];
  await assert.rejects(
    paymentService.updateVoucher('v1', { amount: 250 }, 'Alice', alice),
    /Only pending or rejected expenses can be edited/
  );
});

test('creators cannot delete approved or settled expenses', async () => {
  const alice = { unrestricted: false, ownerName: 'Alice' };
  vouchers = [voucher({ status: 'Disbursed' })];
  await assert.rejects(
    paymentService.deleteVoucher('v1', 'Alice', alice),
    /Only pending or rejected expenses can be deleted/
  );
});

test('creator deletion responses omit settlement account fields', async () => {
  const alice = { unrestricted: false, ownerName: 'Alice' };
  vouchers = [voucher({ status: 'Pending Approval' })];
  prisma.expenseVoucher.delete.mock.mockImplementation(async () => vouchers[0]);

  const deleted = await paymentService.deleteVoucher('v1', 'Alice', alice);
  for (const field of HIDDEN_ACCOUNT_FIELDS) {
    assert.equal(Object.hasOwn(deleted, field), false);
  }
});

test('only administrators can approve or settle an expense', async () => {
  const alice = { unrestricted: false, ownerName: 'Alice' };
  const admin = { unrestricted: true, ownerName: null };
  vouchers = [voucher({
    status: 'Pending Approval',
    fundingSource: 'Unassigned',
    sourceDetail: 'Pending settlement',
    financialAccountId: null,
    paymentMethod: null,
    chequeNumber: null,
    amount: 100,
  })];

  await assert.rejects(
    paymentService.authorizeVoucher(
      'v1',
      'disburse',
      { financialAccountId: 'account-1', paymentMethod: 'BEFTN / RTGS' },
      alice
    ),
    error => error.statusCode === 403
  );

  prisma.financialAccount.findUnique.mock.mockImplementation(async ({ where }) => ({
    id: where.id,
    accountTitle: 'Main Bank',
    category: 'BANK',
    balance: 1000,
  }));
  prisma.financialAccount.update.mock.mockImplementation(async ({ data }) => data);
  prisma.journalTransaction.count.mock.mockImplementation(async () => 4);
  prisma.journalTransaction.create.mock.mockImplementation(async ({ data }) => ({ id: 'journal-1', ...data }));
  prisma.expenseVoucher.update.mock.mockImplementation(async ({ data }) => ({
    ...vouchers[0],
    ...data,
  }));

  const settled = await paymentService.authorizeVoucher(
    'v1',
    'disburse',
    {
      financialAccountId: 'account-1',
      paymentMethod: 'BEFTN / RTGS',
      approverName: 'Admin User',
    },
    admin
  );
  assert.equal(settled.status, 'Disbursed');
  assert.equal(settled.financialAccountId, 'account-1');
  assert.equal(settled.fundingSource, 'Bank Account');
  assert.equal(settled.sourceDetail, 'Main Bank');
  assert.equal(settled.paymentMethod, 'BEFTN / RTGS');
  assert.equal(settled.approvedBy, 'Admin User');
  assert.equal(settled.disbursedBy, 'Admin User');
  assert.ok(settled.approvedAt instanceof Date);

  const accountUpdate = prisma.financialAccount.update.mock.calls[0].arguments[0];
  assert.equal(accountUpdate.data.balance.decrement, 100);
  const journal = prisma.journalTransaction.create.mock.calls[0].arguments[0].data;
  assert.equal(journal.flowType, 'OUTFLOW');
  assert.equal(journal.sourceAccountId, 'account-1');
  assert.equal(journal.method, 'BEFTN / RTGS');
  assert.equal(journal.amount, 100);
});

test('settling requires a selected financial account', async () => {
  const admin = { unrestricted: true, ownerName: null };
  vouchers = [voucher({
    status: 'Pending Approval',
    financeError: 'must not be used',
    fundingSource: 'Unassigned',
    sourceDetail: 'Pending settlement',
    financialAccountId: null,
  })];

  await assert.rejects(
    paymentService.authorizeVoucher('v1', 'disburse', {}, admin),
    /Select the account this expense is paid from/
  );
});

test('create stores the authenticated actor, forces pending status, and ignores client payment fields', async () => {
  const body = {
    voucherNo: 'AKP-EXP-TEST-9999',
    payeeName: 'Test Payee',
    category: 'Office & Administration',
    fundingSource: 'Cash Safe',
    sourceDetail: 'Head Office Cash Safe',
    financialAccountId: 'account-1',
    paymentMethod: 'Cash',
    chequeNumber: 'CHQ-SPOOF',
    amount: 100,
    paymentDate: '16 Dec 2026',
    status: 'Draft',
    preparedBy: 'Spoofed Name',
  };

  const parsed = createVoucherSchema.parse({ body });
  assert.equal(Object.hasOwn(parsed.body, 'preparedBy'), false);

  const created = await paymentService.createVoucher(
    body,
    'Alice',
    { unrestricted: false, ownerName: 'Alice' }
  );
  const saved = prisma.expenseVoucher.create.mock.calls[0].arguments[0].data;
  assert.equal(saved.preparedBy, 'Alice');
  assert.equal(saved.status, 'Pending Approval');
  assert.equal(saved.fundingSource, 'Unassigned');
  assert.equal(saved.sourceDetail, 'Pending settlement');
  assert.equal(saved.financialAccountId, null);
  assert.equal(saved.paymentMethod, null);
  assert.equal(saved.chequeNumber, null);
  assert.equal(created.preparedBy, 'Alice');
  for (const field of HIDDEN_ACCOUNT_FIELDS) {
    assert.equal(Object.hasOwn(created, field), false);
  }
  assert.equal(prisma.$transaction.mock.callCount(), 0);
});
