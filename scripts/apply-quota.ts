// 실제로 쓰는 「직원 신상 · 교대 근무표」 양식의 [직무코드] 시트에서 부서별 정원(한 조 = 한 교대에 서는 인원)을 읽어
// 회사 설정의 부서별 정원(settings.groupQuota)으로 넣는다. 사람 이름은 읽지 않는다.
//
//   npx tsx scripts/apply-quota.ts "<양식 파일.xlsx>"             미리 보기(아무것도 바꾸지 않음)
//   npx tsx scripts/apply-quota.ts "<양식 파일.xlsx>" --apply     회사 데이터에 반영
//
// 구분: 검사원 → 여 품질검사(W), 운반포장 → 남 BOX&운반(M), 그 밖(반장 · OP) → 반장 · OP(F)
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import type { State } from '../src/lib/types';

for (const f of ['.env.local', '.env']) if (fs.existsSync(f)) process.loadEnvFile(f);

const flat = (v: unknown) => String(v ?? '').replace(/\s+/g, '');
type G = 'M' | 'W' | 'F';
const GS: G[] = ['M', 'W', 'F'];
const groupOfKind = (kind: string): G => (kind === '검사원' ? 'W' : kind === '운반포장' ? 'M' : 'F');

/** [직무코드] 시트 → 부서 이름 → 조 → 구분별 자리 수 */
function readQuota(file: string) {
  const wb = XLSX.read(fs.readFileSync(file));
  const ws = wb.Sheets['직무코드'];
  if (!ws) throw new Error('[직무코드] 시트가 없습니다.');
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  const h = (aoa[0] ?? []).map(flat);
  const di = h.indexOf('근무부서'), ci = h.indexOf('근무조'), ki = h.indexOf('구분');
  if (di < 0 || ci < 0 || ki < 0) throw new Error('[직무코드] 시트에서 근무부서 · 근무조 · 구분 칸을 찾지 못했습니다.');
  const out = new Map<string, Map<string, Record<G, number>>>();
  for (const r of aoa.slice(1)) {
    const dept = flat(r[di]), crew = flat(r[ci]).toUpperCase();
    if (!dept || !/^[A-D]$/.test(crew)) continue; // 주전반 등 교대조가 아닌 줄은 뺀다
    const crews = out.get(dept) ?? new Map<string, Record<G, number>>();
    const c = crews.get(crew) ?? { M: 0, W: 0, F: 0 };
    c[groupOfKind(flat(r[ki]))]++;
    crews.set(crew, c);
    out.set(dept, crews);
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const apply = args.includes('--apply');
  const company = args.find((a) => a.startsWith('--company='))?.split('=')[1] ?? 'saehan';
  if (!file || !fs.existsSync(file)) { console.error('사용법: npx tsx scripts/apply-quota.ts "<양식 파일.xlsx>" [--apply]'); process.exit(1); }
  const form = readQuota(file);
  const { read, mutate } = await import('../src/server/store');
  const { adminAction } = await import('../src/server/actions');
  const { groupNeed, groupMembers } = await import('../src/lib/engine');
  const { seoul, addDays } = await import('../src/lib/dates');

  const run = (s: State, now: number, write: boolean) => {
    const today = seoul(now).date;
    const days = Array.from({ length: 8 }, (_, i) => addDays(today, i));
    /** 앞으로 8일 16교대에서 모자라는 인원의 범위(가장 적은 교대 ~ 가장 많은 교대) */
    const shortRange = (factoryId: string, g: G) => {
      const v = days.flatMap((d) => (['day', 'night'] as const).map((sh) => Math.max(0, groupNeed(s, factoryId, d, sh, g) - groupMembers(s, factoryId, d, sh, g).count)));
      const lo = Math.min(...v), hi = Math.max(...v);
      return lo === hi ? `${lo}` : `${lo}~${hi}`;
    };
    const plan: { factoryId: string; name: string; quota: Record<G, number>; before: Record<G, string>; need: Record<G, number> }[] = [];
    for (const f of s.factories) {
      const crews = form.get(flat(f.name));
      if (!crews) { console.log(`${f.name}: 양식에 없는 부서라 그대로 둡니다.`); continue; }
      const list = [...crews.values()];
      const same = list.every((c) => GS.every((g) => c[g] === list[0][g]));
      if (!same) throw new Error(`${f.name}: 조마다 정원이 달라 한 숫자로 정할 수 없습니다 — ${[...crews.entries()].map(([k, c]) => `${k}조 ${JSON.stringify(c)}`).join(', ')}`);
      plan.push({
        factoryId: f.id, name: f.name, quota: list[0],
        before: Object.fromEntries(GS.map((g) => [g, shortRange(f.id, g)])) as Record<G, string>,
        need: Object.fromEntries(GS.map((g) => [g, groupNeed(s, f.id, today, 'day', g)])) as Record<G, number>,
      });
    }
    for (const p of plan) for (const g of GS) adminAction(s, now, { type: 'groupQuota', factoryId: p.factoryId, group: g, need: p.quota[g] });
    const label: Record<G, string> = { M: '남 BOX&운반', W: '여 품질검사', F: '반장·OP' };
    console.log(`\n${write ? '반영' : '미리 보기'} — 한 교대 기준 · 부족은 앞으로 8일(16교대)의 범위`);
    for (const p of plan) {
      console.log(`${p.name}: 정원 합계 ${GS.reduce((n, g) => n + p.quota[g], 0)}명`);
      for (const g of GS) {
        console.log(`  ${label[g].padEnd(8)} 필요 인원 ${String(p.need[g]).padStart(2)} → ${String(p.quota[g]).padStart(2)}명 · 부족 ${p.before[g]} → ${shortRange(p.factoryId, g)}명`);
      }
    }
    console.log(`설정에 들어가는 값: ${JSON.stringify(s.settings.groupQuota)}`);
  };

  if (!apply) {
    await read(company, (s, now) => run(JSON.parse(JSON.stringify(s)) as State, now, false));
    console.log('\n미리 보기만 했습니다. 반영하려면 끝에 --apply 를 붙이세요.');
    return;
  }
  await mutate(company, (s, now) => run(s, now, true));
  console.log(`\n「${company}」 회사에 반영했습니다.`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
