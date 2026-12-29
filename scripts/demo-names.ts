// 체험 회사(비밀번호 없이 들어가는 「저장된 체험 계정」)에 실제 이름을 쓸지, 가상 이름을 쓸지 정하고 체험 회사를 다시 만든다.
//
//   npx tsx scripts/demo-names.ts real               미리 보기(아무것도 바꾸지 않음)
//   npx tsx scripts/demo-names.ts real --apply       실제 이름으로: 체험 회사의 가상 인물을 지우고 실제 재직자 명단으로 다시 만든다
//   npx tsx scripts/demo-names.ts virtual --apply    가상 이름으로 되돌린다
//
// 실제 이름을 쓰면 주소를 아는 사람은 누구나 비밀번호 없이 이름 · 부서 · 조를 볼 수 있다. 전화번호와 사번은 언제나 가상이다.
// 체험 회사를 다시 만들면 체험 회사에 있던 배치 · 결근 · 요청 기록은 지워진다(실제 회사 데이터는 바뀌지 않는다).
import fs from 'node:fs';

for (const f of ['.env.local', '.env']) if (fs.existsSync(f)) process.loadEnvFile(f);

async function main() {
  const args = process.argv.slice(2);
  const mode = args.find((a) => a === 'real' || a === 'virtual');
  const apply = args.includes('--apply');
  if (!mode) { console.error('사용법: npx tsx scripts/demo-names.ts <real|virtual> [--apply]'); process.exit(1); }
  const { read, mutate, resetDemo, getCompany, DEFAULT_COMPANY, DEMO_COMPANY } = await import('../src/server/store');
  const { touch } = await import('../src/lib/engine');
  if (!(await getCompany(DEMO_COMPANY))?.demo) throw new Error('체험 회사가 없습니다.');

  const count = async () => ({
    real: await read(DEFAULT_COMPANY, (s) => ({ active: s.people.filter((p) => p.active).length, on: !!s.settings.demoRealNames })),
    demo: await read(DEMO_COMPANY, (s) => ({ people: s.people.length, assignments: s.assignments.length, absences: s.absences.length, requests: s.requests.length })),
    same: await (async () => {
      const names = await read(DEFAULT_COMPANY, (s) => new Set(s.people.filter((p) => p.active).map((p) => p.name)));
      return read(DEMO_COMPANY, (s) => s.people.filter((p) => names.has(p.name)).length);
    })(),
  });
  const show = (label: string, c: Awaited<ReturnType<typeof count>>) => console.log(
    `${label}: 실제 회사 재직 ${c.real.active}명(실제 이름 쓰기 ${c.real.on ? '켜짐' : '꺼짐'}) · 체험 회사 ${c.demo.people}명 중 실제 이름 ${c.same}명 · 체험 기록(배치 ${c.demo.assignments} · 결근 ${c.demo.absences} · 요청 ${c.demo.requests})`);

  show('지금', await count());
  if (!apply) {
    console.log(`\n미리 보기만 했습니다. 「${mode === 'real' ? '실제' : '가상'} 이름」으로 바꾸려면 끝에 --apply 를 붙이세요. 체험 회사의 기록은 지워지고, 실제 회사 데이터는 그대로입니다.`);
    return;
  }
  await mutate(DEFAULT_COMPANY, (s) => {
    if (mode === 'real') s.settings.demoRealNames = true; else delete s.settings.demoRealNames;
    touch(s);
  });
  await resetDemo(DEMO_COMPANY);
  show('바꾼 뒤', await count());
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
