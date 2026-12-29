// 근무자의 소속 회사(직원 신상 양식의 「소속회사」 칸에서 들어온 값) 가운데 우리 회사가 아닌 곳을
// 아웃소싱 업체로 등록한다. 업체 이름은 데이터에서 읽으며 이 파일에는 적지 않는다.
//
//   npx tsx scripts/apply-agencies.ts             미리 보기(아무것도 바꾸지 않음)
//   npx tsx scripts/apply-agencies.ts --apply     회사 데이터에 반영
//
// 실제 회사: 아직 없는 업체만 더한다(있는 업체 · 전화 · 업체용 주소는 그대로).
// 체험 회사: 실제 이름을 쓰기로 해 둔 경우에만, 가상 업체 이름을 같은 순서의 실제 업체 이름으로 바꾼다.
//           업체 id 는 그대로 두므로 체험 회사에 남아 있는 요청 기록은 지워지지 않는다.
import fs from 'node:fs';
import type { State } from '../src/lib/types';

for (const f of ['.env.local', '.env']) if (fs.existsSync(f)) process.loadEnvFile(f);

const flat = (v: unknown) => String(v ?? '').replace(/\s+/g, '');
/** 예전 자료의 구분 이름은 회사 이름이 아니다 */
const NOT_COMPANY = new Set(['', '직영', '협력사', '임시']);

async function main() {
  const apply = process.argv.includes('--apply');
  const { read, mutate, DEFAULT_COMPANY, DEMO_COMPANY } = await import('../src/server/store');
  const { adminAction } = await import('../src/server/actions');
  const { uid, touch } = await import('../src/lib/engine');
  const { COMPANY_NAME } = await import('../src/lib/labels');
  const own = flat(COMPANY_NAME);

  /** 소속 인원이 많은 순서의 협력 회사 이름 */
  const partners = (s: State) => {
    const n = new Map<string, number>();
    for (const p of s.people) {
      const a = flat(p.affiliation);
      if (!p.active || NOT_COMPANY.has(a) || own.startsWith(a)) continue;
      n.set(a, (n.get(a) ?? 0) + 1);
    }
    return [...n.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], 'ko'));
  };

  let names: string[] = [];
  let realNames = false;
  const real = (s: State, now: number) => {
    const list = partners(s);
    names = list.map(([name]) => name);
    realNames = !!s.settings.demoRealNames;
    const have = new Set(s.settings.agencies.map((a) => flat(a.name)));
    console.log(`실제 회사 — 지금 업체 ${s.settings.agencies.length}곳${s.settings.agencies.length ? `: ${s.settings.agencies.map((a) => a.name).join(', ')}` : ''}`);
    for (const [name, count] of list) {
      console.log(`  ${name} (소속 근무자 ${count}명) → ${have.has(name) ? '이미 있음' : '등록'}`);
      if (!have.has(name)) adminAction(s, now, { type: 'agencySave', name, phone: '' });
    }
    console.log(`  반영 뒤: ${s.settings.agencies.map((a) => a.name).join(', ')}`);
  };
  const demo = (s: State) => {
    const before = s.settings.agencies.map((a) => a.name);
    const next = names.map((name, i) => {
      const cur = s.settings.agencies[i];
      return cur ? { ...cur, name } : { id: uid('ag').replace(/[^a-z0-9]/gi, ''), name, phone: '' };
    });
    s.settings.agencies = [...next, ...s.settings.agencies.slice(names.length)];
    touch(s);
    console.log(`체험 회사 — ${before.join(', ') || '(없음)'} → ${s.settings.agencies.map((a) => a.name).join(', ')} · 요청 기록 ${s.assignments.filter((a) => a.personId.startsWith('out:')).length}건은 그대로`);
  };
  const copy = (s: State) => JSON.parse(JSON.stringify(s)) as State;

  if (apply) await mutate(DEFAULT_COMPANY, (s, now) => real(s, now)); else await read(DEFAULT_COMPANY, (s, now) => real(copy(s), now));
  if (!names.length) { console.log('우리 회사가 아닌 소속 회사가 없습니다.'); return; }
  if (!realNames) console.log('체험 회사는 가상 이름을 쓰도록 되어 있어 그대로 둡니다.');
  else if (apply) await mutate(DEMO_COMPANY, (s) => demo(s)); else await read(DEMO_COMPANY, (s) => demo(copy(s)));
  console.log(apply ? '\n반영했습니다.' : '\n미리 보기만 했습니다. 반영하려면 끝에 --apply 를 붙이세요.');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
