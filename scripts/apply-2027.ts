// 실제로 쓰는 「직원 신상 · 교대 근무표」 양식(2027)에 맞춰 회사 데이터를 옮긴다.
//
//   npx tsx scripts/apply-2027.ts "<양식 파일.xlsx>"             미리 보기(아무것도 바꾸지 않음, 숫자만 찍는다)
//   npx tsx scripts/apply-2027.ts "<양식 파일.xlsx>" --apply     회사 데이터에 반영하고 체험 회사도 같은 구조로 다시 만든다
//
// 하는 일
//  1. 부서를 실제 조직과 맞춘다: 생산1팀 PET(f1) · 생산1팀 PE(f1pe, 새로 만듦) · 생산2팀(f2).
//     PE 는 교대 달력이 2팀과 같아(PET 보다 하루 늦다) 따로 둔다. PE 라인·자리는 PE 부서로 옮긴다.
//  2. [직원 신상 관리] 시트의 명단으로 근무자를 맞춘다(이름으로 찾아 고치고, 없는 사람은 등록, 명단에 없는 사람은 퇴사 처리).
// 실제 이름은 이 파일(저장소)에 들어 있지 않다. 엑셀에서 읽어 회사 데이터베이스에만 넣는다.
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import type { State } from '../src/lib/types';

for (const f of ['.env.local', '.env']) if (fs.existsSync(f)) process.loadEnvFile(f);

const flat = (v: unknown) => String(v ?? '').replace(/\s+/g, '');
const text = (v: unknown) => (v instanceof Date ? new Date(v.getTime() + 12 * 3600000).toISOString().slice(0, 10) : String(v ?? '').trim());

/** [직원 신상 관리] 시트 → 가져오기 줄. 화면의 엑셀 가져오기와 같은 방식으로 읽는다 */
export function readRoster(file: string) {
  const wb = XLSX.read(fs.readFileSync(file), { cellDates: true });
  const jobs = new Map<string, string>();
  const js = wb.Sheets['직무코드'];
  if (js) {
    const g = XLSX.utils.sheet_to_json<unknown[]>(js, { header: 1, defval: '' });
    const h = (g[0] ?? []).map(flat);
    const ci = h.indexOf('직무코드'), ki = h.indexOf('구분');
    if (ci >= 0 && ki >= 0) for (const r of g.slice(1)) if (flat(r[ci])) jobs.set(flat(r[ci]), flat(r[ki]));
  }
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['직원 신상 관리'] ?? wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
  const hi = aoa.slice(0, 10).findIndex((r) => { const h = r.map(flat); return h.includes('성명') && h.includes('근무부서') && h.includes('근무조'); });
  if (hi < 0) throw new Error('[직원 신상 관리] 시트에서 성명 · 근무부서 · 근무조 칸을 찾지 못했습니다.');
  const h = aoa[hi].map(flat);
  const at = (r: unknown[], col: string) => { const i = h.indexOf(col); return i < 0 ? '' : text(r[i]); };
  return aoa.slice(hi + 1).filter((r) => at(r, '성명')).map((r) => {
    const code = flat(at(r, '근무조직무코드') || at(r, '직무코드'));
    return { 성명: at(r, '성명'), 소속회사: at(r, '소속회사'), 근무부서: at(r, '근무부서'), 근무조: at(r, '근무조'), 직무코드: code, 구분: jobs.get(code) ?? '', 입사일: at(r, '입사일'), 연락처: at(r, '연락처') };
  });
}

