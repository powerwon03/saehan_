'use client';
// 근태 평가: 한 달 동안 누가 잘 나왔는지. 예정 근무일 · 실제 근무 · 결근/병가/조퇴/지각 · 휴무 · 대체 근무와 요청 응답.
// 병원 · 경조사로 쉰 날과 회사가 준 휴무는 출근율에서 뺀다. 점수로 줄 세우는 기준은 아직 정하지 않았다(반장 확인 필요).
import { useEffect, useState } from 'react';
import { get, type Any } from '../client';
import type { TabProps } from './page';
import { CREW_SHORT } from '@/lib/labels';
import { addMonths } from '@/lib/dates';

export default function Eval({ refresh, say, factory, find }: Pick<TabProps, 'refresh' | 'say'> & { factory: string; find: string }) {
  const [month, setMonth] = useState('');
  const [d, setD] = useState<Any>(null);
  const [sort, setSort] = useState<'name' | 'rate' | 'extra'>('name');

  useEffect(() => {
    get(`/api/admin/eval${month ? `?month=${month}` : ''}`).then(setD).catch((e) => say(e.message, true));
  }, [month, refresh, say]);
  if (!d) return <div className="loading">불러오는 중</div>;

  const rows = d.rows
    .filter((r: Any) => !factory || r.factory === factory)
    .filter((r: Any) => !find || r.name.includes(find) || r.empNo.toLowerCase().includes(find.toLowerCase()))
    .slice()
    .sort((a: Any, b: Any) => (sort === 'rate' ? (a.rate ?? 101) - (b.rate ?? 101) : sort === 'extra' ? b.extra - a.extra || b.accepted - a.accepted : 0));
  const n = (v: number) => (v ? v : <span className="muted">-</span>);

  async function download() {
    const XLSX = await import('xlsx');
    const head = ['직무코드', '이름', '소속', '부서', '조', '역할', '예정 근무일', '실제 근무', '출근율(%)', '결근', '병가', '조퇴', '지각', '휴무(개인)', '휴무(병원·경조사)', '회사 부여 휴무', '대체 근무', '요청 받음', '수락', '거절', '무응답'];
    const body = rows.map((r: Any) => [r.empNo, r.name, r.company, r.factory, CREW_SHORT[r.crew as 'A'] ?? r.crew, r.role, r.scheduled, r.worked, r.rate ?? '', r.absent, r.sick, r.early, r.late, r.leave, r.excused, r.rest, r.extra, r.asked, r.accepted, r.refused, r.silent]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...body]), '근태 평가');
    XLSX.writeFile(wb, `근태평가_${d.month}.xlsx`);
  }

  return (
    <>
      <div className="toolbar">
        <button className="btn btn-sm" onClick={() => setMonth(addMonths(d.month, -1))}>이전 달</button>
        <strong>{d.month.slice(0, 4)}년 {+d.month.slice(5)}월{d.month === d.thisMonth ? ' (오늘까지)' : ''}</strong>
        <button className="btn btn-sm" disabled={d.month >= d.thisMonth} onClick={() => setMonth(addMonths(d.month, 1))}>다음 달</button>
        <div className="seg seg-sm">
          <button className={sort === 'name' ? 'on' : ''} onClick={() => setSort('name')}>부서 · 조 순</button>
          <button className={sort === 'rate' ? 'on' : ''} onClick={() => setSort('rate')}>출근율 낮은 순</button>
          <button className={sort === 'extra' ? 'on' : ''} onClick={() => setSort('extra')}>대체 근무 많은 순</button>
        </div>
        <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={download}>엑셀로 받기</button>
      </div>
      <p className="muted" style={{ margin: '0 0 10px', fontSize: 13 }}>
        출근율 = 예정 근무일 중 실제로 나온 비율. 병원 · 경조사로 쉰 날과 회사가 준 휴무(인원 여유)는 빼고 계산합니다. 조퇴 · 지각은 횟수만 보여 줍니다.
        시스템에 배치 · 결근 · 요청 기록이 쌓인 만큼만 반영됩니다.
      </p>
      <div className="table-scroll">
        <table className="grid eval">
          <thead>
            <tr>
              <th>이름</th><th>소속 · 부서 · 조</th><th>예정</th><th>근무</th><th>출근율</th>
              <th>결근</th><th>병가</th><th>조퇴</th><th>지각</th><th>휴무</th><th title="병원 · 경조사">사유 휴무</th><th title="인원 여유로 회사가 쉬게 한 날">부여 휴무</th>
              <th>대체 근무</th><th title="대체 요청: 수락 / 거절 / 무응답">요청 응답</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r: Any) => (
              <tr key={r.id}>
                <td><strong>{r.name}</strong></td>
                <td className="muted">{r.company} · {r.factory} · {CREW_SHORT[r.crew as 'A'] ?? r.crew}</td>
                <td>{r.scheduled}</td><td>{r.worked}</td>
                <td>{r.rate === null ? <span className="muted">-</span> : <span className={`badge ${r.rate >= 95 ? 'badge-ok' : r.rate >= 85 ? 'badge-warn' : 'badge-danger'}`}>{r.rate}%</span>}</td>
                <td>{n(r.absent)}</td><td>{n(r.sick)}</td><td>{n(r.early)}</td><td>{n(r.late)}</td><td>{n(r.leave)}</td><td>{n(r.excused)}</td><td>{n(r.rest)}</td>
                <td>{r.extra ? <span className="badge badge-ok">{r.extra}번</span> : <span className="muted">-</span>}</td>
                <td>{r.asked ? `${r.accepted} / ${r.refused} / ${r.silent}` : <span className="muted">-</span>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={14} className="muted" style={{ textAlign: 'center', padding: 24 }}>해당하는 근로자가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
