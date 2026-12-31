'use client';
// 근태 평가: 「교대 근무표」 양식과 같은 모양의 한 달 표.
// 왼쪽에 조 · 구분 · 성별 · 직무코드 · 소속회사 · 성명, 오른쪽에 그 달 1일부터 말일까지 하루에 한 칸.
// 근무일은 「주」(노랑) · 「야」(파랑), 실제로 빠진 날은 결 · 휴 · 경 · 회, 쉬는 날에 나온 대체 근무는 초록 「주」 · 「야」.
// 사람은 양식에 적힌 순서(부서 → 조 → 남 · 여 → 직무코드 번호)이고, 반장 · OP 는 나오지 않는다. 합계와 휴무 순번은 두지 않는다.
import { useEffect, useState } from 'react';
import { get, type Any } from '../client';
import type { TabProps } from './page';
import { CREW_SHORT, WEEKDAY } from '@/lib/labels';
import { addMonths } from '@/lib/dates';

/** 날짜 칸에 적는 글자와 색(서버가 주는 값 → 화면) */
const CELL: Record<string, { text: string; cls: string; title: string }> = {
  D: { text: '주', cls: 'c-day', title: '주간 근무' },
  N: { text: '야', cls: 'c-night', title: '야간 근무' },
  '+D': { text: '주', cls: 'c-extra', title: '대체 근무(주간)' },
  '+N': { text: '야', cls: 'c-extra', title: '대체 근무(야간)' },
  결: { text: '결', cls: 'c-absent', title: '결근' },
  휴: { text: '휴', cls: 'c-leave', title: '휴무(개인)' },
  경: { text: '경', cls: 'c-leave', title: '휴무(경조사)' },
  회: { text: '회', cls: 'c-rest', title: '회사 휴무(인원 여유)' },
};
const KEY: [string, string][] = [['D', '주간'], ['N', '야간'], ['+D', '대체 근무'], ['결', '결근'], ['휴', '휴무'], ['경', '경조사'], ['회', '회사 휴무']];
/** 양식의 구분 이름 */
const KIND: Record<string, string> = { M: '운반포장', W: '검사원' };

export default function Eval({ refresh, say, factory, find }: Pick<TabProps, 'refresh' | 'say'> & { factory: string; find: string }) {
  const [month, setMonth] = useState('');
  const [d, setD] = useState<Any>(null);

  useEffect(() => {
    get(`/api/admin/eval${month ? `?month=${month}` : ''}`).then(setD).catch((e) => say(e.message, true));
  }, [month, refresh, say]);
  if (!d) return <div className="loading">불러오는 중</div>;

  const rows: Any[] = d.rows
    .filter((r: Any) => !factory || r.factory === factory)
    .filter((r: Any) => !find || r.name.includes(find) || r.empNo.toLowerCase().includes(find.toLowerCase()));
  const crewOf = (r: Any) => CREW_SHORT[r.crew as 'A'] ?? r.crew;
  const sexOf = (r: Any) => (r.gender === 'M' ? '남' : '여');
  /** 같은 값이 이어지는 줄 수(양식처럼 조 · 구분 칸을 세로로 합친다) */
  const span = (i: number, same: (a: Any, b: Any) => boolean) => {
    if (i > 0 && same(rows[i - 1], rows[i])) return 0;
    let n = 1;
    while (i + n < rows.length && same(rows[i], rows[i + n])) n++;
    return n;
  };
  const sameCrew = (a: Any, b: Any) => a.factory === b.factory && a.crew === b.crew;
  const sameKind = (a: Any, b: Any) => sameCrew(a, b) && a.group === b.group;

  /**
   * 엑셀로 받기: 화면과 같은 「교대 근무표」 양식 모양(색 · 합친 칸 · 월 띠)으로 낸다.
   * 한 달에 파일 하나이고, 부서마다 시트가 하나씩 들어간다(화면에서 고른 부서 · 찾기와 상관없이 모든 부서).
   */
  async function download() {
    try {
      const { buildEvalSheet } = await import('@/lib/evalSheet');
      const data = await buildEvalSheet({ month: d.month, days: d.days, rows: d.rows });
      const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `근태평가_${d.month}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say(`${+d.month.slice(5)}월 근태 평가를 엑셀로 받았습니다.`);
    } catch (e) {
      say((e as Error).message, true);
    }
  }

  return (
    <>
      <div className="toolbar">
        <button className="btn btn-sm" onClick={() => setMonth(addMonths(d.month, -1))}>이전 달</button>
        <strong>{d.month.slice(0, 4)}년 {+d.month.slice(5)}월</strong>
        <button className="btn btn-sm" onClick={() => setMonth(addMonths(d.month, 1))}>다음 달</button>
        <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={download}>엑셀로 받기</button>
      </div>
      <p className="muted eval-key">
        {KEY.map(([k, label]) => <span key={k}><i className={`ecell ${CELL[k].cls}`}>{CELL[k].text}</i>{label}</span>)}
        <span>빈칸은 쉬는 날</span>
      </p>
      <div className="table-scroll">
        <table className="grid eval sheet">
          <thead>
            <tr>
              <th rowSpan={2}>조</th><th rowSpan={2}>구분</th><th rowSpan={2}>성별</th><th rowSpan={2}>직무코드</th><th rowSpan={2}>소속회사</th><th rowSpan={2} className="name">성명</th>
              <th colSpan={d.days.length} className="mon">{String(+d.month.slice(5)).padStart(2, '0')}월</th>
            </tr>
            <tr>
              {d.days.map((x: Any) => (
                <th key={x.date} className={`dh${x.dow === 0 ? ' sun' : x.dow === 6 ? ' sat' : ''}${x.date === d.today ? ' today' : ''}`}>{x.day}<br />{WEEKDAY[x.dow]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const crewSpan = span(i, sameCrew);
              const kindSpan = span(i, sameKind);
              return (
                <tr key={r.id} className={crewSpan ? 'crew-top' : ''}>
                  {crewSpan > 0 && <td rowSpan={crewSpan} className="crew">{!factory && <small>{r.factory}</small>}{crewOf(r)}</td>}
                  {kindSpan > 0 && <td rowSpan={kindSpan} className="kind">{KIND[r.group] ?? r.groupLabel}</td>}
                  <td>{sexOf(r)}</td>
                  <td className="code">{r.empNo || '-'}</td>
                  <td>{r.company}</td>
                  <td className="name">{r.name}</td>
                  {r.cells.map((c: string, k: number) => (
                    <td key={k} className={`dc ${CELL[c]?.cls ?? ''}`} title={CELL[c]?.title}>{CELL[c]?.text ?? ''}</td>
                  ))}
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6 + d.days.length} className="muted" style={{ textAlign: 'center', padding: 24 }}>해당하는 근로자가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
