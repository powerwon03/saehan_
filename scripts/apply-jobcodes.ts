// 실제로 쓰는 「직원 신상 · 교대 근무표」 양식의 [직원 신상 관리] 시트에서 직무코드(근무조직무코드)를 읽어
// 이름이 같은 재직자의 사번 자리(로그인 아이디)에 적는다. 다른 값(조 · 소속 · 연락처 · 비밀번호 등)은 바꾸지 않는다. 이름은 화면에 찍지 않는다.
//
//   npx tsx scripts/apply-jobcodes.ts "<양식 파일.xlsx>"             미리 보기(아무것도 바꾸지 않음)
//   npx tsx scripts/apply-jobcodes.ts "<양식 파일.xlsx>" --apply     회사 데이터에 반영
//
// 체험 회사가 실제 이름을 쓰고 있으면 체험 회사 명단에도 같은 방법으로 적는다(체험 기록은 건드리지 않는다).
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import type { State } from '../src/lib/types';

for (const f of ['.env.local', '.env']) if (fs.existsSync(f)) process.loadEnvFile(f);

const flat = (v: unknown) => String(v ?? '').replace(/\s+/g, '');

/** [직원 신상 관리] 시트 → 이름(빈칸 없앤 것) → 직무코드 */
function readCodes(file: string) {
  const wb = XLSX.read(fs.readFileSync(file));
  const name = wb.SheetNames.find((n) => flat(n) === '직원신상관리');
  if (!name) throw new Error('[직원 신상 관리] 시트가 없습니다.');
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' });
  const hi = aoa.findIndex((r) => r.map(flat).includes('성명'));
  if (hi < 0) throw new Error('[직원 신상 관리] 시트에서 성명 칸을 찾지 못했습니다.');
  const h = aoa[hi].map(flat);
  const ni = h.indexOf('성명');
  const ci = h.indexOf('근무조직무코드') >= 0 ? h.indexOf('근무조직무코드') : h.indexOf('직무코드');
  if (ci < 0) throw new Error('[직원 신상 관리] 시트에서 직무코드 칸을 찾지 못했습니다.');
  const out = new Map<string, string>();
  let dup = 0, blank = 0;
  const seenCode = new Set<string>();
  for (const r of aoa.slice(hi + 1)) {
    const n = flat(r[ni]), c = flat(r[ci]);
    if (!n) continue;
    if (!c) { blank++; continue; }
    if (out.has(n)) dup++;
    if (seenCode.has(c.toLowerCase())) throw new Error(`양식에 같은 직무코드가 두 번 있습니다: ${c}`);
    seenCode.add(c.toLowerCase());
    out.set(n, c);
  }
  return { codes: out, dup, blank };
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const apply = args.includes('--apply');
  if (!file || !fs.existsSync(file)) { console.error('사용법: npx tsx scripts/apply-jobcodes.ts "<양식 파일.xlsx>" [--apply]'); process.exit(1); }
  const { codes, dup, blank } = readCodes(file);
  console.log(`양식: 직무코드가 적힌 사람 ${codes.size}명 · 코드 빈칸 ${blank}명 · 같은 이름 ${dup}건`);
  const { read, mutate, DEFAULT_COMPANY, DEMO_COMPANY } = await import('../src/server/store');
  const { touch } = await import('../src/lib/engine');

  const run = (label: string) => (s: State) => {
    const active = s.people.filter((p) => p.active);
    const assign = new Map<string, string>();
    let same = 0, none = 0;
    for (const p of active) {
      const c = codes.get(flat(p.name));
      if (!c) { none++; continue; }
      if (p.empNo === c) same++;
      assign.set(p.id, c);
    }
    // 그 코드를 쓰던 다른 사람(퇴사자 등)은 「-이전」을 붙여 비켜 둔다
    const taken = new Set([...assign.values()].map((c) => c.toLowerCase()));
    const has = (v: string) => s.people.some((p) => p.empNo.toLowerCase() === v.toLowerCase());
    let moved = 0;
    for (const p of s.people) {
      if (assign.has(p.id) || !taken.has(p.empNo.toLowerCase())) continue;
      let v = `${p.empNo}-이전`;
      for (let k = 2; has(v); k++) v = `${p.empNo}-이전${k}`;
      p.empNo = v; moved++;
    }
    for (const p of s.people) { const c = assign.get(p.id); if (c) p.empNo = c; }
    // 잠깐 따로 두었던 직무코드 칸(settings.jobCodes)은 쓰지 않으므로 지운다
    delete (s.settings as unknown as Record<string, unknown>).jobCodes;
    touch(s);
    const byPrefix = new Map<string, number>();
    for (const p of active) if (assign.has(p.id)) { const k = p.empNo.split('-')[0]; byPrefix.set(k, (byPrefix.get(k) ?? 0) + 1); }
    const uniq = new Set(s.people.map((p) => p.empNo.toLowerCase())).size === s.people.length;
    console.log(`${label}: 재직 ${active.length}명 — 사번을 직무코드로 바꿈 ${assign.size - same}명 · 이미 같음 ${same}명 · 양식에 코드 없음 ${none}명 · 비켜 둔 사람 ${moved}명 · 양식에만 있는 사람(지원팀 등) ${codes.size - assign.size}명`);
    console.log(`  반영 뒤: ${[...byPrefix.entries()].map(([k, n]) => `${k} ${n}명`).join(' · ') || '없음'} · 겹치는 값 ${uniq ? '없음' : '있음(확인 필요)'}`);
    return !!s.settings.demoRealNames;
  };
  const copy = (s: State) => JSON.parse(JSON.stringify(s)) as State;

  const realNames = apply ? await mutate(DEFAULT_COMPANY, run('실제 회사')) : await read(DEFAULT_COMPANY, (s) => run('실제 회사')(copy(s)));
  if (!realNames) console.log('체험 회사는 가상 이름을 쓰고 있어 그대로 둡니다.');
  else if (apply) await mutate(DEMO_COMPANY, run('체험 회사')); else await read(DEMO_COMPANY, (s) => run('체험 회사')(copy(s)));
  console.log(apply ? '\n반영했습니다.' : '\n미리 보기만 했습니다. 반영하려면 끝에 --apply 를 붙이세요.');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
