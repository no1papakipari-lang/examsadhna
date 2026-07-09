/* ============================================================
   EXAMSADHNA — APP LOGIC
   Plain JS (no framework) talking to Supabase.
   ============================================================ */

// ---------- Global state ----------
window.currentUser = null;
let EXAM_CATEGORIES = [];
let SUBJECTS = [];
let activeQuizAttempt = null; // { id, questions[], answers{}, ... }
let quizTimerInterval = null;
let quizTimeRemaining = 0;
let chatPartner = null;
let chatPollInterval = null;

// ---------- Tiny helpers ----------
function $(id) { return document.getElementById(id); }
function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

// Simple password hashing (client-side, sha-256). This is NOT
// bank-grade security, but it means raw passwords are never
// stored or sent in plain text to the database.
async function hashPassword(password) {
  const enc = new TextEncoder().encode(password);
  const buf = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => hide(s));
  show($(screenId));
  window.scrollTo(0, 0);
}

function setLoggedInChrome(visible) {
  const topnav = $('topnav');
  const bottomTabs = $('bottomTabs');
  if (visible) { show(topnav); show(bottomTabs); } else { hide(topnav); hide(bottomTabs); }
}

function applyTheme(dark) {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const toggle = $('darkModeToggle');
  if (toggle) toggle.setAttribute('aria-checked', dark ? 'true' : 'false');
}

function initials(name) {
  if (!name) return 'U';
  return name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
}

function updateNavAvatar() {
  const img = $('navAvatarImg');
  const initialEl = $('navAvatarInitial');
  if (currentUser?.photo_url) {
    img.src = currentUser.photo_url; show(img); hide(initialEl);
  } else {
    hide(img); show(initialEl); initialEl.textContent = initials(currentUser?.name);
  }
}

// ---------- Session persistence (localStorage just stores the user id, not the password) ----------
function saveSession(userId) { localStorage.setItem('examsadhna_uid', userId); }
function clearSession() { localStorage.removeItem('examsadhna_uid'); }
function getSavedSession() { return localStorage.getItem('examsadhna_uid'); }

// ============================================================
// AUTH
// ============================================================

async function registerUser(name, phone, password, email) {
  const { data: existing } = await supabaseClient.from('profiles').select('id').eq('phone', phone).maybeSingle();
  if (existing) throw new Error('This phone number is already registered. Try logging in instead.');

  const hashed = await hashPassword(password);
  const { data, error } = await supabaseClient.from('profiles').insert({
    name, phone, password: hashed, email: email || null
  }).select().single();
  if (error) throw error;
  return data;
}

async function loginUser(phone, password) {
  const hashed = await hashPassword(password);
  const { data, error } = await supabaseClient.from('profiles')
    .select('*').eq('phone', phone).eq('password', hashed).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Phone number or password is incorrect.');
  return data;
}

async function bootstrapAfterLogin(user) {
  currentUser = user;
  saveSession(user.id);
  applyTheme(user.dark_mode);
  setLoggedInChrome(true);
  updateNavAvatar();
  await loadStaticData();
  await renderHome();
  showScreen('screen-home');
  setActiveBottomTab('home');
  startMessagePolling();
}

async function tryRestoreSession() {
  const uid = getSavedSession();
  if (!uid) return false;
  const { data, error } = await supabaseClient.from('profiles').select('*').eq('id', uid).maybeSingle();
  if (error || !data) { clearSession(); return false; }
  await bootstrapAfterLogin(data);
  return true;
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = $('loginError');
  hide(errorEl);
  try {
    const phone = $('loginPhone').value.trim();
    const password = $('loginPassword').value;
    const user = await loginUser(phone, password);
    await bootstrapAfterLogin(user);
  } catch (err) {
    errorEl.textContent = err.message || 'Could not log in. Please try again.';
    show(errorEl);
  }
});

$('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = $('registerError');
  hide(errorEl);
  try {
    const name = $('regName').value.trim();
    const phone = $('regPhone').value.trim();
    const password = $('regPassword').value;
    const email = $('regEmail').value.trim();
    if (!/^\d{6,15}$/.test(phone)) throw new Error('Please enter a valid phone number (digits only).');
    const user = await registerUser(name, phone, password, email);
    await bootstrapAfterLogin(user);
  } catch (err) {
    errorEl.textContent = err.message || 'Could not create account. Please try again.';
    show(errorEl);
  }
});

document.querySelectorAll('.auth-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    if (tab.dataset.tab === 'login') { show($('loginForm')); hide($('registerForm')); }
    else { hide($('loginForm')); show($('registerForm')); }
  });
});

$('showAdminLogin').addEventListener('click', () => showScreen('screen-admin-login'));
$('backToUserLogin').addEventListener('click', () => showScreen('screen-auth'));

$('adminLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = $('adminLoginError');
  hide(errorEl);
  try {
    const phone = $('adminPhone').value.trim();
    const password = $('adminPassword').value;
    const user = await loginUser(phone, password);
    if (!user.is_admin) throw new Error('This account does not have admin access.');
    await bootstrapAfterLogin(user);
    showScreen('screen-admin');
    await loadAdminFormOptions();
  } catch (err) {
    errorEl.textContent = err.message || 'Could not log in.';
    show(errorEl);
  }
});

$('logoutBtn').addEventListener('click', () => {
  clearSession();
  currentUser = null;
  stopMessagePolling();
  setLoggedInChrome(false);
  showScreen('screen-auth');
});

$('brandHome').addEventListener('click', () => {
  if (currentUser?.is_admin) { showScreen('screen-admin'); }
  else { showScreen('screen-home'); setActiveBottomTab('home'); }
});

// ============================================================
// STATIC DATA (exam categories, subjects, announcement)
// ============================================================

