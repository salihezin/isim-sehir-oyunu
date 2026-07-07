const socket = io();

let myId = null;
let iAmJury = false;
let categories = [];
let currentSlot = null;
let hasFinished = false;
let lastPlayers = [];
let minPlayers = 2;

const STORAGE_TOKEN_KEY = 'isimsehir_token';
const STORAGE_NAME_KEY = 'isimsehir_name';

// ---- Hile tespiti: sekme/uygulama arkaya alma süresi ----
let awayStartTs = null;
let trackingAway = false;

function startAwayTracking() { trackingAway = true; }
function stopAwayTracking() { trackingAway = false; awayStartTs = null; }

document.addEventListener('visibilitychange', () => {
  if (!trackingAway) return;
  if (document.hidden) {
    awayStartTs = Date.now();
  } else if (awayStartTs) {
    const ms = Date.now() - awayStartTs;
    socket.emit('away_report', ms);
    awayStartTs = null;
  }
});
window.addEventListener('blur', () => {
  if (!trackingAway || awayStartTs) return;
  awayStartTs = Date.now();
});
window.addEventListener('focus', () => {
  if (!trackingAway || !awayStartTs) return;
  const ms = Date.now() - awayStartTs;
  socket.emit('away_report', ms);
  awayStartTs = null;
});

// ---- Ekran yönetimi ----
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ---- İsim girişi ----
const nameInput = document.getElementById('nameInput');
const joinBtn = document.getElementById('joinBtn');
const joinError = document.getElementById('joinError');

function handleJoinResult(res) {
  if (res.error) { joinError.textContent = res.error; joinBtn.disabled = false; return; }
  myId = res.token;
  iAmJury = res.isJury;
  categories = res.categories;
  minPlayers = res.minPlayers || 3;
  joinError.textContent = '';
  localStorage.setItem(STORAGE_TOKEN_KEY, res.token);
  localStorage.setItem(STORAGE_NAME_KEY, res.name);
  document.getElementById('screen-join').classList.remove('active');
  document.getElementById('layout').classList.remove('hidden');
  if (res.phase === 'lobby') showScreen('screen-lobby');
}

function doJoin() {
  const name = nameInput.value.trim();
  if (!name) { joinError.textContent = 'Lütfen bir isim gir'; return; }
  joinBtn.disabled = true;
  socket.emit('join', { name, token: null }, (res) => {
    joinBtn.disabled = false;
    handleJoinResult(res);
  });
}
joinBtn.addEventListener('click', doJoin);
nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });

// Sayfa yüklendiğinde daha önce katılmışsak otomatik yeniden bağlan
window.addEventListener('load', () => {
  const savedToken = localStorage.getItem(STORAGE_TOKEN_KEY);
  const savedName = localStorage.getItem(STORAGE_NAME_KEY);
  if (savedToken) {
    socket.emit('join', { name: savedName, token: savedToken }, (res) => {
      if (res.error) {
        // token artık geçersiz (server yeniden başlamış olabilir) -> normal girişe düş
        localStorage.removeItem(STORAGE_TOKEN_KEY);
        if (savedName) nameInput.value = savedName;
        return;
      }
      handleJoinResult(res);
    });
  } else if (savedName) {
    nameInput.value = savedName;
  }
});

