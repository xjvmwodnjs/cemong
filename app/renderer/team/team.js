"use strict";
// CE몽 팀 현황판 렌더러. 계약: docs/ARCHITECTURE.md 5·9절(cemong.team.*).
// 규칙: 화면에 넣는 글은 textContent로만(innerHTML 금지). 창은 1100x760 기준.

// ===== 작은 도우미 =====
function el(tag, cls, text) { // 요소 만들기. 글자는 textContent로만
  const n = document.createElement(tag); if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const $ = (id) => document.getElementById(id);
const on = (x, ev, fn) => (typeof x === "string" ? $(x) : x).addEventListener(ev, fn);
function td(tr, cls, text) { const c = el("td", cls, text); tr.appendChild(c); return c; }
function opt(sel, value, text) { const o = el("option", null, text); o.value = value; sel.appendChild(o); return o; }
// dt+dd 한 줄 추가. 값이 요소면 그대로 담는다
function kvAdd(dl, k, v) {
  dl.appendChild(el("dt", null, k));
  const dd = el("dd"); if (v && v.nodeType) dd.appendChild(v); else dd.textContent = v;
  return dl.appendChild(dd);
}
function say(id, text, bad) { // 안내 문구 표시(오류면 붉은 글자로)
  const n = $(id);
  n.className = "form-msg" + (bad ? " err" : ""); n.textContent = text;
}
const STATUS_LABEL = { open: "진행 중", waiting: "답 기다림", closed: "해결" };
const SEV_LABEL = { high: "높음", mid: "중간", low: "낮음" };
const statusBadge = (s) => el("span", "badge st-" + s, STATUS_LABEL[s] || s);
const sevBadge = (s) => el("span", "badge sev-" + s, SEV_LABEL[s] || s);
const fmtDay = (iso) => (iso ? String(iso).slice(0, 10) : "—");
function fail(r) { // API 실패 문구: 뭐가 안 됐고 어떻게 하면 되는지
  return (r && r.error) || "알 수 없는 이유로 안 됐어. 다시 한 번 눌러 줄래?";
}
function debounce(fn, ms) { let t = 0; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ===== 화면 상태 =====
const api = window.cemong;
let terms = { customer: "고객", issue: "이슈" };
const termText = (text) => text.replace(/고객|이슈([가를])?/g, (word, particle) => {
  if (word === "고객") return terms.customer;
  const label = terms.issue;
  const hasFinal = /[가-힣]$/.test(label) && (label.charCodeAt(label.length - 1) - 0xac00) % 28;
  return label + (hasFinal ? ({ 가: "이", 를: "을" }[particle] || "") : (particle || ""));
});
const S = {
  status: null, me: "", tab: "today",
  stale: { today: true, issues: true, weekly: true },
  overview: null, issues: [], weekly: "",
  filters: { query: "", customer: "", status: "", severity: "" },
  sel: null, detailMsg: null, stateMode: null, mascot: null,
  dlg: { open: false, step: 1, by: "llm", base: null, preview: null, clean: false },
};
const VIEWS = [["today", "view-today"], ["issues", "view-issues"], ["weekly", "view-weekly"]];
// 공유 창 2단계 칸: [칸 id, 이슈 필드]
const FORM = [["i-title", "title"], ["i-customer", "customer"], ["i-project", "project"], ["i-category", "category"],
  ["i-severity", "severity"], ["i-due", "due"], ["i-next", "nextAction"], ["i-summary", "summary"]];

// ===== 시작과 새로고침 =====
async function boot() { // 시작: 연결 확인 → 오늘 탭 → 남의 변경 listening
  const settings = await api.settings?.get?.().catch(() => null);
  S.character = settings?.item?.pet?.character;
  if (settings?.packs?.terms) terms = { ...terms, ...settings.packs.terms };
  for (const node of document.querySelectorAll('[data-pack-text]')) node.textContent = termText(node.textContent);
  for (const [id, attr] of [["f-query", "placeholder"], ["f-query", "aria-label"], ["f-customer", "aria-label"], ["detail", "aria-label"]]) {
    $(id).setAttribute(attr, termText($(id).getAttribute(attr)));
  }
  wireEvents();
  api.on("data:changed", (p) => { if (p && p.kind === "team") markStale(); });
  await refreshStatus();
  await setTab("today");
}
function markStale() { // 자료가 바뀌었다는 소식: 캐시를 버리고 지금 탭을 다시 그린다
  S.stale = { today: true, issues: true, weekly: true };
  loadTab();
}
async function refreshStatus() { // 팀 연결 + 고객·분류 목록(계약 team.status)
  const r = await api.team.status();
  if (!r.ok) { S.status = null; return showState("error", fail(r)); }
  if (!r.connected) { S.status = { connected: false }; return showState("off"); }
  S.status = r;
  $("team-name").textContent = r.name + (r.dir ? " · " + r.dir : "");
  $("notice").hidden = !r.broken;
  $("notice").textContent = r.broken ? `읽을 수 없는 ${terms.issue} 파일이 ${r.broken}개 있어서 건너뛰었어.` : "";
  $("btn-new").disabled = false;
  fillLists(r);
}
async function setTab(name) { // 탭 전환: 표시만 바꾸고 자료 읽기는 loadTab이
  S.tab = name;
  for (const [t, v] of VIEWS) {
    const now = t === name;
    $("tab-" + t).setAttribute("aria-selected", now ? "true" : "false");
    $("tab-" + t).tabIndex = now ? 0 : -1;
    $(v).hidden = !now;
  }
  await loadTab();
}
async function loadTab() { // 지금 탭 자료를 계약 API에서 읽어 그린다
  if (!S.status) return; // 첫 확인이 실패한 경우: 상태 화면이 이미 떠 있다
  if (!S.status.connected) return showState("off");
  if (!S.stale[S.tab]) return (S.tab === "today" ? renderToday : S.tab === "issues" ? renderIssues : renderWeekly)();
  const r = S.tab === "today" ? await api.team.overview()
    : S.tab === "issues" ? await api.team.list(S.filters)
    : await api.team.weekly({ days: 7 });
  if (!r.ok) return showState("error", fail(r));
  if (S.tab === "today") { S.overview = r.overview; S.me = r.me || S.me; }
  else if (S.tab === "issues") { S.issues = r.issues; S.me = r.me || S.me; }
  else S.weekly = r.markdown || r.text || "";
  S.stale[S.tab] = false;
  (S.tab === "today" ? renderToday : S.tab === "issues" ? renderIssues : renderWeekly)();
}

// ===== 상태 화면(연결 안 됨 · 비었음 · 실패) =====
const STATES = { // 캐릭터 표정·버튼·안내 문구
  off: { pet: "sleep", btn: "설정 열기", text: "팀 폴더가 연결 안 됐어. 설정에서 팀 폴더를 정해 주면 여기에 현황이 쌓여." },
  empty: { pet: "greet", btn: "이슈 올리기", text: "아직 팀에 올린 이슈가 없어. 첫 이슈를 올려 보자!" },
  error: { pet: "error", btn: "다시 시도", text: "" },
  quiet: { pet: "idle", btn: "새로고침", text: "이번 주엔 올린 이슈가 없어서 보고서가 비었어. 이슈를 올리면 자동으로 채워." },
};
function showState(mode, msg) { // 작은 CE몽 + 안내 + '다음에 할 일 하나'
  S.stateMode = mode; $("views").hidden = true; $("state-view").hidden = false;
  const st = STATES[mode];
  $("state-text").textContent = mode === "error" ? msg : termText(st.text);
  $("state-action").textContent = termText(st.btn);
  $("btn-new").disabled = mode === "off";
  if (!S.mascot && window.CEmong) S.mascot = new CEmong.Mascot($("state-canvas"), { character: S.character });
  if (S.mascot) S.mascot.setState(st.pet);
}
function hideState() { // 자료가 있으면 캐릭터 화면을 치우고 목록을 보여 준다
  if (S.mascot) { S.mascot.destroy(); S.mascot = null; }
  if (!S.stateMode) return;
  S.stateMode = null;
  $("state-view").hidden = true; $("views").hidden = false;
}
async function onStateAction() { // 상태 화면의 '다음에 할 일 하나'
  if (S.stateMode === "off") return api.app.open("settings");
  if (S.stateMode === "empty") return openShare();
  await refreshStatus();
  if (S.status && S.status.connected) { hideState(); loadTab(); }
}

// ===== 오늘 챙길 것 =====
function renderToday() { // 아침 요약: 숫자 → 챙길 것 → 고객별 → 최근 해결
  const ov = S.overview || {}, c = ov.counts || {}, recent = ov.recentClosed || [];
  if (!((c.open || 0) + (c.waiting || 0) + (c.closedThisWeek || 0) + recent.length)) return showState("empty");
  hideState();
  $("c-open").textContent = c.open || 0; $("c-waiting").textContent = c.waiting || 0;
  $("c-closed").textContent = c.closedThisWeek || 0; $("c-attention").textContent = c.attention || 0;
  const at = $("attention"); at.textContent = "";
  if (!(ov.attention || []).length) at.appendChild(el("li", "muted", "지금은 딱히 챙길 게 없어!"));
  for (const a of ov.attention || []) at.appendChild(attentionItem(a));
  const tb = $("customers-body"); tb.textContent = "";
  for (const row of ov.byCustomer || []) tb.appendChild(customerRow(row));
  const rc = $("recent-closed"); rc.textContent = "";
  for (const is of recent) rc.appendChild(el("li", null, is.title))
    .appendChild(el("p", "muted small", (is.customer || "") + " · 해결 " + fmtDay(is.closedAt)));
}
function attentionItem(a) { // 이유를 배지로. '보기'로 바로 점프
  const is = a.issue || {};
  const li = el("li");
  const head = li.appendChild(el("div", "att-head"));
  head.appendChild(sevBadge(is.severity)); head.appendChild(el("span", "att-title", is.title || ""));
  const go = head.appendChild(el("button", "linkish", "보기"));
  go.addEventListener("click", () => jumpToIssue(is.id));
  const rs = li.appendChild(el("div", "reasons"));
  for (const r of a.reasons || []) rs.appendChild(el("span", "badge reason", r));
  li.appendChild(el("p", "muted small", (is.customer || "") + " · 업데이트 " + fmtDay(is.updatedAt)));
  return li;
}
function customerRow(row) { // 고객 | 진행 중 | 높음 | 가장 오래된 이슈 나이
  const tr = el("tr");
  td(tr, null, row.customer || "—"); td(tr, null, String(row.open || 0));
  td(tr, null, String(row.high || 0)); td(tr, null, row.oldestDays ? row.oldestDays + "일째" : "오늘");
  return tr;
}
async function jumpToIssue(id) { // '보기' → 전체 이슈 탭에서 그 이슈를 바로 띄운다
  resetFilters();
  await setTab("issues");
  const row = $("issues-body").querySelector('[data-id="' + id + '"]');
  if (row) { row.focus(); markSelection(id); }
}
function resetFilters() { // 필터를 전부 풀어 숨은 이슈도 찾게
  S.filters = { query: "", customer: "", status: "", severity: "" };
  for (const id of ["f-query", "f-customer", "f-status", "f-severity"]) $(id).value = "";
  S.stale.issues = true;
}

// ===== 전체 이슈 =====
function anyFilter() { const f = S.filters; return !!(f.query || f.customer || f.status || f.severity); }
function byId(id) { for (const is of S.issues) if (is.id === id) return is; return null; }
function renderIssues() { // 표 그리기(검색·필터 결과)
  if (!S.issues.length && !anyFilter()) return showState("empty");
  hideState();
  const body = $("issues-body"); body.textContent = "";
  $("list-count").textContent = S.issues.length ? S.issues.length + "건" : "";
  if (!S.issues.length) td(body.appendChild(el("tr")), "muted", termText("조건에 맞는 이슈가 없어. 필터를 바꿔 볼까?")).colSpan = 8;
  for (const is of S.issues) body.appendChild(issueRow(is));
  const cur = S.sel && byId(S.sel);
  if (cur) markSelection(cur.id);
  else { S.sel = null; $("detail").hidden = true; }
}
function issueRow(is) { // 표 한 줄. 마우스 클릭·엔터로 상세를 띄운다
  const tr = el("tr"); tr.tabIndex = 0; tr.dataset.id = is.id;
  td(tr, "td-title", is.title); td(tr, null, is.customer || "—");
  td(tr).appendChild(statusBadge(is.status)); td(tr).appendChild(sevBadge(is.severity));
  td(tr, "td-next", is.nextAction || "—");
  td(tr, null, is.due || "—"); td(tr, null, is.authorName || "—"); td(tr, null, fmtDay(is.updatedAt));
  on(tr, "click", () => markSelection(is.id));
  on(tr, "keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); markSelection(is.id); } });
  return tr;
}
function markSelection(id) { // 줄 고르기 → 오른쪽 상세 패널
  S.sel = id;
  for (const tr of $("issues-body").rows) tr.classList.toggle("sel", tr.dataset.id === id);
  renderDetail(byId(id));
}

// ===== 상세 패널과 내 이슈 고치기 =====
function renderDetail(is) { // 상세 표시. 내 것이면 상태·다음 할 일·취소 도구가 붙는다
  const d = $("detail"); d.textContent = "";
  if (!is) { d.hidden = true; return; }
  d.hidden = false;
  const h = d.appendChild(el("h3", null, is.title)); h.tabIndex = -1;
  const badges = d.appendChild(el("div", "row"));
  badges.appendChild(statusBadge(is.status)); badges.appendChild(sevBadge(is.severity));
  if (is.due) badges.appendChild(el("span", "badge reason", "기한 " + is.due));
  const kv = d.appendChild(el("dl", "kv"));
  for (const [k, v] of [[terms.customer, is.customer || "—"], ["프로젝트", is.project || "—"], ["분류", is.category || "—"],
    ["다음 할 일", is.nextAction || "—"], ["담당", is.authorName || "—"], ["마지막 업데이트", fmtDay(is.updatedAt)]]) kvAdd(kv, k, v);
  for (const x of (is.history || []).slice(-3)) d.appendChild(el("p", "hist", fmtDay(x.at) + " · " + x.text));
  const msg = d.appendChild(el("p", "form-msg"));
  const dm = (S.detailMsg && S.detailMsg.id === is.id) ? S.detailMsg : null;
  if (dm) { msg.textContent = dm.text; if (dm.bad) msg.className = "form-msg err"; }
  if (is.authorId !== S.me) return d.appendChild(el("p", "muted small", termText("내 이슈가 아니라서 여기선 고칠 수 없어.")));
  const st = d.appendChild(el("label", "row-label", "상태 바꾸기"));
  const stSel = st.appendChild(el("select"));
  for (const [v, t] of Object.entries(STATUS_LABEL)) opt(stSel, v, t);
  stSel.value = is.status;
  on(stSel, "change", () => {
    if (stSel.value !== is.status) patchIssue(is, { status: stSel.value }, "상태를 '" + STATUS_LABEL[stSel.value] + "'(으)로 바꿨어!");
  });
  const nl = d.appendChild(el("label", "row-label", "다음 할 일 수정"));
  const inp = nl.appendChild(el("input")); inp.value = is.nextAction || ""; inp.maxLength = 200;
  const saveIt = () => { const v = inp.value.trim(); if (v !== (is.nextAction || "")) patchIssue(is, { nextAction: v }, "다음 할 일을 저장했어!"); };
  on(nl.appendChild(el("button", "primary", "저장")), "click", saveIt);
  on(inp, "keydown", (e) => { if (e.key === "Enter") saveIt(); });
  on(d.appendChild(el("div", "row")).appendChild(el("button", "danger", "공유 취소")), "click", () => confirmWithdraw(is, d, msg));
}
async function patchIssue(is, patch, said) { // 내 이슈 고치기(계약 team.update). 결과 문구를 상세에 띄운다
  const r = await api.team.update(is.id, patch);
  if (!r.ok) S.detailMsg = { id: is.id, text: fail(r), bad: true };
  else {
    Object.assign(is, patch, { updatedAt: new Date().toISOString() });
    S.detailMsg = { id: is.id, text: said }; S.stale.today = true; S.stale.weekly = true; // 다른 탭은 열 때 다시 읽게
  }
  renderIssues(); // 표와 상세를 다시 그리고(문구도 표시) 초점을 상세로
  $("detail").querySelector("h3").focus();
}
function confirmWithdraw(is, d, msg) { // 되돌릴 수 없는 일이라 화면 안에서 한 번 더 확인
  msg.textContent = termText("정말 공유를 취소할까? 팀 폴더에서 이 이슈가 지워져.");
  const row = d.appendChild(el("div", "row"));
  const yes = row.appendChild(el("button", "danger", "네, 취소할래"));
  row.appendChild(el("button", "ghost", "아니요")).addEventListener("click", () => { row.remove(); msg.textContent = ""; });
  on(yes, "click", async () => {
    const r = await api.team.withdraw(is.id);
    if (!r.ok) { msg.textContent = fail(r); msg.className = "form-msg err"; return; }
    S.sel = null; $("detail").hidden = true; markStale();
  });
}

// ===== 이슈 올리기(붙여넣기 → 고치기 → 미리보기 → 공유) =====
function openShare() { // 3단계 첫 화면
  S.dlg = { open: true, step: 1, by: "llm", base: null, preview: null, clean: false };
  $("paste").value = "";
  for (const id of ["step1-msg", "step2-msg", "step3-msg"]) say(id, "");
  $("overlay").hidden = false;
  gotoStep(1);
}
function closeShare() { // 닫고 초점을 '이슈 올리기'로 돌려준다
  $("overlay").hidden = true; S.dlg.open = false; $("btn-new").focus();
}
function gotoStep(n) { // 단계 표시 + 초점 이동(키보드로도 쓸 수 있게)
  S.dlg.step = n;
  $("step1").hidden = n !== 1; $("step2").hidden = n !== 2; $("step3").hidden = n !== 3;
  for (let i = 1; i <= 3; i++) $("st" + i).classList.toggle("on", i === n);
  $(["", "paste", "i-title", "btn-edit2"][n]).focus();
}
async function doDraft() { // 1단계: 붙여넣은 글 → team.draft
  const text = $("paste").value.trim();
  if (!text) return say("step1-msg", "글이 비었어. 내용을 붙여 넣어 줘.", true);
  $("btn-draft").disabled = true;
  say("step1-msg", "나누는 중...");
  const r = await api.team.draft({ text }); S.dlg.masked = (r.hits || []).map((h) => h.type);
  $("btn-draft").disabled = false;
  if (!r.ok) return say("step1-msg", fail(r), true);
  S.dlg.by = r.by || "rule"; S.dlg.base = r.issue || {};
  fillForm(r.issue || {});
  $("rule-note").hidden = S.dlg.by !== "rule"; // by:'rule'이면 AI 없이 나눴다는 뜻
  gotoStep(2);
}
function fillForm(is) { // 2단계 칸 채우기
  for (const [id, k] of FORM) $(id).value = is[k] != null ? is[k] : "";
  ensureCategory(is.category);
}
function readForm() { // 칸 값을 이슈로 모은다(미리보기에 그대로 넘긴다)
  const is = { status: "open", tags: (S.dlg.base || {}).tags || [] };
  for (const [id, k] of FORM) is[k] = $(id).value.trim();
  is.due = $("i-due").value || null; is.category = $("i-category").value; is.severity = $("i-severity").value;
  return is;
}
function onEditField() { // 미리본 뒤 고쳤으면 공유를 잠그고 다시 미리보기를 청한다
  if (S.dlg.step === 2 && S.dlg.preview && S.dlg.clean) {
    S.dlg.clean = false; say("step2-msg", "내용을 고쳤어. 공유하려면 다시 미리보기를 눌러 줘.", true);
  }
}
async function doPreview() { // 3단계: 실제 저장될 내용 그대로(team.preview)
  $("btn-preview").disabled = true;
  const r = await api.team.preview(readForm());
  $("btn-preview").disabled = false;
  if (!r.ok) return say("step2-msg", (r.errors && r.errors.length) ? r.errors.join(" ") : fail(r), true);
  S.dlg.preview = { issue: r.issue, hits: r.hits || [] }; S.dlg.clean = true;
  say("step2-msg", "");
  const p = $("preview"); p.textContent = "";
  const is = r.issue;
  for (const [k, v] of [["제목", is.title || "—"], [terms.customer, is.customer || "—"], ["프로젝트", is.project || "—"],
    ["분류", is.category || "—"], ["기한", is.due || "없음"], ["다음 할 일", is.nextAction || "—"], ["요약", is.summary || "—"]]) kvAdd(p, k, v);
  kvAdd(p, "심각도", sevBadge(is.severity)); kvAdd(p, "상태", STATUS_LABEL[is.status] || is.status);
  if (is.tags && is.tags.length) kvAdd(p, "꼬리표", is.tags.join(", "));
  // 1단계에서 이미 가린 것도 함께 센다: 미리보기 글에 남은 [이메일] 같은 표시를 센다
  const types = new Set((S.dlg.masked || []).concat(S.dlg.preview.hits.map((h) => h.type)));
  const n = Array.from(types).reduce((a, t) => a + p.textContent.split("[" + t + "]").length - 1, 0);
  $("hidden-count").textContent = "가려진 항목: " + n + "개" + (n ? " — 이메일·전화 같은 개인정보를 [이메일]처럼 바꿨어. 원문은 저장되지 않아." : "");
  gotoStep(3);
}
async function doShare() { // 공유! 저장 직전에 서버가 정규화·가리기를 또 한다
  if (!S.dlg.clean || !S.dlg.preview) return;
  $("btn-share").disabled = true;
  say("step3-msg", "올리는 중...");
  const r = await api.team.share(S.dlg.preview.issue);
  $("btn-share").disabled = false;
  if (!r.ok) return say("step3-msg", fail(r), true);
  if (r.verified === false) // 저장된 걸 다시 읽어 봤는데 달랐어(계약 0-5: 확인된 것만 완료)
    return say("step3-msg", "저장한 걸 다시 읽어 봤는데 내용이 달라. 미리보기를 다시 눌러 줄래?", true);
  closeShare();
  markStale();
}
function ensureCategory(c) { // 팀이 정한 분류 밖의 값이면 선택 칸에 하나 넣어 둔다
  if (!c) return;
  for (const o of $("i-category").options) if (o.value === c) return;
  opt($("i-category"), c, c);
}

// ===== 주간 보고 =====
function renderWeekly() { // team.weekly 마크다운을 읽기 좋게
  if (!S.weekly.trim()) return showState("quiet");
  hideState();
  const box = $("weekly"); box.textContent = "";
  renderMarkdown(box, S.weekly);
}
async function doCopy() { // 보고서를 클립보드로(계약 app.copy)
  if (!S.weekly) return;
  $("copy-msg").textContent = "복사하는 중...";
  const r = await api.app.copy(S.weekly);
  $("copy-msg").textContent = r.ok ? "복사했어! 메일이나 메모에 붙여 넣으면 돼." : fail(r);
}
function addRuns(node, text) { // **굵게** 조각을 텍스트 노드로 풀어 붙인다
  String(text).split("**").forEach((p, i) => { if (p) node.appendChild(i % 2 ? el("strong", null, p) : document.createTextNode(p)); });
}
function renderMarkdown(box, md) { // 작은 마크다운 표시기: 제목·목록·표·굵게만 알아들어
  let list = null, table = null;
  for (const raw of String(md).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { list = null; table = null; continue; }
    if (line[0] === "|") { // 표. 첫 줄(방금 tr을 넣어 rows가 1)은 머리 칸
      const cs = line.split("|").slice(1, -1).map((x) => x.trim());
      if (!cs.length || cs.every((x) => /^:?-{3,}:?$/.test(x))) continue; // | --- | 구분선
      table = table || box.appendChild(el("table", "md"));
      const tr = table.appendChild(el("tr"));
      for (const x of cs) tr.appendChild(el(table.rows.length === 1 ? "th" : "td", null, x));
      continue;
    }
    table = null;
    if (/^#{1,3} /.test(line)) { const h = box.appendChild(el("h" + (line.match(/^#+/)[0].length + 1))); addRuns(h, line.replace(/^#+\s/, "")); list = null; continue; }
    if (/^[-*] /.test(line)) { list = list || box.appendChild(el("ul")); addRuns(list.appendChild(el("li")), line.slice(2)); continue; }
    list = null;
    addRuns(box.appendChild(el("p")), line);
  }
}

// ===== 한 번만 거는 입력 =====
function wireEvents() {
  for (const [t] of VIEWS) on("tab-" + t, "click", () => setTab(t));
  on("btn-new", "click", openShare); on("state-action", "click", onStateAction);
  on("btn-copy", "click", doCopy); on("dlg-close", "click", closeShare);
  on("btn-cancel1", "click", closeShare); on("btn-draft", "click", doDraft);
  on("btn-back2", "click", () => gotoStep(1)); on("btn-preview", "click", doPreview);
  on("btn-edit2", "click", () => gotoStep(2)); on("btn-share", "click", doShare);
  for (const [id] of FORM) { on(id, "input", onEditField); on(id, "change", onEditField); }
  for (const [id, key] of [["f-query", "query"], ["f-customer", "customer"], ["f-status", "status"], ["f-severity", "severity"]]) {
    const go = debounce(() => { S.filters[key] = $(id).value.trim(); S.stale.issues = true; loadTab(); }, id === "f-query" ? 250 : 0);
    on(id, "input", go); on(id, "change", go);
  }
  on("issues-body", "keydown", (e) => { // ↑↓로 표 줄 사이를 훑는다
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    const rows = Array.from($("issues-body").rows).filter((r) => r.tabIndex === 0);
    const j = rows.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
    if (j > 0 && j < rows.length) { rows[j].focus(); e.preventDefault(); }
  });
  on("overlay", "click", (e) => { if (e.target === $("overlay")) closeShare(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab" && S.dlg.open) trapTab(e); // 공유 창 안에 초점 가두기
    else if (e.key === "Escape") {
      if (S.dlg.open) closeShare();
      else if (!$("detail").hidden) { $("detail").hidden = true; S.sel = null; renderIssues(); }
    }
  });
}
function trapTab(e) { // Tab이 공유 창 밖으로 안 샜다 가게
  const f = Array.from($("dialog").querySelectorAll("button, input, select, textarea")).filter((n) => !n.disabled && n.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
  else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
}

// ===== 목록 채우기 =====
function fillLists(r) { // 필터 선택·고치기 칸에 고객·분류 목록
  const sel = $("f-customer"), cur = sel.value, dl = $("customers-list");
  sel.textContent = ""; dl.textContent = "";
  opt(sel, "", `모든 ${terms.customer}`);
  for (const c of r.customers || []) { opt(sel, c, c); opt(dl, c, c); }
  sel.value = (r.customers || []).includes(cur) ? cur : "";
  const cat = $("i-category");
  cat.textContent = "";
  for (const c of r.categories || []) opt(cat, c, c);
}

boot();