async function loadStaticData() {
  const [{ data: exams }, { data: subjects }] = await Promise.all([
    supabaseClient.from('exam_categories').select('*').order('sort_order'),
    supabaseClient.from('subjects').select('*').order('sort_order')
  ]);
  EXAM_CATEGORIES = exams || [];
  SUBJECTS = subjects || [];
}

async function loadAnnouncement() {
  // First check for a note targeted specifically to this user
  let data = null;
  if (currentUser) {
    const { data: personal } = await supabaseClient.from('announcements')
      .select('*').eq('active', true).eq('target_user_id', currentUser.id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    data = personal;
  }
  // Fall back to the latest global note (target_user_id is null)
  if (!data) {
    const { data: global } = await supabaseClient.from('announcements')
      .select('*').eq('active', true).is('target_user_id', null)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    data = global;
  }
  $('welcomeText').textContent = data?.message || t('welcome_default');
}

// ============================================================
// HOME SCREEN
// ============================================================

async function renderHome() {
  await loadAnnouncement();
  await checkResumableQuiz();

  const examGrid = $('examGrid');
  examGrid.innerHTML = '';
  for (const exam of EXAM_CATEGORIES) {
    const { count } = await supabaseClient.from('questions')
      .select('id', { count: 'exact', head: true }).eq('exam_category_id', exam.id);
    const card = document.createElement('button');
    card.className = 'exam-card';
    card.innerHTML = `
      <span class="exam-card-name">${escapeHtml(exam.name)}</span>
      <span class="exam-card-desc">${escapeHtml(exam.description || '')}</span>
      <span class="exam-card-count">${count || 0} questions available</span>
    `;
    card.addEventListener('click', () => openQuizSetup({ examCategory: exam, subject: null }));
    examGrid.appendChild(card);
  }

  const subjectRow = $('subjectRow');
  subjectRow.innerHTML = '';
  for (const subject of SUBJECTS) {
    const pill = document.createElement('button');
    pill.className = 'subject-pill';
    pill.textContent = subject.name;
    pill.addEventListener('click', () => openQuizSetup({ examCategory: null, subject }));
    subjectRow.appendChild(pill);
  }

  $('allSubjectsCard').querySelector('button').onclick = () => openQuizSetup({ examCategory: null, subject: null });
}

async function checkResumableQuiz() {
  if (!currentUser) return;
  const { data } = await supabaseClient.from('quiz_attempts')
    .select('*').eq('user_id', currentUser.id).eq('status', 'in_progress')
    .order('started_at', { ascending: false }).limit(1).maybeSingle();
  const banner = $('resumeBanner');
  if (data) {
    $('resumeSub').textContent = `${Object.keys(data.answers || {}).length} of ${data.question_ids.length} questions answered`;
    show(banner);
    $('resumeBtn').onclick = () => resumeQuiz(data);
  } else {
    hide(banner);
  }
}

// ============================================================
// QUIZ SETUP
// ============================================================

let pendingSetup = { examCategory: null, subject: null, difficulties: ['easy', 'medium', 'hard'], count: 20, timerMin: 0 };

function openQuizSetup({ examCategory, subject }) {
  pendingSetup = { examCategory, subject, difficulties: ['easy', 'medium', 'hard'], count: 20, timerMin: 0 };
  const title = examCategory ? examCategory.name : (subject ? subject.name : 'Mixed test — all subjects');
  $('setupTitle').textContent = title;
  document.querySelectorAll('#difficultyChips .chip').forEach(c => c.classList.add('active'));
  document.querySelectorAll('#countChips .chip').forEach(c => c.classList.toggle('active', c.dataset.count === '20'));
  document.querySelectorAll('#timerChips .chip').forEach(c => c.classList.toggle('active', c.dataset.timer === '0'));
  $('setupNote').textContent = '';
  showScreen('screen-setup');
}

$('setupBack').addEventListener('click', () => { showScreen('screen-home'); renderHome(); });

document.querySelectorAll('#difficultyChips .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    chip.classList.toggle('active');
    pendingSetup.difficulties = Array.from(document.querySelectorAll('#difficultyChips .chip.active')).map(c => c.dataset.diff);
  });
});
document.querySelectorAll('#countChips .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#countChips .chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    pendingSetup.count = parseInt(chip.dataset.count, 10);
  });
});
document.querySelectorAll('#timerChips .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#timerChips .chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    pendingSetup.timerMin = parseInt(chip.dataset.timer, 10);
  });
});

$('startQuizBtn').addEventListener('click', async () => {
  if (pendingSetup.difficulties.length === 0) {
    $('setupNote').textContent = 'Please select at least one difficulty level.';
    return;
  }
  await startNewQuiz();
});

async function startNewQuiz() {
  let query = supabaseClient.from('questions').select('id').in('difficulty', pendingSetup.difficulties);
  if (pendingSetup.examCategory) query = query.eq('exam_category_id', pendingSetup.examCategory.id);
  if (pendingSetup.subject) query = query.eq('subject_id', pendingSetup.subject.id);

  const { data: candidates, error } = await query;
  if (error || !candidates || candidates.length === 0) {
    $('setupNote').textContent = 'No questions are available for this selection yet. Try a different difficulty or subject.';
    return;
  }

  const shuffled = candidates.map(q => q.id).sort(() => Math.random() - 0.5);
  const selected = shuffled.slice(0, Math.min(pendingSetup.count, shuffled.length));

  const { data: attempt, error: insertError } = await supabaseClient.from('quiz_attempts').insert({
    user_id: currentUser.id,
    exam_category_id: pendingSetup.examCategory?.id || null,
    subject_id: pendingSetup.subject?.id || null,
    difficulty: pendingSetup.difficulties.join(','),
    question_ids: selected,
    answers: {},
    timer_seconds: pendingSetup.timerMin > 0 ? pendingSetup.timerMin * 60 : null,
    status: 'in_progress'
  }).select().single();

  if (insertError) { $('setupNote').textContent = 'Something went wrong starting the quiz. Please try again.'; return; }
  await loadQuizAttempt(attempt);
}

