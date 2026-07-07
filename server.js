const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');
const os = require('os');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));

// ---- Sabitler ----
const CATEGORIES = ['İsim', 'Şehir', 'Bitki', 'Hayvan', 'Eşya', 'Ünlü'];
const SINGLE_LETTERS = ['A','B','D','E','F','G','H','K','L','M','N','P','R','S','Ş','T','V','Y','Z'];
const PAIR_LETTERS = [['C','Ç'], ['I','İ'], ['O','Ö'], ['U','Ü']];
const ALL_DISPLAY_LETTERS = [...SINGLE_LETTERS, ...PAIR_LETTERS.flat()];
const COUNTDOWN_SECONDS = 10;
const DRAW_ANIMATION_MS = 5000;
const MIN_PLAYERS = 3; // test için 2. Gerçek oyunda 3 önerilir.
const DEFAULT_SCORE = 10; // jüri puanlarken varsayılan seçili değer

/**
 * Oyun için kullanılacak slotları oluşturur. Her slot bir harf veya harf çifti ile temsil edilir.
 * @returns {Array<{id: string, letters: string[]}>} Slot listesi. Örn: [{id: 'A', letters: ['A']}, {id: 'C-Ç', letters: ['C','Ç']}, ...]
 */
function buildSlots() {
  const slots = SINGLE_LETTERS.map(l => ({ id: l, letters: [l] }));
  PAIR_LETTERS.forEach(pair => slots.push({ id: pair.join('-'), letters: pair }));
  return slots; // 23 slot
}

// socket.id -> token eşleşmesi. Reset'te bile korunur, bağlantı bazlı olduğu için ayrı tutuluyor.
let socketToToken = {};

// ---- Oyun state (in-memory, tek oda) ----
let state = null;

/**
 * Fresh game state.
 * @returns {object} Yeni oyun state'i.
 */
function freshState() {
  return {
    phase: 'lobby', // lobby | letter_draw | form | countdown | scoring | gameover
    players: {},    // token -> { name, socketId, connected }
    juryId: null,   // token
    availableSlots: buildSlots(),
    currentSlot: null,
    currentAnswers: {},   // token -> { category: text }
    finishedFirstBy: null,
    countdownValue: null,
    countdownTimer: null,
    away: {},              // token -> { count, totalMs }
    scoringCategoryIndex: 0,
    categoryScores: {},    // token -> { category: points }
    totalScores: {},       // token -> number
    playerHistory: {}      // token -> [{ slot, category, answer, score }]
  };
}
state = freshState();

/**
 * clienta verilecek oyuncu bilgilerini hazırlar. Token, isim, bağlantı durumu, jüri olup olmadığı ve toplam skor içerir.
 * @returns {Array<{id: string, name: string, connected: boolean, isJury: boolean, total: number}>} Oyuncu listesi
 */
function publicPlayers() {
  return Object.entries(state.players).map(([token, p]) => ({
    id: token, name: p.name, connected: p.connected,
    isJury: token === state.juryId,
    total: state.totalScores[token] || 0
  }));
}

/**
 * Tüm oyunculara güncel oyuncu listesini yayınlar.
 * @returns {void}
 */
function broadcastPlayers() { io.emit('players_update', publicPlayers()); }

/**
 * Tüm oyunculara güncel oyun fazını yayınlar.
 * @returns {void}
 */
function broadcastPhase() {
  io.emit('phase_update', {
    phase: state.phase,
    remainingSlots: state.availableSlots.length,
    categories: CATEGORIES
  });
}


/**
 * Tüm oyunculara jüri puanlama ekranı için gerekli veriyi hazırlar.
 * @returns {object} Scoring payload
 */
function buildScoringPayload() {
  const cat = CATEGORIES[state.scoringCategoryIndex];
  const rows = Object.entries(state.players).map(([token, p]) => {
    const answer = (state.currentAnswers[token] && state.currentAnswers[token][cat]) || '';
    return {
      pid: token, name: p.name,
      answer,
      isEmpty: !answer.trim(),
      awayCount: (state.away[token] && state.away[token].count) || 0,
      awayMs: (state.away[token] && state.away[token].totalMs) || 0,
      score: state.categoryScores[token][cat] !== undefined ? state.categoryScores[token][cat] : null
    };
  });
  return {
    category: cat,
    categoryIndex: state.scoringCategoryIndex,
    totalCategories: CATEGORIES.length,
    slot: state.currentSlot,
    rows
  };
}

