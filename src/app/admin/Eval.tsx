'use client';
// 근태 평가: 「교대 근무표」 양식과 같은 모양의 한 달 표.
// 왼쪽에 조 · 구분 · 성별 · 직무코드 · 소속회사 · 성명, 오른쪽에 그 달 1일부터 말일까지 하루에 한 칸.
// 근무일은 「주」(노랑) · 「야」(파랑), 쉬는 날에 나온 대체 근무는 초록 「주」 · 「야」.
// 쉬는 것은 세 가지뿐이다: 개(개인 사정) · 휴(회사 사정) · 경(경조사). 원래 쉬는 날은 빈칸.
// 관리자는 칸을 눌러 주 · 야 · 휴 · 경 · 개로 바꿀 수 있고, 「저장」을 눌러야 반영된다(근무자 화면 · 배치 화면에도 같이 바뀐다).
// 「휴무 순번에 반영」 스위치를 켜면 지난달 근태(개인 사정으로 빠진 날, 대체 근무 나온 횟수)로 다음 달 휴무 순번을 매긴다.
// 사람은 양식에 적힌 순서(부서 → 조 → 남 · 여 → 직무코드 번호)이고, 반장 · OP 는 나오지 않는다.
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
  개: { text: '개', cls: 'c-absent', title: '개인 사정' },
  휴: { text: '휴', cls: 'c-rest', title: '휴무(회사 사정)' },
  경: { text: '경', cls: 'c-leave', title: '경조사' },
};
const KEY: [string, string][] = [['D', '주간'], ['N', '야간'], ['+D', '대체 근무'], ['개', '개인 사정'], ['휴', '휴무(회사 사정)'], ['경', '경조사']];
/** 칸을 눌렀을 때 고를 수 있는 값. '' 은 쉬는 날로 되돌리기 */
const PICK: [string, string][] = [['D', '주'], ['N', '야'], ['휴', '휴'], ['경', '경'], ['개', '개'], ['', '쉬는 날']];
/** 원래 값에 따라 고를 수 있는 것: 쉬는 날은 주 · 야만, 근무일은 빈칸으로 못 바꾼다 */
const canPick = (orig: string, v: string) => (orig === '' ? v === 'D' || v === 'N' : v !== '' || orig.startsWith('+'));
/** 양식의 구분 이름 */
const KIND: Record<string, string> = { M: '운반포장', W: '검사원' };

