'use client';
// 배치(관리자 · 지원팀): 한 교대의 모든 부서를 한 화면에. 실제로 쓰는 「부서별 근무자 배치」 양식과 같은 모양이다.
// 반장이 보낸 인원수에 맞춰, 관리자가 사람을 부서 · 구분(남 BOX&운반 / 여 품질검사)에 넣는다.
// 반장 · OP 는 변동이 없어 이 화면에 없다. 누가 어느 라인에 설지는 시스템에서 정하지 않는다.
//  · 교대마다 「자동 배치」를 눌러야 사람이 부서별로 들어간다(누르기 전에는 비어 있다)
//  · 인원이 모자라면: 쉬는 사람 추천(전화 · 요청 · 배치)
//  · 자동 배치는 반장이 보낸 수만큼만 배치한다. 남는 사람은 모자라는 다른 부서로 보내고, 그래도 남으면 휴무 순번(이름 순서)대로 쉬게 한다
//  · 관리자가 필요 인원을 줄여 사람이 남으면: 모자라는 다른 부서로 옮기거나 휴무 순번대로 휴무 부여
//  · 자동 배치 뒤 고치기: 이름을 누르면 바꿀 수 있는 다른 사람이 뜬다(고르면 그 사람으로 바뀐다). 옮기기 · 빼기 · 결근 등록도 같은 창에서
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, qs, type Any } from '../client';
import type { TabProps } from './page';
import { COMPANY_NAME, CREW_SHORT, FLAG_LABEL, KIND_LABEL, SHIFT_LABEL, md } from '@/lib/labels';
import { addDays } from '@/lib/dates';

