/* ===============================================
   관용어 도전 150 - 메인 로직
   =============================================== */

const STORAGE_KEY = "idiom150_progress_v1";
const SESSION_SIZE = 10;
const MASTERY_THRESHOLD = 2;

/* ----- 저장소 ----- */
const Store = {
  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return Store.empty();
      const data = JSON.parse(raw);
      if (!data.idioms) data.idioms = {};
      if (!data.stats) data.stats = { sessions: 0 };
      return data;
    } catch (e) {
      return Store.empty();
    }
  },
  save(data) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
    catch (e) { console.warn("저장 실패:", e); }
  },
  empty() { return { idioms: {}, stats: { sessions: 0 } }; },
  reset() { localStorage.removeItem(STORAGE_KEY); }
};

let state = Store.load();

function getRecord(id) {
  if (!state.idioms[id]) {
    state.idioms[id] = { correct: 0, wrong: 0, lastSeen: null, self: null };
  }
  return state.idioms[id];
}
function saveRecord() { Store.save(state); }

/* ----- 숙련도 분류 -----
   new      : 한 번도 본 적 없음 (기록 자체가 없음)
   learning : 학습 중 (정답이 아직 MASTERY_THRESHOLD 미만)
   master   : 정답을 MASTERY_THRESHOLD회 이상 맞힘
   self만 기록된 옛 데이터(플래시카드 자가평가)도 "learning"으로 인정 */
function masteryLevel(rec) {
  if (!rec) return "new";
  const seen = (rec.correct || 0) + (rec.wrong || 0);
  if (seen === 0 && !rec.self) return "new";
  if ((rec.correct || 0) >= MASTERY_THRESHOLD) return "master";
  return "learning";
}
function getProgress() {
  let master = 0, learning = 0, news = 0;
  for (const idiom of IDIOMS) {
    const lvl = masteryLevel(state.idioms[idiom.id]);
    if (lvl === "master") master++;
    else if (lvl === "learning") learning++;
    else news++;
  }
  return { master, learning, new: news, total: IDIOMS.length };
}