// ---- Oyuncu listesi + sidebar (her zaman güncel) ----
socket.on('players_update', (players) => {
  lastPlayers = players;
  const me = players.find(p => p.id === myId);
  if (me) iAmJury = me.isJury;

  // Lobi listesi
  const lobbyList = document.getElementById('playerListLobby');
  lobbyList.innerHTML = '';
  players.forEach(p => {
    const li = document.createElement('li');
    li.innerHTML = `
      <span class="name-wrap">
        <span class="dot ${p.connected ? '' : 'offline'}"></span>
        <span class="pname">${escapeHtml(p.name)}</span>
        ${p.isJury ? '<span class="badge-jury">C</span>' : ''}
      </span>`;
    lobbyList.appendChild(li);
  });

  const connectedCount = players.filter(p => p.connected).length;
  document.getElementById('minPlayersMsg').textContent =
    connectedCount < minPlayers ? `En az ${minPlayers} oyuncu gerekli (şu an ${connectedCount})` : '';
  document.getElementById('hostControls').classList.toggle('hidden', !iAmJury);
  document.getElementById('startGameBtn').disabled = connectedCount < minPlayers;
  document.getElementById('waitingMsg').classList.toggle('hidden', iAmJury);

  // Sidebar skor tablosu
  const sorted = [...players].sort((a, b) => b.total - a.total);
  const sideList = document.getElementById('scoreSidebarList');
  sideList.innerHTML = '';
  sorted.forEach((p, i) => {
    const li = document.createElement('li');
    if (p.id === myId) li.classList.add('me');
    li.innerHTML = `
      <span class="name-wrap">
        <span class="rank">${i + 1}.</span>
        <span class="pname">${escapeHtml(p.name)}</span>
        ${p.isJury ? '<span class="badge-jury">C</span>' : ''}
      </span>
      <span class="total">${p.total}</span>`;
    sideList.appendChild(li);
  });

  // Jüri devretme kutusu
  const transferBox = document.getElementById('juryTransferBox');
  transferBox.classList.toggle('hidden', !iAmJury);
  if (iAmJury) {
    const select = document.getElementById('juryTransferSelect');
    select.innerHTML = '';
    players.filter(p => p.id !== myId && p.connected).forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      select.appendChild(opt);
    });
  }

  const juryScoringControls = document.getElementById('juryScoringControls');
  if (juryScoringControls) juryScoringControls.classList.toggle('hidden', !iAmJury);
});

document.getElementById('startGameBtn').addEventListener('click', () => socket.emit('start_game'));

document.getElementById('juryTransferBtn').addEventListener('click', () => {
  const select = document.getElementById('juryTransferSelect');
  if (select.value) socket.emit('transfer_jury', select.value);
});

socket.on('you_are_jury', () => { iAmJury = true; });

// ---- Faz güncellemesi ----
socket.on('phase_update', ({ phase, remainingSlots, categories: cats }) => {
  categories = cats || categories;

  if (phase === 'letter_draw') {
    showScreen('screen-draw');
    document.getElementById('drawLetterBox').textContent = '?';
    document.getElementById('drawLetterBox').classList.remove('spinning');
    document.getElementById('drawBtn').classList.toggle('hidden', !iAmJury);
    document.getElementById('drawWaitMsg').classList.toggle('hidden', iAmJury);
    document.getElementById('drawDoneMsg').classList.toggle('hidden', remainingSlots > 0);
    if (remainingSlots === 0) document.getElementById('drawBtn').classList.add('hidden');
  }
});

document.getElementById('drawBtn').addEventListener('click', () => {
  socket.emit('draw_letter');
  document.getElementById('drawBtn').disabled = true;
});

// ---- Harf çekme animasyonu ----
socket.on('letter_draw_start', ({ allLetters, durationMs, finalSlot }) => {
  const box = document.getElementById('drawLetterBox');
  box.classList.add('spinning');
  document.getElementById('drawBtn').disabled = false;

  const interval = setInterval(() => {
    box.textContent = allLetters[Math.floor(Math.random() * allLetters.length)];
  }, 80);

  setTimeout(() => {
    clearInterval(interval);
    box.classList.remove('spinning');
    box.textContent = finalSlot.id;
    currentSlot = finalSlot;
  }, durationMs - 50);
});

