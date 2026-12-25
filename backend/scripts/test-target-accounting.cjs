const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

// Services are tested against stubs; no database or secrets are required.
process.env.DATABASE_URL ||= 'mongodb://localhost:27017/target-tests';
process.env.JWT_SECRET ||= 'target-test-secret';
process.env.JWT_ACCESS_SECRET ||= 'target-test-access';
process.env.JWT_REFRESH_SECRET ||= 'target-test-refresh';

const unexpected = async () => { throw new Error('Unexpected database operation in test'); };
const models = ['territory', 'systemUser', 'doctor', 'doctorVisitLog', 'staff', 'client', 'order', 'deliveryCollection', 'wholesaler', 'mioZoneAllocation', 'territoryTarget'];
global.prisma = Object.fromEntries(['territory', ...models].map(model => [model, Object.fromEntries(
  ['findUnique', 'findUniqueOrThrow', 'findFirst', 'findMany', 'create', 'createMany', 'update', 'updateMany', 'delete', 'count'].map(method => [method, unexpected])
)]));
global.prisma.$transaction = unexpected;

const prisma = require('../dist/utils/prisma').default;
const { territoryTargetService } = require('../dist/services/territoryTargetService');
const { auditLogService } = require('../dist/services/auditLogService');
const { UNRESTRICTED_SCOPE } = require('../dist/services/dataScopeService');