async function resumeQuiz(attemptRow) {
  await loadQuizAttempt(attemptRow);
}

// ============================================================
// QUIZ — TAKING
// ============================================================

let quizQuestions = []; // full question rows, in order matching question_ids
let currentQuestionIndex = 0;

async function loadQuizAttempt(attemptRow) {
  activeQuizAttempt = attemptRow;
  const { data: questions } = await supabaseClient.from('questions')
    .select('*, subjects(name), exam_categories(name)').in('id', attemptRow.question_ids);

  const byId = {}; (questions || []).forEach(q => byId[q.id] = q);
  quizQuestions = attemptRow.question_ids.map(id => byId[id]).filter(Boolean);

  currentQuestionIndex = Object.keys(attemptRow.answers || {}).length;
  if (currentQuestionIndex >= quizQuestions.length) currentQuestionIndex = quizQuestions.length - 1;

  if (attemptRow.timer_seconds) {
    const elapsedGuess = Object.keys(attemptRow.answers || {}).length * 20;
    quizTimeRemaining = Math.max(attemptRow.timer_seconds - elapsedGuess, 30);
    show($('quizTimer'));
    startQuizTimer();
  } else {
    hide($('quizTimer'));
    clearInterval(quizTimerInterval);
  }

  showScreen('screen-quiz');
  renderQuizQuestion();
}

function startQuizTimer() {
  clearInterval(quizTimerInterval);
  updateTimerDisplay();
  quizTimerInterval = setInterval(() => {
    quizTimeRemaining--;
    updateTimerDisplay();
    if (quizTimeRemaining <= 0) {
      clearInterval(quizTimerInterval);
      finishQuiz();
    }
  }, 1000);
}

function updateTimerDisplay() {
  const m = Math.floor(quizTimeRemaining / 60);
  const s = quizTimeRemaining % 60;
  const el = $('quizTimer');
  el.textContent = `${m}:${s.toString().padStart(2, '0')}`;
  el.classList.toggle('urgent', quizTimeRemaining <= 60);
}

function renderQuizQuestion() {
  const q = quizQuestions[currentQuestionIndex];
  if (!q) return;
  $('quizTag').textContent = q.subjects?.name || q.exam_categories?.name || 'General';
  $('quizQuestionText').textContent = q.question_text;
  $('quizProgressText').textContent = `Question ${currentQuestionIndex + 1} of ${quizQuestions.length}`;
  $('quizProgressFill').style.width = `${((currentQuestionIndex + 1) / quizQuestions.length) * 100}%`;

  const selected = activeQuizAttempt.answers?.[q.id];
  const optsWrap = $('quizOptions');
  optsWrap.innerHTML = '';
  ['a', 'b', 'c', 'd'].forEach(letter => {
    const btn = document.createElement('button');
    btn.className = 'quiz-option' + (selected === letter ? ' selected' : '');
    btn.innerHTML = `<span class="option-letter">${letter.toUpperCase()}</span><span>${escapeHtml(q['option_' + letter])}</span>`;
    btn.addEventListener('click', () => selectAnswer(q.id, letter));
    optsWrap.appendChild(btn);
  });

  $('quizPrevBtn').disabled = currentQuestionIndex === 0;
  $('quizPrevBtn').style.opacity = currentQuestionIndex === 0 ? '0.4' : '1';
  $('quizNextBtn').textContent = currentQuestionIndex === quizQuestions.length - 1 ? 'Finish' : 'Next';
}

async function selectAnswer(questionId, letter) {
  activeQuizAttempt.answers = activeQuizAttempt.answers || {};
  activeQuizAttempt.answers[questionId] = letter;
  renderQuizQuestion();
  await supabaseClient.from('quiz_attempts').update({ answers: activeQuizAttempt.answers }).eq('id', activeQuizAttempt.id);
}

$('quizPrevBtn').addEventListener('click', () => {
  if (currentQuestionIndex > 0) { currentQuestionIndex--; renderQuizQuestion(); }
});
$('quizNextBtn').addEventListener('click', () => {
  if (currentQuestionIndex < quizQuestions.length - 1) { currentQuestionIndex++; renderQuizQuestion(); }
  else { finishQuiz(); }
});
$('quizCloseBtn').addEventListener('click', () => {
  clearInterval(quizTimerInterval);
  showScreen('screen-home');
  renderHome();
  setActiveBottomTab('home');
});

async function finishQuiz() {
  clearInterval(quizTimerInterval);
  let score = 0;
  quizQuestions.forEach(q => {
    if (activeQuizAttempt.answers?.[q.id] === q.correct_option) score++;
  });
  await supabaseClient.from('quiz_attempts').update({
    answers: activeQuizAttempt.answers, status: 'completed', score, completed_at: new Date().toISOString()
  }).eq('id', activeQuizAttempt.id);

  $('resultsScore').textContent = `${score} / ${quizQuestions.length}`;
  const pct = Math.round((score / quizQuestions.length) * 100);
  $('resultsSub').textContent = pct >= 70 ? 'Strong performance — keep it up!' : pct >= 40 ? 'Good effort — review the ones you missed.' : 'Review the explanations below to improve next time.';
  hide($('reviewList'));
  $('reviewBtn').textContent = 'Review answers';
  showScreen('screen-results');
}

$('reviewBtn').addEventListener('click', () => {
  const list = $('reviewList');
  if (list.classList.contains('hidden')) {
    renderReview();
    show(list);
    $('reviewBtn').textContent = 'Hide review';
  } else {
    hide(list);
    $('reviewBtn').textContent = 'Review answers';
  }
});