// ---- Form ekranı ----
socket.on('form_open', ({ slot, categories: cats, savedAnswers }) => {
  currentSlot = slot;
  categories = cats;
  hasFinished = false;
  showScreen('screen-form');
  document.getElementById('formLetter').textContent = slot.id;
  document.getElementById('countdownBadge').classList.add('hidden');
  document.getElementById('finishedByMsg').textContent = '';
  startAwayTracking();

  const fieldsWrap = document.getElementById('formFields');
  fieldsWrap.innerHTML = '';
  categories.forEach(cat => {
    const div = document.createElement('div');
    div.className = 'form-field';
    const savedVal = (savedAnswers && savedAnswers[cat]) || '';
    div.innerHTML = `
      <label for="field-${cat}">${escapeHtml(cat)}</label>
      <input type="text" id="field-${cat}" data-cat="${escapeHtml(cat)}" autocomplete="off" value="${escapeHtml(savedVal)}">`;
    fieldsWrap.appendChild(div);
  });

  const finishBtn = document.getElementById('finishBtn');
  finishBtn.disabled = false;
  finishBtn.textContent = 'Bitirdim';

  fieldsWrap.querySelectorAll('input').forEach(inp => {
    inp.addEventListener('input', sendCurrentAnswers);
    inp.addEventListener('paste', (e) => e.preventDefault()); // yapıştırmayı engelle
  });
});

function sendCurrentAnswers() {
  const answers = {};
  document.querySelectorAll('#formFields input').forEach(inp => { answers[inp.dataset.cat] = inp.value; });
  socket.emit('answer_update', answers);
}

document.getElementById('finishBtn').addEventListener('click', () => {
  if (hasFinished) return;
  hasFinished = true;
  sendCurrentAnswers();
  socket.emit('finished');
});

socket.on('countdown_start', ({ by, seconds }) => {
  document.getElementById('finishBtn').disabled = true;
  document.getElementById('finishedByMsg').textContent = `${by} bitirdi! Süre doluyor...`;
  const badge = document.getElementById('countdownBadge');
  badge.classList.remove('hidden');
  badge.textContent = seconds;
});

socket.on('countdown_tick', (val) => {
  document.getElementById('countdownBadge').classList.remove('hidden');
  document.getElementById('countdownBadge').textContent = val > 0 ? val : '0';
  if (val <= 0) {
    document.querySelectorAll('#formFields input').forEach(inp => inp.disabled = true);
    stopAwayTracking();
  }
});

// ---- Puanlama (kategori kategori) ----
let currentScoringRows = [];