/* ----- 학습 항목 선정 (가중치) ----- */
function pickItems(count) {
  const now = Date.now();
  const scored = IDIOMS.map(idiom => {
    const rec = state.idioms[idiom.id];
    let score = Math.random() * 5;
    if (!rec || (rec.correct === 0 && rec.wrong === 0)) {
      score += 100;
    } else {
      if (rec.self === "unknown") score += 50;
      if (rec.wrong > rec.correct) score += 40;
      if (rec.correct < MASTERY_THRESHOLD) score += 25;
      if (rec.correct >= MASTERY_THRESHOLD) score -= 30;
      if (rec.lastSeen) {
        const days = (now - rec.lastSeen) / 86400000;
        if (days > 7) score += 20;
        else if (days > 1) score += 8;
      }
    }
    return { idiom, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, count).map(s => s.idiom);
}

/* ----- 4지선다 오답 선택지 생성 ----- */
function buildOptions(correctItem, valueKey) {
  const sameTag = IDIOMS.filter(i => i.id !== correctItem.id && i.tag === correctItem.tag);
  const otherTag = IDIOMS.filter(i => i.id !== correctItem.id && i.tag !== correctItem.tag);
  shuffle(sameTag);
  shuffle(otherTag);
  const pool = sameTag.slice(0, 3);
  while (pool.length < 3) pool.push(otherTag.shift());
  const options = [correctItem, ...pool].map(o => ({ id: o.id, text: o[valueKey] }));
  shuffle(options);
  return options;
}
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/* ----- 퀴즈 문제 생성 (3종 랜덤) ----- */
function makeQuiz(item) {
  const types = ["idiom-to-meaning", "meaning-to-idiom", "blank-in-example"];
  const type = types[Math.floor(Math.random() * types.length)];

  if (type === "idiom-to-meaning") {
    return {
      type, item,
      prompt: `<span class="quote">"${item.idiom}"</span>의 뜻은?`,
      promptLabel: "다음 관용어의 뜻을 고르세요",
      options: buildOptions(item, "meaning"),
      answerId: item.id
    };
  }
  if (type === "meaning-to-idiom") {
    return {
      type, item,
      prompt: `<span class="quote">"${item.meaning}"</span>에 해당하는 관용어는?`,
      promptLabel: "다음 뜻에 맞는 관용어를 고르세요",
      options: buildOptions(item, "idiom"),
      answerId: item.id
    };
  }
  // blank-in-example
  const blanked = blankOut(item.example, item.idiom);
  if (blanked === null) {
    // 빈칸 생성이 불가능한 예외 케이스 → 관용어→뜻 유형으로 자동 전환
    return {
      type: "idiom-to-meaning", item,
      prompt: `<span class="quote">"${item.idiom}"</span>의 뜻은?`,
      promptLabel: "다음 관용어의 뜻을 고르세요",
      options: buildOptions(item, "meaning"),
      answerId: item.id
    };
  }
  return {
    type, item,
    prompt: `<span class="quote">${blanked}</span>`,
    promptLabel: "빈칸에 들어갈 관용어를 고르세요",
    options: buildOptions(item, "idiom"),
    answerId: item.id
  };
}
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function blankOut(example, idiom) {
  const BLANK = '<span class="blank">　　　</span>';
  // 1) 관용어가 활용 없이 그대로 나오는 경우 (예: "미역국을 먹다" / "미역국 먹었네")
  if (example.includes(idiom)) return example.replace(idiom, BLANK);
  // 2) "다" 끝을 제거한 어간으로 시도, 길이를 1~2 글자씩 줄이며 활용형까지 포섭
  let trimmed = idiom.endsWith("다") ? idiom.slice(0, -1) : idiom;
  for (let len = trimmed.length; len >= 2; len--) {
    const candidate = trimmed.slice(0, len);
    if (candidate.endsWith(" ")) continue;
    if (example.includes(candidate)) {
      const re = new RegExp(escapeRegex(candidate) + "[가-힣]*", "g");
      return example.replace(re, BLANK);
    }
    if (trimmed.length - len >= 2) break; // 너무 짧게 깎이면 오작동 위험, 2글자까지만
  }
  // 3) 그래도 없으면 핵심 명사구만 가리기 (예: "기를 살리다" → "기를")
  const words = idiom.split(/\s+/);
  for (const word of words) {
    let head = word.replace(/[을를이가는은에]$/, "");
    while (head.length >= 2) {
      if (example.includes(head)) {
        const re = new RegExp(escapeRegex(head) + "[가-힣]*", "g");
        return example.replace(re, BLANK);
      }
      head = head.slice(0, -1);
    }
  }
  return null; // 빈칸 생성 불가 → makeQuiz에서 다른 유형으로 전환
}

/* ===============================================
   라우터 / 뷰
   =============================================== */
const root = () => document.getElementById("app");

function go(route) {
  window.scrollTo(0, 0);
  if (route === "home") renderHome();
  else if (route === "flashcard") renderFlashcardSession();
  else if (route === "quiz") renderQuizSession();
  else if (route === "list") renderList("all");
  else if (route === "wrong") renderList("wrong");
  else renderHome();
}

/* ----- 홈 화면 ----- */
function renderHome() {
  const p = getProgress();
  const learned = p.master + p.learning;
  const pct = Math.round((learned / p.total) * 100);
  root().innerHTML = `
    <div class="screen fade-in">
      <div class="home-header">
        <div class="mascot">📖</div>
        <h1>관용어 도전 150</h1>
        <div class="subtitle">파스텔 톤 한글 관용어 학습</div>
      </div>

      <div class="progress-card">
        <div class="label">학습한 관용어</div>
        <div class="count">${learned}<span class="total"> / ${p.total}</span></div>
        <div class="status">마스터 ${p.master}개 · 학습 중 ${p.learning}개 (${pct}%)</div>
        <div class="progress-bar-lg"><div style="width:${pct}%"></div></div>
      </div>

      <div class="home-buttons">
        <button class="btn btn-pink" data-go="flashcard">
          🃏 플래시카드 학습
          <span class="sub">10장씩 카드 뒤집어 익히기</span>
        </button>
        <button class="btn btn-amber" data-go="quiz">
          ✏️ 4지선다 퀴즈
          <span class="sub">10문제 풀고 점수 확인</span>
        </button>
      </div>

      <div class="sub-menu">
        <button data-go="wrong"><span class="icon">📝</span>오답 노트</button>
        <button data-go="list"><span class="icon">📚</span>전체 목록</button>
        <button id="reset-btn"><span class="icon">🔄</span>초기화</button>
      </div>
    </div>
  `;
  bindHomeEvents();
}
function bindHomeEvents() {
  root().querySelectorAll("[data-go]").forEach(el => {
    el.onclick = () => go(el.dataset.go);
  });
  const resetBtn = document.getElementById("reset-btn");
  if (resetBtn) resetBtn.onclick = confirmReset;
}
function confirmReset() {
  showModal({
    title: "진도를 초기화할까요?",
    body: "지금까지의 학습 기록이 모두 사라져요.",
    cancelLabel: "취소",
    confirmLabel: "초기화",
    confirmClass: "btn-red",
    onConfirm: () => {
      Store.reset();
      state = Store.load();
      go("home");
    }
  });
}

/* ----- 플래시카드 세션 ----- */
function renderFlashcardSession() {
  const session = {
    items: pickItems(SESSION_SIZE),
    idx: 0,
    flipped: false,
    results: []
  };
  state.stats.sessions++;
  saveRecord();
  renderFlashcard(session);
}
function renderFlashcard(session) {
  if (session.idx >= session.items.length) {
    renderFlashcardResult(session);
    return;
  }
  const item = session.items[session.idx];
  const progress = ((session.idx) / session.items.length) * 100;
  root().innerHTML = `
    <div class="screen fade-in">
      <div class="top-bar">
        <button class="back-btn" id="back-btn">←</button>
        <div class="progress-bar"><div class="progress-fill" style="width:${progress}%; background:var(--pink-400);"></div></div>
        <div class="progress-text">${session.idx + 1} / ${session.items.length}</div>
      </div>

      <div class="flashcard-area">
        <div class="flashcard" id="flashcard">
          <div class="card-face front">
            <div class="idiom-text">${escapeHtml(item.idiom)}</div>
            <div class="hint">탭하면 뒤집어 뜻이 보여요</div>
          </div>
          <div class="card-face back">
            <div class="meaning-label">뜻</div>
            <div class="meaning-text">${escapeHtml(item.meaning)}</div>
            <div class="example-label">예문</div>
            <div class="example-text">${escapeHtml(item.example)}</div>
          </div>
        </div>
      </div>

      <div class="flashcard-actions">
        <button class="btn btn-red" id="dont-know-btn">✗ 몰라요</button>
        <button class="btn btn-green" id="know-btn">✓ 알아요</button>
      </div>
    </div>
  `;
  const cardEl = document.getElementById("flashcard");
  cardEl.onclick = () => cardEl.classList.toggle("flipped");
  document.getElementById("back-btn").onclick = () => {
    if (confirm("학습을 그만두시겠어요?")) go("home");
  };
  document.getElementById("know-btn").onclick = () => markFlashcard(session, item, "known");
  document.getElementById("dont-know-btn").onclick = () => markFlashcard(session, item, "unknown");
}
function markFlashcard(session, item, self) {
  const rec = getRecord(item.id);
  rec.self = self;
  rec.lastSeen = Date.now();
  // 플래시카드 자가평가도 학습 진도에 반영
  // (알아요=정답 1회 / 몰라요=오답 1회로 카운트)
  if (self === "known") rec.correct++;
  else rec.wrong++;
  saveRecord();
  session.results.push({ item, self });
  session.idx++;
  renderFlashcard(session);
}
function renderFlashcardResult(session) {
  const knownCount = session.results.filter(r => r.self === "known").length;
  const unknownItems = session.results.filter(r => r.self === "unknown").map(r => r.item);
  renderResult({
    title: "플래시카드 완료!",
    score: knownCount, total: session.results.length,
    wrongItems: unknownItems,
    wrongLabel: "다시 봐야 할 관용어",
    retryRoute: "flashcard"
  });
}

/* ----- 퀴즈 세션 ----- */
function renderQuizSession() {
  const items = pickItems(SESSION_SIZE);
  const session = {
    quizzes: items.map(makeQuiz),
    idx: 0,
    answered: false,
    results: []
  };
  state.stats.sessions++;
  saveRecord();
  renderQuiz(session);
}
function renderQuiz(session) {
  if (session.idx >= session.quizzes.length) {
    renderQuizResult(session);
    return;
  }
  const q = session.quizzes[session.idx];
  const progress = (session.idx / session.quizzes.length) * 100;
  root().innerHTML = `
    <div class="screen fade-in">
      <div class="top-bar">
        <button class="back-btn" id="back-btn">←</button>
        <div class="progress-bar"><div class="progress-fill" style="width:${progress}%; background:var(--amber-400);"></div></div>
        <div class="progress-text">${session.idx + 1} / ${session.quizzes.length}</div>
      </div>

      <div class="question-card">
        <div class="q-label">${q.promptLabel}</div>
        <div class="q-text">${q.prompt}</div>
      </div>

      <div class="option-list" id="option-list">
        ${q.options.map((opt, i) => `
          <button class="option" data-id="${opt.id}">
            <span class="num">${i + 1}</span>
            <span class="opt-text">${escapeHtml(opt.text)}</span>
          </button>
        `).join("")}
      </div>

      <div id="feedback-area"></div>
    </div>
  `;
  document.getElementById("back-btn").onclick = () => {
    if (confirm("퀴즈를 그만두시겠어요?")) go("home");
  };
  document.querySelectorAll(".option").forEach(btn => {
    btn.onclick = () => handleAnswer(session, q, btn);
  });
}
function handleAnswer(session, q, btn) {
  const picked = parseInt(btn.dataset.id, 10);
  const correct = picked === q.answerId;
  document.querySelectorAll(".option").forEach(b => {
    b.classList.add("disabled");
    const id = parseInt(b.dataset.id, 10);
    if (id === q.answerId) b.classList.add("correct");
    else if (id === picked && !correct) b.classList.add("wrong");
  });
  const rec = getRecord(q.item.id);
  if (correct) rec.correct++; else rec.wrong++;
  rec.lastSeen = Date.now();
  saveRecord();
  session.results.push({ item: q.item, correct });

  const fb = document.getElementById("feedback-area");
  fb.innerHTML = `
    <div class="feedback-card ${correct ? "correct" : "wrong"} pop">
      <div class="fb-title">${correct ? "✓ 정답이에요!" : "✗ 아쉬워요"}</div>
      <div class="fb-body"><b>${escapeHtml(q.item.idiom)}</b> — ${escapeHtml(q.item.meaning)}</div>
      <div class="fb-example">"${escapeHtml(q.item.example)}"</div>
    </div>
    <div class="next-btn-wrap">
      <button class="btn btn-purple" id="next-btn">
        ${session.idx + 1 < session.quizzes.length ? "다음 문제 →" : "결과 보기 →"}
      </button>
    </div>
  `;
  document.getElementById("next-btn").onclick = () => {
    session.idx++;
    renderQuiz(session);
  };
  fb.scrollIntoView({ behavior: "smooth", block: "end" });
}
function renderQuizResult(session) {
  const correctCount = session.results.filter(r => r.correct).length;
  const wrongItems = session.results.filter(r => !r.correct).map(r => r.item);
  renderResult({
    title: "퀴즈 완료!",
    score: correctCount, total: session.results.length,
    wrongItems,
    wrongLabel: "틀린 문제",
    retryRoute: "quiz"
  });
}

/* ----- 결과 화면 (공용) ----- */
function renderResult({ title, score, total, wrongItems, wrongLabel, retryRoute }) {
  const pct = Math.round((score / total) * 100);
  let level = "low", msg = "조금 더 풀어보면 금방 익숙해질 거예요!";
  if (pct >= 90) { level = "good"; msg = "정말 잘했어요! 관용어 박사 같아요 🎉"; }
  else if (pct >= 70) { level = "mid"; msg = "잘하고 있어요! 한 번 더 풀어볼까요?"; }

  root().innerHTML = `
    <div class="screen result-screen fade-in">
      <div class="title">${escapeHtml(title)}</div>

      <div class="score-circle ${level} pop">
        <div class="score-text">${score} / ${total}</div>
        <div class="score-percent">정답률 ${pct}%</div>
      </div>

      <div class="result-message">${escapeHtml(msg)}</div>

      ${wrongItems.length > 0 ? `
        <div class="wrong-list-card">
          <div class="wl-title">${escapeHtml(wrongLabel)} ${wrongItems.length}개</div>
          ${wrongItems.map(it => `
            <div class="wl-item">
              <div class="wl-idiom">${escapeHtml(it.idiom)}</div>
              <div class="wl-meaning">→ ${escapeHtml(it.meaning)}</div>
            </div>
          `).join("")}
        </div>
      ` : ""}

      <div class="result-actions">
        <button class="btn btn-outline" id="retry-btn">🔄 다시 풀기</button>
        <button class="btn btn-purple" id="home-btn">🏠 홈으로</button>
      </div>
    </div>
  `;
  document.getElementById("retry-btn").onclick = () => go(retryRoute);
  document.getElementById("home-btn").onclick = () => go("home");
}

/* ----- 목록 / 오답 노트 ----- */
function renderList(initialFilter) {
  let filter = initialFilter || "all";
  function render() {
    let items = IDIOMS;
    if (filter === "master") items = items.filter(i => masteryLevel(state.idioms[i.id]) === "master");
    else if (filter === "learning") items = items.filter(i => masteryLevel(state.idioms[i.id]) === "learning");
    else if (filter === "new") items = items.filter(i => masteryLevel(state.idioms[i.id]) === "new");
    else if (filter === "wrong") {
      items = items.filter(i => {
        const r = state.idioms[i.id];
        return r && r.wrong > 0;
      }).sort((a, b) => {
        const ra = state.idioms[a.id], rb = state.idioms[b.id];
        return (rb.wrong - rb.correct) - (ra.wrong - ra.correct);
      });
    }

    root().innerHTML = `
      <div class="screen list-screen fade-in">
        <div class="top-bar">
          <button class="back-btn" id="back-btn">←</button>
          <div style="flex:1"></div>
        </div>
        <div class="title">${initialFilter === "wrong" ? "오답 노트" : "전체 목록"}</div>

        <div class="filter-tabs">
          <button class="filter-tab ${filter === "all" ? "active" : ""}" data-f="all">전체</button>
          <button class="filter-tab ${filter === "master" ? "active" : ""}" data-f="master">마스터</button>
          <button class="filter-tab ${filter === "learning" ? "active" : ""}" data-f="learning">학습 중</button>
          <button class="filter-tab ${filter === "new" ? "active" : ""}" data-f="new">미학습</button>
          <button class="filter-tab ${filter === "wrong" ? "active" : ""}" data-f="wrong">오답</button>
        </div>

        ${items.length === 0
          ? `<div class="empty-state">아직 해당하는 관용어가 없어요</div>`
          : items.map(it => {
              const rec = state.idioms[it.id];
              const lvl = masteryLevel(rec);
              const badgeText = lvl === "master" ? "마스터" : lvl === "learning" ? "학습 중" : "미학습";
              return `
                <div class="list-item">
                  <div class="idx">${it.id}</div>
                  <div class="body">
                    <div class="idiom">${escapeHtml(it.idiom)}</div>
                    <div class="meaning">${escapeHtml(it.meaning)}</div>
                  </div>
                  <span class="badge ${lvl}">${badgeText}</span>
                </div>
              `;
            }).join("")
        }
      </div>
    `;
    document.getElementById("back-btn").onclick = () => go("home");
    document.querySelectorAll(".filter-tab").forEach(t => {
      t.onclick = () => { filter = t.dataset.f; render(); };
    });
  }
  render();
}

/* ----- 모달 ----- */
function showModal({ title, body, cancelLabel, confirmLabel, confirmClass, onConfirm }) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay fade-in";
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-title">${escapeHtml(title)}</div>
      <div class="modal-body">${escapeHtml(body)}</div>
      <div class="modal-actions">
        <button class="btn btn-outline" id="m-cancel">${escapeHtml(cancelLabel)}</button>
        <button class="btn ${confirmClass || "btn-purple"}" id="m-ok">${escapeHtml(confirmLabel)}</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("#m-cancel").onclick = () => overlay.remove();
  overlay.querySelector("#m-ok").onclick = () => { overlay.remove(); onConfirm(); };
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
}

/* ----- 유틸 ----- */
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* ----- 부팅 ----- */
document.addEventListener("DOMContentLoaded", () => go("home"));