function renderReview() {
  const list = $('reviewList');
  list.innerHTML = '';
  quizQuestions.forEach((q, idx) => {
    const userAnswer = activeQuizAttempt.answers?.[q.id];
    const isCorrect = userAnswer === q.correct_option;
    const item = document.createElement('div');
    item.className = 'review-item ' + (isCorrect ? 'correct' : 'wrong');
    const userAnswerText = userAnswer ? q['option_' + userAnswer] : 'Not answered';
    const correctAnswerText = q['option_' + q.correct_option];
    item.innerHTML = `
      <p class="review-q-text">${idx + 1}. ${escapeHtml(q.question_text)}</p>
      <div class="review-answer-row"><span class="review-tag ${isCorrect ? 'correct-tag' : 'wrong-tag'}">${isCorrect ? 'Your answer' : 'Your answer (incorrect)'}</span><span>${escapeHtml(userAnswerText)}</span></div>
      ${!isCorrect ? `<div class="review-answer-row"><span class="review-tag correct-tag">Correct answer</span><span>${escapeHtml(correctAnswerText)}</span></div>` : ''}
      <div class="review-explanation">
        <p class="review-explanation-label">Solution</p>
        ${escapeHtml(q.explanation)}
      </div>
    `;
    list.appendChild(item);
  });
}

$('backHomeBtn').addEventListener('click', () => { showScreen('screen-home'); renderHome(); setActiveBottomTab('home'); });

// ============================================================
// BOTTOM TAB NAVIGATION
// ============================================================

function setActiveBottomTab(name) {
  document.querySelectorAll('.bottom-tab').forEach(b => b.classList.toggle('active', b.dataset.screen === name));
}

document.querySelectorAll('.bottom-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    setActiveBottomTab(tab.dataset.screen);
    if (tab.dataset.screen === 'home') { showScreen('screen-home'); renderHome(); }
    if (tab.dataset.screen === 'leaderboard') { showScreen('screen-leaderboard'); renderLeaderboard(); }
    if (tab.dataset.screen === 'messages') { showScreen('screen-messages'); renderMessagesScreen(); }
    if (tab.dataset.screen === 'profile') { showScreen('screen-profile'); renderProfile(); }
  });
});
$('navProfile').addEventListener('click', () => { showScreen('screen-profile'); renderProfile(); setActiveBottomTab('profile'); });
$('navMessages').addEventListener('click', () => { showScreen('screen-messages'); renderMessagesScreen(); setActiveBottomTab('messages'); });
$('navTheme').addEventListener('click', async () => {
  const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
  applyTheme(dark);
  currentUser.dark_mode = dark;
  await supabaseClient.from('profiles').update({ dark_mode: dark }).eq('id', currentUser.id);
});

// ============================================================
// LEADERBOARD
// ============================================================

