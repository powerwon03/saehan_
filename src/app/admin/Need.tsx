'use client';
// 인원수(반장): 생산 배대를 보고 그날 야간 → 다음 날 주간에 필요한 인원수를 정해 관리자에게 보낸다.
//  ① 생산 배대 올리기: 엑셀을 올리면 내용을 그대로 보여 준다(이 화면에서만 보이고 서버에 저장하지 않는다)
//  ② 산출 인원: 남 BOX&운반 / 여 품질검사가 몇 명 필요한지. 계산 방법이 연결되기 전에는 직접 적는다
//  ③ 관리자에게 보내기: 보낸 수가 관리자 「배치」 화면의 필요 인원이 된다. 몇 번이든 고쳐서 다시 보낼 수 있다
// 반장 · OP 는 변동이 없어 여기에 없다. 누가 어느 라인에 설지는 시스템에서 정하지 않는다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, qs, type Any } from '../client';
import type { TabProps } from './page';
import { WEEKDAY, md } from '@/lib/labels';
import { addDays, dow } from '@/lib/dates';

/** 보낸 시각: 12/30 08:12 */
const sentWhen = (isoStr: string) => {
  const k = new Date(Date.parse(isoStr) + 9 * 3600000).toISOString();
  return `${md(k.slice(0, 10))} ${k.slice(11, 16)}`;
};

type Sheet = { name: string; rows: string[][] };
/** 화면에 보여 주는 한도(배대 한 장은 이보다 작다) */
const MAX_ROWS = 300, MAX_COLS = 40;