const EXCEPTIONS: [string, string][] = [['absent', '결근'], ['sick', '병가'], ['early', '조퇴'], ['late', '지각']];
const WHY: Record<string, string> = { exp: '업무 경험', product: '같은 제품', avail: '대체 근무 신청' };
/** 배치표 · 엑셀 양식에 적는 이름: 다른 부서에서 지원 온 사람은 「이름(2)」 */
const nameOf = (p: Any) => (p.from ? `${p.name}(${p.from})` : p.name);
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
  const { present } = d.summary;
  /** 그 구분에 지금 있는(배치 전이면 나올) 사람 수 */
  // 필요 인원을 − / + 로 처음 정할 때의 기준: 배치된 곳은 지금 인원, 아직 수가 없는 곳은 그 조 인원
  const now = (g: Any) => (d.placed && g.set ? g.count : g.expected);
  const seen = () => act({ type: 'seenNeed', date: d.date, shift: d.shift });
  const auto = () => act({ type: 'autoDept', date: d.date, shift: d.shift }, d.placed ? '부서별 인원을 다시 맞췄습니다.' : '자동 배치했습니다.');
  // 확정: 그 교대에 나오는 근무자 모두에게 알린다. 확정한 뒤에도 고칠 수 있고, 고치면 달라진 사람에게만 다시 알림이 간다.
  // (반장의 라인 배치는 이 확정 뒤에 하게 된다. 라인 배치 화면은 아직 없다)
  const confirmNow = () => confirm(`${md(d.date)} ${SHIFT_LABEL[d.shift as 'day']} 배치를 확정하고, 나오는 근무자 모두에게 알릴까요?\n확정한 뒤에도 고칠 수 있고, 고치면 달라진 사람에게만 다시 알립니다.`)
    && act({ type: 'deptConfirm', date: d.date, shift: d.shift }, '확정했습니다. 근무자에게 알렸습니다.');
  const clock = (isoText: string) => new Date(isoText).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });

  /** 배치표를 글로 만든다(실제 양식과 같은 순서: 부서 → 남 BOX&운반 / 여 품질검사) */
  const text = () => [
    `[${COMPANY_NAME}] 부서별 근무자 배치 · ${md(d.date)}(${d.weekday}) ${shiftText}근무 ${d.times.start}~${d.times.end}`,
    ...d.depts.flatMap((dep: Any) => dep.groups.map((g: Any) =>
      `${dep.name} ${g.gender ? `${g.gender} ` : ''}${g.label} (${g.count}명): ${g.people.map(nameOf).join(', ') || '-'}`)),
    `총인원 ${present}명`,
  ].join('\n');

  /**
   * 실제 「부서별 근무자 배치」 엑셀 양식(부서별인원배치현황)과 같은 모양으로 내보낸다.
   * 한 장에 야간 → 다음 날 주간 순서로 함께 넣는다(야간을 보고 있으면 다음 날 주간, 주간을 보고 있으면 전날 야간을 붙인다).
   */
  async function exportForm() {
    try {
      const { buildDeptForm } = await import('@/lib/deptForm');
      const block = (x: Any) => ({
        date: x.date as string, shift: x.shift as 'day' | 'night',
        depts: x.depts.map((dep: Any) => ({
          name: dep.name as string, rested: (dep.rested ?? []) as string[],
          groups: dep.groups.map((g: Any) => ({ group: g.group, gender: g.gender, label: g.label, count: g.count, diff: g.diff, names: g.people.map(nameOf) })),
        })),
      });
      // 야간 · 주간을 한 장에 함께 낸다: 위에 그날 야간, 아래에 다음 날 주간(아직 배치 전이면 빈 칸으로)
      const other = d.shift === 'night' ? { date: addDays(d.date, 1), shift: 'day' } : { date: addDays(d.date, -1), shift: 'night' };
      const pair = await get(`/api/admin/dept?${qs(other)}`);
      const blocks = d.shift === 'night' ? [block(d), block(pair)] : [block(pair), block(d)];
      const data = await buildDeptForm(blocks, d.notice ?? undefined);
      const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `부서별인원배치현황_${blocks[0].date}_야간_${blocks[1].date}_주간.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say(`엑셀 양식을 받았습니다(${md(blocks[0].date)} 야간 · ${md(blocks[1].date)} 주간).`);
    } catch (e) {
      say((e as Error).message || '엑셀을 만들지 못했습니다.', true);
    }
  }

  return (
    <div style={{ maxWidth: 1160 }}>
      <div className="toolbar">
        <div className="seg">
          {/* 한 짝 = 그날 야간 → 다음 날 주간. 교대를 바꾸면 날짜도 함께 넘어간다(12/31 야간 ↔ 1/1 주간) */}
          <button className={d.shift === 'night' ? 'on' : ''} onClick={() => d.shift === 'day' && sel({ date: addDays(d.date, -1), shift: 'night' })}>
            {md(d.shift === 'night' ? d.date : addDays(d.date, -1))} 야간
          </button>
          <button className={d.shift === 'day' ? 'on' : ''} onClick={() => d.shift === 'night' && sel({ date: addDays(d.date, 1), shift: 'day' })}>
            {md(d.shift === 'day' ? d.date : addDays(d.date, 1))} 주간
          </button>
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

      {/* 맨 위에는 반장이 보낸 필요 인원만 보여 준다(보낸 시각 · 합계 · 결과는 적지 않는다). 바뀐 수는 아래 표의 필요 인원 칸 색으로만 알린다 */}
      <div className="card sent-card" style={{ marginBottom: 14 }}>
        <div className="sent-list">
          <span className="sent-title">반장이 보낸 필요 인원</span>
          {d.sent.map((x: Any) => (
            <span key={x.factoryId} className="sent-row">
              <span className="sent-f">{x.factory}</span>
              {x.at && x.needs.length
                ? x.needs.map((n: Any) => <span key={n.group} className="sent-n">{n.label} <b>{n.need}명</b></span>)
                : <span className="muted">아직 안 보냄</span>}
            </span>
          ))}
        </div>
        <div className="summary-actions">
          {d.placed
            ? <button className="btn" onClick={auto} title="자동으로 보낸 지원을 되돌리고 부서별 인원을 다시 맞춥니다">다시 자동 배치</button>
            : <button className="btn btn-primary" style={{ minHeight: 44, fontSize: 16 }} onClick={auto}>자동 배치</button>}
          {d.placed && (d.confirmedAt
            ? <span className="confirm-ok" title="확정한 뒤에 고치면 달라진 근무자에게만 다시 알림이 갑니다">✓ 확정됨 · {clock(d.confirmedAt)} · {d.confirmedCount}명</span>
            : <button className="btn btn-primary" style={{ minHeight: 44, fontSize: 16 }} onClick={confirmNow} title="나오는 근무자 모두에게 근무 확정을 알립니다">확정</button>)}
        </div>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: '-4px 0 12px' }}>
        {d.placed
          ? `자동 배치한 결과는 고칠 수 있습니다. 이름을 누르면 바꿀 수 있는 다른 사람이 뜨고, 고르면 그 사람으로 바뀝니다. ${d.confirmedAt
            ? '확정한 교대입니다. 지금 고치면 달라진 근무자에게만 다시 알림이 갑니다.'
            : '다 고쳤으면 「확정」을 눌러 근무자에게 알려 주세요.'}`
          : '「자동 배치」를 누르면 반장이 인원수를 보낸 부서만, 보낸 수만큼 배치됩니다. 아직 안 보낸 부서는 비워 둡니다.'}
      </p>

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
                      {p.name}{p.from && <span className="slot-from">({p.from})</span>}{p.tag && !p.out && <span className="slot-tag">{TAG[p.tag]}</span>}{p.line && <span className="slot-line">{p.line}</span>}
                    </button>
                  ))}
                  {/* 빈자리: 대체 근무를 요청한 사람은 「+」 자리에 「응답 대기」로 들어가 있고, 수락하면 그 자리에서 바로 확정된다 */}
                  {g.requests.filter((r: Any) => r.status === 'sent').map((r: Any) => (
                    <button key={r.id} className="slot asked" title="대체 근무를 요청했습니다. 수락하면 이 자리에 확정됩니다" onClick={() => setDlg({ kind: 'fill', dep, g })}>
                      {r.name}<span className="slot-tag">응답 대기 {minsLeft(r.expiresAt) > 90 ? `${Math.round(minsLeft(r.expiresAt) / 60)}시간` : `${minsLeft(r.expiresAt)}분`}</span>
                    </button>
                  ))}
                  {d.placed && g.set && g.diff < 0 && Array.from({ length: Math.max(0, -g.diff - g.requests.filter((r: Any) => r.status === 'sent').length) }, (_, i) => (
                    <button key={`empty${i}`} className="slot empty" title="눌러서 사람을 채웁니다" aria-label={`${dep.name} ${g.label} 빈자리 채우기`}
                      onClick={() => setDlg({ kind: 'fill', dep, g })}>+</button>
                  ))}
                  {!d.placed && <span className="muted" style={{ fontSize: 13, margin: '0 6px', whiteSpace: 'nowrap' }}>나올 사람 {g.expected}명</span>}
                  {d.placed && !g.set && !g.people.length && <span className="muted" style={{ fontSize: 13, margin: '0 6px', whiteSpace: 'nowrap' }}>반장이 인원수를 보내면 배치됩니다</span>}
                  {g.absent.map((a: Any) => (
                    <span key={a.id} className="slot gone" title={`${KIND_LABEL[a.kind as 'absent']} · 눌러서 취소`}
                      onClick={() => confirm(`${a.name} 님의 ${KIND_LABEL[a.kind as 'absent']} 등록을 취소하고 되돌릴까요?`) && void act({ type: 'cancelAbsence', absenceId: a.id })}>
                      {a.name} <em>{KIND_LABEL[a.kind as 'absent']}</em>
                    </span>
                  ))}
                </td>
                <td className="c-need">{d.placed && (g.set || g.count > 0) ? g.count : <span className="muted">-</span>}</td>
                <td className="c-need">
                  {/* 반장이 보냈거나 관리자가 정한 수만 필요 인원이다. 그전에는 미정(정원은 티오일 뿐이라 쓰지 않는다) */}
                  <span className={`need-step${g.fresh ? ' fresh' : ''}`} title={g.fresh ? '반장이 새로 보내 바뀐 수입니다. 숫자를 누르거나 자동 배치를 하면 색이 없어집니다.' : g.set ? '반장이 보낸 수입니다. 현장 상황에 맞게 − / + 로 고칠 수 있습니다.'
                    : '반장이 아직 인원수를 보내지 않았습니다. − / + 를 누르면 지금 인원에서 한 명 줄이거나 늘려 직접 정합니다.'}>
                    <button aria-label={`${dep.name} ${g.label} 필요 인원 줄이기`} disabled={(g.set ? g.need : now(g)) <= 0}
                      onClick={() => act({ type: 'groupNeed', ...key(dep.factoryId), group: g.group, need: (g.set ? g.need : now(g)) - 1 })}>−</button>
                    {g.set ? <span style={{ color: 'var(--navy-2)', cursor: g.fresh ? 'pointer' : undefined }} onClick={g.fresh ? seen : undefined}>{g.need}</span> : <span className="muted" style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>미정</span>}
                    <button aria-label={`${dep.name} ${g.label} 필요 인원 늘리기`}
                      onClick={() => act({ type: 'groupNeed', ...key(dep.factoryId), group: g.group, need: (g.set ? g.need : now(g)) + 1 })}>+</button>
                  </span>
                </td>
                <td>
                  {!d.placed ? <span className="badge">배치 전</span> : !g.set ? <span className="badge">인원수 대기</span> : g.diff < 0 ? (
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

      {/* 근로자가 이 날 · 이 교대에 대체 근무를 신청해 둔 사람. 「+」나 「사람 찾기」를 누르면 이 사람들이 맨 앞에 나온다 */}
      {d.availPeople.length > 0 && (
        <div className="card avail-card">
          <strong>대체 근무 신청 <span className="avail-n">{d.availPeople.length}명</span></strong>
          <span className="muted">{md(d.date)} {shiftText}에 나올 수 있다고 한 사람입니다. 사람이 모자랄 때 「+」를 누르면 맨 앞에 나옵니다.</span>
          <div className="avail-list">
            {d.availPeople.map((p: Any) => (
              <span key={p.personId} className="avail-chip">{p.name}<small>{p.factory} · {CREW_SHORT[p.crew as 'A'] ?? p.crew}조{p.gender && ` · ${p.gender}`}</small></span>
            ))}
          </div>
        </div>
      )}

      {/* 회사 사정으로 쉬게 된 사람: 근로자 화면에 휴무 공지가 가고, 「확인했어요」를 눌렀는지 보인다 */}
      {d.restNotices.length > 0 && (
        <div className="card avail-card">
          <strong>휴무 공지 <span className="avail-n">{d.restNotices.length}명</span>
            <span className="muted" style={{ fontWeight: 500, marginLeft: 8 }}>확인 {d.restNotices.filter((p: Any) => p.seen).length}명</span></strong>
          <span className="muted">{md(d.date)} {shiftText}에 회사 사정으로 쉬게 된 사람입니다. 근로자 화면에 공지가 뜨고, 본인이 확인하면 「확인」으로 바뀝니다.</span>
          <div className="avail-list">
            {d.restNotices.map((p: Any) => (
              <span key={p.personId} className={`avail-chip${p.seen ? '' : ' wait'}`}>{p.name}<small>{p.seen ? '확인' : '미확인'}</small></span>
            ))}
          </div>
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
    info: [c.company, CREW_SHORT[c.crew as 'A'] ? `${CREW_SHORT[c.crew as 'A']}조` : '', `이번 달 ${c.monthDays}일 근무`, c.avail && '대체 근무 신청', c.phone && `☎ ${c.phone}`].filter(Boolean).join(' · '),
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
          <p className="muted" style={{ fontSize: 14, margin: '0 0 8px' }}>예전에 외부 인원으로 넣어 둔 자리입니다. 필요 없으면 빼 주세요.</p>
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
            <button className="btn danger-text" onClick={() => run({ type: 'unassign', assignmentId: p.assignmentId })}>빼기</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 인원이 모자랄 때: 쉬는 사람에게 요청한다. 순서는 출근 가능 표시 → 회사 사정으로 먼저 쉰 사람 → 그 주에 쉰 사람 · 이번 달 첫 휴무가 빠른 사람 → 이름 순 */
function FillDialog({ d, dlg, act, say, minsLeft, onClose }: { d: Any; dlg: Any; act: TabProps['act']; say: TabProps['say']; minsLeft: (e: string) => number; onClose: () => void }) {
  const { dep, g } = dlg;
  const [recs, setRecs] = useState<Any[] | null>(null);
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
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

        <div className="dlg-label">쉬는 사람에게 연락</div>
        <div className="muted rec-rule">「출근 가능」을 눌러 둔 사람(근무일이 적은 사람부터) → 회사 사정으로 먼저 쉰 사람 → 이번 주에 쉰 사람 · 이번 달 첫 휴무가 빠른 사람 → 이름 순서입니다.</div>
        {recs === null ? <div className="muted rec-empty">불러오는 중…</div> : !recs.length ? <div className="muted rec-empty">추천할 사람이 없습니다.</div> : (
          <div className="recs">
            {shown.map((c: Any, i: number) => {
              const req = asked.get(c.personId);
              const other = c.reasons.find((x: string) => !WHY[x]);
              // 왜 이 순서인지: 회사 사정 휴무 · 이번 주 휴무 · 이번 달 첫 휴무일
              const why = [
                c.owed && `회사 사정 휴무 ${md(c.owed)}`, c.weekRest && '이번 주 휴무', c.firstRest && `첫 휴무 ${md(c.firstRest)}`,
                `이번 달 ${c.monthDays}일 근무`, ...c.reasons.filter((x: string) => x !== 'avail').map((x: string) => WHY[x] ?? x),
              ].filter(Boolean);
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
                      {c.avail && <span className="badge badge-ok">대체 근무 신청</span>}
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
  // 휴무 순번대로: 다음 차례인 사람이 맨 위(같은 조 · 구분 안에서 직무코드 번호 순서로 돈다)
  const list = g.people.filter((p: Any) => !p.out && !p.tag).sort((a: Any, b: Any) => a.turn - b.turn || a.name.localeCompare(b.name, 'ko'));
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
          휴무 순번({d.evalRotation ? '지난달 근태 순서: 개인 사정으로 빠진 날이 적은 사람 → 대체 근무를 많이 나온 사람' : '직무코드 번호 순서'})대로 보여 줍니다. 맨 위가 이번에 쉴 차례이고, 지난번에 마지막으로 쉰 사람은 맨 아래에 표시됩니다. {target && '「옮기기」를 누르면 그 사람이 모자라는 곳으로 가고(「지원」 표시), '}「휴무 부여」를 누르면 오늘 쉬는 것으로 바뀌어 근무자 화면에도 표시됩니다(근태 평가에서는 빠진 날로 세지 않습니다).
        </p>
        <div className="recs fit-scroll">
          {list.map((p: Any, i: number) => {
            const blocked = !!target && target.group === 'W' && p.gender === 'M';
            return (
              <div key={p.personId} className="rec">
                <span className="rec-rank">{i + 1}</span>
                <div className="rec-main">
                  <div className="rec-name">
                    <strong>{p.name}</strong>
                    {i === 0 && !p.restLast && <span className="badge badge-ok">다음 차례</span>}
                    {p.restLast && <span className="badge rest-last">지난번 {p.lastRest && md(p.lastRest)}</span>}
                  </div>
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
