/**
 * DHIS2 (eRegisters) connectivity + write-permission check.
 *
 * Every write test runs in dry-run / VALIDATE mode, so nothing is persisted
 * on the national server. Run with: npm run dhis:check
 */
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve(__dirname, '../.env') });

const BASE_URL = (process.env.DHIS_BASE_URL ?? 'https://eregisters.health.go.ug').replace(/\/+$/, '');
const TOKEN = process.env.DHIS_TOKEN;
const PROGRAM_OVERRIDE = process.env.DHIS_PROGRAM;
const ORG_UNIT_OVERRIDE = process.env.DHIS_ORG_UNIT;
const DATASET_OVERRIDE = process.env.DHIS_DATASET;
const PROGRAM_LIMIT = Number(process.env.DHIS_PROGRAM_LIMIT ?? 3);

// Tracker error codes that mean "not allowed" rather than "bad test data".
const TRACKER_AUTHZ_CODES = new Set([
  'E1000', 'E1003', 'E1083', 'E1091', 'E1095', 'E1096', 'E1099', 'E1100', 'E1102', 'E1104',
]);

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];

const color = (code: number, s: string) => `\x1b[${code}m${s}\x1b[0m`;
const pass = (name: string, detail = '') => {
  results.push({ name, ok: true, detail });
  console.log(`${color(32, '  PASS')} ${name}${detail ? ` - ${detail}` : ''}`);
};
const fail = (name: string, detail = '') => {
  results.push({ name, ok: false, detail });
  console.log(`${color(31, '  FAIL')} ${name}${detail ? ` - ${detail}` : ''}`);
};
const info = (msg: string) => console.log(`${color(36, '  ....')} ${msg}`);
const section = (title: string) => console.log(`\n${color(1, `== ${title} ==`)}`);

async function api<T = any>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; ok: boolean; body: T }> {
  const res = await fetch(`${BASE_URL}/api${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `ApiToken ${TOKEN}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON (e.g. HTML login page) - keep raw text
  }
  return { status: res.status, ok: res.ok, body };
}

const UID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
function uid(): string {
  let s = UID_CHARS[Math.floor(Math.random() * 52)];
  for (let i = 0; i < 10; i++) s += UID_CHARS[Math.floor(Math.random() * UID_CHARS.length)];
  return s;
}

const today = () => new Date().toISOString().slice(0, 10);

function sampleValue(
  valueType: string,
  optionSet: { options?: { code: string }[] } | undefined,
  orgUnit: string,
): string | null {
  if (optionSet?.options?.length) return optionSet.options[0].code;
  switch (valueType) {
    case 'NUMBER':
    case 'INTEGER':
    case 'INTEGER_POSITIVE':
    case 'INTEGER_ZERO_OR_POSITIVE':
    case 'PERCENTAGE':
    case 'UNIT_INTERVAL':
      return '1';
    case 'INTEGER_NEGATIVE':
      return '-1';
    case 'BOOLEAN':
    case 'TRUE_ONLY':
      return 'true';
    case 'DATE':
      return today();
    case 'DATETIME':
      return new Date().toISOString();
    case 'AGE':
      return '1990-01-01';
    case 'TIME':
      return '08:00';
    case 'PHONE_NUMBER':
      return '+256700000000';
    case 'EMAIL':
      return 'integration.test@example.org';
    case 'LETTER':
      return 'A';
    case 'ORGANISATION_UNIT':
      return orgUnit;
    case 'COORDINATE':
      return '[32.5825,0.3476]';
    case 'FILE_RESOURCE':
    case 'IMAGE':
    case 'USERNAME':
    case 'GEOJSON':
      return null;
    default:
      return `TEST-${uid()}`;
  }
}