export default function Need({ act, refresh, say }: TabProps) {
  const [q, setQ] = useState<{ factory?: string; date?: string } | null>(null);
  const [v, setV] = useState<Any>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ name: string; sheets: Sheet[] } | null>(null);
  const [tab, setTab] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // 적다 만 숫자를 20초마다의 새로 받기가 덮어쓰지 않게, 같은 부서 · 날짜면 적은 값을 그대로 둔다
  const shown = useRef('');

  const started = useRef(false);
  useEffect(() => {
    // 체험 반장 계정은 /admin?factory=…&date=… 로 열린다. 주소의 값은 한 번만 읽고 지운다.
    if (started.current) return;
    started.current = true;
    const p = new URLSearchParams(window.location.search);
    setQ({ factory: p.get('factory') ?? undefined, date: p.get('date') ?? undefined });
    if (p.toString()) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const load = useCallback(async () => {
    if (!q) return;
    try {
      const r = await get(`/api/admin/need?${qs(q)}`);
      setV(r);
      const key = `${r.factoryId}|${r.date}`;
      if (shown.current !== key) {
        shown.current = key;
        setForm(Object.fromEntries(r.shifts.flatMap((x: Any) => x.groups.map((g: Any) => [`${x.shift}|${g.group}`, g.need === null ? '' : String(g.need)]))));
      }
    } catch (e) {
      say((e as Error).message, true);
    }
  }, [q, say]);
  useEffect(() => { void load(); }, [load, refresh]);

  /** 생산 배대 엑셀을 읽어 시트별 표로 보여 준다(브라우저 안에서만 읽는다) */
  async function onFile(f: File | undefined) {
    if (!f) return;
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const sheets: Sheet[] = wb.SheetNames.map((name) => {
        const all = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', raw: false })
          .map((r) => r.map((c) => String(c ?? '').trim()));
        // 내용이 있는 마지막 줄 · 칸까지만
        let last = all.length;
        while (last > 0 && all[last - 1].every((c) => !c)) last--;
        const rows = all.slice(0, Math.min(last, MAX_ROWS));
        const width = Math.min(MAX_COLS, rows.reduce((n, r) => Math.max(n, r.reduce((m, c, i) => (c ? i + 1 : m), 0)), 0));
        return { name, rows: rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')) };
      }).filter((s) => s.rows.length > 0);
      if (!sheets.length) { say('내용이 있는 시트가 없습니다.', true); return; }
      setFile({ name: f.name, sheets });
      setTab(0);
    } catch {
      say('엑셀 파일을 읽지 못했습니다. xlsx 파일인지 확인해 주세요.', true);
    } finally {
      if (input.current) input.current.value = '';
    }
  }

  if (!v) return <div className="loading">불러오는 중…</div>;

  const sel = (patch: { factory?: string; date?: string }) => setQ({ factory: v.factoryId, date: v.date, ...patch });
  const num = (k: string) => Math.min(99, Math.max(0, parseInt(form[k] ?? '', 10) || 0));
  // 아직 안 보낸 칸은 비어 있다. 빈칸은 보내지 않는다
  const typed = (k: string) => (form[k] ?? '').trim() !== '';
  const changedOne = (x: Any, g: Any) => { const k = `${x.shift}|${g.group}`; return typed(k) && num(k) !== g.need; };
  const changedIn = (x: Any) => x.groups.some((g: Any) => changedOne(x, g));
  const rerun = v.shifts.some((x: Any) => x.placed && changedIn(x));
  const dirty = v.shifts.some(changedIn);
  const unsent = v.shifts.some((x: Any) => !x.sentAt);
  const send = async () => {
    if (busy) return;
    setBusy(true);
    const shifts = Object.fromEntries(v.shifts.map((x: Any) => [x.shift, Object.fromEntries(x.groups.filter((g: Any) => typed(`${x.shift}|${g.group}`)).map((g: Any) => [g.group, num(`${x.shift}|${g.group}`)]))]));
    // 야간은 그 날짜, 주간은 다음 날짜로 보낸다
    const dates = Object.fromEntries(v.shifts.map((x: Any) => [x.shift, x.date]));
    const r = await act({ type: 'sendNeed', factoryId: v.factoryId, date: v.date, shifts, dates });
    setBusy(false);
    if (!r) return;
    shown.current = ''; // 보낸 값으로 다시 채운다
    say('관리자에게 보냈습니다.');
  };
  const sheet = file?.sheets[tab];

  return (
    <div style={{ maxWidth: 1100 }}>
      <div className="card need-card">
        <div className="need-step-head">
          <span className="need-no">1</span><strong>생산 배대 올리기</strong>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            {file && <button className="btn btn-sm" onClick={() => setFile(null)}>지우기</button>}
            <button className={`btn btn-sm ${file ? '' : 'btn-primary'}`} onClick={() => input.current?.click()}>{file ? '다른 파일 올리기' : '엑셀 파일 올리기'}</button>
          </span>
          <input ref={input} type="file" accept=".xlsx,.xls,.csv" hidden aria-label="생산 배대 엑셀 파일" onChange={(e) => void onFile(e.target.files?.[0])} />
        </div>
        {!file ? (
          <button className="need-drop" onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void onFile(e.dataTransfer.files?.[0]); }}>
            생산 배대 엑셀(xlsx)을 여기에 끌어다 놓거나 눌러서 올리세요
          </button>
        ) : (
          <>
            <div className="need-file">
              <strong>{file.name}</strong>
              {file.sheets.length > 1 && (
                <span className="seg">
                  {file.sheets.map((s, i) => <button key={s.name} className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{s.name}</button>)}
                </span>
              )}
            </div>
            {sheet && (
              <div className="need-sheet">
                <table>
                  <tbody>
                    {sheet.rows.map((r, i) => (
                      <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        <p className="muted need-note">
          올린 파일은 이 화면에서만 보이고 저장되지 않습니다. 배대에서 인원을 자동으로 산출하는 것은 계산 방법을 연결한 뒤에 됩니다. 지금은 배대를 보면서 아래에 직접 적어 주세요.
        </p>
      </div>

      <div className="card need-card">
        <div className="need-step-head">
          <span className="need-no">2</span><strong>산출 인원</strong>
          <span className="muted" style={{ fontSize: 13 }}>필요한 인원수 · 반장 · OP 는 변동이 없어 적지 않습니다</span>
        </div>
        <div className="need-date">
          <div className="seg">
            {v.factories.map((f: Any) => (
              <button key={f.id} className={v.factoryId === f.id ? 'on' : ''} onClick={() => sel({ factory: f.id })}>{f.name}</button>
            ))}
          </div>
          <button className="btn btn-sm" onClick={() => sel({ date: addDays(v.date, -1) })}>이전 날</button>
          <input type="date" value={v.date} onChange={(e) => e.target.value && sel({ date: e.target.value })} aria-label="인원수를 보낼 날짜(야간 기준)" />
          <button className="btn btn-sm" onClick={() => sel({ date: addDays(v.date, 1) })}>다음 날</button>
          <span className="muted">{v.shifts.map((x: Any) => `${md(x.date)} (${WEEKDAY[dow(x.date)]}) ${x.shift === 'day' ? '주간' : '야간'}`).join(' → ')}</span>
        </div>
        <div className="need-form">
          {v.shifts.map((x: Any) => (
            <div key={x.shift} className="need-shift">
              <div className="need-shift-head">
                <strong>{md(x.date)} ({WEEKDAY[dow(x.date)]}) {x.shift === 'day' ? '주간' : '야간'}</strong>
                <span className="muted">{x.times.start}~{x.times.end}</span>
                <span className={`badge ${x.sentAt ? 'badge-ok' : ''}`}>{x.sentAt ? `${sentWhen(x.sentAt)} 보냄` : '아직 안 보냄'}</span>
                {x.placed && <span className="badge badge-wait">관리자 배치함</span>}
              </div>
              <div className="need-inputs">
                {x.groups.map((g: Any) => {
                  const k = `${x.shift}|${g.group}`;
                  return (
                    <label key={g.group} className={changedOne(x, g) ? 'changed' : ''}>
                      <span className="need-name">{g.gender && <span className={`gtag g-${g.group}`}>{g.gender}</span>}{g.label}</span>
                      <input type="number" inputMode="numeric" min={0} max={99} value={form[k] ?? ''} placeholder="-"
                        aria-label={`${md(x.date)} ${x.shift === 'day' ? '주간' : '야간'} ${g.label} 필요 인원`}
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
        {rerun && <p className="need-warn">관리자가 이미 배치한 교대의 수가 바뀝니다. 보내면 바뀐 수에 맞춰 자동으로 다시 배치됩니다.</p>}
        <div className="need-send">
          <button className="btn btn-primary" disabled={busy} onClick={send}>관리자에게 보내기</button>
          <span className="muted">
            {dirty ? '고친 수가 아직 관리자에게 가지 않았습니다.' : unsent ? '보내야 관리자 「배치」 화면의 필요 인원이 됩니다.' : '보낸 수가 관리자 「배치」 화면의 필요 인원입니다. 고쳐서 다시 보낼 수 있습니다.'}
          </span>
        </div>
      </div>
    </div>
  );
}