export default function Eval({ refresh, say, act, factory, find }: Pick<TabProps, 'refresh' | 'say' | 'act'> & { factory: string; find: string }) {
  const [month, setMonth] = useState('');
  const [d, setD] = useState<Any>(null);
  /** 아직 저장하지 않은 칸: `사람id|날짜` → 바꿀 값 */
  const [edits, setEdits] = useState<Record<string, string>>({});
  /** 눌러서 연 칸(고르는 작은 창의 자리) */
  const [menu, setMenu] = useState<{ id: string; date: string; name: string; orig: string; x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);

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
  const pending = Object.keys(edits).length;

  function openMenu(e: React.MouseEvent<HTMLTableCellElement>, r: Any, k: number) {
    const box = e.currentTarget.getBoundingClientRect();
    setMenu({ id: r.id, date: d.days[k].date, name: r.name, orig: r.cells[k], x: Math.min(box.left, window.innerWidth - 300), y: Math.min(box.bottom + 4, window.innerHeight - 70) });
  }
  function pick(v: string | null) {
    if (!menu) return;
    const key = `${menu.id}|${menu.date}`;
    setEdits((cur) => {
      const next = { ...cur };
      // 원래 값과 같으면(대체 근무의 주 · 야도 같은 것으로 본다) 바꾼 것으로 치지 않는다
      if (v === null || v === menu.orig.replace('+', '')) delete next[key];
      else next[key] = v;
      return next;
    });
    setMenu(null);
  }
  async function save() {
    if (!pending || busy) return;
    setBusy(true);
    const changes = Object.entries(edits).map(([key, mark]) => ({ personId: key.split('|')[0], date: key.split('|')[1], mark }));
    const ok = await act({ type: 'evalMarks', changes }, `${pending}칸을 저장했습니다. 근무자 화면에도 반영됩니다.`);
    setBusy(false);
    if (ok) setEdits({});
  }
  /** 저장하지 않은 칸이 있으면 달을 넘기기 전에 묻는다 */
  function move(n: number) {
    if (pending && !confirm(`저장하지 않은 칸이 ${pending}개 있습니다. 버리고 다른 달로 갈까요?`)) return;
    setEdits({});
    setMonth(addMonths(d.month, n));
  }
  const toggleRotation = () => act({ type: 'evalRotation', on: !d.evalRotation },
    d.evalRotation ? '근태 평가를 휴무 순번에 반영하지 않습니다(직무코드 번호 순서).' : '근태 평가를 다음 달 휴무 순번에 반영합니다.');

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
        <button className="btn btn-sm" onClick={() => move(-1)}>이전 달</button>
        <strong>{d.month.slice(0, 4)}년 {+d.month.slice(5)}월</strong>
        <button className="btn btn-sm" onClick={() => move(1)}>다음 달</button>
        <span className="eval-actions">
          {pending > 0 && <button className="btn btn-sm" disabled={busy} onClick={() => setEdits({})}>바꾼 것 취소</button>}
          <button className="btn btn-sm btn-primary" disabled={!pending || busy} onClick={save} title="바꾼 칸을 저장합니다. 근무자 화면과 배치 화면에도 반영됩니다">저장{pending > 0 ? ` (${pending}칸)` : ''}</button>
          <button className="btn btn-sm" onClick={download}>엑셀로 받기</button>
        </span>
      </div>
      {/* 비수기에는 끄고 성수기에 켠다: 켜면 지난달 근태로 다음 달 휴무 순번을 매긴다 */}
      <div className={`eval-switch${d.evalRotation ? ' on' : ''}`}>
        <button type="button" role="switch" aria-checked={!!d.evalRotation} className="sw" onClick={toggleRotation}><i /></button>
        <span>
          <strong>근태 평가를 다음 달 휴무 순번에 반영 · {d.evalRotation ? '켬' : '끔'}</strong>
          <small>{d.evalRotation
            ? '지난달에 개인 사정(개)으로 빠진 날이 적은 사람 → 대체 근무를 많이 나온 사람 순서로 먼저 쉽니다. 근태가 나쁜 사람은 나중에 쉽니다.'
            : '지금은 반영하지 않습니다. 휴무 순번은 직무코드 번호 순서로 돕니다.'}</small>
        </span>
      </div>
      <p className="muted eval-key">
        {KEY.map(([k, label]) => <span key={k}><i className={`ecell ${CELL[k].cls}`}>{CELL[k].text}</i>{label}</span>)}
        <span>빈칸은 쉬는 날</span>
        <span className="eval-tip">칸을 누르면 바꿀 수 있습니다. 바꾼 뒤 「저장」을 눌러야 반영됩니다.</span>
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
                  {r.cells.map((c: string, k: number) => {
                    const e = edits[`${r.id}|${d.days[k].date}`];
                    const show = e ?? c;
                    return (
                      <td key={k} className={`dc ${CELL[show]?.cls ?? ''}${e !== undefined ? ' edited' : ''}`} title={e !== undefined ? '바꾼 칸(아직 저장 전)' : CELL[c]?.title}
                        onClick={(ev) => openMenu(ev, r, k)}>{CELL[show]?.text ?? ''}</td>
                    );
                  })}
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6 + d.days.length} className="muted" style={{ textAlign: 'center', padding: 24 }}>해당하는 근로자가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      {menu && (
        <>
          <div className="eval-veil" onClick={() => setMenu(null)} />
          <div className="eval-menu" style={{ left: Math.max(8, menu.x), top: menu.y }} role="dialog" aria-label="근태 바꾸기">
            <span className="who">{menu.name} · {+menu.date.slice(5, 7)}/{+menu.date.slice(8)}</span>
            {PICK.filter(([v]) => canPick(menu.orig, v)).map(([v, label]) => (
              <button key={v || 'off'} className={`pick ${CELL[v]?.cls ?? 'c-off'}`} onClick={() => pick(v)}>{label}</button>
            ))}
            {edits[`${menu.id}|${menu.date}`] !== undefined && <button className="pick back" onClick={() => pick(null)}>원래대로</button>}
          </div>
        </>
      )}
    </>
  );
}