/** 부서를 실제 조직과 맞춘다. 이미 맞춰져 있으면 아무것도 하지 않는다 */
export function migrateDepts(s: State) {
  const f1 = s.factories.find((f) => f.id === 'f1');
  const f2 = s.factories.find((f) => f.id === 'f2');
  if (!f1 || !f2) throw new Error('공장 f1 · f2 가 없습니다.');
  f1.name = '생산1팀 PET';
  f2.name = '생산2팀';
  if (!s.factories.some((f) => f.id === 'f1pe')) {
    // PE 의 교대 달력은 2팀과 같다(2027년 근무계획표로 확인)
    s.factories.splice(s.factories.indexOf(f1) + 1, 0, { id: 'f1pe', name: '생산1팀 PE', approval: f1.approval, leaderPhone: '', anchorDate: f2.anchorDate });
  }
  let moved = 0;
  for (const p of s.posts) {
    if (p.factoryId === 'f1' && /^PE(?!T)/.test(flat(p.code))) { p.factoryId = 'f1pe'; moved++; }
  }
  return moved;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const apply = args.includes('--apply');
  const company = args.find((a) => a.startsWith('--company='))?.split('=')[1] ?? 'saehan';
  if (!file || !fs.existsSync(file)) { console.error('사용법: npx tsx scripts/apply-2027.ts "<양식 파일.xlsx>" [--apply]'); process.exit(1); }
  const rows = readRoster(file);
  const { read, mutate, resetDemo, DEMO_COMPANY, getCompany } = await import('../src/server/store');
  const { adminAction } = await import('../src/server/actions');
  const { deptView } = await import('../src/server/views');
  const { seoul } = await import('../src/lib/dates');

  const run = (s: State, now: number) => {
    const moved = migrateDepts(s);
    const r = adminAction(s, now, { type: 'importRoster', rows, retireMissing: true }) as { created: number; updated: number; retired: number; skipped: number; errors: string[] };
    const act = s.people.filter((p) => p.active);
    const by = (key: (p: (typeof act)[number]) => string) => {
      const m: Record<string, number> = {};
      for (const p of act) m[key(p)] = (m[key(p)] ?? 0) + 1;
      return Object.entries(m).sort().map(([k, v]) => `${k} ${v}`).join(' · ');
    };
    const name = (id: string) => s.factories.find((f) => f.id === id)?.name ?? id;
    console.log(`읽은 명단 ${rows.length}명 → 새로 ${r.created} · 고침 ${r.updated} · 퇴사 처리 ${r.retired} · 생산 부서가 아니라 건너뜀 ${r.skipped} · 오류 ${r.errors.length}`);
    for (const e of r.errors) console.log('  오류:', e.replace(/[가-힣]{2,4}(?=$)/, '○○○'));
    console.log(`부서: ${s.factories.map((f) => `${f.name}(${f.id}, 기준일 ${f.anchorDate})`).join(' · ')} · PE 부서로 옮긴 라인·자리 ${moved}개`);
    console.log(`재직 ${act.length}명 — ${by((p) => `${name(p.factoryId)}/${p.crew}`)}`);
    console.log(`  역할: ${by((p) => p.role)} · 성별: ${by((p) => p.gender || '모름')} · 소속: ${by((p) => p.affiliation)} · 연락처 있음 ${act.filter((p) => p.phone).length}명`);
    const today = seoul(now).date;
    for (const shift of ['day', 'night']) {
      const v = deptView(s, now, { date: today, shift });
      console.log(`  ${today} ${shift === 'day' ? '주간' : '야간'}: ` + v.depts.map((d) => `${d.name}[${d.crews.join('')}조] ` + d.groups.map((g) => `${g.label} ${g.count}/${g.need}`).join(', ')).join(' | '));
    }
    return r;
  };

  if (!apply) {
    await read(company, (s, now) => run(JSON.parse(JSON.stringify(s)) as State, now));
    console.log('\n미리 보기만 했습니다. 반영하려면 끝에 --apply 를 붙이세요.');
    return;
  }
  await mutate(company, (s, now) => run(s, now));
  console.log(`\n「${company}」 회사에 반영했습니다.`);
  if ((await getCompany(DEMO_COMPANY))?.demo) {
    await resetDemo(DEMO_COMPANY);
    console.log('체험 회사도 같은 구조(이름은 가상)로 다시 만들었습니다.');
  }
}

if (process.argv[1] && /apply-2027/.test(process.argv[1])) {
  main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