async function renderLeaderboard() {
  const { data } = await supabaseClient.from('leaderboard').select('*').order('total_score', { ascending: false }).limit(100);
  const list = $('leaderboardList');
  list.innerHTML = '';
  if (!data || data.length === 0) {
    list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🏆</div>Be the first to set a score!</div>`;
    return;
  }
  data.forEach((row, idx) => {
    const rank = idx + 1;
    const div = document.createElement('div');
    div.className = 'lb-row';
    div.innerHTML = `
      <span class="lb-rank ${rank === 1 ? 'top1' : ''}">#${rank}</span>
      <span class="lb-avatar">${row.photo_url ? `<img src="${row.photo_url}" alt="">` : initials(row.name)}</span>
      <span class="lb-name">${escapeHtml(row.name)}<div class="lb-sub">${row.quizzes_completed} quizzes</div></span>
      <span class="lb-score">${row.total_score}</span>
      ${row.user_id !== currentUser.id ? `<button class="lb-message-btn" title="Message" data-uid="${row.user_id}" data-name="${escapeHtml(row.name)}">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/></svg>
      </button>` : ''}
    `;
    list.appendChild(div);
  });
  list.querySelectorAll('.lb-message-btn').forEach(btn => {
    btn.addEventListener('click', () => startOrOpenChat(btn.dataset.uid, btn.dataset.name));
  });
}

// ============================================================
// PROFILE
// ============================================================

function renderProfile() {
  $('profileName').textContent = currentUser.name;
  $('profilePhone').textContent = currentUser.phone;
  $('profileNameInput').value = currentUser.name;
  $('profileEmailInput').value = currentUser.email || '';
  $('languageSelect').value = currentUser.language || 'en';
  applyTheme(currentUser.dark_mode);

  const img = $('profilePhotoImg');
  const initialEl = $('profilePhotoInitial');
  if (currentUser.photo_url) { img.src = currentUser.photo_url; show(img); hide(initialEl); }
  else { hide(img); show(initialEl); initialEl.textContent = initials(currentUser.name); }
}

$('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('profileNameInput').value.trim();
  const email = $('profileEmailInput').value.trim();
  await supabaseClient.from('profiles').update({ name, email: email || null }).eq('id', currentUser.id);
  currentUser.name = name; currentUser.email = email;
  updateNavAvatar();
  renderProfile();
});

$('profilePhotoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  // Stored as a data URL directly on the profile row (no separate storage bucket needed).
  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = reader.result;
    await supabaseClient.from('profiles').update({ photo_url: dataUrl }).eq('id', currentUser.id);
    currentUser.photo_url = dataUrl;
    renderProfile();
    updateNavAvatar();
  };
  reader.readAsDataURL(file);
});

$('darkModeToggle').addEventListener('click', async () => {
  const dark = $('darkModeToggle').getAttribute('aria-checked') !== 'true';
  applyTheme(dark);
  currentUser.dark_mode = dark;
  await supabaseClient.from('profiles').update({ dark_mode: dark }).eq('id', currentUser.id);
});

$('languageSelect').addEventListener('change', async (e) => {
  currentUser.language = e.target.value;
  await supabaseClient.from('profiles').update({ language: e.target.value }).eq('id', currentUser.id);
  renderHome();
});

$('installBtn').addEventListener('click', () => show($('installModal')));
$('dismissInstallModal').addEventListener('click', () => hide($('installModal')));
$('installNowBtn').addEventListener('click', () => {
  if (window.deferredInstallPrompt) { window.deferredInstallPrompt.prompt(); }
  hide($('installModal'));
});

$('openFeedback').addEventListener('click', () => show($('feedbackModal')));
$('closeFeedbackModal').addEventListener('click', () => hide($('feedbackModal')));
document.querySelectorAll('[data-ftype]').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('[data-ftype]').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
  });
});
$('submitFeedbackBtn').addEventListener('click', async () => {
  const text = $('feedbackText').value.trim();
  if (!text) return;
  const type = document.querySelector('[data-ftype].active')?.dataset.ftype || 'suggestion';
  await supabaseClient.from('feedback').insert({ user_id: currentUser.id, type, message: text });
  $('feedbackText').value = '';
  hide($('feedbackModal'));
});

// ============================================================
// MESSAGING: requests, chats, block, report
// ============================================================

async function startMessagePolling() {
  stopMessagePolling();
  await refreshMessageBadge();
  chatPollInterval = setInterval(refreshMessageBadge, 15000);
}
function stopMessagePolling() { clearInterval(chatPollInterval); }

async function refreshMessageBadge() {
  if (!currentUser) return;
  const { count } = await supabaseClient.from('messages')
    .select('id', { count: 'exact', head: true }).eq('to_user', currentUser.id).eq('read', false);
  const badge = $('msgBadge');
  if (count > 0) show(badge); else hide(badge);
}

document.querySelectorAll('.msg-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.msg-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    if (tab.dataset.tab === 'chats') { show($('chatsList')); hide($('requestsList')); }
    else { hide($('chatsList')); show($('requestsList')); }
  });
});

async function renderMessagesScreen() {
  await refreshMessageBadge();
  // Accepted requests where current user is involved -> show as chats
  const { data: accepted } = await supabaseClient.from('message_requests')
    .select('*, from_profile:from_user(id,name,photo_url), to_profile:to_user(id,name,photo_url)')
    .or(`from_user.eq.${currentUser.id},to_user.eq.${currentUser.id}`)
    .eq('status', 'accepted');

  const { data: blockedRows } = await supabaseClient.from('blocks').select('blocked_id').eq('blocker_id', currentUser.id);
  const blockedIds = new Set((blockedRows || []).map(b => b.blocked_id));

  const chatsList = $('chatsList');
  chatsList.innerHTML = '';
  const partners = (accepted || []).map(r => {
    const other = r.from_user === currentUser.id ? r.to_profile : r.from_profile;
    return other;
  }).filter(p => p && !blockedIds.has(p.id));

  // also include admin-initiated threads (messages sent without a request)
  const { data: adminMsgs } = await supabaseClient.from('messages')
    .select('from_user, profiles:from_user(id,name,photo_url)').eq('to_user', currentUser.id).eq('is_admin_message', true);
  (adminMsgs || []).forEach(m => {
    if (m.profiles && !partners.find(p => p.id === m.profiles.id)) partners.push(m.profiles);
  });

  if (partners.length === 0) {
    chatsList.innerHTML = `<div class="empty-state"><div class="empty-state-icon">💬</div>No conversations yet. Message someone from the leaderboard.</div>`;
  } else {
    for (const p of partners) {
      const { data: lastMsg } = await supabaseClient.from('messages')
        .select('body, created_at').or(`and(from_user.eq.${currentUser.id},to_user.eq.${p.id}),and(from_user.eq.${p.id},to_user.eq.${currentUser.id})`)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      const row = document.createElement('button');
      row.className = 'chat-row';
      row.innerHTML = `
        <span class="lb-avatar">${p.photo_url ? `<img src="${p.photo_url}" alt="">` : initials(p.name)}</span>
        <span class="chat-row-info"><p class="chat-row-name">${escapeHtml(p.name)}</p><p class="chat-row-preview">${escapeHtml(lastMsg?.body || 'Say hello!')}</p></span>
      `;
      row.addEventListener('click', () => openChatThread(p.id, p.name));
      chatsList.appendChild(row);
    }
  }

  // Pending requests TO current user
  const { data: pending } = await supabaseClient.from('message_requests')
    .select('*, from_profile:from_user(id,name,photo_url)').eq('to_user', currentUser.id).eq('status', 'pending');
  const reqList = $('requestsList');
  reqList.innerHTML = '';
  const reqCountEl = $('reqCount');
  if (pending && pending.length > 0) { reqCountEl.textContent = pending.length; show(reqCountEl); } else { hide(reqCountEl); }

  if (!pending || pending.length === 0) {
    reqList.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📩</div>No pending message requests.</div>`;
  } else {
    pending.forEach(req => {
      const row = document.createElement('div');
      row.className = 'chat-row';
      row.innerHTML = `
        <span class="lb-avatar">${req.from_profile.photo_url ? `<img src="${req.from_profile.photo_url}" alt="">` : initials(req.from_profile.name)}</span>
        <span class="chat-row-info"><p class="chat-row-name">${escapeHtml(req.from_profile.name)}</p><p class="chat-row-preview">wants to message you</p></span>
        <span class="request-actions">
          <button class="btn btn-tiny btn-primary" data-accept="${req.id}">Accept</button>
          <button class="btn btn-tiny btn-ghost" data-decline="${req.id}">Decline</button>
        </span>
      `;
      reqList.appendChild(row);
    });
    reqList.querySelectorAll('[data-accept]').forEach(b => b.addEventListener('click', async () => {
      await supabaseClient.from('message_requests').update({ status: 'accepted' }).eq('id', b.dataset.accept);
      renderMessagesScreen();
    }));
    reqList.querySelectorAll('[data-decline]').forEach(b => b.addEventListener('click', async () => {
      await supabaseClient.from('message_requests').update({ status: 'declined' }).eq('id', b.dataset.decline);
      renderMessagesScreen();
    }));
  }
}