function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}W${week}`;
}

// Previous (already closed) period for the given DHIS2 period type.
function previousPeriod(periodType: string): string | null {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  switch (periodType) {
    case 'Daily': {
      const d = new Date(now.getTime() - 86_400_000);
      return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    }
    case 'Weekly':
      return isoWeek(new Date(now.getTime() - 7 * 86_400_000));
    case 'Monthly':
      return m === 0 ? `${y - 1}12` : `${y}${pad(m)}`;
    case 'Quarterly': {
      const q = Math.floor(m / 3);
      return q === 0 ? `${y - 1}Q4` : `${y}Q${q}`;
    }
    case 'Yearly':
      return `${y - 1}`;
    case 'FinancialJuly':
      return `${m >= 6 ? y - 1 : y - 2}July`;
    default:
      return null;
  }
}

async function findOrgUnit(
  filter: string,
  userOrgUnits: { id: string }[],
): Promise<{ id: string; name: string } | null> {
  if (ORG_UNIT_OVERRIDE) return { id: ORG_UNIT_OVERRIDE, name: '(DHIS_ORG_UNIT)' };
  for (const ou of userOrgUnits) {
    const { body } = await api(
      `/organisationUnits?fields=id,name&pageSize=1&filter=${filter}&filter=path:like:${ou.id}`,
    );
    const hit = body?.organisationUnits?.[0];
    if (hit) return hit;
  }
  return null;
}

async function checkConnectivity(): Promise<boolean> {
  section('1. Connectivity & authentication');
  info(`Server: ${BASE_URL}`);

  try {
    const { status, body } = await api('/system/info');
    if (status === 200 && body?.version) {
      pass('Reach server /api/system/info', `DHIS2 ${body.version} (rev ${body.revision ?? '?'})`);
    } else if (status === 401 || status === 403) {
      fail('Reach server /api/system/info', `HTTP ${status} - token rejected or expired`);
      return false;
    } else {
      fail('Reach server /api/system/info', `HTTP ${status}`);
      return false;
    }
  } catch (err) {
    fail('Reach server /api/system/info', (err as Error).message);
    return false;
  }
  return true;
}

async function checkUser() {
  const { status, body } = await api(
    '/me?fields=id,username,name,authorities,organisationUnits[id,name,level],teiSearchOrganisationUnits[id,name],dataViewOrganisationUnits[id,name]',
  );
  if (status !== 200) {
    fail('Authenticate as token owner (/api/me)', `HTTP ${status}`);
    return null;
  }
  pass('Authenticate as token owner (/api/me)', `${body.username} (${body.name})`);

  const auths: string[] = body.authorities ?? [];
  info(`Authorities (${auths.length}): ${auths.join(', ')}`);
  const capture = body.organisationUnits ?? [];
  info(`Data capture org units: ${capture.map((o) => `${o.name} [${o.id}]`).join(', ') || 'none'}`);
  info(`Search org units: ${(body.teiSearchOrganisationUnits ?? []).length}, view org units: ${(body.dataViewOrganisationUnits ?? []).length}`);

  if (capture.length) pass('User has data-capture org units', `${capture.length} assigned`);
  else fail('User has data-capture org units', 'none assigned - writes will be rejected');

  const has = (a: string) => auths.includes('ALL') || auths.includes(a);
  has('F_DATAVALUE_ADD')
    ? pass('Authority F_DATAVALUE_ADD (aggregate data entry)')
    : fail('Authority F_DATAVALUE_ADD (aggregate data entry)');

  return { ...body, organisationUnits: capture as { id: string; name: string }[] };
}

async function checkAggregate(userOrgUnits: { id: string }[]) {
  section('2. Aggregate data (dataValueSets, dry run)');

  const { body: list } = await api('/dataSets?fields=id,name,periodType,access[data[write]]&paging=false');
  const writable = (list?.dataSets ?? []).filter((d) => d.access?.data?.write);
  info(`Data sets visible: ${(list?.dataSets ?? []).length}, with data-write access: ${writable.length}`);
  writable.slice(0, 15).forEach((d) => info(`  - ${d.name} [${d.id}] ${d.periodType}`));
  if (!writable.length && !DATASET_OVERRIDE) {
    fail('Data-write access to at least one data set');
    return;
  }

  const dsId = DATASET_OVERRIDE ?? writable[0].id;
  const { body: ds } = await api(
    `/dataSets/${dsId}?fields=id,name,periodType,dataSetElements[dataElement[id,name,valueType,optionSet[options[code]],categoryCombo[categoryOptionCombos[id,name]]]]`,
  );
  const period = previousPeriod(ds.periodType);
  if (!period) {
    fail(`Dry-run post to "${ds.name}"`, `unsupported period type ${ds.periodType}; set DHIS_DATASET to another`);
    return;
  }

  const ou = await findOrgUnit(`dataSets.id:eq:${ds.id}`, userOrgUnits);
  if (!ou) {
    fail(`Dry-run post to "${ds.name}"`, 'data set not assigned to any of your capture org units');
    return;
  }

  const numeric = ['NUMBER', 'INTEGER', 'INTEGER_POSITIVE', 'INTEGER_ZERO_OR_POSITIVE'];
  const elements = (ds.dataSetElements ?? []).map((x) => x.dataElement);
  const de = elements.find((e) => numeric.includes(e.valueType)) ?? elements[0];
  if (!de) {
    fail(`Dry-run post to "${ds.name}"`, 'data set has no data elements');
    return;
  }
  const coc = de.categoryCombo?.categoryOptionCombos?.[0]?.id;

  const payload = {
    dataSet: ds.id,
    period,
    orgUnit: ou.id,
    dataValues: [
      {
        dataElement: de.id,
        ...(coc ? { categoryOptionCombo: coc } : {}),
        value: sampleValue(de.valueType, de.optionSet, ou.id) ?? '1',
      },
    ],
  };
  info(`Posting 1 value: ${de.name} @ ${ou.name} [${ou.id}] period ${period}`);

  const { status, body } = await api('/dataValueSets?dryRun=true&importStrategy=CREATE_AND_UPDATE', {
    method: 'POST',
    body: payload,
  });
  const report = body?.response ?? body;
  const counts = report?.importCount ?? {};
  const conflicts: any[] = report?.conflicts ?? [];
  const accepted = (counts.imported ?? 0) + (counts.updated ?? 0);

  conflicts.forEach((c) => info(`  conflict: ${c.object ?? ''} ${c.value ?? JSON.stringify(c)}`));
  if (accepted > 0) {
    pass(`Dry-run post to "${ds.name}"`, `HTTP ${status}, would import ${counts.imported ?? 0}, update ${counts.updated ?? 0}`);
  } else {
    fail(`Dry-run post to "${ds.name}"`, `HTTP ${status}, status ${report?.status}, ignored ${counts.ignored ?? '?'}`);
  }
}

function buildTrackerPayload(program: any, ou: string) {
  const stage = program.programStages?.find((s) => s.access?.data?.write !== false) ?? program.programStages?.[0];
  const dataValues = (stage?.programStageDataElements ?? [])
    .filter((p) => p.compulsory)
    .map((p) => ({ dataElement: p.dataElement.id, value: sampleValue(p.dataElement.valueType, p.dataElement.optionSet, ou) }))
    .filter((v) => v.value !== null);

  const event = stage && {
    event: uid(),
    program: program.id,
    programStage: stage.id,
    orgUnit: ou,
    occurredAt: today(),
    status: 'ACTIVE',
    dataValues,
  };

  if (program.programType === 'WITHOUT_REGISTRATION') {
    return { events: [event] };
  }

  const attributes = (program.programTrackedEntityAttributes ?? [])
    .filter((p) => p.mandatory || p.trackedEntityAttribute.unique)
    .map((p) => {
      const a = p.trackedEntityAttribute;
      const value = a.unique || a.generated ? `TEST-${uid()}` : sampleValue(a.valueType, a.optionSet, ou);
      return { attribute: a.id, value };
    })
    .filter((a) => a.value !== null);

  return {
    trackedEntities: [
      {
        trackedEntity: uid(),
        trackedEntityType: program.trackedEntityType.id,
        orgUnit: ou,
        attributes,
        enrollments: [
          {
            enrollment: uid(),
            program: program.id,
            orgUnit: ou,
            enrolledAt: today(),
            occurredAt: today(),
            status: 'ACTIVE',
            events: event ? [{ ...event, program: undefined }] : [],
          },
        ],
      },
    ],
  };
}

async function checkTracker(userOrgUnits: { id: string }[]) {
  section('3. Tracker / event programs (VALIDATE mode)');

  const { body: list } = await api('/programs?fields=id,name,programType,access[data[read,write]]&paging=false');
  const programs = list?.programs ?? [];
  const writable = programs.filter((p) => p.access?.data?.write);
  info(`Programs visible: ${programs.length}, with data-write access: ${writable.length}`);
  writable.forEach((p) => info(`  - ${p.name} [${p.id}] ${p.programType}`));

  const targets = PROGRAM_OVERRIDE ? [{ id: PROGRAM_OVERRIDE }] : writable.slice(0, PROGRAM_LIMIT);
  if (!targets.length) {
    fail('Data-write access to at least one program');
    return;
  }

  for (const t of targets) {
    const { body: program } = await api(
      `/programs/${t.id}?fields=id,name,programType,trackedEntityType[id,name],` +
        'programStages[id,name,access[data[write]],programStageDataElements[compulsory,dataElement[id,name,valueType,optionSet[options[code]]]]],' +
        'programTrackedEntityAttributes[mandatory,trackedEntityAttribute[id,name,valueType,unique,generated,optionSet[options[code]]]]',
    );
    const label = `"${program.name}"`;
    console.log(`\n  ${color(1, label)} (${program.programType})`);

    const ou = await findOrgUnit(`programs.id:eq:${program.id}`, userOrgUnits);
    if (!ou) {
      fail(`${label} org unit`, 'program not assigned to any of your capture org units');
      continue;
    }
    info(`Using org unit ${ou.name} [${ou.id}]`);

    // Read check
    const readPath =
      program.programType === 'WITHOUT_REGISTRATION'
        ? `/tracker/events?program=${program.id}&orgUnit=${ou.id}&pageSize=1&fields=event`
        : `/tracker/trackedEntities?program=${program.id}&orgUnits=${ou.id}&pageSize=1&fields=trackedEntity`;
    const read = await api(readPath);
    read.ok
      ? pass(`${label} read records`, `HTTP ${read.status}`)
      : fail(`${label} read records`, `HTTP ${read.status} ${read.body?.message ?? ''}`);

    // Write check (validated only, never committed)
    const payload = buildTrackerPayload(program, ou.id);
    const { status, body } = await api('/tracker?async=false&importMode=VALIDATE&importStrategy=CREATE', {
      method: 'POST',
      body: payload,
    });
    const errors: any[] = body?.validationReport?.errorReports ?? [];
    const authzErrors = errors.filter((e) => TRACKER_AUTHZ_CODES.has(e.errorCode));
    errors.forEach((e) => info(`  ${e.errorCode} ${e.trackerType ?? ''}: ${e.message}`));

    if (status >= 500 || status === 401 || status === 403) {
      fail(`${label} validate write`, `HTTP ${status} ${body?.message ?? ''}`);
    } else if (authzErrors.length) {
      fail(`${label} validate write`, `permission denied (${authzErrors.map((e) => e.errorCode).join(', ')})`);
    } else if (errors.length) {
      pass(`${label} validate write`, `permitted; ${errors.length} data-rule issue(s) with the dummy payload (see above)`);
    } else {
      pass(`${label} validate write`, `HTTP ${status}, payload fully valid (${body?.status})`);
    }
  }
}

async function main() {
  console.log(color(1, 'DHIS2 eRegisters integration check (no data is persisted)'));
  if (!TOKEN) {
    console.error('DHIS_TOKEN is not set in HIS-api/.env');
    process.exit(1);
  }

  if (!(await checkConnectivity())) return finish();
  const me = await checkUser();
  if (!me) return finish();

  await checkAggregate(me.organisationUnits);
  await checkTracker(me.organisationUnits);
  finish();
}

function finish() {
  const failed = results.filter((r) => !r.ok);
  section('Summary');
  console.log(`  ${results.length - failed.length}/${results.length} checks passed`);
  failed.forEach((r) => console.log(`  ${color(31, 'x')} ${r.name}${r.detail ? ` - ${r.detail}` : ''}`));
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