socket.on('scoring_open', ({ category, categoryIndex, totalCategories, rows }) => {
  showScreen('screen-scoring');
  currentScoringRows = rows;
  document.getElementById('scoringCategoryTitle').textContent = category;
  document.getElementById('scoringProgress').textContent = `${categoryIndex + 1} / ${totalCategories}`;

  const wrap = document.getElementById('scoringRows');
  wrap.innerHTML = '';
  rows.forEach(row => {
    const div = document.createElement('div');
    div.className = 'scoring-row';
    div.dataset.pid = row.pid;

    const awayBadge = row.awayCount > 0
      ? `<span class="away-badge">⚠️ ${row.awayCount} kez ayrıldı (${Math.round(row.awayMs / 1000)} sn)</span>`
      : '';

    let scoreControlsHtml;
    if (row.isEmpty) {
      scoreControlsHtml = `<span class="score-locked-badge">Boş cevap — 0 puan</span>`;
    } else if (iAmJury) {
      scoreControlsHtml = `
        <div class="score-buttons">
          <button class="score-btn ${row.score === 0 ? 'active' : ''}" data-points="0">0</button>
          <button class="score-btn ${row.score === 5 ? 'active' : ''}" data-points="5">5</button>
          <button class="score-btn ${row.score === 10 ? 'active' : ''}" data-points="10">10</button>
        </div>`;
    } else {
      scoreControlsHtml = row.score !== null
        ? `<span class="score-locked-badge">${row.score} puan</span>`
        : `<span class="hint" style="margin:0;">Puanlanıyor...</span>`;
    }

    div.innerHTML = `
      <div class="scoring-row-top">
        <span class="scoring-row-name">${escapeHtml(row.name)} ${awayBadge}</span>
      </div>
      <div class="scoring-row-answer ${row.isEmpty ? 'empty' : ''}">${row.isEmpty ? '(yazmadı)' : escapeHtml(row.answer)}</div>
      ${scoreControlsHtml}
    `;
    wrap.appendChild(div);

    if (iAmJury && !row.isEmpty) {
      div.querySelectorAll('.score-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const points = Number(btn.dataset.points);
          socket.emit('jury_score', { pid: row.pid, category, points });
          div.querySelectorAll('.score-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });
    }
  });

  document.getElementById('juryScoringControls').classList.toggle('hidden', !iAmJury);
  document.getElementById('scoringWaitMsg').classList.toggle('hidden', iAmJury);
});

socket.on('score_set', ({ pid, category, points }) => {
  // Başka istemcilerde (jüri olmayanlarda) anlık güncelleme göster
  const row = document.querySelector(`.scoring-row[data-pid="${pid}"]`);
  if (!row || iAmJury) return;
  const target = row.querySelector('.hint, .score-locked-badge');
  if (target) {
    target.outerHTML = `<span class="score-locked-badge">${points} puan</span>`;
  }
});

document.getElementById('nextCategoryBtn').addEventListener('click', () => {
  socket.emit('next_category');
});

// ---- Oyun sonu ----
socket.on('game_over', (players) => {
  showScreen('screen-gameover');
  renderScoreTable('finalScoreboard', players);
  document.getElementById('resetBtn').classList.toggle('hidden', !iAmJury);
});

document.getElementById('resetBtn').addEventListener('click', () => socket.emit('reset_game'));

socket.on('game_reset', () => { showScreen('screen-lobby'); });

function renderScoreTable(containerId, players) {
  const sorted = [...players].sort((a, b) => b.total - a.total);
  const container = document.getElementById(containerId);
  let html = '<table class="score-table"><thead><tr><th>#</th><th>Oyuncu</th><th>Puan</th></tr></thead><tbody>';
  sorted.forEach((p, i) => {
    html += `<tr><td class="rank">${i + 1}</td><td>${escapeHtml(p.name)}${p.isJury ? ' <span class="badge-jury" style="width:16px;height:16px;font-size:0.6rem;">C</span>' : ''}</td><td class="total">${p.total}</td></tr>`;
  });
  html += '</tbody></table>';
  container.innerHTML = html;
}

// ---- Geçmişim modalı ----
document.getElementById('historyBtn').addEventListener('click', () => {
  socket.emit('get_history', (history) => {
    const content = document.getElementById('historyContent');
    if (!history.length) {
      content.innerHTML = '<p class="hint">Henüz puanlanmış bir cevabın yok.</p>';
    } else {
      const bySlot = {};
      history.forEach(h => {
        bySlot[h.slot] = bySlot[h.slot] || [];
        bySlot[h.slot].push(h);
      });
      let html = '';
      Object.entries(bySlot).forEach(([slot, items]) => {
        const slotTotal = items.reduce((a, b) => a + b.score, 0);
        html += `<div class="history-slot-group"><h4>${escapeHtml(slot)} — ${slotTotal} puan</h4>`;
        items.forEach(it => {
          html += `<div class="history-item"><span>${escapeHtml(it.category)}: ${escapeHtml(it.answer) || '(boş)'}</span><span class="pts">${it.score}</span></div>`;
        });
        html += '</div>';
      });
      content.innerHTML = html;
    }
    document.getElementById('historyModal').classList.remove('hidden');
  });
});
document.getElementById('closeHistoryBtn').addEventListener('click', () => {
  document.getElementById('historyModal').classList.add('hidden');
});

// ---- yardımcı ----
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : String(str);
  return div.innerHTML;
}