async function startOrOpenChat(otherUserId, otherName) {
  if (currentUser.is_admin) { openChatThread(otherUserId, otherName); return; } // admin can message anyone directly

  const { data: existing } = await supabaseClient.from('message_requests')
    .select('*').or(`and(from_user.eq.${currentUser.id},to_user.eq.${otherUserId}),and(from_user.eq.${otherUserId},to_user.eq.${currentUser.id})`)
    .maybeSingle();

  if (existing?.status === 'accepted') { openChatThread(otherUserId, otherName); return; }
  if (existing?.status === 'pending') { alert('A message request is already pending with this user.'); return; }

  await supabaseClient.from('message_requests').insert({ from_user: currentUser.id, to_user: otherUserId, status: 'pending' });
  alert(`Message request sent to ${otherName}. You'll be able to chat once they accept.`);
}

async function openChatThread(otherUserId, otherName) {
  chatPartner = { id: otherUserId, name: otherName };
  $('chatHeaderName').textContent = otherName;
  showScreen('screen-chat');
  await loadChatMessages();
  await supabaseClient.from('messages').update({ read: true }).eq('to_user', currentUser.id).eq('from_user', otherUserId);
  refreshMessageBadge();
}

async function loadChatMessages() {
  const { data } = await supabaseClient.from('messages')
    .select('*').or(`and(from_user.eq.${currentUser.id},to_user.eq.${chatPartner.id}),and(from_user.eq.${chatPartner.id},to_user.eq.${currentUser.id})`)
    .order('created_at', { ascending: true });
  const wrap = $('chatMessages');
  wrap.innerHTML = '';
  (data || []).forEach(m => {
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble ' + (m.from_user === currentUser.id ? 'mine' : 'theirs');
    bubble.textContent = m.body;
    wrap.appendChild(bubble);
  });
  wrap.scrollTop = wrap.scrollHeight;
}

$('chatInputForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('chatInput');
  const body = input.value.trim();
  if (!body) return;
  input.value = '';
  await supabaseClient.from('messages').insert({
    from_user: currentUser.id, to_user: chatPartner.id, body,
    is_admin_message: !!currentUser.is_admin
  });
  await loadChatMessages();
});

$('chatBackBtn').addEventListener('click', () => { showScreen('screen-messages'); renderMessagesScreen(); });

$('chatMenuBtn').addEventListener('click', () => {
  const action = prompt('Type "block" to block this user, or "report" to report them:');
  if (action === 'block') blockUser();
  else if (action === 'report') show($('reportModal'));
});

async function blockUser() {
  await supabaseClient.from('blocks').insert({ blocker_id: currentUser.id, blocked_id: chatPartner.id });
  alert(`${chatPartner.name} has been blocked.`);
  showScreen('screen-messages'); renderMessagesScreen();
}

$('closeReportModal').addEventListener('click', () => hide($('reportModal')));
$('submitReportBtn').addEventListener('click', async () => {
  const reason = $('reportReason').value.trim();
  if (!reason) return;
  const file = $('reportScreenshot').files[0];
  let screenshotUrl = null;
  if (file) {
    screenshotUrl = await new Promise(resolve => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(file);
    });
  }
  await supabaseClient.from('reports').insert({
    reporter_id: currentUser.id, reported_id: chatPartner.id, reason, screenshot_url: screenshotUrl
  });
  $('reportReason').value = ''; $('reportScreenshot').value = '';
  hide($('reportModal'));
  alert('Report submitted. Thank you for letting us know.');
});

// ============================================================
// ADMIN PANEL
// ============================================================

document.querySelectorAll('.admin-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    document.querySelectorAll('.admin-panel').forEach(p => hide(p));
    show($('panel-' + tab.dataset.tab));
    if (tab.dataset.tab === 'manage-questions') renderManageQuestions();
    if (tab.dataset.tab === 'users') renderAllUsers();
    if (tab.dataset.tab === 'announcement') renderAnnouncementPanel();
    if (tab.dataset.tab === 'feedback') renderFeedbackInbox();
    if (tab.dataset.tab === 'reports') renderReportsInbox();
  });
});

async function loadAdminFormOptions() {
  await loadStaticData();
  const examSel = $('qExamCategory'); const subSel = $('qSubject');
  examSel.innerHTML = EXAM_CATEGORIES.map(e => `<option value="${e.id}">${escapeHtml(e.name)}</option>`).join('');
  subSel.innerHTML = SUBJECTS.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  $('manageSubjectFilter').innerHTML = '<option value="">All subjects</option>' + SUBJECTS.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  $('manageExamFilter').innerHTML = '<option value="">All exams</option>' + EXAM_CATEGORIES.map(e => `<option value="${e.id}">${escapeHtml(e.name)}</option>`).join('');
}

$('addQuestionForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    exam_category_id: $('qExamCategory').value,
    subject_id: $('qSubject').value,
    difficulty: $('qDifficulty').value,
    question_text: $('qText').value.trim(),
    option_a: $('qOptA').value.trim(),
    option_b: $('qOptB').value.trim(),
    option_c: $('qOptC').value.trim(),
    option_d: $('qOptD').value.trim(),
    correct_option: $('qCorrect').value,
    explanation: $('qExplanation').value.trim(),
    created_by: currentUser.id
  };
  const { error } = await supabaseClient.from('questions').insert(payload);
  if (!error) {
    show($('addQuestionSuccess'));
    setTimeout(() => hide($('addQuestionSuccess')), 2500);
    $('addQuestionForm').reset();
    $('qDifficulty').value = 'medium';
  } else {
    alert('Could not save question: ' + error.message);
  }
});

$('clearFormBtn').addEventListener('click', () => $('addQuestionForm').reset());

