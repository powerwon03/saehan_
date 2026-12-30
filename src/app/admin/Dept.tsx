'use client';
// 배치(관리자 · 지원팀): 한 교대의 모든 부서를 한 화면에. 실제로 쓰는 「부서별 근무자 배치」 양식과 같은 모양이다.
// 관리자는 사람을 부서 · 구분(남 BOX&운반 / 여 품질검사)까지만 넣고, 어느 라인에 설지는 반장이 「라인 배치」에서 정한다.
//  · 교대마다 「자동 배치」를 눌러야 사람이 부서별로 들어간다(누르기 전에는 비어 있고, 반장도 시작할 수 없다)
//  · 인원이 모자라면: 쉬는 사람 추천(전화 · 요청 · 배치) → 그래도 없으면 아웃소싱 업체에 인원수 요청
//  · 인원이 남으면: 모자라는 다른 부서로 옮기거나, 이번 달에 많이 일한 사람부터 휴무 부여
//  · 자동 배치 뒤 고치기: 이름을 누르면 바꿀 수 있는 다른 사람이 뜬다(고르면 그 사람으로 바뀐다). 옮기기 · 빼기 · 결근 등록도 같은 창에서
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, qs, type Any } from '../client';
import type { TabProps } from './page';
import { COMPANY_NAME, CREW_SHORT, FLAG_LABEL, KIND_LABEL, md } from '@/lib/labels';
import { addDays } from '@/lib/dates';

const EXCEPTIONS: [string, string][] = [['absent', '결근'], ['sick', '병가'], ['early', '조퇴'], ['late', '지각']];
const WHY: Record<string, string> = { exp: '업무 경험', product: '같은 제품', avail: '출근 가능 표시' };
const TAG: Record<string, string> = { sub: '대체', support: '지원', out: '일용직' };
const REQ_TEXT: Record<string, string> = { sent: '응답 대기', declined: '거절', expired: '응답 없음' };

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** 보낸 시각: 12/30 08:12 */
const sentWhen = (isoStr: string) => {
  const k = new Date(Date.parse(isoStr) + 9 * 3600000).toISOString();
  return `${md(k.slice(0, 10))} ${k.slice(11, 16)}`;
};