const normalize = value => (value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const territory = (id, name, division) => ({ id, name, division, status: 'Active' });

const baseTarget = (overrides = {}) => ({
  id: 't1',
  territoryId: 'terr-a',
  territoryRef: { id: 'terr-a', name: 'Territory A', division: 'Division A', status: 'Active' },
  territory: 'Territory A',
  mioName: 'Officer One',
  targetAmount: 50000,
  achievedAmount: 0,
  fiscalYear: 'Fiscal Year 2026',
  status: null,
  notes: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

const baseOrder = (overrides = {}) => ({
  id: 'o1',
  orderNumber: 'SO-2026-0001',
  territory: 'Territory A',
  territoryId: 'terr-a',
  assignedMio: 'Officer One',
  pharmacyName: 'Test Pharmacy',
  orderValue: 1000,
  status: 'Delivered & Invoiced',
  orderDate: '10 Jan 2026',
  createdAt: new Date('2026-01-10T00:00:00Z'),
  ...overrides,
});

let targets;
let orders;
let staffList;
let masterTerritories;
let allocations;
let clients;

beforeEach(() => {
  targets = [];
  orders = [];
  staffList = [];
  masterTerritories = [];
  allocations = [];
  clients = [];

  mock.method(prisma.territoryTarget, 'findMany', async (args = {}) => {
    if (args.select) return targets;
    const where = args.where || {};
    return targets.filter((target) => {
      if (where.fiscalYear?.equals && normalize(target.fiscalYear) !== normalize(where.fiscalYear.equals)) return false;
      if (where.territory?.equals && normalize(target.territory) !== normalize(where.territory.equals)) return false;
      if (where.mioName?.equals && normalize(target.mioName) !== normalize(where.mioName.equals)) return false;
      return true;
    });
  });
  mock.method(prisma.order, 'findMany', async () => orders);
  mock.method(prisma.staff, 'findMany', async () => staffList);
  mock.method(prisma.territory, 'findMany', async () => masterTerritories);
  mock.method(prisma.client, 'findMany', async () => clients);
  mock.method(prisma.mioZoneAllocation, 'findMany', async () => allocations);
  mock.method(prisma.territory, 'findUnique', async ({ where }) =>
    masterTerritories.find(item => item.id === where.id) || null);
  for (const method of ['findUnique', 'findFirst', 'create', 'update', 'delete']) {
    mock.method(prisma.territoryTarget, method, unexpected);
  }
  mock.method(auditLogService, 'createLogEntry', async () => undefined);
});

afterEach(() => mock.restoreAll());

test('territory quotas for one MIO group into one ledger row and each order counts once', async () => {
  masterTerritories = [
    territory('terr-a', 'Territory A', 'Division A'),
    territory('terr-b', 'Territory B', 'Division B'),
  ];
  targets = [
    baseTarget({ id: 't1', mioName: 'Md. Yeasin', targetAmount: 50000 }),
    baseTarget({
      id: 't2',
      territoryId: 'terr-b',
      territory: 'Territory B',
      territoryRef: { id: 'terr-b', name: 'Territory B', division: 'Division B', status: 'Active' },
      mioName: ' md. yeasin ',
      targetAmount: 30000,
    }),
  ];
  orders = [
    baseOrder({ id: 'o1', assignedMio: 'Md. Yeasin', orderValue: 10000 }),
    baseOrder({ id: 'o2', assignedMio: 'General MIO', orderValue: 5000 }),
    baseOrder({
      id: 'o3',
      assignedMio: 'Md. Yeasin',
      territory: 'Territory B',
      territoryId: 'terr-b',
      orderValue: 20000,
    }),
    baseOrder({ id: 'o4', assignedMio: 'Md. Yeasin', territory: '', territoryId: null, orderValue: 7000 }),
    baseOrder({ id: 'o5', assignedMio: 'Md. Yeasin', status: 'FEFO Allocated', orderValue: 3000 }),
    baseOrder({ id: 'o6', assignedMio: 'Other Officer', orderValue: 9000 }),
  ];

  const result = await territoryTargetService.getAllTargets({}, UNRESTRICTED_SCOPE);

  assert.equal(result.targets.length, 1);
  const row = result.targets[0];
  assert.equal(row.mio, 'Md. Yeasin');
  assert.equal(row.quotaCount, 2);
  assert.equal(row.targetRaw, 80000);
  assert.equal(row.achievedRaw, 42000);
  assert.equal(row.matchingOrdersCount, 4);
  assert.equal(row.quotas.length, 2);
  assert.deepEqual(row.quotas.map(item => [item.territory, item.targetRaw]), [
    ['Territory A', 50000],
    ['Territory B', 30000],
  ]);
  assert.equal(row.quotas[0].matchingOrdersCount, 3);
  assert.equal(result.chart.length, 1);
  assert.equal(result.chart[0].name, 'Md. Yeasin');
  assert.equal(result.summary.totalCount, 1);
  assert.equal(result.summary.totalTarget, 80000);
  assert.equal(result.summary.totalAchieved, 42000);
  assert.equal(result.summary.totalMatchingOrders, 4);
});

test('an MIO scope sees the same attributed achievement as an administrator', async () => {
  masterTerritories = [territory('terr-a', 'Territory A', 'Division A')];
  targets = [baseTarget({ mioName: 'Officer One', targetAmount: 20000 })];
  orders = [
    baseOrder({ id: 'o1', assignedMio: 'Officer One', orderValue: 10000 }),
    baseOrder({ id: 'o2', assignedMio: 'General MIO', orderValue: 5000 }),
    baseOrder({ id: 'o3', assignedMio: 'Unassigned', orderValue: 2000 }),
    baseOrder({ id: 'o4', assignedMio: 'Another Officer', orderValue: 9000 }),
  ];

  const admin = await territoryTargetService.getAllTargets({}, UNRESTRICTED_SCOPE);
  const mio = await territoryTargetService.getAllTargets({}, {
    unrestricted: false,
    isMio: true,
    mioName: '  officer   one ',
  });

  assert.equal(admin.targets[0].achievedRaw, 17000);
  assert.equal(mio.targets[0].achievedRaw, 17000);
  assert.equal(admin.targets[0].matchingOrdersCount, 3);
  assert.equal(mio.targets[0].matchingOrdersCount, 3);
});

test('legacy duplicate quota documents do not repeat the MIO or double-count orders', async () => {
  masterTerritories = [territory('terr-a', 'Territory A', 'Division A')];
  targets = [
    baseTarget({ id: 't1', mioName: 'Officer One', targetAmount: 40000 }),
    baseTarget({ id: 't2', mioName: 'officer one', targetAmount: 40000 }),
  ];
  orders = [
    baseOrder({ id: 'o1', orderValue: 10000 }),
    baseOrder({ id: 'o2', orderValue: 4000, status: 'Settled' }),
  ];

  const result = await territoryTargetService.getAllTargets({}, UNRESTRICTED_SCOPE);

  assert.equal(result.targets.length, 1);
  assert.equal(result.targets[0].quotaCount, 2);
  assert.equal(result.targets[0].targetRaw, 80000);
  assert.equal(result.targets[0].achievedRaw, 14000);
  assert.equal(result.targets[0].matchingOrdersCount, 2);
});

test('fiscal-year filtering isolates quotas and orders, and historical baseline stays separate', async () => {
  masterTerritories = [territory('terr-a', 'Territory A', 'Division A')];
  targets = [
    baseTarget({ id: 't1', fiscalYear: 'Fiscal Year 2026', targetAmount: 10000, achievedAmount: 1000 }),
    baseTarget({ id: 't2', fiscalYear: 'Fiscal Year 2027', targetAmount: 20000, achievedAmount: 0 }),
  ];
  orders = [
    baseOrder({ id: 'o1', orderDate: '10 Jan 2026', orderValue: 500 }),
    baseOrder({ id: 'o2', orderDate: '11 Jan 2026', orderValue: 200, status: 'Settled' }),
    baseOrder({ id: 'o3', orderDate: '12 Jan 2026', orderValue: 300, status: 'FEFO Allocated' }),
    baseOrder({ id: 'o4', orderDate: '10 Jan 2027', orderValue: 700 }),
  ];

  const y2026 = await territoryTargetService.getAllTargets({ fiscalYear: 'Fiscal Year 2026' }, UNRESTRICTED_SCOPE);
  const y2027 = await territoryTargetService.getAllTargets({ fiscalYear: 'Fiscal Year 2027' }, UNRESTRICTED_SCOPE);

  assert.equal(y2026.targets.length, 1);
  assert.equal(y2026.targets[0].targetRaw, 10000);
  assert.equal(y2026.targets[0].baselineAchievedRaw, 1000);
  assert.equal(y2026.targets[0].achievedRaw, 700);
  assert.equal(y2026.targets[0].matchingOrdersCount, 2);

  assert.equal(y2027.targets.length, 1);
  assert.equal(y2027.targets[0].targetRaw, 20000);
  assert.equal(y2027.targets[0].achievedRaw, 700);
  assert.equal(y2027.targets[0].matchingOrdersCount, 1);
});

test('an update cannot collide with an existing MIO, territory, and fiscal year', async () => {
  masterTerritories = [territory('terr-a', 'Territory A', 'Division A')];
  const existing = baseTarget({ id: 't1', mioName: 'Officer One', territoryRef: masterTerritories[0] });
  prisma.territoryTarget.findUnique.mock.mockImplementation(async () => existing);
  prisma.territoryTarget.findFirst.mock.mockImplementation(async () => ({ id: 't2' }));

  await assert.rejects(
    territoryTargetService.updateTarget('t1', { mioName: 'Officer Two' }, UNRESTRICTED_SCOPE),
    /already exists/
  );
  assert.equal(prisma.territoryTarget.update.mock.callCount(), 0);
});

test('create normalizes the MIO name and defaults to the current fiscal year', async () => {
  const territoryId = '000000000000000000000001';
  masterTerritories = [territory(territoryId, 'Territory A', 'Division A')];
  prisma.territoryTarget.findFirst.mock.mockImplementation(async () => null);
  prisma.territoryTarget.create.mock.mockImplementation(async ({ data }) => ({
    ...data,
    id: 'new-target',
    territoryRef: masterTerritories[0],
  }));

  await territoryTargetService.createTarget({
    territoryId,
    territory: 'Territory A',
    mioName: '  Officer   One ',
    targetAmount: 1000,
  });

  const data = prisma.territoryTarget.create.mock.calls[0].arguments[0].data;
  assert.equal(data.mioName, 'Officer One');
  assert.equal(data.fiscalYear, `Fiscal Year ${new Date().getFullYear()}`);
  assert.equal(data.territoryId, territoryId);
});

test('MIO options collapse case/whitespace variants and hide placeholder owners', async () => {
  masterTerritories = [
    territory('terr-a', 'Territory A', 'Division A'),
    territory('terr-b', 'Territory B', 'Division B'),
    territory('terr-c', 'Territory C', 'Division C'),
  ];
  allocations = [{
    id: 'alloc-1',
    mioName: 'Officer One',
    employeeId: 'EMP-1',
    territory: 'Territory A',
    phone: '01700000000',
  }];
  staffList = [{
    id: 'staff-1',
    fullName: 'officer one',
    empId: 'EMP-1',
    territory: 'Territory A',
    phone: '01700000000',
  }];
  orders = [
    { territory: 'Territory A', assignedMio: 'Officer One' },
    { territory: 'Territory B', assignedMio: 'General MIO' },
    { territory: 'Territory C', assignedMio: 'Unassigned' },
  ];
  targets = [{
    territory: 'Territory A',
    mioName: ' OFFICER   ONE ',
    territoryId: 'terr-a',
    territoryRef: null,
    fiscalYear: 'Fiscal Year 2025',
  }];

  const options = await territoryTargetService.getTargetOptions(UNRESTRICTED_SCOPE);

  assert.equal(options.mios.length, 1);
  assert.equal(options.mios[0].name, 'Officer One');
  assert.ok(options.fiscalYears.includes('Fiscal Year 2025'));
  assert.ok(options.fiscalYears.includes(`Fiscal Year ${new Date().getFullYear()}`));
  assert.equal(options.currentFiscalYear, `Fiscal Year ${new Date().getFullYear()}`);
  assert.equal(options.territoryMioMap['Territory B'], undefined);
  assert.equal(options.territoryMioMap['Territory C'], undefined);
});

test('same MIO and year aliases count each delivered order once without baseline or cancellation', async () => {
  targets = [baseTarget({mioName:' Officer   One ', achievedAmount:500}),
    baseTarget({id:'t2',mioName:'officer one',fiscalYear:'FY 2026'})];
  orders = [baseOrder(),baseOrder(),baseOrder({id:'o2',status:'Cancelled'}),
    baseOrder({id:'o3',status:'Settled',orderValue:450}),baseOrder({id:'o4',status:'FEFO Allocated'})];
  const result = await territoryTargetService.getAllTargets({}, {unrestricted:false,isMio:true,mioName:'Officer One'});
  assert.equal(result.targets.length,1);
  assert.equal(result.summary.totalAchieved,1450);
  assert.equal(result.summary.totalMatchingOrders,2);
});

test('historic quota owners cannot steal unassigned orders from another year', async () => {
  targets = [baseTarget(),baseTarget({id:'other',fiscalYear:'Fiscal Year 2025',mioName:'Different'})];
  orders = [baseOrder({assignedMio:'General MIO'})];
  const result = await territoryTargetService.getAllTargets({}, UNRESTRICTED_SCOPE);
  assert.equal(result.targets.find(t=>t.mio==='Officer One').achievedRaw,1000);
  assert.equal(result.summary.totalAchieved,1000);
});
