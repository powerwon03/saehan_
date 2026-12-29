'use client';
// 아웃소싱: 일용직 인원을 요청하는 업체, 앞으로 8일 동안 어느 부서에 남 · 여 몇 명이 모자라는지, 달마다의 요청 현황.
// 업체에는 늦어도 일주일 전에 인원을 확정해 줘야 하므로 여기서 미리 보고 요청한다.
// 업체 담당자는 「업체용 주소」로 들어와 요청받은 인원을 보고 「확인」을 누른다(로그인 없음).
// 요청은 줄마다 한 번 누르면 끝난다: 부서마다 권하는 업체(그 부서 근무자가 가장 많이 속한 업체, 최근에 요청한 업체)로 모자라는 만큼 요청한다.
import { useEffect, useState } from 'react';
import { get, type Any } from '../client';
import type { TabProps } from './page';
import { OUT_JOB, WEEKDAY, md } from '@/lib/labels';
import { addMonths, dow } from '@/lib/dates';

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

export default function Outsource({ act, refresh, say, go, me }: TabProps) {
  const [month, setMonth] = useState('');
  const [d, setD] = useState<Any>(null);
  const [agency, setAgency] = useState<Any>(null);
  const [ask, setAsk] = useState<Any>(null);

  useEffect(() => {
    get(`/api/admin/outsource${month ? `?month=${month}` : ''}`).then(setD).catch((e) => say(e.message, true));
  }, [month, refresh, say]);
  if (!d) return <div className="loading">불러오는 중</div>;

  /** 그 날짜·교대의 배치 화면을 연다 */
  const openBoard = (r: Any) => {
    window.history.replaceState(null, '', `/admin?date=${r.date}&shift=${r.shift}`);
    go('dept');
  };
  /** 업체 담당자에게 보낼 주소를 만들어 복사한다 */
  const copyLink = async (ag: Any) => {
    const r = await act({ type: 'agencyToken', id: ag.id });
    if (!r?.token) return;
    const url = `${window.location.origin}/agency?c=${encodeURIComponent(me.session.company)}&t=${r.token}`;
    try { await navigator.clipboard.writeText(url); say(`${ag.name} 담당자용 주소를 복사했습니다. 문자나 메신저로 보내 주세요.`); } catch { prompt('이 주소를 복사해 업체 담당자에게 보내 주세요', url); }
  };
  const short = d.forecast.filter((f: Any) => f.short > 0);
  const totalShort = short.reduce((n: number, f: Any) => n + f.short, 0);
  const sex = (g: string) => (g === 'M' ? '남' : '여');
  /** 한 줄을 권하는 업체에 모자라는 만큼 바로 요청한다 */
  const askNow = (f: Any) => act({ type: 'outsourceGroup', factoryId: f.factoryId, date: f.date, shift: f.shift, group: f.group, agencyId: f.agencyId, count: Math.min(20, f.short) },
    `${f.agencyName}에 ${md(f.date)} ${f.shift === 'day' ? '주간' : '야간'} ${f.factory} ${sex(f.group)} ${Math.min(20, f.short)}명을 요청했습니다. 아래 「업체에 보낼 문자」를 보내 주세요.`);
  // 한 번에 요청: 아직 시작하지 않은 교대의 부족 인원을 업체별로 묶는다
  const bulk = short.filter((f: Any) => !f.started && f.agencyId);
  const bulkTotal = bulk.reduce((n: number, f: Any) => n + Math.min(20, f.short), 0);
  const askAll = async () => {
    const by = new Map<string, number>();
    for (const f of bulk) by.set(f.agencyName, (by.get(f.agencyName) ?? 0) + Math.min(20, f.short));
    const lines = [...by.entries()].map(([name, n]) => `${name} ${n}명`).join('\n');
    if (!confirm(`앞으로 8일 동안 모자라는 ${bulkTotal}명을 업체에 요청할까요?\n\n${lines}`)) return;
    const r = await act({ type: 'outsourceAll' });
    if (r?.total) say(`${r.placed.map((x: Any) => `${x.name} ${x.count}명`).join(' · ')}을 요청했습니다. 아래 「업체에 보낼 문자」를 보내 주세요.`);
  };

  return (
    <div style={{ maxWidth: 980 }}>
      <div className="toolbar">
        <h1 style={{ fontSize: 20 }}>아웃소싱</h1>
        <span className="muted">쉬는 사람으로 못 채우는 인원은 업체에 인원수만 요청합니다. 늦어도 일주일 전에 확정해 주세요.</span>
      </div>

      <div className="toolbar" style={{ marginBottom: 8 }}>
        <h2 style={{ fontSize: 17 }}>앞으로 8일 필요 인력</h2>
        {totalShort > 0 ? <span className="badge badge-danger">모자라는 인원 {totalShort}명</span> : <span className="badge badge-ok">모자라는 곳 없음</span>}
        {bulkTotal > 0 && <button className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }} onClick={askAll}>모자라는 {bulkTotal}명 한 번에 요청</button>}
      </div>
      <div className="table-scroll">
        <table className="grid">
          <thead><tr style={{ whiteSpace: 'nowrap' }}><th>날짜</th><th>교대</th><th>부서</th><th>구분</th><th>필요</th><th>나옴</th><th>부족</th><th>업체 요청</th></tr></thead>
          <tbody>
            {d.forecast.map((f: Any, i: number) => (
              <tr key={i}>
                <td style={{ whiteSpace: 'nowrap' }}><strong>{md(f.date)} ({f.weekday})</strong>{f.date === d.today && <span className="badge" style={{ marginLeft: 6 }}>오늘</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{f.shift === 'day' ? '주간' : '야간'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{f.factory}</td>
                <td style={{ whiteSpace: 'nowrap' }}><span className={`gtag g-${f.group}`}>{f.group === 'M' ? '남' : '여'}</span> {f.label.replace(/\(.*\)/, '')}</td>
                <td>{f.need}</td>
                <td>{f.have}</td>
                <td>{f.short > 0 ? <span className="badge badge-danger">{f.short}명</span> : <span className="muted">-</span>}</td>
                <td>
                  <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {f.out.map((o: Any) => (
                    <span key={o.agencyId} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginRight: 6 }}>
                      <span className={`badge ${o.confirmedAt ? 'badge-ok' : 'badge-wait'}`}>
                        {o.name} {o.count}명 · {o.confirmedAt ? '업체 확인' : '확인 전'}
                      </span>
                      <button className="btn btn-sm danger-text" title="이 요청을 취소합니다"
                        onClick={() => confirm(`${md(f.date)} ${f.shift === 'day' ? '주간' : '야간'} ${f.factory} · ${o.name} ${o.count}명 요청을 취소할까요?`)
                          && void act({ type: 'outsourceCancel', factoryId: f.factoryId, date: f.date, shift: f.shift, group: f.group, agencyId: o.agencyId }, '요청을 취소했습니다.')}>취소</button>
                    </span>
                  ))}
                    {f.short > 0 && f.agencyId && <button className="btn btn-sm btn-primary" title="누르면 바로 요청합니다" onClick={() => void askNow(f)}>{f.agencyName}에 {Math.min(20, f.short)}명 요청</button>}
                    {f.short > 0 && <button className="btn btn-sm" title="업체나 인원을 바꿔서 요청합니다" onClick={() => setAsk({ ...f, count: Math.min(20, f.short) })}>{f.agencyId ? '바꾸기' : '업체에 요청'}</button>}
                    <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => openBoard(f)}>배치 보기</button>
                  </span>
                </td>
              </tr>
            ))}
            {!d.forecast.length && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>앞으로 8일 동안 모자라는 부서가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        필요 인원에서 그 교대에 나오는 사람(정규 근무자 · 이미 넣은 대체 · 요청한 일용직)을 뺀 값입니다. 파란 단추를 누르면 그 부서 근무자가 가장 많이 속한 업체(전에 요청했다면 그 업체)에 모자라는 만큼 바로 요청합니다. 업체나 인원을 바꾸려면 「바꾸기」를 누르세요.
      </p>

      {d.messages.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <h2 style={{ fontSize: 17, marginBottom: 8 }}>업체에 보낼 문자 <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>오늘부터 요청해 둔 인원</span></h2>
          {d.messages.map((m: Any) => (
            <div key={m.agencyId} className="card out-card">
              <div className="abs-head">
                <strong>{m.name}</strong>
                <span className="muted">합계 {m.total}명</span>
                {m.waiting > 0 ? <span className="badge badge-wait">확인 전 {m.waiting}명</span> : <span className="badge badge-ok">업체 확인</span>}
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="btn btn-sm btn-primary" onClick={async () => say((await copyText(m.text)) ? '문자 내용을 복사했습니다.' : '복사하지 못했습니다.', false)}>문자 내용 복사</button>
                  {m.phone && <a className="btn btn-sm" href={`sms:${m.phone}?body=${encodeURIComponent(m.text)}`}>문자 보내기</a>}
                  <button className="btn btn-sm" title="업체 담당자가 요청 인원을 보고 확인을 누르는 화면의 주소" onClick={() => copyLink(d.agencies.find((x: Any) => x.id === m.agencyId))}>업체용 주소 복사</button>
                </span>
              </div>
              <pre className="out-text">{m.text}</pre>
            </div>
          ))}
        </div>
      )}

      <div className="toolbar" style={{ margin: '22px 0 8px' }}>
        <h2 style={{ fontSize: 17 }}>업체</h2>
        <button className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setAgency({ name: '', phone: '' })}>업체 추가</button>
      </div>
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th>업체 이름</th><th>전화 (문자 받을 번호)</th><th>{+d.month.slice(5)}월 요청 인원</th><th style={{ width: 280 }} /></tr></thead>
          <tbody>
            {d.agencies.map((ag: Any) => (
              <tr key={ag.id}>
                <td><strong>{ag.name}</strong></td>
                <td>{ag.phone || <span className="muted">없음</span>}</td>
                <td>{ag.total ? `${ag.total}명 (남 ${ag.male} · 여 ${ag.female})` : <span className="muted">-</span>}</td>
                <td>
                  <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button className="btn btn-sm" title="업체 담당자가 요청 인원을 보고 확인을 누르는 화면의 주소" onClick={() => copyLink(ag)}>업체용 주소 복사</button>
                    <button className="btn btn-sm" onClick={() => setAgency(ag)}>수정</button>
                    <button className="btn btn-sm danger-text" onClick={() => confirm(`${ag.name} 업체를 지울까요?`) && void act({ type: 'agencyDelete', id: ag.id })}>지우기</button>
                  </span>
                </td>
              </tr>
            ))}
            {!d.agencies.length && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 20 }}>등록한 업체가 없습니다. 「업체 추가」로 등록하세요.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        배치표에는 「업체명-남」「업체명-여」로 적힙니다. 「업체용 주소」를 담당자에게 보내면, 담당자가 휴대폰에서 요청 인원(날짜 · 교대 · 부서 · 남/여 인원수)을 보고 확인을 누를 수 있습니다. 근무자 이름은 보이지 않습니다.
      </p>

      <div className="toolbar" style={{ margin: '22px 0 8px' }}>
        <h2 style={{ fontSize: 17 }}>요청 현황</h2>
        <button className="btn btn-sm" onClick={() => setMonth(addMonths(d.month, -1))}>이전 달</button>
        <strong>{d.month.slice(0, 4)}년 {+d.month.slice(5)}월</strong>
        <button className="btn btn-sm" onClick={() => setMonth(addMonths(d.month, 1))}>다음 달</button>
        <span className="muted">합계 {d.total}명</span>
      </div>
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th>날짜</th><th>교대</th><th>부서</th><th>업체</th><th>{OUT_JOB.M}</th><th>{OUT_JOB.F}</th><th>합계</th><th style={{ width: 100 }} /></tr></thead>
          <tbody>
            {d.rows.map((r: Any, i: number) => (
              <tr key={i}>
                <td><strong>{md(r.date)} ({WEEKDAY[dow(r.date)]})</strong></td>
                <td>{r.shift === 'day' ? '주간' : '야간'}</td>
                <td>{r.factory}</td>
                <td>{r.agency}</td>
                <td>{r.male || '-'}</td>
                <td>{r.female || '-'}</td>
                <td><strong>{r.male + r.female}명</strong></td>
                <td><button className="btn btn-sm" onClick={() => openBoard(r)}>배치 보기</button></td>
              </tr>
            ))}
            {!d.rows.length && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>이 달에는 아웃소싱 요청이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      {ask && (
        <div className="popover" onClick={() => setAsk(null)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginBottom: 4 }}>{md(ask.date)} ({ask.weekday}) {ask.shift === 'day' ? '주간' : '야간'} · {ask.factory}</h3>
            <p className="muted" style={{ margin: '0 0 14px', fontSize: 13 }}>{ask.label} · 필요 {ask.need}명 / 나오는 사람 {ask.have}명 → {ask.short}명 부족</p>
            <div className="dlg-label">요청할 인원</div>
            <span className="need-step big">
              <button aria-label="요청 인원 줄이기" disabled={ask.count <= 1} onClick={() => setAsk({ ...ask, count: ask.count - 1 })}>−</button>
              <span>{ask.count}명</span>
              <button aria-label="요청 인원 늘리기" disabled={ask.count >= 20} onClick={() => setAsk({ ...ask, count: ask.count + 1 })}>+</button>
            </span>
            <div className="dlg-label" style={{ marginTop: 14 }}>업체</div>
            <div className="out-pick">
              {d.agencies.map((ag: Any) => (
                <button key={ag.id} className={`btn${ag.id === ask.agencyId ? ' btn-primary' : ''}`} onClick={async () => {
                  const ok = await act({ type: 'outsourceGroup', factoryId: ask.factoryId, date: ask.date, shift: ask.shift, group: ask.group, agencyId: ag.id, count: ask.count },
                    `${ag.name}에 ${ask.count}명을 요청하는 것으로 적었습니다. 업체가 확인하면 「업체 확인」으로 바뀝니다.`);
                  if (ok) setAsk(null);
                }}>{ag.name}-{ask.group === 'M' ? '남' : '여'}</button>
              ))}
              {!d.agencies.length && <span className="muted">먼저 아래에서 업체를 등록하세요.</span>}
            </div>
            <div style={{ display: 'flex', marginTop: 16, justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setAsk(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}

      {agency && (
        <div className="popover" onClick={() => setAgency(null)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginBottom: 12 }}>{agency.id ? `${agency.name} 수정` : '아웃소싱 업체 추가'}</h3>
            <div className="form-grid">
              <label>업체 이름<input value={agency.name} onChange={(e) => setAgency({ ...agency, name: e.target.value })} autoFocus={!agency.id} /></label>
              <label>전화<input value={agency.phone} onChange={(e) => setAgency({ ...agency, phone: e.target.value })} placeholder="010-0000-0000" /></label>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setAgency(null)}>닫기</button>
              <button className="btn btn-primary" onClick={async () => {
                if (await act({ type: 'agencySave', id: agency.id, name: agency.name, phone: agency.phone })) setAgency(null);
              }}>저장</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