export default function Dept({ act, refresh, say, onPending }: TabProps & { onPending: (n: number) => void }) {
  const [q, setQ] = useState<{ date?: string; shift?: string } | null>(null);
  const [d, setD] = useState<Any>(null);
  const [dlg, setDlg] = useState<Any>(null);
  const [, setTick] = useState(0);
  const fetchedAt = useRef(0);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const p = new URLSearchParams(window.location.search);
    setQ({ date: p.get('date') ?? undefined, shift: p.get('shift') ?? undefined });
    if (p.get('shift')) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    if (!q) return;
    try {
      const r = await get(`/api/admin/dept?${qs(q)}`);
      fetchedAt.current = Date.now();
      setD(r);
      onPending(r.pendingLeaves);
    } catch (e) {
      say((e as Error).message, true);
    }
  }, [q, say, onPending]);
  useEffect(() => { load(); }, [load, refresh]);
  // 반장이 인원수를 보내면(다시 자동 배치 포함) 열어 둔 화면에도 곧 보이게 한다
  const reload = useRef<() => void>(() => {});
  useEffect(() => { reload.current = () => { void load(); }; }, [load]);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) reload.current(); }, 20000);
    return () => clearInterval(t);
  }, []);

  if (!d) return <div className="loading">불러오는 중…</div>;

  const sel = (patch: Any) => setQ({ date: d.date, shift: d.shift, ...patch });
  const serverNow = () => Date.parse(d.nowIso) + (Date.now() - fetchedAt.current);
  const minsLeft = (expiresAt: string) => Math.max(0, Math.ceil((Date.parse(expiresAt) - serverNow()) / 60000));
  const shiftText = d.shift === 'day' ? '주간' : '야간';
  const key = (factoryId: string) => ({ factoryId, date: d.date, shift: d.shift });
  const { need, present, short, spare } = d.summary;
  const auto = () => act({ type: 'autoDept', date: d.date, shift: d.shift }, d.placed ? '부서별 인원을 다시 맞췄습니다.' : '자동 배치했습니다.');

  /** 배치표를 글로 만든다(실제 양식과 같은 순서: 부서 → 남 BOX&운반 / 여 품질검사) */
  const text = () => [
    `[${COMPANY_NAME}] 부서별 근무자 배치 · ${md(d.date)}(${d.weekday}) ${shiftText}근무 ${d.times.start}~${d.times.end}`,
    ...d.depts.flatMap((dep: Any) => dep.groups.map((g: Any) =>
      `${dep.name} ${g.gender ? `${g.gender} ` : ''}${g.label} (${g.count}명): ${g.people.map((p: Any) => p.name).join(', ') || '-'}`)),
    `총인원 ${present}명`,
  ].join('\n');

  /**
   * 실제 「부서별 근무자 배치」 엑셀 양식(부서별인원배치현황)과 같은 모양으로 내보낸다.
   * 양식처럼 이 교대 다음 교대(야간 → 다음 날 주간, 주간 → 그날 야간)도 배치가 끝나 있으면 아래에 함께 넣는다.
   */
  async function exportForm() {
    try {
      const { buildDeptForm } = await import('@/lib/deptForm');
      const block = (x: Any) => ({
        date: x.date as string, shift: x.shift as 'day' | 'night',
        depts: x.depts.map((dep: Any) => ({
          name: dep.name as string,
          groups: dep.groups.map((g: Any) => ({ group: g.group, gender: g.gender, label: g.label, count: g.count, diff: g.diff, names: g.people.map((p: Any) => p.name) })),
        })),
      });
      const next = d.shift === 'night' ? { date: addDays(d.date, 1), shift: 'day' } : { date: d.date, shift: 'night' };
      const after = await get(`/api/admin/dept?${qs(next)}`);
      const blocks = [block(d), ...(after.placed ? [block(after)] : [])];
      const data = await buildDeptForm(blocks, d.notice ?? undefined);
      const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `부서별인원배치현황_${d.date}_${shiftText}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say(blocks.length > 1 ? '엑셀 양식을 받았습니다(이 교대와 다음 교대).' : '엑셀 양식을 받았습니다.');
    } catch (e) {
      say((e as Error).message || '엑셀을 만들지 못했습니다.', true);
    }
  }

  return (
    <div style={{ maxWidth: 1160 }}>
      <div className="toolbar">
        <div className="seg">
          <button className={d.shift === 'day' ? 'on' : ''} onClick={() => sel({ shift: 'day' })}>주간</button>
          <button className={d.shift === 'night' ? 'on' : ''} onClick={() => sel({ shift: 'night' })}>야간</button>
        </div>
        <button className="btn btn-sm" onClick={() => sel({ date: addDays(d.date, -1) })}>이전 날</button>
        <input type="date" value={d.date} onChange={(e) => e.target.value && sel({ date: e.target.value })} aria-label="날짜"
          style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid var(--border)' }} />
        <button className="btn btn-sm" onClick={() => sel({ date: addDays(d.date, 1) })}>다음 날</button>
        <strong>{md(d.date)} ({d.weekday}) {shiftText}근무</strong>
        <span className="muted" style={{ fontSize: 13 }}>{d.times.start}~{d.times.end}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button className="btn btn-sm" onClick={async () => say((await copyText(text())) ? '배치표를 복사했습니다. 메신저나 문자에 붙여 넣으세요.' : '복사하지 못했습니다.')}>배치표 복사</button>
          <button className="btn btn-sm" onClick={exportForm}>엑셀 양식으로 받기</button>
        </span>
      </div>

      <div className="card big-summary" style={{ marginBottom: 14 }}>
        <div><div className="label">필요</div><div className="n">{need}명</div></div>
        <div><div className="label">{d.placed ? '총인원' : '나올 사람'}</div><div className="n">{d.placed ? present : d.expected}명</div></div>
        <div>
          <div className="label">결과</div>
          {d.placed ? (
            <div className="n" style={{ color: short ? 'var(--danger)' : 'var(--ok)' }}>
              {short ? `${short}명 부족` : spare ? `${spare}명 여유` : '딱 맞음'}
              {short > 0 && spare > 0 && <span style={{ fontSize: 16, color: 'var(--ok)', marginLeft: 10 }}>다른 부서 {spare}명 여유</span>}
            </div>
          ) : <div className="n" style={{ color: 'var(--text-2)' }}>배치 전</div>}
        </div>
        <div className="summary-actions">
          {d.placed
            ? <button className="btn" onClick={auto} title="자동으로 보낸 지원을 되돌리고 부서별 인원을 다시 맞춥니다">다시 자동 배치</button>
            : <button className="btn btn-primary" style={{ minHeight: 48, fontSize: 17 }} onClick={auto}>자동 배치</button>}
        </div>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: '-4px 0 12px' }}>
        {d.placed
          ? '자동 배치한 결과는 고칠 수 있습니다. 이름을 누르면 바꿀 수 있는 다른 사람이 뜨고, 고르면 그 사람으로 바뀝니다. 어느 라인에 설지는 반장이 정합니다.'
          : '「자동 배치」를 누르면 이 교대에 나오는 사람이 부서별 필요 인원에 맞춰 들어갑니다. 남는 부서의 사람은 모자라는 부서로 보냅니다. 그 뒤에 반장이 라인을 정할 수 있습니다.'}
      </p>

      {/* 반장이 보낸 필요 인원: 언제 보냈는지, 마지막으로 무엇이 바뀌었는지 */}
      {d.sent.some((x: Any) => x.at) ? (
        <div className="card sent-need">
          <strong>반장이 보낸 필요 인원</strong>
          {d.sent.map((x: Any) => (
            <div key={x.factoryId} className="sent-row">
              <span className="sent-f">{x.factory}</span>
              {x.at ? (
                <span>
                  <span className="badge badge-ok">{sentWhen(x.at)} 보냄</span>
                  {x.change && <span className="sent-change">{sentWhen(x.changedAt)} 바뀜 · {x.change}</span>}
                </span>
              ) : <span className="muted">아직 안 보냄</span>}
            </div>
          ))}
        </div>
      ) : <p className="muted" style={{ fontSize: 13, margin: '-4px 0 12px' }}>반장이 아직 이 교대의 필요 인원을 보내지 않았습니다.</p>}

      {d.depts.map((dep: Any) => (
        <table key={dep.factoryId} className="grid dept" style={{ marginBottom: 14 }}>
          <thead>
            <tr>
              <th style={{ width: 150 }}>{dep.name} <span className="dept-crew">{dep.crews.map((c: string) => CREW_SHORT[c as 'A'] ?? c).join('·')}조</span></th>
              <th>근무자</th>
              <th style={{ width: 62 }}>인원</th>
              <th style={{ width: 96 }}>필요</th>
              <th style={{ width: 230 }}>상태</th>
            </tr>
          </thead>
          <tbody>
            {dep.groups.map((g: Any) => (
              <tr key={g.group}>
                <td className="c-line">{g.gender && <span className={`gtag g-${g.group}`}>{g.gender}</span>} <strong>{g.label}</strong></td>
                <td className="c-people">
                  {g.people.map((p: Any) => (
                    <button key={p.key} className={`slot ${p.out ? 'out' : p.tag ? 'sub' : ''}`} onClick={() => setDlg({ kind: 'person', dep, g, p })}
                      title={[p.company, p.crew && `${CREW_SHORT[p.crew as 'A'] ?? p.crew}조`, p.line && `라인 ${p.line}`].filter(Boolean).join(' · ')}>
                      {p.name}{p.tag && !p.out && <span className="slot-tag">{TAG[p.tag]}</span>}{p.line && <span className="slot-line">{p.line}</span>}
                    </button>
                  ))}
                  {!d.placed && <span className="muted" style={{ fontSize: 13, margin: '0 6px', whiteSpace: 'nowrap' }}>나올 사람 {g.expected}명</span>}
                  {g.absent.map((a: Any) => (
                    <span key={a.id} className="slot gone" title={`${KIND_LABEL[a.kind as 'absent']} · 눌러서 취소`}
                      onClick={() => confirm(`${a.name} 님의 ${KIND_LABEL[a.kind as 'absent']} 등록을 취소하고 되돌릴까요?`) && void act({ type: 'cancelAbsence', absenceId: a.id })}>
                      {a.name} <em>{KIND_LABEL[a.kind as 'absent']}</em>
                    </span>
                  ))}
                  {g.requests.filter((r: Any) => r.status === 'sent').map((r: Any) => (
                    <span key={r.id} className="badge badge-wait" style={{ margin: 2 }}>{r.name} 응답 대기 {minsLeft(r.expiresAt) > 90 ? `${Math.round(minsLeft(r.expiresAt) / 60)}시간` : `${minsLeft(r.expiresAt)}분`}</span>
                  ))}
                </td>
                <td className="c-need">{d.placed ? g.count : <span className="muted">-</span>}</td>
                <td className="c-need">
                  <span className="need-step" title={g.overridden ? `이 교대에만 정한 값입니다(${g.quota ? '정원' : '라인 기준 합계'} ${g.base}명)`
                    : g.quota ? '정원입니다(관리 → 제품 · 라인에서 바꿉니다). 현장 상황에 맞게 이 교대만 바꿀 수 있습니다.' : '라인별 필요 인원의 합계입니다. 현장 상황에 맞게 이 교대만 바꿀 수 있습니다.'}>
                    <button aria-label={`${dep.name} ${g.label} 필요 인원 줄이기`} disabled={g.need <= 0}
                      onClick={() => act({ type: 'groupNeed', ...key(dep.factoryId), group: g.group, need: g.need - 1 })}>−</button>
                    <span style={{ color: g.overridden ? 'var(--navy-2)' : undefined }}>{g.need}</span>
                    <button aria-label={`${dep.name} ${g.label} 필요 인원 늘리기`}
                      onClick={() => act({ type: 'groupNeed', ...key(dep.factoryId), group: g.group, need: g.need + 1 })}>+</button>
                  </span>
                </td>
                <td>
                  {!d.placed ? <span className="badge">배치 전</span> : g.diff < 0 ? (
                    <span className="dept-state">
                      <span className="badge badge-danger">{-g.diff}명 부족</span>
                      <button className="btn btn-sm btn-primary" onClick={() => setDlg({ kind: 'fill', dep, g })}>사람 찾기</button>
                    </span>
                  ) : g.diff > 0 ? (
                    <span className="dept-state">
                      <span className="badge badge-ok">{g.diff}명 여유</span>
                      <button className="btn btn-sm" onClick={() => setDlg({ kind: 'rest', dep, g })} title="남는 사람을 모자라는 부서로 옮기거나 휴무를 줍니다">옮기기 · 휴무</button>
                    </span>
                  ) : <span className="badge">맞음</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}

      {d.outsourcing.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h2 style={{ fontSize: 17, marginBottom: 8 }}>아웃소싱 인원 요청 <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>업체에 문자로 보낼 내용</span></h2>
          {d.outsourcing.map((o: Any) => (
            <div key={o.agencyId} className="card out-card">
              <div className="abs-head">
                <strong>{o.name}</strong>
                <span className="muted">합계 {o.total}명</span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  <button className="btn btn-sm btn-primary" onClick={async () => say((await copyText(o.text)) ? '문자 내용을 복사했습니다.' : '복사하지 못했습니다.')}>문자 내용 복사</button>
                  {o.phone && <a className="btn btn-sm" href={`sms:${o.phone}?body=${encodeURIComponent(o.text)}`}>문자 보내기</a>}
                </span>
              </div>
              <pre className="out-text">{o.text}</pre>
            </div>
          ))}
        </div>
      )}

      {dlg?.kind === 'person' && <PersonDialog d={d} dlg={dlg} act={act} say={say} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'fill' && <FillDialog d={d} dlg={dlg} act={act} say={say} minsLeft={minsLeft} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'rest' && <RestDialog d={d} dlg={dlg} act={act} onClose={() => setDlg(null)} />}
    </div>
  );
}

/** 이름을 눌렀을 때: 바꿀 수 있는 다른 사람 목록(고르면 그 사람으로 바뀐다) · 옮기기 · 빼기 · 결근 등 등록 */
function PersonDialog({ d, dlg, act, say, onClose }: { d: Any; dlg: Any; act: TabProps['act']; say: TabProps['say']; onClose: () => void }) {
  const { dep, g, p } = dlg;
  const [to, setTo] = useState('');
  const [recs, setRecs] = useState<Any[] | null>(null);
  const [find, setFind] = useState('');
  const base = { date: d.date, shift: d.shift };
  const run = async (body: Any, ok?: string) => { if (await act(body, ok)) onClose(); };
  const targets = d.depts.flatMap((x: Any) => x.groups.filter((y: Any) => !(x.factoryId === dep.factoryId && y.group === g.group) && (y.group !== 'W' || p.gender !== 'M'))
    .map((y: Any) => ({ value: `${x.factoryId}|${y.group}`, label: `${x.name} · ${y.gender ? `${y.gender} ` : ''}${y.label}${y.diff < 0 ? ` (${-y.diff}명 부족)` : ''}` })));

  // 쉬는 사람 후보(이번 달 근무일수 적은 순 등 추천 순서 그대로)
  useEffect(() => {
    if (p.out) return;
    get(`/api/admin/slot?${qs({ factory: dep.factoryId, date: d.date, shift: d.shift, post: `grp:${dep.factoryId}:${g.group}` })}`)
      .then((r) => setRecs(r.candidates))
      .catch((e) => { setRecs([]); say(e.message, true); });
  }, [p.out, dep.factoryId, d.date, d.shift, g.group, say]);

  // 같은 교대에 다른 부서 · 구분에 나와 있는 사람(사람이 남는 곳을 먼저). 남자는 품질검사로 가지 않는다
  const here = d.depts.flatMap((x: Any) => x.groups
    .filter((y: Any) => !(x.factoryId === dep.factoryId && y.group === g.group) && (y.group !== 'W' || p.gender !== 'M'))
    .flatMap((y: Any) => y.people.filter((o: Any) => !o.out && (g.group !== 'W' || o.gender !== 'M')).map((o: Any) => ({
      personId: o.personId, name: o.name, kind: 'move', spare: y.diff > 0,
      info: [`지금 ${x.name} · ${y.label}`, y.diff > 0 ? `${y.diff}명 여유` : y.diff < 0 ? `${-y.diff}명 부족` : '', o.line && `라인 ${o.line}`].filter(Boolean).join(' · '),
    }))))
    .sort((a: Any, b: Any) => Number(b.spare) - Number(a.spare) || a.name.localeCompare(b.name, 'ko'));
  const seen = new Set<string>([...here.map((o: Any) => o.personId), ...g.people.map((o: Any) => o.personId)]);
  const off = (recs ?? []).filter((c) => !seen.has(c.personId)).map((c) => ({
    personId: c.personId, name: c.name, kind: 'off', spare: false,
    info: [c.company, CREW_SHORT[c.crew as 'A'] ? `${CREW_SHORT[c.crew as 'A']}조` : '', `이번 달 ${c.monthDays}일 근무`, c.avail && '출근 가능 표시', c.phone && `☎ ${c.phone}`].filter(Boolean).join(' · '),
  }));
  const q = find.trim();
  const list = [...here, ...off].filter((o) => !q || o.name.includes(q));

  return (
    <div className="popover" onClick={onClose}>
      <div className="card fit" style={{ width: 'min(540px, calc(100vw - 32px))' }} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="dlg-x" aria-label="닫기" onClick={onClose}>×</button>
        <h3 style={{ marginBottom: 4 }}>{p.name}</h3>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
          {dep.name} · {g.label} · {md(d.date)} {d.shift === 'day' ? '주간' : '야간'}
          {p.company && ` · ${p.company}`}{p.crew && ` · ${CREW_SHORT[p.crew as 'A'] ?? p.crew}조`}{p.tag && ` · ${TAG[p.tag]}`}{p.line && ` · 라인 ${p.line}`}
        </p>
        {p.out ? (
          <p className="muted" style={{ fontSize: 14, margin: '0 0 8px' }}>아웃소싱 업체에 요청한 인원입니다. 필요 없어지면 빼 주세요(업체에도 알려야 합니다).</p>
        ) : (
          <>
            <div className="dlg-label">다른 사람으로 바꾸기</div>
            <input className="hr-search" style={{ width: '100%', marginBottom: 6 }} placeholder="이름 찾기" value={find} onChange={(e) => setFind(e.target.value)} aria-label="바꿀 사람 이름 찾기" />
            <div className="recs fit-scroll">
              {list.map((o) => (
                <div key={o.personId} className="rec" style={{ gridTemplateColumns: '1fr auto' }}>
                  <div className="rec-main">
                    <div className="rec-name">
                      <strong>{o.name}</strong>
                      <span className={`badge rec-kind ${o.kind === 'move' ? 'standby' : 'off'}`}>{o.kind === 'move' ? '다른 부서' : '휴무'}</span>
                    </div>
                    <div className="rec-why">{o.info}</div>
                  </div>
                  <div className="rec-act">
                    <button className="btn btn-sm btn-primary" onClick={() => run({ type: 'swapPerson', ...base, personId: p.personId, withId: o.personId },
                      o.kind === 'move' ? `${p.name} 님과 ${o.name} 님의 부서를 맞바꿨습니다.` : `${o.name} 님이 대신 나옵니다.`)}>이 사람으로</button>
                  </div>
                </div>
              ))}
              {!list.length && <div className="muted rec-empty">{recs === null ? '불러오는 중…' : '바꿀 수 있는 사람이 없습니다.'}</div>}
            </div>
            <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
              「다른 부서」 사람을 고르면 두 사람의 부서를 맞바꿉니다. 「휴무」인 사람을 고르면 그 사람이 대신 나오고 {p.name} 님은 {p.tag ? '원래대로 돌아갑니다' : '오늘 쉽니다'}(본인 확인 후).
            </p>
            <div className="dlg-label" style={{ marginTop: 14 }}>못 나오는 경우</div>
            <div className="exc-grid">
              {EXCEPTIONS.map(([kind, label]) => (
                <button key={kind} className="btn btn-danger" onClick={() => run({ type: 'absence', personId: p.personId, ...base, kind })}>{label}</button>
              ))}
            </div>
            <div className="dlg-label" style={{ marginTop: 14 }}>바꾸지 않고 옮기거나 빼기</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select value={to} onChange={(e) => setTo(e.target.value)} style={{ flex: '1 1 200px', padding: 8, borderRadius: 8 }} aria-label="옮길 부서">
                <option value="">다른 부서로 옮기기…</option>
                {targets.map((x: Any) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </select>
              <button className="btn" disabled={!to} onClick={() => {
                const [factoryId, group] = to.split('|');
                void run({ type: 'placeGroup', factoryId, group, personId: p.personId, ...base });
              }}>옮기기</button>
              {p.tag && p.assignmentId
                ? <button className="btn" onClick={() => run({ type: 'unassign', assignmentId: p.assignmentId })}>{p.tag === 'sub' ? '빼기' : '원래 부서로'}</button>
                : <button className="btn" onClick={() => run({ type: 'giveRest', personId: p.personId, ...base })}>빼기 (휴무 부여)</button>}
            </div>
          </>
        )}
        {p.assignmentId && p.out && (
          <div style={{ display: 'flex', marginTop: 16 }}>
            <button className="btn danger-text" onClick={() => run({ type: 'unassign', assignmentId: p.assignmentId })}>요청 취소 (빼기)</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 인원이 모자랄 때: ① 쉬는 사람(출근 가능 표시 → 이번 달 근무일수 적은 순) ② 아웃소싱 업체 */
function FillDialog({ d, dlg, act, say, minsLeft, onClose }: { d: Any; dlg: Any; act: TabProps['act']; say: TabProps['say']; minsLeft: (e: string) => number; onClose: () => void }) {
  const { dep, g } = dlg;
  const [recs, setRecs] = useState<Any[] | null>(null);
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [count, setCount] = useState(Math.max(1, -g.diff));
  const slot = { factoryId: dep.factoryId, date: d.date, shift: d.shift, group: g.group };

  useEffect(() => {
    get(`/api/admin/slot?${qs({ factory: dep.factoryId, date: d.date, shift: d.shift, post: `grp:${dep.factoryId}:${g.group}` })}`)
      .then((r) => setRecs(r.candidates))
      .catch((e) => { setRecs([]); say(e.message, true); });
  }, [dep.factoryId, d.date, d.shift, g.group, say]);

  const asked = new Map<string, Any>(g.requests.map((r: Any) => [r.personId, r]));
  const shown = recs ? (all ? recs : recs.slice(0, 6)) : [];
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));

  return (
    <div className="popover" onClick={onClose}>
      <div className="card" style={{ width: 'min(560px, calc(100vw - 32px))', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="dlg-x" aria-label="닫기" onClick={onClose}>×</button>
        <h3 style={{ marginBottom: 4 }}>{dep.name} · {g.gender && `${g.gender} `}{g.label} <span className="badge badge-danger">{-g.diff}명 부족</span></h3>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 13 }}>{md(d.date)} {d.shift === 'day' ? '주간' : '야간'} · 필요 {g.need}명 / 지금 {g.count}명</p>

        <div className="dlg-label">① 쉬는 사람에게 먼저 연락</div>
        <div className="muted rec-rule">「출근 가능」을 눌러 둔 사람 → 같은 부서 → 이번 달 근무일수가 적은 순서입니다.</div>
        {recs === null ? <div className="muted rec-empty">불러오는 중…</div> : !recs.length ? <div className="muted rec-empty">추천할 사람이 없습니다.</div> : (
          <div className="recs">
            {shown.map((c: Any, i: number) => {
              const req = asked.get(c.personId);
              const other = c.reasons.find((x: string) => !WHY[x]);
              const why = [`이번 달 ${c.monthDays}일 근무`, ...c.reasons.map((x: string) => WHY[x] ?? x)];
              const warn = c.cautions[0] ? FLAG_LABEL[c.cautions[0]] ?? c.cautions[0] : '';
              return (
                <div key={c.personId} className={`rec ${c.avail ? 'top' : ''}`}>
                  {c.type === 'standby' ? <span className="rec-rank">{i + 1}</span> : (
                    <input type="checkbox" checked={picked.includes(c.personId)} disabled={req?.status === 'sent'} onChange={() => toggle(c.personId)} aria-label={`${c.name} 고르기`} style={{ width: 20, height: 20 }} />
                  )}
                  <div className="rec-main">
                    <div className="rec-name">
                      <strong>{c.name}</strong>
                      <span className={`badge rec-kind ${c.type === 'standby' ? 'standby' : other ? 'other' : 'off'}`}>{c.type === 'standby' ? '대기' : '휴무'}</span>
                      {c.avail && <span className="badge badge-ok">출근 가능</span>}
                      {req && <span className={`badge ${req.status === 'sent' ? 'badge-wait' : 'badge-danger'}`}>{REQ_TEXT[req.status]}{req.status === 'sent' && ` ${minsLeft(req.expiresAt) > 90 ? `${Math.round(minsLeft(req.expiresAt) / 60)}시간` : `${minsLeft(req.expiresAt)}분`}`}</span>}
                    </div>
                    <div className="rec-why">{[c.company, CREW_SHORT[c.crew as 'A'] ? `${CREW_SHORT[c.crew as 'A']}조` : '', ...why].filter(Boolean).join(' · ')}{warn && <span className="rec-warn"> · ⚠ {warn}</span>}</div>
                    {c.type !== 'standby' && (
                      <div className="rec-phone">{c.phone ? <a href={`tel:${c.phone.replace(/[^0-9+]/g, '')}`}>☎ {c.phone}</a> : <span className="rec-warn">연락처 없음</span>}</div>
                    )}
                  </div>
                  <div className="rec-act">
                    <button className="btn btn-sm" title="전화 등으로 확인했을 때 바로 넣습니다"
                      onClick={async () => { if (await act({ type: 'placeGroup', ...slot, personId: c.personId })) onClose(); }}>배치</button>
                  </div>
                </div>
              );
            })}
            {!all && recs.length > shown.length && <button className="btn btn-sm rec-more" onClick={() => setAll(true)}>후보 {recs.length - shown.length}명 더 보기</button>}
            <button className="btn btn-primary rec-all" disabled={!picked.length} onClick={async () => {
              if (await act({ type: 'requestGroup', ...slot, personIds: picked }, `${picked.length}명에게 요청을 보냈습니다. 수락하면 바로 배치됩니다.`)) onClose();
            }}>{picked.length ? `고른 ${picked.length}명에게 요청 보내기` : '요청 보낼 사람을 고르세요'}</button>
          </div>
        )}

        <div className="dlg-label" style={{ marginTop: 16 }}>② 그래도 없으면 아웃소싱 업체에 요청</div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="need-step big">
            <button aria-label="요청 인원 줄이기" disabled={count <= 1} onClick={() => setCount(count - 1)}>−</button>
            <span>{count}명</span>
            <button aria-label="요청 인원 늘리기" disabled={count >= 20} onClick={() => setCount(count + 1)}>+</button>
          </span>
          {d.agencies.map((ag: Any) => (
            <button key={ag.id} className={`btn btn-sm${ag.id === g.agencyId ? ' btn-primary' : ''}`} onClick={async () => {
              if (await act({ type: 'outsourceGroup', ...slot, agencyId: ag.id, count }, `${ag.name}에 ${count}명을 요청하는 것으로 적었습니다. 아래 문자 내용을 업체에 보내세요.`)) onClose();
            }}>{ag.name}{g.gender ? `-${g.gender}` : ''}</button>
          ))}
          {!d.agencies.length && <span className="muted" style={{ fontSize: 13 }}>「아웃소싱」 메뉴에서 업체를 먼저 등록하세요.</span>}
        </div>
      </div>
    </div>
  );
}

/** 인원이 남을 때: 모자라는 다른 부서 · 구분으로 옮기거나, 이번 달에 많이 일한 사람부터 쉬게 한다(비수기) */
function RestDialog({ d, dlg, act, onClose }: { d: Any; dlg: Any; act: TabProps['act']; onClose: () => void }) {
  const { dep, g } = dlg;
  // 창을 연 뒤에 바뀐 인원(옮김 · 휴무)을 바로 반영한다
  const now = d.depts.find((x: Any) => x.factoryId === dep.factoryId)?.groups.find((y: Any) => y.group === g.group) ?? g;
  const left: number = now.diff;
  const list = g.people.filter((p: Any) => !p.out && !p.tag).sort((a: Any, b: Any) => b.monthDays - a.monthDays || a.name.localeCompare(b.name, 'ko'));
  const [done, setDone] = useState<Record<string, string>>({});
  // 모자라는 곳(많이 모자라는 곳부터). BOX&운반은 남녀 모두, 품질검사는 여자만
  const targets = d.depts.flatMap((x: Any) => x.groups
    .filter((y: Any) => y.diff < 0 && !(x.factoryId === dep.factoryId && y.group === g.group))
    .map((y: Any) => ({ value: `${x.factoryId}|${y.group}`, group: y.group as string, short: -y.diff as number, name: `${x.name} · ${y.gender ? `${y.gender} ` : ''}${y.label}` })))
    .sort((a: Any, b: Any) => b.short - a.short);
  const [to, setTo] = useState('');
  const target = targets.find((x: Any) => x.value === to) ?? targets[0];
  return (
    <div className="popover" onClick={onClose}>
      <div className="card fit" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="dlg-x" aria-label="닫기" onClick={onClose}>×</button>
        <h3 style={{ marginBottom: 4 }}>
          {dep.name} · {g.gender && `${g.gender} `}{g.label} {left > 0 ? <span className="badge badge-ok">{left}명 여유</span> : <span className="badge">{left < 0 ? `${-left}명 부족` : '맞음'}</span>}
        </h3>
        {target ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '4px 0 8px' }}>
            <span className="dlg-label" style={{ margin: 0 }}>옮길 곳</span>
            <select value={target.value} onChange={(e) => setTo(e.target.value)} style={{ flex: '1 1 220px', padding: 8, borderRadius: 8 }} aria-label="옮길 부서">
              {targets.map((x: Any) => <option key={x.value} value={x.value}>{x.name} ({x.short}명 부족)</option>)}
            </select>
          </div>
        ) : <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>지금 모자라는 부서가 없어 옮길 곳이 없습니다.</p>}
        <p className="muted" style={{ margin: '0 0 10px', fontSize: 12 }}>
          이번 달에 많이 일한 사람부터 보여 줍니다. {target && '「옮기기」를 누르면 그 사람이 모자라는 곳으로 가고(「지원」 표시), '}「휴무 부여」를 누르면 오늘 쉬는 것으로 바뀌어 근무자 화면에도 표시됩니다(근태 평가에서는 빠진 날로 세지 않습니다).
        </p>
        <div className="recs fit-scroll">
          {list.map((p: Any) => {
            const blocked = !!target && target.group === 'W' && p.gender === 'M';
            return (
              <div key={p.personId} className="rec">
                <span className="rec-rank">{p.monthDays}</span>
                <div className="rec-main">
                  <div className="rec-name"><strong>{p.name}</strong></div>
                  <div className="rec-why">{[p.company, p.crew && `${CREW_SHORT[p.crew as 'A'] ?? p.crew}조`, `이번 달 ${p.monthDays}일 근무`, p.line && `라인 ${p.line}`].filter(Boolean).join(' · ')}</div>
                </div>
                <div className="rec-act">
                  {done[p.personId] ? <span className="badge badge-ok">{done[p.personId]}</span> : (
                    <>
                      {target && (
                        <button className="btn btn-sm btn-primary" disabled={blocked} title={blocked ? '남자는 품질검사에 넣지 않습니다' : undefined} onClick={async () => {
                          const [factoryId, group] = target.value.split('|');
                          if (await act({ type: 'placeGroup', factoryId, group, personId: p.personId, date: d.date, shift: d.shift })) setDone((x) => ({ ...x, [p.personId]: `${target.name}로 옮김` }));
                        }}>옮기기</button>
                      )}
                      <button className="btn btn-sm" onClick={async () => {
                        if (await act({ type: 'giveRest', personId: p.personId, date: d.date, shift: d.shift })) setDone((x) => ({ ...x, [p.personId]: '휴무 처리됨' }));
                      }}>휴무 부여</button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
