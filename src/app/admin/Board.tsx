'use client';
// 라인 배치(반장): 먼저 「인원수 보내기」로 그 날짜의 주간 · 야간에 필요한 인원수를 관리자에게 보낸다(생산 배대를 보고 정한 수).
// 관리자가 그 수에 맞춰 「배치」에서 부서별로 정해 준 명단을 받아, 누가 어느 라인에 설지 손으로 정한다.
// 공장·교대·날짜 선택, 요약, 관리자가 준 명단(라인 미정), 라인별 생산 제품과 배치, 확정, 결근 등 등록.
// 안 쓰는 라인은 「접기」로 접어 둔다(필요 인원에서 빠진다). 아래 「접어 둔 라인」에서 누르면 다시 펼쳐진다.
// 자동 배치 · 쉬는 사람에게 요청 · 아웃소싱 요청은 관리자의 일이라 여기에 없다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, qs, type Any } from '../client';
import type { TabProps } from './page';
import { COMPANY_NAME, FLAG_LABEL, KIND_LABEL, REPORTER_LABEL, WEEKDAY, md } from '@/lib/labels';
import { addDays, dow } from '@/lib/dates';

const hhmm = (isoStr: string) => new Date(Date.parse(isoStr) + 9 * 3600000).toISOString().slice(11, 16);
const EXCEPTIONS: [string, string][] = [['absent', '결근'], ['sick', '병가'], ['early', '조퇴'], ['late', '지각']];
const ORDER: Record<string, number> = { failed: 0, decided: 1, 'in-progress': 2, 'pre-board': 2, resolved: 3 };
const TAG: Record<string, string> = { sub: '대체', support: '지원' };
/** 보낸 시각: 12/30 08:12 */
const sentWhen = (isoStr: string) => {
  const k = new Date(Date.parse(isoStr) + 9 * 3600000).toISOString();
  return `${md(k.slice(0, 10))} ${k.slice(11, 16)}`;
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 권한이 없는 브라우저에서는 임시 입력 칸으로 복사한다
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export default function Board({ act, refresh, say, onPending }: TabProps & { onPending: (n: number) => void }) {
  const [q, setQ] = useState<{ factory?: string; date?: string; shift?: string } | null>(null);
  const [d, setD] = useState<Any>(null);
  const [pick, setPick] = useState<Any>(null);
  const [needOpen, setNeedOpen] = useState(false);

  const started = useRef(false);
  useEffect(() => {
    // 체험 관리자 계정은 /admin?shift=…&factory=… 로 열려 그날 시연 교대·공장이 선택된다.
    // 주소의 값은 한 번만 읽고 지운다(개발 모드에서 두 번 실행돼도 값을 잃지 않게).
    if (started.current) return;
    started.current = true;
    const p = new URLSearchParams(window.location.search);
    setQ({ factory: p.get('factory') ?? undefined, date: p.get('date') ?? undefined, shift: p.get('shift') ?? undefined });
    if (p.get('shift')) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  // 관리자가 명단을 고치면 반장 화면에도 곧 보이게 한다
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) reload.current(); }, 20000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    if (!q) return;
    try {
      const r = await get(`/api/admin/board?${qs(q)}`);
      setD(r);
      onPending(r.pendingLeaves);
    } catch (e) {
      say((e as Error).message, true);
    }
  }, [q, say, onPending]);

  useEffect(() => { load(); }, [load, refresh]);
  useEffect(() => { reload.current = () => { void load(); }; }, [load]);

  if (!d) return <div className="loading">불러오는 중…</div>;

  const key = { factoryId: d.factoryId, date: d.date, shift: d.shift };
  const sel = (patch: Any) => setQ({ factory: d.factoryId, date: d.date, shift: d.shift, ...patch });

  const all = d.rows.filter((r: Any) => !r.unmanned);
  const rows = all.filter((r: Any) => r.status !== 'off');
  const folded = all.filter((r: Any) => r.status === 'off');
  const { need, present, diff } = d.summary;
  const absences = d.absences
    .filter((a: Any) => a.status !== 'not-needed')
    .sort((a: Any, b: Any) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || (a.createdAt < b.createdAt ? 1 : -1));
  const open = absences.filter((a: Any) => a.status !== 'resolved').length;
  const shiftText = d.shift === 'day' ? '주간' : '야간';
  const factoryName = d.factories.find((f: Any) => f.id === d.factoryId)?.name ?? '';
  const pname = (id: string | null) => d.products.find((p: Any) => p.id === id)?.name ?? '';

  // 관리자가 준 명단 가운데 아직 라인이 없는 사람(구분별로 묶는다)
  const roster: Any[] = d.roster;
  const groups = [...new Set(roster.map((p) => p.group))].map((g) => ({ key: g as string, people: roster.filter((p) => p.group === g) }));
  const lines = rows;

  const setPlan = (row: Any, value: string) => act({ type: 'setPlan', date: d.date, shift: d.shift, postId: row.postId, productId: value || null, status: 'run' });
  const fold = (row: Any, on: boolean) => {
    if (on && row.assigned.length && !confirm(`${row.code}에 있는 ${row.assigned.length}명은 명단(라인 미정)으로 돌아갑니다. 접을까요?`)) return;
    void act({ type: 'foldLine', date: d.date, shift: d.shift, postId: row.postId, fold: on }, on ? `${row.code} 라인을 접었습니다.` : `${row.code} 라인을 펼쳤습니다.`);
  };
  const setNeed = (row: Any, n: number) => act({ type: 'needSet', date: d.date, shift: d.shift, postId: row.postId, need: Math.max(0, n) });

  /** 배치표를 글로 만든다(메신저·문자에 붙여 넣기 좋게) */
  const boardText = () => [
    `[${COMPANY_NAME}] ${factoryName} ${md(d.date)}(${WEEKDAY[dow(d.date)]}) ${shiftText} ${d.times.start}~${d.times.end} 배치표`,
    ...rows.filter((r: Any) => r.need > 0 || r.assigned.length > 0).map((r: Any) => {
      const people = [...r.assigned.map((a: Any) => a.name), ...Array.from({ length: r.vacancies }, () => '(빈자리)')].join(', ');
      const product = r.kind === 'line' && pname(r.productId) ? ` [${pname(r.productId)}]` : '';
      return `${r.code}${r.kind === 'line' ? '' : ` ${r.name}`}${product}: ${people || '-'}`;
    }),
    ...(roster.length ? [`라인 미정: ${roster.map((p) => p.name).join(', ')}`] : []),
  ].join('\n');

  return (
    <div style={{ maxWidth: 1100 }}>
      <div className="toolbar">
        <div className="seg">
          {d.factories.map((f: Any) => (
            <button key={f.id} className={d.factoryId === f.id ? 'on' : ''} onClick={() => sel({ factory: f.id })}>{f.name}</button>
          ))}
        </div>
        <div className="seg">
          <button className={d.shift === 'day' ? 'on' : ''} onClick={() => sel({ shift: 'day' })}>주간</button>
          <button className={d.shift === 'night' ? 'on' : ''} onClick={() => sel({ shift: 'night' })}>야간</button>
        </div>
        <button className="btn btn-sm" onClick={() => sel({ date: addDays(d.date, -1) })}>이전 날</button>
        <input type="date" value={d.date} onChange={(e) => e.target.value && sel({ date: e.target.value })} aria-label="날짜"
          style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid var(--border)' }} />
        <button className="btn btn-sm" onClick={() => sel({ date: addDays(d.date, 1) })}>다음 날</button>
        <span className="muted" style={{ fontSize: 13 }}>{d.times.start}~{d.times.end}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="btn btn-sm btn-primary" onClick={() => setNeedOpen(true)} title="이 날짜의 주간 · 야간에 필요한 인원수를 관리자에게 보냅니다">인원수 보내기</button>
          <button className="btn btn-sm" disabled={!d.hasAssignments}
            onClick={async () => say((await copyText(boardText())) ? '배치표를 복사했습니다. 메신저나 문자에 붙여 넣으세요.' : '복사하지 못했습니다.')}>배치표 복사</button>
        </span>
      </div>

      <div className="card big-summary" style={{ marginBottom: 14 }}>
        <div><div className="label">필요</div><div className="n">{need}명</div></div>
        <div><div className="label">출근</div><div className="n">{present}명</div></div>
        <div>
          <div className="label">결과</div>
          <div className="n" style={{ color: diff < 0 ? 'var(--danger)' : 'var(--ok)' }}>
            {diff < 0 ? `${-diff}명 부족` : diff > 0 ? `${diff}명 여유` : '딱 맞음'}
          </div>
        </div>
        <div className="summary-actions">
          <button className="btn btn-ok" style={{ minHeight: 48, fontSize: 17 }} disabled={!d.hasAssignments}
            onClick={() => (!roster.length || confirm(`아직 라인이 없는 사람이 ${roster.length}명 있습니다. 그래도 확정할까요?`)) && void act({ type: 'confirm', ...key })}>
            {d.status === 'confirmed' ? '확정됨' : '확정'}
          </button>
        </div>
      </div>

      <div className="card roster">
        <div className="roster-head">
          <strong>관리자가 준 명단</strong>
          <span className="muted">{d.deptPlaced ? `출근 ${present}명 · 라인 미정 ${roster.length}명` : '부서 배치 전'}</span>
        </div>
        {groups.map((g) => (
          <div key={g.key} className="roster-row">
            <span className="roster-label">
              {g.people[0].gender && <span className={`gtag g-${g.key}`}>{g.people[0].gender}</span>} {g.people[0].groupLabel} {g.people.length}명
            </span>
            {g.people.map((p) => (
              <button key={p.personId} className={`slot ${p.out ? 'out' : p.tag ? 'sub' : ''}`} onClick={() => setPick({ p })}>
                {p.name}{TAG[p.tag] && <span className="slot-tag">{TAG[p.tag]}</span>}
              </button>
            ))}
          </div>
        ))}
        <p className="muted roster-hint">
          {!d.deptPlaced ? '관리자가 아직 이 교대의 부서 배치를 하지 않았습니다. 관리자가 「배치」에서 「자동 배치」를 하면 명단이 여기에 나옵니다.'
            : roster.length ? '이름을 누르고 라인을 고르면 들어갑니다. 사람이 모자라면 관리자가 「배치」에서 채워야 여기에 나옵니다.'
            : present ? '모두 라인에 들어갔습니다. 이름을 누르면 다른 라인으로 옮기거나 뺄 수 있습니다.'
              : '이 교대 명단에 사람이 없습니다. 관리자가 「배치」에서 부서별로 사람을 정하면 여기에 나옵니다.'}
        </p>
      </div>

      <table className="grid board">
        <thead>
          <tr>
            <th style={{ width: 150 }}>라인</th>
            <th style={{ width: 230 }}>생산 제품</th>
            <th style={{ width: 96 }}>필요</th>
            <th>배치</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r: Any) => {
            return (
              <tr key={r.postId}>
                <td className="c-line">
                  <strong>{r.code}</strong> <span className="muted">{r.name}</span>
                  {d.hardPosts.includes(r.postId) && <span className="badge badge-warn" style={{ marginLeft: 6 }} title="어려운 라인: 같은 사람이 계속 서지 않게 돌아가며 배정합니다">어려움</span>}
                </td>
                <td className="c-plan">
                  {r.kind === 'line' ? (
                    <span className="line-plan">
                      <select value={r.productId ?? ''} onChange={(e) => setPlan(r, e.target.value)} aria-label={`${r.code} 생산 제품`}>
                        <option value="">제품 미정</option>
                        {d.products.map((p: Any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      <button className="fold-btn" onClick={() => fold(r, true)} aria-label={`${r.code} 라인 접기`} title="지금 안 쓰는 라인이면 접어 두세요. 필요 인원에서 빠지고, 아래에서 다시 펼칠 수 있습니다.">접기</button>
                    </span>
                  ) : <span className="muted">{r.role}</span>}
                </td>
                <td className="c-need">
                  <span className="need-step" title="이 교대에만 적용됩니다. 같은 제품이어도 현장 상황에 맞게 바꾸세요. (0명 = 옆 라인 담당자가 함께 봄)">
                    <button aria-label={`${r.code} 필요 인원 줄이기`} disabled={r.need <= 0} onClick={() => setNeed(r, r.need - 1)}>−</button>
                    <span>{r.need}<span className="c-need-unit">명 필요</span></span>
                    <button aria-label={`${r.code} 필요 인원 늘리기`} onClick={() => setNeed(r, r.need + 1)}>+</button>
                  </span>
                </td>
                <td className="c-people">
                  {r.assigned.map((a: Any) => (
                    <button key={a.id} className={`slot ${a.out ? 'out' : a.source === 'sub' || a.source === 'move' ? 'sub' : ''}`}
                      title={[a.reason, ...a.flags.map((f: string) => FLAG_LABEL[f] ?? f)].filter(Boolean).join(' · ')}
                      onClick={() => setPick({ a, row: r })}>{a.name}</button>
                  ))}
                  {Array.from({ length: r.vacancies }, (_, i) => (
                    <button key={i} className="slot empty" style={{ cursor: 'pointer' }} onClick={() => setPick({ row: r })}>빈자리 +</button>
                  ))}
                  {r.assigned.length > 0 && r.assigned.every((a: Any) => a.out) && r.kind === 'line' && (
                    <span className="rec-warn" style={{ fontSize: 12, marginLeft: 6 }}>⚠ 일용직만 있음 — 기존 근무자와 함께 세워 주세요</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {folded.length > 0 && (
        <div className="card folded">
          <strong>접어 둔 라인 {folded.length}개</strong>
          {folded.map((r: Any) => (
            <button key={r.postId} className="slot" onClick={() => fold(r, false)} aria-label={`${r.code} 라인 펼치기`} title={pname(r.productId) || undefined}>
              {r.code} <span className="slot-line">펼치기</span>
            </button>
          ))}
          <span className="muted folded-hint">지금 안 쓰는 라인입니다. 누르면 다시 펼쳐져 제품 · 인원을 정할 수 있습니다.</span>
        </div>
      )}

      <p className="muted" style={{ fontSize: 13 }}>
        빈자리를 누르면 명단에서 넣을 사람을 고릅니다. 라인에 있는 이름을 누르면 다른 라인으로 옮기거나 빼고, 결근 · 병가 · 조퇴 · 지각을 등록할 수 있습니다.
      </p>

      {absences.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h2 style={{ fontSize: 17, marginBottom: 8 }}>
            결근 · 예외 상황 {open > 0 && <span className="badge badge-danger">자리 빔 {open}</span>}
          </h2>
          {absences.map((a: Any) => <AbsenceCard key={a.id} a={a} act={act} />)}
        </div>
      )}

      {pick && <PickDialog d={d} pick={pick} roster={roster} lines={lines} act={act} onClose={() => setPick(null)} />}
      {needOpen && <NeedDialog factoryId={d.factoryId} date={d.date} act={act} say={say} onClose={() => setNeedOpen(false)} />}
    </div>
  );
}

function AbsenceCard({ a, act }: { a: Any; act: TabProps['act'] }) {
  const done = a.status === 'resolved';
  return (
    <div className={`card abs-card ${done ? 'resolved' : a.status}`}>
      <div className="abs-head">
        <strong>{a.postCode ? `${a.postCode} ${a.postName}` : '부서 인원'}</strong>
        <span>{a.name} · {KIND_LABEL[a.kind as 'absent']}</span>
        <span className="muted">{REPORTER_LABEL[a.reportedBy]} 신고 {hhmm(a.createdAt)}</span>
        {!done && a.kind !== 'short' && (
          <button className="btn btn-sm" style={{ marginLeft: 'auto' }}
            onClick={() => confirm(`${a.name} 님의 신고를 취소하고 원래 자리로 되돌릴까요?`) && void act({ type: 'cancelAbsence', absenceId: a.id })}>신고 취소</button>
        )}
      </div>
      {done ? (
        <div style={{ color: 'var(--ok)', fontWeight: 700, marginTop: 4 }}>{a.resolvedName} 투입 완료</div>
      ) : (
        <div className="abs-state" style={{ marginBottom: 0 }}>
          {a.postCode ? `${a.postCode} 자리가 비었습니다. 명단에 남은 사람이 있으면 빈자리를 눌러 넣고, 없으면 관리자에게 사람을 요청하세요.`
            : '관리자가 대신 나올 사람을 찾고 있습니다. 채워지면 명단에 나옵니다.'}
        </div>
      )}
    </div>
  );
}

/** 명단의 이름 · 라인의 이름 · 빈자리를 눌렀을 때 뜨는 창 */
/**
 * 인원수 보내기(반장): 날짜를 고르고 주간 · 야간에 필요한 인원수를 적어 관리자에게 보낸다.
 * 보낸 수가 관리자 「배치」 화면의 필요 인원이 된다. 몇 번이든 고쳐서 다시 보낼 수 있다.
 */
function NeedDialog({ factoryId, date: date0, act, say, onClose }: {
  factoryId: string; date: string; act: TabProps['act']; say: TabProps['say']; onClose: () => void;
}) {
  const [date, setDate] = useState(date0);
  const [v, setV] = useState<Any>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setV(null);
    get(`/api/admin/need?${qs({ factory: factoryId, date })}`).then((r) => {
      if (!live) return;
      setV(r);
      setForm(Object.fromEntries(r.shifts.flatMap((x: Any) => x.groups.map((g: Any) => [`${x.shift}|${g.group}`, String(g.need)]))));
    }).catch((e) => say((e as Error).message, true));
    return () => { live = false; };
  }, [factoryId, date, say]);

  const num = (k: string) => Math.min(99, Math.max(0, parseInt(form[k] ?? '', 10) || 0));
  const changedIn = (x: Any) => x.groups.some((g: Any) => num(`${x.shift}|${g.group}`) !== g.need);
  const rerun = !!v && v.shifts.some((x: Any) => x.placed && changedIn(x));
  const send = async () => {
    if (!v || busy) return;
    setBusy(true);
    const shifts = Object.fromEntries(v.shifts.map((x: Any) => [x.shift, Object.fromEntries(x.groups.map((g: Any) => [g.group, num(`${x.shift}|${g.group}`)]))]));
    const r = await act({ type: 'sendNeed', factoryId, date, shifts });
    setBusy(false);
    if (!r) return;
    say(r.replaced ? '관리자에게 보냈습니다. 이미 배치한 교대는 바뀐 수에 맞춰 다시 배치됐습니다.' : '관리자에게 보냈습니다.');
    onClose();
  };

  return (
    <div className="popover" onClick={onClose}>
      <div className="card fit" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="dlg-x" aria-label="닫기" onClick={onClose}>×</button>
        <h3 style={{ marginBottom: 6 }}>인원수 보내기 <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>{v?.factory}</span></h3>
        <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
          날짜를 고르고 주간 · 야간에 필요한 인원수를 적어 보내면 관리자 「배치」 화면의 필요 인원이 됩니다. 몇 번이든 고쳐서 다시 보낼 수 있습니다.
        </p>
        <div className="need-date">
          <button className="btn btn-sm" onClick={() => setDate(addDays(date, -1))}>이전 날</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="인원수를 보낼 날짜" />
          <button className="btn btn-sm" onClick={() => setDate(addDays(date, 1))}>다음 날</button>
          <span className="muted">{md(date)} ({WEEKDAY[dow(date)]})</span>
        </div>
        {!v ? <div className="muted rec-empty">불러오는 중…</div> : (
          <div className="need-form fit-scroll">
            {v.shifts.map((x: Any) => (
              <div key={x.shift} className="need-shift">
                <div className="need-shift-head">
                  <strong>{x.shift === 'day' ? '주간' : '야간'}</strong>
                  <span className="muted">{x.times.start}~{x.times.end}</span>
                  <span className={`badge ${x.sentAt ? 'badge-ok' : ''}`}>{x.sentAt ? `${sentWhen(x.sentAt)} 보냄` : '아직 안 보냄'}</span>
                  {x.placed && <span className="badge badge-wait">관리자 배치함</span>}
                </div>
                <div className="need-inputs">
                  {x.groups.map((g: Any) => {
                    const k = `${x.shift}|${g.group}`;
                    return (
                      <label key={g.group} className={num(k) !== g.need ? 'changed' : ''}>
                        <span className="need-name">{g.gender && <span className={`gtag g-${g.group}`}>{g.gender}</span>}{g.label}</span>
                        <input type="number" inputMode="numeric" min={0} max={99} value={form[k] ?? ''}
                          aria-label={`${x.shift === 'day' ? '주간' : '야간'} ${g.label} 필요 인원`}
                          onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                        <span>명</span>
                      </label>
                    );
                  })}
                  <div className="need-total">합계 <strong>{x.groups.reduce((n: number, g: Any) => n + num(`${x.shift}|${g.group}`), 0)}</strong>명</div>
                </div>
              </div>
            ))}
          </div>
        )}
        {rerun && <p className="need-warn">관리자가 이미 배치한 교대의 수가 바뀝니다. 보내면 바뀐 수에 맞춰 자동으로 다시 배치되고, 바뀐 내용이 관리자 화면에 나옵니다.</p>}
        <div style={{ marginTop: 12 }}>
          <button className="btn btn-primary" style={{ minHeight: 44, width: '100%' }} disabled={!v || busy} onClick={send}>관리자에게 보내기</button>
        </div>
      </div>
    </div>
  );
}

function PickDialog({ d, pick, roster, lines, act, onClose }: {
  d: Any; pick: Any; roster: Any[]; lines: Any[]; act: TabProps['act']; onClose: () => void;
}) {
  const key = { factoryId: d.factoryId, date: d.date, shift: d.shift };
  const when = <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>{md(d.date)} {d.shift === 'day' ? '주간' : '야간'}</span>;
  const run = async (body: Any) => { if (await act(body)) onClose(); };
  const lineName = (r: Any) => `${r.code}${r.kind === 'line' ? '' : ` ${r.name}`}`;

  // 빈자리를 눌렀을 때: 명단에서 넣을 사람을 고른다(그 자리와 같은 구분을 먼저 보여 준다)
  if (!pick.a && !pick.p) {
    const row = pick.row;
    // 품질검사 라인에는 여자만 선다(BOX&운반은 남녀 모두)
    const can = roster.filter((p) => !(p.male && row.group === 'W'));
    const list = [...can.filter((p) => p.group === row.group), ...can.filter((p) => p.group !== row.group)];
    return (
      <div className="popover" onClick={onClose}>
        <div className="card fit" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="dlg-x" aria-label="닫기" onClick={onClose}>×</button>
          <h3 style={{ marginBottom: 12 }}>{lineName(row)} · 빈자리 {when}</h3>
          <div className="dlg-label">명단에서 넣을 사람 고르기</div>
          {list.length ? (
            <div className="pick-people fit-scroll">
              {list.map((p) => (
                <button key={p.personId} className={`slot ${p.out ? 'out' : p.tag ? 'sub' : ''}`} onClick={() => run({ type: 'toLine', ...key, postId: row.postId, personId: p.personId })}>
                  {p.name}{TAG[p.tag] && <span className="slot-tag">{TAG[p.tag]}</span>}
                  {p.group !== row.group && <span className="slot-line">{p.groupLabel}</span>}
                </button>
              ))}
            </div>
          ) : <div className="muted rec-empty">{d.deptPlaced ? '명단에 남은 사람이 없습니다. 다른 라인의 이름을 눌러 옮기거나, 관리자에게 사람을 요청하세요.' : '관리자가 아직 이 교대의 부서 배치를 하지 않았습니다.'}</div>}
        </div>
      </div>
    );
  }

  // 이름을 눌렀을 때: 라인에 넣기 · 옮기기 · 빼기 · 결근 등 등록
  const a = pick.a ?? null; // 라인에 서 있는 사람
  const who = a ?? pick.p;
  const out = !!who.out;
  return (
    <div className="popover" onClick={onClose}>
      <div className="card fit" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="dlg-x" aria-label="닫기" onClick={onClose}>×</button>
        <h3 style={{ marginBottom: 12 }}>{who.name} {a ? `· ${lineName(pick.row)}` : '· 라인 미정'} {when}</h3>
        <div className="dlg-label">{a ? '다른 라인으로 옮기기' : '어느 라인에 넣을까요?'}</div>
        <div className="line-grid fit-scroll">
          {lines.filter((r) => r.postId !== pick.row?.postId && !(who.male && r.group === 'W')).map((r) => (
            <button key={r.postId} className={`btn btn-sm ${r.vacancies > 0 ? 'btn-primary' : ''}`} onClick={() => run({ type: 'toLine', ...key, postId: r.postId, personId: who.personId })}>
              <span>{lineName(r)}</span><span className="line-count">{r.assigned.length}/{r.need}</span>
            </button>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>색이 진한 라인은 빈자리가 있는 곳입니다(지금 인원/필요 인원).{who.male && ' 품질검사 라인은 여자만 설 수 있어 나오지 않습니다.'}</p>
        {out ? (
          <p className="muted" style={{ margin: '12px 0 0', fontSize: 13 }}>관리자가 아웃소싱 업체에 요청한 인원입니다. 업체에서 오는 분이 이 자리에 섭니다.</p>
        ) : (
          <>
            <div className="dlg-label" style={{ marginTop: 14 }}>못 나오는 경우 (관리자에게 알림이 갑니다)</div>
            <div className="exc-grid">
              {EXCEPTIONS.map(([kind, label]) => (
                <button key={kind} className="btn btn-danger" onClick={() => run({ type: 'absence', personId: who.personId, date: d.date, shift: d.shift, kind })}>{label}</button>
              ))}
            </div>
          </>
        )}
        {a && (
          <div style={{ display: 'flex', marginTop: 14 }}>
            <button className="btn danger-text" onClick={() => run({ type: 'offLine', assignmentId: a.id })}>라인에서 빼기</button>
          </div>
        )}
      </div>
    </div>
  );
}