/**
 * Tüm oyunculara jüri puanlama ekranı için gerekli veriyi yayınlar.
 * @returns {void}
 */
function broadcastScoringCategory() { io.emit('scoring_open', buildScoringPayload()); }


/**
 * Skorlamayı başlatır ve jüri ekranını açar.
 * @returns {void}
 */
function startScoring() {
  state.phase = 'scoring';
  state.scoringCategoryIndex = 0;
  state.categoryScores = {};
  for (const token of Object.keys(state.players)) {
    state.categoryScores[token] = {};
    CATEGORIES.forEach(cat => {
      const answer = (state.currentAnswers[token] && state.currentAnswers[token][cat]) || '';
      // Boş cevap otomatik 0, doluysa varsayılan olarak DEFAULT_SCORE seçili gelir (jüri değiştirebilir)
      state.categoryScores[token][cat] = answer.trim() ? DEFAULT_SCORE : 0;
    });
  }
  broadcastScoringCategory();
}

/**
 * Socket.io bağlantısı kurulduğunda çalışır ve tüm socket olaylarını tanımlar.
 */
io.on('connection', (socket) => {

  socket.on('join', (payload, ack) => {
    const name = ((payload && payload.name) || '').trim().slice(0, 20);
    const token = payload && payload.token;

    let myToken;
    const existing = token && state.players[token];

    if (existing) {
      // ---- Yeniden bağlanma ----
      existing.socketId = socket.id;
      existing.connected = true;
      myToken = token;
    } else {
      // ---- Yeni oyuncu ----
      if (!name) { ack && ack({ error: 'İsim boş olamaz' }); return; }
      myToken = crypto.randomUUID();
      const isFirst = Object.keys(state.players).length === 0;
      state.players[myToken] = { name, socketId: socket.id, connected: true };
      if (isFirst) state.juryId = myToken;
      state.totalScores[myToken] = 0;
      state.playerHistory[myToken] = [];
    }
    socketToToken[socket.id] = myToken;

    ack && ack({
      ok: true,
      token: myToken,
      name: state.players[myToken].name,
      isJury: state.juryId === myToken,
      phase: state.phase,
      categories: CATEGORIES,
      minPlayers: MIN_PLAYERS
    });

    broadcastPlayers();
    broadcastPhase();

    // Round ortasında katılan/yeniden bağlanan birini senkron et
    if (state.phase === 'form' || state.phase === 'countdown') {
      socket.emit('form_open', {
        slot: state.currentSlot,
        categories: CATEGORIES,
        savedAnswers: state.currentAnswers[myToken] || {}
      });
      if (state.phase === 'countdown') {
        socket.emit('countdown_start', {
          by: (state.players[state.finishedFirstBy] && state.players[state.finishedFirstBy].name) || '',
          seconds: state.countdownValue
        });
      }
    } else if (state.phase === 'scoring') {
      socket.emit('scoring_open', buildScoringPayload());
    } else if (state.phase === 'gameover') {
      socket.emit('game_over', publicPlayers());
    }
  });

  /**
   * Jürinin görevini başka bir oyuncuya devretmesini sağlar.
   * @param {string} newJuryToken - Yeni jüri oyuncusunun tokeni.
   * @returns {void}
   */
  socket.on('transfer_jury', (newJuryToken) => {
    const myToken = socketToToken[socket.id];
    if (!myToken || myToken !== state.juryId) return;
    if (!state.players[newJuryToken]) return;
    state.juryId = newJuryToken;
    broadcastPlayers();
    const targetSocketId = state.players[newJuryToken].socketId;
    if (targetSocketId) io.to(targetSocketId).emit('you_are_jury');
  });

  
  /**
   * Jürinin oyunu başlatmasını sağlar. Minimum oyuncu sayısı sağlanmış olmalıdır.
   * @returns {void}
   */
  socket.on('start_game', () => {
    const myToken = socketToToken[socket.id];
    if (!myToken || myToken !== state.juryId) return;
    const connectedCount = Object.values(state.players).filter(p => p.connected).length;
    if (connectedCount < MIN_PLAYERS) return;
    state.phase = 'letter_draw';
    broadcastPhase();
  });


  /**
   * Jürinin harf çekmesini sağlar. Rastgele bir slot seçilir ve form ekranı açılır.
   * @returns {void}
   */
  socket.on('draw_letter', () => {
    const myToken = socketToToken[socket.id];
    if (!myToken || myToken !== state.juryId) return;
    if (state.phase !== 'letter_draw') return;
    if (state.availableSlots.length === 0) return;

    const idx = Math.floor(Math.random() * state.availableSlots.length);
    const slot = state.availableSlots.splice(idx, 1)[0];
    state.currentSlot = slot;
    state.currentAnswers = {};
    state.finishedFirstBy = null;
    state.away = {};
    for (const t of Object.keys(state.players)) state.away[t] = { count: 0, totalMs: 0 };

    io.emit('letter_draw_start', {
      allLetters: ALL_DISPLAY_LETTERS,
      durationMs: DRAW_ANIMATION_MS,
      finalSlot: slot
    });

    setTimeout(() => {
      state.phase = 'form';
      broadcastPhase();
      io.emit('form_open', { slot, categories: CATEGORIES, savedAnswers: {} });
    }, DRAW_ANIMATION_MS);
  });

  /**
   * Oyuncuların cevaplarını günceller. Sadece form veya countdown fazında geçerlidir.
   * @param {object} answers - Oyuncunun cevapları. Örn: { İsim: 'Ali', Şehir: 'Ankara', ... }
   * @returns {void}
   */
  socket.on('answer_update', (answers) => {
    const myToken = socketToToken[socket.id];
    if (!myToken) return;
    if (state.phase !== 'form' && state.phase !== 'countdown') return;
    state.currentAnswers[myToken] = answers;
  });

  /**
   * Oyuncuların sekme değişikliklerini raporlamasını sağlar. Çok kısa sekme geçişleri sayılmaz.
   * @param {number} ms - Sekme değişikliğinin süresi (ms).
   * @returns {void}
   */
  socket.on('away_report', (ms) => {
    const myToken = socketToToken[socket.id];
    if (!myToken) return;
    if (!state.away[myToken]) state.away[myToken] = { count: 0, totalMs: 0 };
    if (ms > 300) { // çok kısa sekme geçişlerini (yanlışlıkla) saymayalım
      state.away[myToken].count += 1;
      state.away[myToken].totalMs += ms;
    }
  });

  /**
   * Oyuncuların formu bitirdiğini bildirir. İlk bitiren oyuncu countdown başlatır.
   * @returns {void}
   */
  socket.on('finished', () => {
    const myToken = socketToToken[socket.id];
    if (!myToken) return;
    if (state.phase !== 'form') return;
    if (state.finishedFirstBy) return;

    state.finishedFirstBy = myToken;
    state.phase = 'countdown';
    state.countdownValue = COUNTDOWN_SECONDS;

    io.emit('countdown_start', { by: state.players[myToken].name, seconds: COUNTDOWN_SECONDS });

    state.countdownTimer = setInterval(() => {
      state.countdownValue -= 1;
      io.emit('countdown_tick', state.countdownValue);
      if (state.countdownValue <= 0) {
        clearInterval(state.countdownTimer);
        startScoring();
      }
    }, 1000);
  });

  /**
   * Jürinin bir oyuncuya puan vermesini sağlar. Sadece scoring fazında geçerlidir.
   * @param {object} payload - Puanlama bilgisi. Örn: { pid: 'token', category: 'İsim', points: 8 }
   * @returns {void}
   */
  socket.on('jury_score', ({ pid, category, points }) => {
    const myToken = socketToToken[socket.id];
    if (!myToken || myToken !== state.juryId) return;
    if (state.phase !== 'scoring') return;
    if (!state.categoryScores[pid]) return;
    state.categoryScores[pid][category] = points;
    io.emit('score_set', { pid, category, points });
  });


  /**
   * Jürinin bir sonraki kategoriye geçmesini sağlar. Skorlar hesaplanır ve toplam skor güncellenir.
   * @returns {void}
   */
  socket.on('next_category', () => {
    const myToken = socketToToken[socket.id];
    if (!myToken || myToken !== state.juryId) return;
    if (state.phase !== 'scoring') return;

    const cat = CATEGORIES[state.scoringCategoryIndex];
    for (const t of Object.keys(state.players)) {
      const pts = state.categoryScores[t][cat] !== undefined ? state.categoryScores[t][cat] : 0;
      state.totalScores[t] = (state.totalScores[t] || 0) + pts;
      state.playerHistory[t].push({
        slot: state.currentSlot.id,
        category: cat,
        answer: (state.currentAnswers[t] && state.currentAnswers[t][cat]) || '',
        score: pts
      });
    }
    broadcastPlayers(); // skor tablosu canlı güncellenir

    state.scoringCategoryIndex += 1;
    if (state.scoringCategoryIndex >= CATEGORIES.length) {
      if (state.availableSlots.length === 0) {
        state.phase = 'gameover';
        io.emit('game_over', publicPlayers());
      } else {
        state.phase = 'letter_draw';
        broadcastPhase();
      }
    } else {
      broadcastScoringCategory();
    }
  });

  /**
   * Jürinin oyunu bitirmesini sağlar. Tüm oyunculara gameover ekranı açılır.
   * @returns {void}
   */
  socket.on('end_game', () => {
    const myToken = socketToToken[socket.id];
    if (!myToken || myToken !== state.juryId) return;
    state.phase = 'gameover';
    io.emit('game_over', publicPlayers());
  });

  /**
   * Jürinin oyunu resetlemesini sağlar. Tüm oyunculara game reset ekranı açılır.
   * @returns {void}
   */
  socket.on('reset_game', () => {
    const myToken = socketToToken[socket.id];
    if (!myToken || myToken !== state.juryId) return;
    const keepPlayers = state.players;
    const keepJury = state.juryId;
    state = freshState();
    state.players = keepPlayers;
    state.juryId = keepJury;
    for (const t of Object.keys(state.players)) {
      state.totalScores[t] = 0;
      state.playerHistory[t] = [];
    }
    broadcastPlayers();
    broadcastPhase();
    io.emit('game_reset');
  });

  /**
   * Oyuncunun geçmiş skorlarını almasını sağlar.
   * @param {function} ack - Geri çağırma fonksiyonu. Örn: (history) => {}
   * @returns {void}
   */
  socket.on('get_history', (ack) => {
    const myToken = socketToToken[socket.id];
    ack && ack((myToken && state.playerHistory[myToken]) || []);
  });

  socket.on('disconnect', () => {
    const token = socketToToken[socket.id];
    delete socketToToken[socket.id];
    if (!token || !state.players[token]) return;
    // Eğer bu bağlantı zaten yeni bir bağlantı ile değiştirildiyse (hızlı reconnect), eskisini yok say
    if (state.players[token].socketId !== socket.id) return;

    state.players[token].connected = false;

    if (token === state.juryId) {
      const next = Object.entries(state.players).find(([t, p]) => t !== token && p.connected);
      if (next) {
        state.juryId = next[0];
        io.to(next[1].socketId).emit('you_are_jury');
      }
    }
    broadcastPlayers();
  });
});

/**
 * Local IP adresini alır. Eğer bulunamazsa 'localhost' döner.
 * @returns {string} Local IP adresi veya 'localhost'.
 */
function getLocalIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

const PORT = 3000;

/*
server.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIp();
  console.log('====================================');
  console.log('  İsim Şehir Oyunu server ayakta!');
  console.log('  Kendi bilgisayarından:  http://localhost:' + PORT);
  console.log('  Aynı ağdaki diğerleri:  http://' + ip + ':' + PORT);
  console.log('====================================');
});
*/
server.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIp();
  console.log('====================================');
  console.log('  İsim Şehir Oyunu server ayakta!');
  console.log('  Kendi bilgisayarından:  http://localhost:' + PORT);
  console.log('  Aynı ağdaki diğerleri:  http://' + ip + ':' + PORT);
  console.log('====================================');
});