async function renderManageQuestions() {
  await loadAdminFormOptions();
  await loadManageList();
  $('manageSubjectFilter').onchange = loadManageList;
  $('manageExamFilter').onchange = loadManageList;
  $('manageSearch').oninput = debounce(loadManageList, 350);
}

function debounce(fn, ms) { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; }

async function loadManageList() {
  let query = supabaseClient.from('questions').select('*, subjects(name), exam_categories(name)').order('created_at', { ascending: false }).limit(200);
  const subj = $('manageSubjectFilter').value;
  const exam = $('manageExamFilter').value;
  const search = $('manageSearch').value.trim();
  if (subj) query = query.eq('subject_id', subj);
  if (exam) query = query.eq('exam_category_id', exam);
  if (search) query = query.ilike('question_text', `%${search}%`);
  const { data } = await query;
  const list = $('manageQuestionsList');
  list.innerHTML = '';
  if (!data || data.length === 0) { list.innerHTML = `<div class="empty-state">No questions found.</div>`; return; }
  data.forEach(q => {
    const item = document.createElement('div');
    item.className = 'manage-item';
    item.innerHTML = `
      <div class="manage-item-top">
        <div>
          <p class="manage-item-text">${escapeHtml(q.question_text)}</p>
          <p class="manage-item-meta">${escapeHtml(q.subjects?.name || '')} · ${escapeHtml(q.exam_categories?.name || '')} · ${q.difficulty}</p>
        </div>
        <div class="manage-item-actions">
          <button class="btn btn-tiny btn-ghost" data-del="${q.id}">Delete</button>
        </div>
      </div>
    `;
    list.appendChild(item);
  });
  list.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Delete this question permanently?')) return;
    await supabaseClient.from('questions').delete().eq('id', b.dataset.del);
    loadManageList();
  }));
}

// ============================================================
// ALL USERS (admin sees everyone's name + phone)
// ============================================================

async function renderAllUsers() {
  const { data } = await supabaseClient.from('profiles')
    .select('id,name,phone,email,is_admin,created_at').order('created_at', { ascending: false });
  $('usersCountHint').textContent = `${(data || []).length} registered users`;
  renderUsersList(data || []);
  $('allUsersSearch').oninput = () => {
    const q = $('allUsersSearch').value.trim().toLowerCase();
    const filtered = (data || []).filter(u =>
      u.name.toLowerCase().includes(q) || (u.phone || '').includes(q));
    renderUsersList(filtered);
  };
}

function renderUsersList(users) {
  const list = $('allUsersList');
  list.innerHTML = '';
  if (users.length === 0) { list.innerHTML = `<div class="empty-state">No users found.</div>`; return; }
  users.forEach(u => {
    const item = document.createElement('div');
    item.className = 'manage-item';
    item.innerHTML = `
      <div class="manage-item-top">
        <div>
          <p class="manage-item-text">${escapeHtml(u.name)}${u.is_admin ? ' <span class="admin-pill" style="font-size:10px;">Admin</span>' : ''}</p>
          <p class="manage-item-meta">${escapeHtml(u.phone)}${u.email ? ' · ' + escapeHtml(u.email) : ''} · Joined ${new Date(u.created_at).toLocaleDateString()}</p>
        </div>
        <div class="manage-item-actions">
          <button class="btn btn-tiny btn-primary" data-msg="${u.id}" data-name="${escapeHtml(u.name)}">Message</button>
        </div>
      </div>
    `;
    list.appendChild(item);
  });
  list.querySelectorAll('[data-msg]').forEach(b => b.addEventListener('click', () => openChatThread(b.dataset.msg, b.dataset.name)));
}

async function loadAnnouncementIntoAdmin() { await renderAnnouncementPanel(); }

// Selected users for targeted note
let announceSelectedUsers = [];

async function renderAnnouncementPanel() {
  $('announcementText').value = '';
  announceSelectedUsers = [];
  $('announceSelectedCount').textContent = '0';
  $('announceSelectedList').innerHTML = '';
  hide($('announceUserPicker'));
  document.querySelectorAll('#announceTargetChips .chip').forEach(c => c.classList.toggle('active', c.dataset.target === 'all'));
  await loadActiveAnnouncements();

  document.querySelectorAll('#announceTargetChips .chip').forEach(chip => {
    chip.onclick = () => {
      document.querySelectorAll('#announceTargetChips .chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      if (chip.dataset.target === 'selected') show($('announceUserPicker'));
      else hide($('announceUserPicker'));
    };
  });

  $('announceUserSearch').oninput = debounce(async () => {
    const q = $('announceUserSearch').value.trim();
    if (q.length < 2) { $('announceUserResults').innerHTML = ''; return; }
    const { data } = await supabaseClient.from('profiles').select('id,name,phone')
      .or(`name.ilike.%${q}%,phone.ilike.%${q}%`).eq('is_admin', false).limit(15);
    const res = $('announceUserResults');
    res.innerHTML = '';
    (data || []).forEach(u => {
      if (announceSelectedUsers.find(s => s.id === u.id)) return;
      const row = document.createElement('div');
      row.className = 'manage-item manage-item-top';
      row.innerHTML = `<p class="manage-item-text">${escapeHtml(u.name)} <span class="manage-item-meta">${escapeHtml(u.phone)}</span></p>
        <button class="btn btn-tiny btn-secondary" data-uid="${u.id}" data-name="${escapeHtml(u.name)}">Add</button>`;
      res.appendChild(row);
    });
    res.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      const u = { id: b.dataset.uid, name: b.dataset.name };
      if (!announceSelectedUsers.find(s => s.id === u.id)) {
        announceSelectedUsers.push(u);
        renderAnnounceSelectedList();
      }
      $('announceUserSearch').value = '';
      $('announceUserResults').innerHTML = '';
    }));
  }, 300);
}

