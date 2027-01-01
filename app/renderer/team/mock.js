"use strict";
// 연습용 가짜 window.cemong(ARCHITECTURE.md 9절 모양). 진짜 preload가 있으면 아무것도 안 한다.
// 가명 데이터만 쓴다: 고객A~D, 팀원A(나)·팀원B·팀원C. Node에서 require해 검증할 수 있게 export한다.
(function (root) {
  if (typeof root.window !== "undefined" && root.window.cemong) return; // 진짜 API가 있으면 조용히 있기

  // ===== 가명 데이터 12건 =====
  const ME = "u-a"; // 진짜 앱에서는 preload가 me를 알려 준다
  const AUTHORS = { "u-a": "팀원A", "u-b": "팀원B", "u-c": "팀원C" };
  const CATEGORIES = ["기술문의", "일정", "품질", "요청", "기타"];
  const CUSTOMERS = ["고객A", "고객B", "고객C", "고객D"];
  const STATUS_KO = { open: "진행 중", waiting: "답 기다림", closed: "해결" };
  const NOW = Date.now();
  const DAY = 86400000;
  const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString();
  const dueIn = (daysAhead) => new Date(NOW + daysAhead * DAY).toISOString().slice(0, 10);
  const SUMMARY_BY_CATEGORY = {
    기술문의: "기술 문의 내용을 요약해 뒀어. 원문은 내 개인 자료함에만 남아 있어.",
    일정: "일정 협의에 필요한 조건과 지금 상황을 적었어.",
    품질: "확인된 증상과 임시 대응을 정리해 뒀어.",
    요청: "요청 내용과 가능한 범위를 정리했어.",
    기타: "기타로 나눈 내용이야. 세부 사항은 원문 참고.",
  };
  // [작가, 고객, 분류, 심각도, 상태, 제목, 다음 할 일, 기한, 만든N일전, 업데이트N일전, 닫은N일전]
  const SEED = [
    ["u-a", "고객A", "기술문의", "high", "open", "야간 배치에서 같은 오류 로그가 반복돼", "원인 분석 결과를 고객A에 회신하기", dueIn(1), 9, 1, null],
    ["u-b", "고객B", "요청", "mid", "open", "모바일 화면에 다크 모드 추가 요청", "디자인팀 의견 받아서 범위 정리", null, 4, 1, null],
    ["u-c", "고객A", "품질", "high", "waiting", "출시 버전에서 저장이 간헐적으로 실패해", "고객 재현 절차 답변을 기다리는 중", dueIn(4), 12, 6, null],
    ["u-a", "고객C", "일정", "mid", "open", "연말 점검 일정을 확정해야 해", "점검 항목 초안을 고객C에 보내기", dueIn(3), 6, 2, null],
    ["u-b", "고객D", "기술문의", "low", "waiting", "API 문서의 예시 코드가 안 돌아가", "문서 수정본을 메일로 전달 대기", null, 10, 5, null],
    ["u-c", "고객B", "품질", "mid", "closed", "리포트 내보내기에서 한글이 깨져", "인코딩 수정본을 전달해 해결", null, 15, 8, 3],
    ["u-a", "고객A", "요청", "low", "closed", "관리자 알림 설정 커스텀 요청", "설정 가이드 문서를 전달해 완료", null, 20, 11, 6],
    ["u-b", "고객C", "기술문의", "mid", "closed", "인증 토큰 만료 뒤 재로그인이 안 돼", "세션 갱신 로직 안내로 해결", null, 25, 14, 9],
    ["u-c", "고객D", "일정", "high", "open", "1월 출시 준비 체크리스트가 필요해", "체크리스트 초안 작성하기", dueIn(6), 3, 1, null],
    ["u-a", "고객B", "기술문의", "mid", "closed", "특정 조건에서 검색이 느려져", "인덱스 적용 가이드를 전달해 해결", null, 30, 25, 2],
    ["u-b", "고객A", "요청", "mid", "waiting", "주간 리포트 양식을 바꿔줄 수 있는지", "새 양식 시안을 보내고 답 기다리는 중", dueIn(-1), 7, 7, null],
    ["u-c", "고객C", "기타", "low", "closed", "온보딩 자료에 오탈자가 있어", "수정본을 배포해 완료", null, 35, 30, 12],
  ];
  // 축약 한 줄을 계약 issue 모양으로 펼치기
  function expand(row, i) {
    const closedAt = row[10] == null ? null : iso(row[10]);
    return {
      schema: 1, id: "issue-" + (i + 1), authorId: row[0], authorName: AUTHORS[row[0]],
      customer: row[1], project: "", category: row[2], severity: row[3], status: row[4],
      title: row[5], summary: row[5] + " — " + SUMMARY_BY_CATEGORY[row[2]],
      nextAction: row[6], due: row[7], tags: [],
      history: [{ at: iso(row[8]), text: "이슈 올림" }, { at: iso(row[9]), text: "내용 갱신" }]
        .concat(closedAt ? [{ at: closedAt, text: "해결 처리" }] : []),
      createdAt: iso(row[8]), updatedAt: iso(row[9]), closedAt: closedAt,
    };
  }
  const issues = SEED.map(expand);

  // ===== 가리기(계약 redact.js의 가짜 버전: 이메일·전화만) =====
  const REDACT_RULES = [
    { type: "이메일", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, label: "[이메일]" },
    { type: "전화", re: /(?:010|02|0\d{1,2})-\d{3,4}-\d{4}/g, label: "[전화]" },
  ];
  // 가릴 만한 말을 라벨로 바꾸고 개수를 세 돌려준다
  function redactText(text) {
    let out = String(text || "");
    const hits = [];
    for (const r of REDACT_RULES) {
      const found = out.match(r.re) || [];
      if (found.length) { hits.push({ type: r.type, count: found.length }); out = out.replace(r.re, r.label); }
    }
    return { text: out, hits };
  }
  // 같은 종류의 가림 개수를 합친다
  function mergeHits(list) {
    const map = new Map();
    for (const h of list) map.set(h.type, (map.get(h.type) || 0) + h.count);
    return Array.from(map, ([type, count]) => ({ type, count }));
  }
  // 이슈의 글 칸(제목·요약·다음 할 일)을 가린다
  function redactIssueFields(is) {
    const all = [];
    for (const k of ["title", "summary", "nextAction"]) {
      const r = redactText(is[k]);
      is[k] = r.text;
      all.push(...r.hits);
    }
    return mergeHits(all);
  }

  // ===== 정규화(계약 schema.js 흉내: 칸 길이·값 점검) =====
  function normalize(input) {
    const is = {
      schema: 1, id: input.id || null, authorId: input.authorId || null, authorName: input.authorName || "",
      customer: String(input.customer || "").trim(), project: String(input.project || "").trim(),
      category: CATEGORIES.includes(input.category) ? input.category : "기타",
      severity: ["high", "mid", "low"].includes(input.severity) ? input.severity : "mid",
      status: ["open", "waiting", "closed"].includes(input.status) ? input.status : "open",
      title: String(input.title || "").trim(), summary: String(input.summary || "").trim(),
      nextAction: String(input.nextAction || "").trim(),
      due: /^\d{4}-\d{2}-\d{2}$/.test(input.due || "") ? input.due : null,
      tags: Array.isArray(input.tags) ? input.tags.slice(0, 5) : [],
      history: [], createdAt: input.createdAt || null, updatedAt: input.updatedAt || null, closedAt: null,
    };
    const errors = [];
    if (!is.title) errors.push("제목이 비었어. 무엇에 대한 이슈인지 한 줄로 적어 줘.");
    if (is.title.length > 80) errors.push("제목이 80자를 넘어서 안 들어가. 줄여 줘.");
    if (is.summary.length > 600) errors.push("요약이 600자를 넘어. 핵심만 남겨 줘.");
    if (is.nextAction.length > 200) errors.push("다음 할 일이 200자를 넘어. 짧게 적어 줘.");
    return { ok: errors.length === 0, issue: is, errors };
  }

  // ===== 계약 API 함수들 =====
  async function statusData() {
    return { ok: true, connected: true, dir: "예시 팀 폴더", name: "예시 팀", categories: CATEGORIES, customers: CUSTOMERS, broken: 0 };
  }
  // 계약 store.js list의 필터 흉내(최신 업데이트 순)
  function applyFilter(list, f) {
    let out = list;
    if (f.status) out = out.filter((i) => i.status === f.status);
    if (f.customer) out = out.filter((i) => i.customer === f.customer);
    if (f.severity) out = out.filter((i) => i.severity === f.severity);
    if (f.authorId) out = out.filter((i) => i.authorId === f.authorId);
    if (f.query) {
      const q = String(f.query).toLowerCase();
      out = out.filter((i) => (i.title + " " + i.customer + " " + i.summary).toLowerCase().includes(q));
    }
    return out.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  // 계약 report.js buildOverview 흉내
  function overviewData() {
    const today = new Date().toISOString().slice(0, 10);
    const attention = [];
    for (const is of issues) {
      if (is.status === "closed") continue;
      const reasons = [];
      if (is.severity === "high") reasons.push("심각도 높음");
      if (is.status === "waiting") reasons.push("답 기다림");
      if (NOW - Date.parse(is.updatedAt) > 5 * DAY) reasons.push("5일 넘게 조용");
      if (is.due && is.due < today) reasons.push("기한 지남");
      if (reasons.length) attention.push({ issue: is, reasons });
    }
    attention.sort((a, b) => b.reasons.length - a.reasons.length);
    const byCustomer = [];
    for (const c of CUSTOMERS) {
      const live = issues.filter((i) => i.customer === c && i.status !== "closed");
      byCustomer.push({
        customer: c,
        open: live.filter((i) => i.status === "open").length, waiting: live.filter((i) => i.status === "waiting").length,
        high: live.filter((i) => i.severity === "high").length,
        oldestDays: live.length ? Math.max.apply(null, live.map((i) => Math.round((NOW - Date.parse(i.createdAt)) / DAY))) : 0,
      });
    }
    const closedThisWeek = issues.filter((i) => i.closedAt && NOW - Date.parse(i.closedAt) < 7 * DAY);
    const recentClosed = issues.filter((i) => i.closedAt)
      .sort((a, b) => b.closedAt.localeCompare(a.closedAt)).slice(0, 5);
    return {
      counts: {
        open: issues.filter((i) => i.status === "open").length,
        waiting: issues.filter((i) => i.status === "waiting").length,
        closed: closedThisWeek.length,
        attention: attention.length,
      },
      byCustomer, attention: attention.slice(0, 6), recentClosed, trend: [],
    };
  }
  // 1단계: 붙여넣은 글을 칸에 맞게 나누기. 진짜 가리기는 preview·share에서 하니 여기선 개수만 알려 준다
  async function draftIssue(input) {
    const text = String(input.text || "");
    const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const title = (lines[0] || "").slice(0, 80) || "제목을 적어 줘";
    const summary = lines.slice(1).join(" ").slice(0, 600);
    const customer = (text.match(/고객[A-Z]/) || [""])[0];
    const severity = /긴급|asap|치명|즉시/.test(text) ? "high" : /사소|가볍|여유/.test(text) ? "low" : "mid";
    const category = /일정|출시|기한|배포/.test(text) ? "일정"
      : /요청|추가|커스텀/.test(text) ? "요청"
      : /불량|오류|버그|실패|깨/.test(text) ? "품질"
      : /문의|질문|어떻게/.test(text) ? "기술문의" : "기타";
    const due = (text.match(/\d{4}-\d{2}-\d{2}/) || [null])[0];
    const nextLine = lines.find((l) => /^(할 일|다음|action)[:：]/i.test(l));
    const nextAction = (nextLine ? nextLine.replace(/^(할 일|다음|action)[:：]\s*/i, "") : "").slice(0, 200);
    const hits = mergeHits([redactText(title).hits, redactText(summary).hits, redactText(nextAction).hits].flat());
    return {
      ok: true, by: "rule", hits,
      issue: {
        schema: 1, customer, project: "", category, severity, status: "open",
        title, summary, nextAction, due, tags: [],
      },
    };
  }
  // 3단계: 실제 저장될 내용 그대로 — 정규화 + 가리기
  async function previewIssue(input) {
    const n = normalize(input);
    if (!n.ok) return { ok: false, issue: null, hits: [], errors: n.errors };
    return { ok: true, issue: n.issue, hits: redactIssueFields(n.issue), errors: [] };
  }
  // 공유: 저장 → 다시 읽어 비교(계약 0-5 '확인된 것만 완료')
  async function shareIssue(input) {
    const n = normalize(input);
    if (!n.ok) return { ok: false, error: n.errors.join(" ") };
    redactIssueFields(n.issue);
    const now = new Date().toISOString();
    const issue = Object.assign(n.issue, {
      id: "issue-" + Math.random().toString(36).slice(2, 10),
      authorId: ME, authorName: AUTHORS[ME],
      history: [{ at: now, text: "이슈 올림" }],
      createdAt: now, updatedAt: now, closedAt: n.issue.status === "closed" ? now : null,
    });
    issues.unshift(issue);
    const back = issues.find((i) => i.id === issue.id); // 다시 읽기
    const verified = !!back && back.title === issue.title && back.status === issue.status;
    notify("data:changed", { kind: "team" });
    return { ok: verified, verified, issue };
  }
  // 내 것만 고칠 수 있다(계약 store.js update)
  async function updateIssue(id, patch) {
    const is = issues.find((i) => i.id === id);
    if (!is) return { ok: false, error: "그 이슈를 못 찾았어. 목록을 새로 열어 볼래?" };
    if (is.authorId !== ME) return { ok: false, error: "내 이슈가 아니라서 못 고쳐. 담당자에게 직접 얘기해 줘." };
    const now = new Date().toISOString();
    if (patch.status && STATUS_KO[patch.status]) {
      is.history.push({ at: now, text: "상태: " + STATUS_KO[is.status] + " → " + STATUS_KO[patch.status] });
      is.status = patch.status;
      is.closedAt = patch.status === "closed" ? now : null;
    }
    if (typeof patch.nextAction === "string") {
      is.nextAction = patch.nextAction.slice(0, 200);
      is.history.push({ at: now, text: "다음 할 일 수정" });
    }
    is.updatedAt = now;
    notify("data:changed", { kind: "team" });
    return { ok: true };
  }
  // 내 것만, 되돌릴 수 없음(계약 store.js withdraw)
  async function withdrawIssue(id) {
    const i = issues.findIndex((x) => x.id === id);
    if (i < 0) return { ok: false, error: "이미 없는 이슈야. 새로 열어 볼래?" };
    if (issues[i].authorId !== ME) return { ok: false, error: "내 이슈가 아니라서 취소할 수 없어." };
    issues.splice(i, 1);
    notify("data:changed", { kind: "team" });
    return { ok: true };
  }
  // 계약 report.js buildWeeklyMarkdown 흉내(보고용 격식체)
  async function weeklyReport(input) {
    const days = (input && input.days) || 7;
    const now = new Date();
    const from = new Date(NOW - days * DAY);
    const ov = overviewData();
    const md = (d) => (d.getMonth() + 1) + "월 " + d.getDate() + "일";
    const closedWeek = issues.filter((i) => i.closedAt && Date.parse(i.closedAt) >= from.getTime())
      .sort((a, b) => b.closedAt.localeCompare(a.closedAt));
    const openedWeek = issues.filter((i) => Date.parse(i.createdAt) >= from.getTime());
    const upcoming = issues.filter((i) => i.status !== "closed" && i.due)
      .sort((a, b) => a.due.localeCompare(b.due)).slice(0, 5);
    const out = [
      "## 주간 보고 (" + md(from) + " ~ " + md(now) + ")",
      "",
      "### 요약",
      "- 이번 주 새 이슈 " + openedWeek.length + "건, 해결 " + closedWeek.length + "건",
      "- 현재 진행 중 " + ov.counts.open + "건, 답 대기 " + ov.counts.waiting + "건",
      "- 챙겨야 할 이슈 " + ov.counts.attention + "건",
      "",
      "### 고객별 현황",
      "| 고객 | 진행 중 | 높음 | 가장 오래된 |",
      "| --- | --- | --- | --- |",
    ];
    for (const c of ov.byCustomer) out.push("| " + c.customer + " | " + c.open + " | " + c.high + " | " + (c.oldestDays || 0) + "일 |");
    out.push("", "### 이번 주 해결");
    if (!closedWeek.length) out.push("- 없음");
    for (const i of closedWeek) out.push("- **" + i.title + "** (" + i.customer + ", " + i.closedAt.slice(5, 10) + ")");
    out.push("", "### 다음에 챙길 것");
    if (!upcoming.length) out.push("- 없음");
    for (const i of upcoming) out.push("- " + i.customer + " · **" + i.title + "** · 기한 " + i.due);
    return { ok: true, markdown: out.join("\n") };
  }

  // ===== 소식 전달(계약 cemong.on 모양) =====
  const listeners = {};
  function on(type, cb) {
    (listeners[type] = listeners[type] || []).push(cb);
    if (type === 'peers:show' && new URLSearchParams(root.window?.location?.search).get('show') === 'peers') cb({});
    return () => {
      const l = listeners[type] || [];
      const i = l.indexOf(cb);
      if (i >= 0) l.splice(i, 1);
    };
  }
  function notify(type, payload) {
    for (const cb of listeners[type] || []) cb(payload);
  }

  // ===== window.cemong 모양으로 묶기 =====
  const api = {
    team: {
      status: statusData,
      list: async (filter) => ({ ok: true, issues: applyFilter(issues, filter || {}), me: ME }),
      overview: async () => ({ ok: true, overview: overviewData(), me: ME }),
      draft: draftIssue,
      preview: previewIssue,
      share: shareIssue,
      update: updateIssue,
      withdraw: withdrawIssue,
      weekly: weeklyReport,
    },
    app: {
      open: async (target) => ({ ok: true, target: target }), // 가짜: 진짜 창은 못 열어
      copy: async (text) => {
        // 브라우저 클립보드를 쓸 수 있으면 담아 보고, 아니면 친절히 알려 준다
        if (typeof navigator === "undefined" || !navigator.clipboard) {
          return { ok: false, error: "클립보드를 못 써서 복사를 못 했어. 화면의 보고서를 직접 선택해서 복사해 줘." };
        }
        try { await navigator.clipboard.writeText(text); return { ok: true }; }
        catch (e) { return { ok: false, error: "클립보드 권한이 없어서 복사를 못 했어. 보고서를 직접 선택해서 복사해 줘." }; }
      },
    },
    on,
  };

  // 브라우저(진짜 preload가 없을 때)에만 붙인다. Node에서는 require로 검증할 수 있게 export.
  if (typeof root.window !== "undefined") { root.window.cemong = api; root.window.CEmongTeamMock = true; }
  else if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