function renderAnnounceSelectedList() {
  $('announceSelectedCount').textContent = announceSelectedUsers.length;
  const list = $('announceSelectedList');
  list.innerHTML = '';
  announceSelectedUsers.forEach(u => {
    const chip = document.createElement('button');
    chip.className = 'chip active';
    chip.innerHTML = `${escapeHtml(u.name)} <span style="margin-left:4px;opacity:0.7">✕</span>`;
    chip.onclick = () => {
      announceSelectedUsers = announceSelectedUsers.filter(s => s.id !== u.id);
      renderAnnounceSelectedList();
    };
    list.appendChild(chip);
  });
}

async function loadActiveAnnouncements() {
  const { data } = await supabaseClient.from('announcements')
    .select('*, profiles:target_user_id(name)').eq('active', true)
    .order('created_at', { ascending: false }).limit(50);
  const list = $('activeAnnouncementsList');
  list.innerHTML = '';
  if (!data || data.length === 0) { list.innerHTML = `<div class="empty-state">No active notes.</div>`; return; }
  data.forEach(a => {
    const item = document.createElement('div');
    item.className = 'manage-item';
    const target = a.target_user_id ? `Only: ${a.profiles?.name || 'Unknown user'}` : 'Everyone';
    item.innerHTML = `
      <div class="manage-item-top">
        <div>
          <p class="manage-item-text">${escapeHtml(a.message)}</p>
          <p class="manage-item-meta">→ ${target} · ${new Date(a.created_at).toLocaleDateString()}</p>
        </div>
        <button class="btn btn-tiny btn-ghost" data-deact="${a.id}">Deactivate</button>
      </div>`;
    list.appendChild(item);
  });
  list.querySelectorAll('[data-deact]').forEach(b => b.addEventListener('click', async () => {
    await supabaseClient.from('announcements').update({ active: false }).eq('id', b.dataset.deact);
    loadActiveAnnouncements();
  }));
}

$('saveAnnouncementBtn').addEventListener('click', async () => {
  const message = $('announcementText').value.trim();
  if (!message) return;
  const targetMode = document.querySelector('#announceTargetChips .chip.active')?.dataset.target;

  if (targetMode === 'all') {
    await supabaseClient.from('announcements').update({ active: false }).eq('active', true).is('target_user_id', null);
    await supabaseClient.from('announcements').insert({ message, active: true, target_user_id: null });
    alert('Welcome note published to all users.');
  } else {
    if (announceSelectedUsers.length === 0) { alert('Please select at least one user.'); return; }
    const rows = announceSelectedUsers.map(u => ({ message, active: true, target_user_id: u.id }));
    await supabaseClient.from('announcements').insert(rows);
    alert(`Note sent to ${announceSelectedUsers.length} selected user(s).`);
    announceSelectedUsers = [];
    renderAnnounceSelectedList();
    $('announcementText').value = '';
  }
  await loadActiveAnnouncements();
});

async function renderFeedbackInbox() {
  const { data } = await supabaseClient.from('feedback').select('*, profiles:user_id(name,phone)').order('created_at', { ascending: false });
  const list = $('feedbackList');
  list.innerHTML = '';
  if (!data || data.length === 0) { list.innerHTML = `<div class="empty-state">No feedback yet.</div>`; return; }
  data.forEach(f => {
    const item = document.createElement('div');
    item.className = 'manage-item';
    item.innerHTML = `
      <p class="manage-item-text">[${f.type}] ${escapeHtml(f.message)}</p>
      <p class="manage-item-meta">${escapeHtml(f.profiles?.name || 'Unknown')} · ${escapeHtml(f.profiles?.phone || '')} · ${new Date(f.created_at).toLocaleDateString()}</p>
    `;
    list.appendChild(item);
  });
}

async function renderReportsInbox() {
  const { data } = await supabaseClient.from('reports')
    .select('*, reporter:reporter_id(name,phone), reported:reported_id(name,phone)').order('created_at', { ascending: false });
  const list = $('reportsList');
  list.innerHTML = '';
  if (!data || data.length === 0) { list.innerHTML = `<div class="empty-state">No reports yet.</div>`; return; }
  data.forEach(r => {
    const item = document.createElement('div');
    item.className = 'manage-item';
    item.innerHTML = `
      <p class="manage-item-text">${escapeHtml(r.reason)}</p>
      <p class="manage-item-meta">Reported: ${escapeHtml(r.reported?.name || '')} · By: ${escapeHtml(r.reporter?.name || '')} · ${new Date(r.created_at).toLocaleDateString()}</p>
      ${r.screenshot_url ? `<img src="${r.screenshot_url}" style="max-width:200px;border-radius:8px;margin-top:8px;">` : ''}
    `;
    list.appendChild(item);
  });
}

$('adminUserSearch').addEventListener('input', debounce(async () => {
  const q = $('adminUserSearch').value.trim();
  if (q.length < 2) { $('adminUserResults').innerHTML = ''; return; }
  const { data } = await supabaseClient.from('profiles').select('id,name,phone').or(`name.ilike.%${q}%,phone.ilike.%${q}%`).limit(20);
  const list = $('adminUserResults');
  list.innerHTML = '';
  (data || []).forEach(u => {
    const item = document.createElement('div');
    item.className = 'manage-item manage-item-top';
    item.innerHTML = `<p class="manage-item-text">${escapeHtml(u.name)} <span class="manage-item-meta">${escapeHtml(u.phone)}</span></p>
      <button class="btn btn-tiny btn-primary" data-msg="${u.id}" data-name="${escapeHtml(u.name)}">Message</button>`;
    list.appendChild(item);
  });
  list.querySelectorAll('[data-msg]').forEach(b => b.addEventListener('click', () => openChatThread(b.dataset.msg, b.dataset.name)));
}, 350));

// ============================================================
// PWA INSTALL PROMPT
// ============================================================
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.deferredInstallPrompt = e;
});

// ============================================================
// BOOT
// ============================================================
(async function boot() {
  const restored = await tryRestoreSession();
  if (!restored) showScreen('screen-auth');
})();
