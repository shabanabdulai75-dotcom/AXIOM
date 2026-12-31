/* ==========================================================================
   Axiom — app shell, persistence, UI
   ========================================================================== */
(() => {
  const KEY = 'axiom_assistant_v1';
  const $ = id => document.getElementById(id);

  const DEFAULT_SETTINGS = {
    name: 'Axiom',
    tone: 'concise',
    userName: '',
    city: 'Kumasi',
    instructions: '',
    provider: 'demo',
    model: '',
    baseUrl: '',
    apiKey: '',
    theme: 'dark',
    autoSpeak: false,
    supabaseUrl: 'https://gwxkcrrnmfdghloszlaf.supabase.co',
    supabaseKey: 'sb_publishable_-zxgjV_NMwZa46Sl7LsNyQ_wF0CF_Iw',
  };

  const PROVIDER_DEFAULTS = {
    openai: { model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' },
    anthropic: { model: 'claude-3-5-haiku-latest', baseUrl: 'https://api.anthropic.com/v1' },
    gemini: { model: 'gemini-2.0-flash', baseUrl: '' },
    ollama: { model: 'llama3.2', baseUrl: 'http://localhost:11434' },
  };

  const COMMANDS = [
    { cmd: '/help', label: 'capabilities' },
    { cmd: '/tasks', label: 'list tasks' },
    { cmd: '/memory', label: 'show memory' },
    { cmd: '/notes', label: 'list saved notes' },
    { cmd: '/clear', label: 'new conversation' },
    { cmd: '/settings', label: 'open settings' },
  ];

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function nowISO() { return new Date().toISOString(); }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const data = JSON.parse(raw);
        return {
          settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
          conversations: Array.isArray(data.conversations) ? data.conversations : [],
          activeId: data.activeId || null,
          tasks: Array.isArray(data.tasks) ? data.tasks : [],
          memories: Array.isArray(data.memories) ? data.memories : [],
          documents: Array.isArray(data.documents) ? data.documents : [],
          nextTaskId: data.nextTaskId || 1,
          nextMemoryId: data.nextMemoryId || 1,
          nextDocumentId: data.nextDocumentId || 1,
          updatedAt: data.updatedAt || nowISO(),
        };
      }
    } catch (e) { console.warn('Could not load saved state:', e); }
    return { settings: { ...DEFAULT_SETTINGS }, conversations: [], activeId: null, tasks: [], memories: [], documents: [], nextTaskId: 1, nextMemoryId: 1, nextDocumentId: 1, updatedAt: nowISO() };
  }

  let state = load();

  function save(markUpdated = true) {
    if (markUpdated) state.updatedAt = nowISO();
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { showToast('Could not save to local storage.'); }
  }

  /* ---- Store interface used by the brain ---- */
  const store = {
    getTasks: () => state.tasks,
    addTask(text) {
      const task = { id: state.nextTaskId++, text, done: false, createdAt: nowISO() };
      state.tasks.push(task); save(); renderTasks(); return task;
    },
    toggleTask(id, forceDone) {
      const t = state.tasks.find(x => x.id === id);
      if (!t) return false;
      t.done = typeof forceDone === 'boolean' ? forceDone : !t.done;
      save(); renderTasks(); return true;
    },
    deleteTask(id) {
      const i = state.tasks.findIndex(x => x.id === id);
      if (i < 0) return false;
      state.tasks.splice(i, 1); save(); renderTasks(); return true;
    },
    clearCompletedTasks() {
      const before = state.tasks.length;
      state.tasks = state.tasks.filter(x => !x.done);
      save(); renderTasks(); return before - state.tasks.length;
    },
    getMemories: () => state.memories,
    addMemory(text) {
      if (state.memories.some(m => m.text.toLowerCase() === text.toLowerCase())) return;
      state.memories.push({ id: state.nextMemoryId++, text, createdAt: nowISO() });
      save(); renderMemories();
    },
    deleteMemory(id) {
      state.memories = state.memories.filter(x => x.id !== id);
      save(); renderMemories();
    },
    getDocuments: () => state.documents,
    addDocument(title, content) {
      const doc = { id: state.nextDocumentId++, title, content, createdAt: nowISO() };
      state.documents.push(doc);
      save(); renderDocuments();
      return doc;
    },
    deleteDocument(id) {
      const before = state.documents.length;
      state.documents = state.documents.filter(x => x.id !== id);
      if (state.documents.length !== before) { save(); renderDocuments(); return true; }
      return false;
    },
    setUserName(name) { state.settings.userName = name; save(); },
  };

  const brain = new AssistantBrain(state.settings, store);
  const cloud = new window.AxiomCloud(state.settings);
  let controller = null;
  let recognition = null;
  let speakingId = null;

  /* ---- Utilities ---- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function md(s) {
    const inline = x => esc(x).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const lines = String(s).split('\n');
    let out = '', listType = null, buf = [];
    const flush = () => {
      if (buf.length) { out += `<${listType}>` + buf.map(x => `<li>${x}</li>`).join('') + `</${listType}>`; buf = []; listType = null; }
    };
    for (const line of lines) {
      const ul = line.match(/^\s*[-•*]\s+(.+)$/);
      const ol = line.match(/^\s*\d+\.\s+(.+)$/);
      const h = line.match(/^#{1,4}\s+(.+)$/);
      if (ul || ol) {
        const type = ul ? 'ul' : 'ol';
        if (listType && listType !== type) flush();
        listType = type;
        buf.push(inline(ul ? ul[1] : ol[1]));
      } else {
        flush();
        if (h) out += `<h4>${inline(h[1])}</h4>`;
        else if (line.trim()) out += `<p>${inline(line)}</p>`;
      }
    }
    flush();
    return out;
  }
  function shortTime(iso) {
    try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
    catch { return ''; }
  }
  let toastTimer;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }
  function download(name, content, type = 'text/plain') {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function autoSizeInput() {
    const el = $('input');
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 180) + 'px';
  }

  /* ---- Optional browser voice features ---- */
  function speechSupported() {
    return 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  }
  function updateSpeakButtons() {
    document.querySelectorAll('[data-speak]').forEach(btn => {
      const active = btn.dataset.speak === speakingId;
      btn.classList.toggle('speaking', active);
      btn.textContent = active ? 'Stop' : 'Listen';
    });
  }
  function stopSpeaking() {
    if (speechSupported()) window.speechSynthesis.cancel();
    speakingId = null;
    updateSpeakButtons();
  }
  function speechText(text) {
    return String(text)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[#*_>`~-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function speakMessage(id) {
    if (!speechSupported()) {
      showToast('Read aloud is not supported in this browser.');
      return;
    }
    if (speakingId === id) { stopSpeaking(); return; }
    const message = activeConv()?.messages.find(m => m.id === id);
    if (!message || message.role !== 'assistant' || message.pending || !message.content.trim()) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(speechText(message.content));
    utterance.lang = navigator.language || 'en-US';
    utterance.rate = 1;
    speakingId = id;
    utterance.onend = () => { if (speakingId === id) { speakingId = null; updateSpeakButtons(); } };
    utterance.onerror = () => { if (speakingId === id) { speakingId = null; updateSpeakButtons(); } };
    updateSpeakButtons();
    window.speechSynthesis.speak(utterance);
  }
  function toggleVoiceInput() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      showToast('Voice input is not supported here. Try Chrome or Edge.');
      return;
    }
    if (recognition) { recognition.stop(); return; }
    const rec = new Recognition();
    recognition = rec;
    const base = $('input').value;
    let finalText = '';
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    rec.onstart = () => {
      $('micBtn').classList.add('recording');
      $('charNote').textContent = 'Listening…';
    };
    rec.onresult = event => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript + ' ';
        else interim += result[0].transcript;
      }
      const transcript = (finalText + interim).trim();
      $('input').value = (base.trim() ? base.trim() + ' ' : '') + transcript;
      autoSizeInput(); updateSlashHint();
      $('charNote').textContent = 'Listening…';
    };
    rec.onerror = event => {
      if (event.error !== 'aborted') showToast('Voice input stopped: ' + event.error);
    };
    rec.onend = () => {
      recognition = null;
      $('micBtn').classList.remove('recording');
      $('charNote').textContent = $('input').value.trim() ? 'Voice transcribed. Review and send.' : '';
    };
    try { rec.start(); }
    catch (err) { recognition = null; $('micBtn').classList.remove('recording'); showToast('Could not start voice input.'); }
  }
  function cancelVoiceInput() {
    if (recognition) { recognition.abort(); recognition = null; }
    $('micBtn').classList.remove('recording');
  }

  /* ---- Conversations ---- */
  function activeConv() {
    return state.conversations.find(c => c.id === state.activeId) || null;
  }
  function newConversation() {
    stopSpeaking(); cancelVoiceInput();
    const conv = { id: uid(), title: 'New conversation', createdAt: nowISO(), updatedAt: nowISO(), messages: [] };
    state.conversations.unshift(conv);
    state.activeId = conv.id;
    save(); renderAll(); $('input').focus();
    if (window.innerWidth <= 760) $('sidebar').classList.remove('open');
  }
  function deleteConversation(id) {
    stopSpeaking(); cancelVoiceInput();
    state.conversations = state.conversations.filter(c => c.id !== id);
    if (state.activeId === id) state.activeId = state.conversations[0]?.id || null;
    if (!state.conversations.length) newConversation();
    else { save(); renderAll(); }
  }
  function ensureConversation() {
    if (!activeConv()) newConversation();
  }

  /* ---- Rendering ---- */
  function renderAll() {
    applyTheme();
    updateBrand();
    renderConversations();
    renderTasks();
    renderMemories();
    renderDocuments();
    renderMessages();
    updateTopbar();
    updateCloudStatus();
  }

  function applyTheme() {
    document.documentElement.dataset.theme = state.settings.theme === 'light' ? 'light' : 'dark';
    const light = state.settings.theme === 'light';
    $('themeIcon').textContent = light ? '☾' : '☀';
    $('themeLabel').textContent = light ? 'Dark mode' : 'Light mode';
  }

  function updateBrand() {
    $('brandName').textContent = state.settings.name || 'Axiom';
    document.title = `${state.settings.name || 'Axiom'} — Personal AI Assistant`;
  }

  function updateTopbar() {
    const c = activeConv();
    $('convTitle').textContent = c ? c.title : 'New conversation';
    const badge = $('modelBadge');
    const p = state.settings.provider || 'demo';
    const isLive = p !== 'demo';
    badge.classList.toggle('live', isLive);
    const pretty = { demo: 'Demo brain', openai: 'OpenAI', anthropic: 'Claude', gemini: 'Gemini', ollama: 'Ollama' };
    const model = isLive && state.settings.model ? ` · ${state.settings.model}` : '';
    $('modelBadgeText').textContent = (pretty[p] || p) + model;
  }

  function renderConversations() {
    const q = $('chatSearch').value.trim().toLowerCase();
    const list = state.conversations.filter(c => !q || c.title.toLowerCase().includes(q) || c.messages.some(m => m.content.toLowerCase().includes(q)));
    $('convList').innerHTML = list.length
      ? list.map(c => `<div class="conv-item ${c.id === state.activeId ? 'active' : ''}" data-id="${esc(c.id)}">
          <span class="conv-title">${esc(c.title)}</span>
          <button class="conv-del" data-del="${esc(c.id)}" title="Delete conversation">✕</button>
        </div>`).join('')
      : `<div class="empty-list">${q ? 'No matches.' : 'No conversations yet.'}</div>`;
  }

  function renderTasks() {
    const open = state.tasks.filter(t => !t.done).length;
    $('taskCount').textContent = open;
    $('taskList').innerHTML = state.tasks.length
      ? state.tasks.map(t => `<div class="item-card ${t.done ? 'done' : ''}">
          <input type="checkbox" data-toggle="${t.id}" ${t.done ? 'checked' : ''} aria-label="Complete task" />
          <span class="item-text">${esc(t.text)}</span>
          <button class="item-del" data-deltask="${t.id}" title="Delete task">✕</button>
        </div>`).join('')
      : '<div class="empty-list">No tasks yet.</div>';
  }

  function renderMemories() {
    $('memoryCount').textContent = state.memories.length;
    $('memoryList').innerHTML = state.memories.length
      ? state.memories.map(m => `<div class="item-card">
          <span class="item-text">${esc(m.text)}</span>
          <button class="item-del" data-delmem="${m.id}" title="Forget">✕</button>
        </div>`).join('')
      : '<div class="empty-list">No memories saved.</div>';
  }

  function renderDocuments() {
    $('docCount').textContent = state.documents.length;
    $('docList').innerHTML = state.documents.length
      ? state.documents.map(d => `<details class="doc-card">
          <summary>
            <span class="doc-name">${esc(d.title)}</span>
            <span class="doc-size">${d.content.length.toLocaleString()} chars</span>
            <button class="doc-del" data-doc-delete="${d.id}" title="Delete note" aria-label="Delete ${esc(d.title)}">✕</button>
          </summary>
          <pre class="doc-preview">${esc(d.content)}</pre>
        </details>`).join('')
      : '<div class="empty-list">No notes yet. Paste text or upload a file above.</div>';
  }

  const SUGGESTIONS = [
    { title: 'Organize my day', prompt: 'Make a plan for a productive workday', sub: 'Structured, timeboxed schedule' },
    { title: 'Draft a message', prompt: 'Write a short professional email to the team about the Friday deadline', sub: 'Clean subject line and body' },
    { title: 'Quick calculation', prompt: 'What is 15% of 240?', sub: 'Exact arithmetic, no guessing' },
    { title: 'See what I can do', prompt: '/help', sub: 'Commands and built-in skills' },
  ];

  function renderMessages() {
    const c = activeConv();
    const container = $('messages');
    if (!c || !c.messages.length) {
      const n = state.settings.name || 'Axiom';
      container.innerHTML = `<div class="welcome">
        <div class="welcome-mark"><svg viewBox="0 0 32 32" fill="none"><path d="M16 3 27 9.5v13L16 29 5 22.5v-13L16 3Z" stroke="currentColor" stroke-width="1.8"/><path d="M16 9.5 22 13v6l-6 3.5-6-3.5v-6l6-3.5Z" fill="currentColor" opacity=".85"/></svg></div>
        <h1>${esc(n)}${state.settings.userName ? `, for ${esc(state.settings.userName)}` : ''}.</h1>
        <p>Your personal assistant. I manage tasks, search your notes, remember details, do the math, and draft the first pass — running ${state.settings.provider === 'demo' ? 'offline on the built-in Demo brain' : 'on your connected model'}. Your data stays in this browser unless you connect a live provider or explicitly use cloud backup.</p>
        <div class="suggestions">${SUGGESTIONS.map(s => `<button class="suggestion" data-prompt="${esc(s.prompt)}"><strong>${esc(s.title)}</strong><span>${esc(s.sub)}</span></button>`).join('')}</div>
      </div>`;
      return;
    }
    container.innerHTML = c.messages.map(m => `
      <div class="msg ${m.role}">
        <div class="avatar">${esc((m.role === 'assistant' ? (state.settings.name || 'A') : (state.settings.userName || 'Y')).charAt(0).toUpperCase())}</div>
        <div class="msg-body">
          <div class="bubble">${m.role === 'assistant' ? md(m.content) : esc(m.content)}</div>
          <div class="msg-meta">
            <span>${m.role === 'assistant' ? esc(state.settings.name || 'Axiom') : 'You'} · ${shortTime(m.ts)}</span>
            <button class="copy-btn" data-copy="${esc(m.id)}">Copy</button>
            ${m.role === 'assistant' && !m.pending ? `<button class="speak-btn ${speakingId === m.id ? 'speaking' : ''}" data-speak="${esc(m.id)}">${speakingId === m.id ? 'Stop' : 'Listen'}</button>` : ''}
          </div>
        </div>
      </div>`).join('');
  }

  function scrollToBottom() {
    $('chatScroll').scrollTop = $('chatScroll').scrollHeight;
  }

  /* ---- Chat flow ---- */
  function setBusy(busy) {
    $('sendBtn').disabled = false; // keep enabled so it can act as Stop
    $('sendBtn').title = busy ? 'Stop generating' : 'Send (Enter)';
    $('sendBtn').innerHTML = busy
      ? '<span style="font-size:13px;font-weight:700">■</span>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
  }

  async function sendMessage(raw) {
    if (controller) { controller.abort(); controller = null; setBusy(false); return; }
    const text = raw.trim();
    if (!text) return;
    ensureConversation();
    const c = activeConv();

    // Slash command routing
    let actual = text;
    if (text === '/clear' || text === '/new') { newConversation(); return; }
    if (text === '/settings') { openSettings(); return; }
    if (text === '/tasks') actual = 'show tasks';
    if (text === '/memory') actual = 'what do you remember?';
    if (text === '/notes') actual = 'list my notes';

    const userMsg = { id: uid(), role: 'user', content: text, ts: nowISO() };
    const history = c.messages.slice();
    c.messages.push(userMsg);
    if (c.messages.length === 1 && c.title === 'New conversation') {
      c.title = text.length > 42 ? text.slice(0, 40) + '…' : text;
    }
    c.updatedAt = nowISO();
    save(); renderConversations(); renderMessages(); updateTopbar();

    const placeholder = { id: uid(), role: 'assistant', content: '', ts: nowISO(), pending: true };
    c.messages.push(placeholder);
    renderMessages(); scrollToBottom();
    const typingEl = $('messages').querySelector('.msg.assistant:last-child .bubble');
    if (typingEl) typingEl.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';

    controller = new AbortController();
    setBusy(true);
    let autoSpeakId = null;
    try {
      const answer = await brain.respond(actual, history, controller.signal);
      placeholder.content = answer;
      placeholder.pending = false;
      if (state.settings.autoSpeak) autoSpeakId = placeholder.id;
    } catch (err) {
      if (err.name === 'AbortError') {
        placeholder.content = 'Stopped.';
      } else {
        placeholder.content = `**Connection error** — ${err.message}\n\nCheck Settings → Brain, or switch back to the built-in Demo brain.`;
      }
      placeholder.pending = false;
    } finally {
      controller = null;
      setBusy(false);
      save(); renderMessages(); scrollToBottom();
      if (autoSpeakId) speakMessage(autoSpeakId);
    }
  }

  /* ---- Settings ---- */
  function syncProviderFields() {
    const p = $('setProvider').value;
    const isLive = p !== 'demo';
    $('liveFields').hidden = !isLive;
    $('keyField').hidden = p === 'ollama';
    $('endpointField').hidden = p === 'gemini';
    const def = PROVIDER_DEFAULTS[p];
    if (def) {
      $('setModel').placeholder = def.model;
      $('setBaseUrl').placeholder = def.baseUrl || '—';
    }
  }

  function openSettings() {
    const s = state.settings;
    $('setName').value = s.name;
    $('setTone').value = s.tone;
    $('setUserName').value = s.userName;
    $('setCity').value = s.city;
    $('setInstructions').value = s.instructions;
    $('setAutoSpeak').checked = Boolean(s.autoSpeak);
    $('setProvider').value = s.provider || 'demo';
    $('setModel').value = s.model;
    $('setBaseUrl').value = s.baseUrl;
    $('setApiKey').value = s.apiKey;
    $('setSupabaseUrl').value = s.supabaseUrl || '';
    $('setSupabaseKey').value = s.supabaseKey || '';
    const cloudSession = cloud.getSession();
    if (cloudSession?.user?.email) $('cloudEmail').value = cloudSession.user.email;
    $('cloudResult').textContent = '';
    $('cloudResult').className = 'test-result cloud-result';
    $('testResult').textContent = '';
    $('testResult').className = 'test-result';
    syncProviderFields();
    updateCloudStatus();
    $('overlay').hidden = false;
    $('settingsModal').hidden = false;
  }
  function closeSettings() {
    $('overlay').hidden = true;
    $('settingsModal').hidden = true;
  }
  function saveSettings() {
    const previousSupabaseUrl = state.settings.supabaseUrl;
    const previousSupabaseKey = state.settings.supabaseKey;
    Object.assign(state.settings, {
      name: $('setName').value.trim() || 'Axiom',
      tone: $('setTone').value,
      userName: $('setUserName').value.trim(),
      city: $('setCity').value.trim(),
      instructions: $('setInstructions').value.trim(),
      autoSpeak: $('setAutoSpeak').checked,
      provider: $('setProvider').value,
      model: $('setModel').value.trim(),
      baseUrl: $('setBaseUrl').value.trim(),
      apiKey: $('setApiKey').value.trim(),
      supabaseUrl: $('setSupabaseUrl').value.trim().replace(/\/+$/, ''),
      supabaseKey: $('setSupabaseKey').value.trim(),
    });
    if (previousSupabaseUrl !== state.settings.supabaseUrl || previousSupabaseKey !== state.settings.supabaseKey) {
      cloud.writeSession(null);
    }
    brain.settings = state.settings;
    cloud.configure(state.settings);
    brain.fallbackCount = 0;
    save(); closeSettings(); renderAll();
    showToast('Settings saved.');
  }

  /* ---- Slash hint ---- */
  function updateSlashHint() {
    const v = $('input').value;
    const hint = $('slashHint');
    if (v.startsWith('/') && !v.includes(' ')) {
      const matches = COMMANDS.filter(c => c.cmd.startsWith(v.toLowerCase()));
      if (matches.length) {
        hint.innerHTML = matches.map(c => `<span><b>${c.cmd}</b> ${c.label}</span>`).join('');
        hint.hidden = false;
        return;
      }
    }
    hint.hidden = true;
  }

  /* ---- Backup import / normalization ---- */
  function normalizeImportedState(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Not an Axiom backup.');
    const source = data.state && typeof data.state === 'object' ? data.state : data;
    if (!['settings', 'conversations', 'tasks', 'memories', 'documents'].some(key => key in source)) {
      throw new Error('Not an Axiom backup.');
    }
    const settings = { ...DEFAULT_SETTINGS };
    const incomingSettings = source.settings && typeof source.settings === 'object' ? source.settings : {};
    for (const key of ['name', 'userName', 'city', 'instructions', 'provider', 'model', 'baseUrl', 'apiKey', 'theme', 'supabaseUrl', 'supabaseKey']) {
      if (typeof incomingSettings[key] === 'string') settings[key] = incomingSettings[key];
    }
    if (typeof incomingSettings.tone === 'string') settings.tone = incomingSettings.tone;
    if (typeof incomingSettings.autoSpeak === 'boolean') settings.autoSpeak = incomingSettings.autoSpeak;
    if (!settings.name.trim()) settings.name = 'Axiom';
    if (!['concise', 'friendly', 'witty'].includes(settings.tone)) settings.tone = 'concise';
    if (!['dark', 'light'].includes(settings.theme)) settings.theme = 'dark';
    if (!['demo', 'openai', 'anthropic', 'gemini', 'ollama'].includes(settings.provider)) settings.provider = 'demo';

    const usedConversationIds = new Set();
    const conversations = (Array.isArray(source.conversations) ? source.conversations : [])
      .filter(c => c && typeof c === 'object')
      .map(c => {
        let id = typeof c.id === 'string' && c.id ? c.id : uid();
        if (usedConversationIds.has(id)) id = uid();
        usedConversationIds.add(id);
        const usedMessageIds = new Set();
        const messages = (Array.isArray(c.messages) ? c.messages : [])
          .filter(m => m && typeof m === 'object' && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')
          .map(m => {
            let id = typeof m.id === 'string' && m.id ? m.id : uid();
            if (usedMessageIds.has(id)) id = uid();
            usedMessageIds.add(id);
            return {
              id,
              role: m.role,
              content: m.content,
              ts: typeof m.ts === 'string' ? m.ts : nowISO(),
              pending: false,
            };
          });
        return {
          id,
          title: typeof c.title === 'string' && c.title.trim() ? c.title.slice(0, 200) : 'Imported conversation',
          createdAt: typeof c.createdAt === 'string' ? c.createdAt : nowISO(),
          updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : nowISO(),
          messages,
        };
      });

    let nextTaskId = 1, nextMemoryId = 1, nextDocumentId = 1;
    // Normalize each collection separately, keeping IDs stable where possible.
    const tasks = (Array.isArray(source.tasks) ? source.tasks : [])
      .filter(t => t && typeof t === 'object' && typeof t.text === 'string' && t.text.trim())
      .map((t, index) => ({ id: Number.isSafeInteger(Number(t.id)) && Number(t.id) > 0 ? Number(t.id) : index + 1, text: t.text.trim(), done: Boolean(t.done), createdAt: typeof t.createdAt === 'string' ? t.createdAt : nowISO() }));
    const memories = (Array.isArray(source.memories) ? source.memories : [])
      .filter(m => m && typeof m === 'object' && typeof m.text === 'string' && m.text.trim())
      .map((m, index) => ({ id: Number.isSafeInteger(Number(m.id)) && Number(m.id) > 0 ? Number(m.id) : index + 1, text: m.text.trim(), createdAt: typeof m.createdAt === 'string' ? m.createdAt : nowISO() }));
    const documents = (Array.isArray(source.documents) ? source.documents : [])
      .filter(d => d && typeof d === 'object' && typeof d.title === 'string' && typeof d.content === 'string' && d.content.trim())
      .map((d, index) => ({ id: Number.isSafeInteger(Number(d.id)) && Number(d.id) > 0 ? Number(d.id) : index + 1, title: d.title.trim().slice(0, 120) || 'Untitled note', content: d.content.trim(), createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowISO() }));

    const uniqueIds = (items, fallbackStart) => {
      const seen = new Set();
      return items.map((item, index) => {
        let id = item.id;
        if (seen.has(id)) id = fallbackStart + index;
        while (seen.has(id)) id++;
        seen.add(id);
        item.id = id;
        return item;
      });
    };
    uniqueIds(tasks, 1); uniqueIds(memories, 1); uniqueIds(documents, 1);
    nextTaskId = Math.max(0, ...tasks.map(t => t.id)) + 1;
    nextMemoryId = Math.max(0, ...memories.map(t => t.id)) + 1;
    nextDocumentId = Math.max(0, ...documents.map(t => t.id)) + 1;

    const activeId = conversations.some(c => c.id === source.activeId) ? source.activeId : conversations[0]?.id || null;
    return { settings, conversations, activeId, tasks, memories, documents, nextTaskId, nextMemoryId, nextDocumentId, updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : nowISO() };
  }

  /* ---- Optional Supabase cloud sync ---- */
  let cloudBusy = false;

  function cloudMessage(text, kind = '') {
    const el = $('cloudResult');
    el.textContent = text;
    el.className = 'test-result cloud-result' + (kind ? ` ${kind}` : '');
  }

  function updateCloudStatus() {
    const status = $('cloudStatus');
    if (!status) return;
    const session = cloud.getSession();
    const configured = cloud.isConfigured();
    status.classList.toggle('connected', Boolean(session));
    status.textContent = session
      ? `Signed in${session.user?.email ? ` as ${session.user.email}` : ''}. Cloud actions are available.`
      : configured
        ? 'Supabase configured. Sign in to enable cloud actions.'
        : 'Add a project URL and publishable key.';
    $('cloudSignOut').hidden = !session;
    if (session?.user?.email && !$('cloudEmail').value) $('cloudEmail').value = session.user.email;
  }

  function cloudPayload() {
    const payload = JSON.parse(JSON.stringify(state));
    // Provider API keys are credentials, not cloud-backup data.
    if (payload.settings) payload.settings.apiKey = '';
    payload.updatedAt = state.updatedAt || nowISO();
    return payload;
  }

  function requireCloudSession() {
    const session = cloud.getSession();
    if (!session) throw new Error('Sign in to Supabase first.');
    return session;
  }

  function replaceStateFromCloud(row) {
    const localSettings = { ...state.settings };
    const imported = normalizeImportedState(row.state);
    // Keep credentials and the current sync destination local to this browser.
    imported.settings.apiKey = localSettings.apiKey;
    imported.settings.supabaseUrl = localSettings.supabaseUrl;
    imported.settings.supabaseKey = localSettings.supabaseKey;
    imported.updatedAt = row.updated_at || imported.updatedAt || nowISO();
    if (!imported.conversations.length) {
      const conv = { id: uid(), title: 'New conversation', createdAt: nowISO(), updatedAt: nowISO(), messages: [] };
      imported.conversations.push(conv);
      imported.activeId = conv.id;
    }
    state = imported;
    brain.settings = state.settings;
    cloud.configure(state.settings);
    brain.fallbackCount = 0;
    save(false);
    renderAll();
  }

  async function pushCloudBackup() {
    requireCloudSession();
    state.updatedAt = nowISO();
    save(false);
    await cloud.pushCloudState(cloudPayload());
    cloudMessage('Cloud backup updated. Provider API keys were not uploaded.', 'ok');
  }

  async function pullCloudBackup() {
    requireCloudSession();
    const row = await cloud.fetchCloudState();
    if (!row) { cloudMessage('No cloud backup was found for this account.'); return; }
    if (!confirm('Replace your current local conversations, tasks, memories, notes, and settings with the cloud backup? Your provider API key will stay local.')) return;
    replaceStateFromCloud(row);
    cloudMessage('Cloud backup restored. Your provider API key was kept local.', 'ok');
  }

  async function syncCloud() {
    requireCloudSession();
    const row = await cloud.fetchCloudState();
    if (!row) { await pushCloudBackup(); return; }
    const cloudTime = Date.parse(row.updated_at) || 0;
    const localTime = Date.parse(state.updatedAt) || 0;
    if (cloudTime > localTime) {
      if (!confirm('The cloud backup is newer than this browser. Replace local data with the cloud backup? Your provider API key will stay local.')) {
        cloudMessage('Sync cancelled. Local data was not changed.');
        return;
      }
      replaceStateFromCloud(row);
      cloudMessage('Restored the newer cloud backup.', 'ok');
      return;
    }
    await pushCloudBackup();
  }

  async function runCloudAction(action) {
    if (cloudBusy) return;
    cloudBusy = true;
    const ids = ['cloudSignUp', 'cloudSignIn', 'cloudSignOut', 'cloudPush', 'cloudPull', 'cloudSync'];
    ids.forEach(id => { $(id).disabled = true; });
    try { await action(); }
    catch (err) { cloudMessage(err.message || 'Cloud action failed.', 'err'); }
    finally {
      cloudBusy = false;
      ids.forEach(id => { $(id).disabled = false; });
      updateCloudStatus();
    }
  }

  /* ---- Events ---- */
  function bind() {
    $('chatForm').addEventListener('submit', e => {
      e.preventDefault();
      const v = $('input').value;
      $('input').value = '';
      autoSize(); updateSlashHint();
      sendMessage(v);
    });
    $('input').addEventListener('input', () => { autoSize(); updateSlashHint(); $('charNote').textContent = ''; });
    $('input').addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chatForm').requestSubmit(); }
    });
    function autoSize() {
      const el = $('input');
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 180) + 'px';
    }

    $('messages').addEventListener('click', e => {
      const sug = e.target.closest('[data-prompt]');
      if (sug) { sendMessage(sug.dataset.prompt); return; }
      const copy = e.target.closest('[data-copy]');
      if (copy) {
        const c = activeConv();
        const m = c?.messages.find(x => x.id === copy.dataset.copy);
        if (m) { navigator.clipboard?.writeText(m.content); showToast('Copied to clipboard.'); }
        return;
      }
      const speak = e.target.closest('[data-speak]');
      if (speak) speakMessage(speak.dataset.speak);
    });

    $('newChatBtn').addEventListener('click', newConversation);
    $('chatSearch').addEventListener('input', renderConversations);
    $('convList').addEventListener('click', e => {
      const del = e.target.closest('[data-del]');
      if (del) { deleteConversation(del.dataset.del); return; }
      const item = e.target.closest('.conv-item');
      if (item) {
        stopSpeaking(); cancelVoiceInput();
        state.activeId = item.dataset.id;
        save(); renderConversations(); renderMessages(); updateTopbar();
        if (window.innerWidth <= 760) $('sidebar').classList.remove('open');
      }
    });

    document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => { t.classList.remove('active'); t.setAttribute('aria-selected', 'false'); });
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      tab.classList.add('active'); tab.setAttribute('aria-selected', 'true');
      $('pane-' + tab.dataset.tab).classList.add('active');
    }));

    $('taskForm').addEventListener('submit', e => {
      e.preventDefault();
      const v = $('taskInput').value.trim();
      if (!v) return;
      store.addTask(v); $('taskInput').value = '';
    });
    $('taskList').addEventListener('click', e => {
      const t = e.target.closest('[data-toggle]');
      const d = e.target.closest('[data-deltask]');
      if (t) store.toggleTask(Number(t.dataset.toggle));
      if (d) store.deleteTask(Number(d.dataset.deltask));
    });
    $('memoryForm').addEventListener('submit', e => {
      e.preventDefault();
      const v = $('memoryInput').value.trim();
      if (!v) return;
      store.addMemory(v); $('memoryInput').value = '';
    });
    $('memoryList').addEventListener('click', e => {
      const d = e.target.closest('[data-delmem]');
      if (d) store.deleteMemory(Number(d.dataset.delmem));
    });

    $('docForm').addEventListener('submit', e => {
      e.preventDefault();
      const content = $('docContent').value.trim();
      if (!content) { showToast('Add some note text first.'); return; }
      const firstLine = content.split('\n')[0].trim();
      const title = $('docTitle').value.trim() || firstLine.slice(0, 60) || 'Untitled note';
      store.addDocument(title, content);
      $('docTitle').value = ''; $('docContent').value = '';
      showToast('Note saved. Ask me about it in chat.');
    });
    $('docUploadBtn').addEventListener('click', () => $('docFile').click());
    $('docFile').addEventListener('change', async () => {
      const file = $('docFile').files[0];
      $('docFile').value = '';
      if (!file) return;
      if (file.size > 1024 * 1024) { showToast('Choose a text file smaller than 1 MB.'); return; }
      try {
        const content = (await file.text()).trim();
        if (!content) { showToast('That file is empty.'); return; }
        const title = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Uploaded note';
        store.addDocument(title, content);
        showToast(`Saved “${title}” to Notes.`);
      } catch (err) { showToast('Could not read that file as text.'); }
    });
    $('docList').addEventListener('click', e => {
      const d = e.target.closest('[data-doc-delete]');
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      if (store.deleteDocument(Number(d.dataset.docDelete))) showToast('Note deleted.');
    });

    $('micBtn').addEventListener('click', toggleVoiceInput);
    $('settingsBtn').addEventListener('click', openSettings);
    $('settingsClose').addEventListener('click', closeSettings);
    $('overlay').addEventListener('click', closeSettings);
    $('settingsSave').addEventListener('click', saveSettings);

    $('cloudSignUp').addEventListener('click', () => runCloudAction(async () => {
      const email = $('cloudEmail').value.trim();
      const password = $('cloudPassword').value;
      if (!email || !password) throw new Error('Enter your email and a password of at least 6 characters.');
      if (password.length < 6) throw new Error('Your Supabase password must be at least 6 characters.');
      const result = await cloud.signUp(email, password);
      if (result.needsConfirmation) {
        cloudMessage('Account created. Check your email to confirm it, then sign in.', 'ok');
      } else {
        $('cloudPassword').value = '';
        cloudMessage('Account created and signed in. You can now back up or sync.', 'ok');
      }
    }));
    $('cloudSignIn').addEventListener('click', () => runCloudAction(async () => {
      const email = $('cloudEmail').value.trim();
      const password = $('cloudPassword').value;
      if (!email || !password) throw new Error('Enter your email and password.');
      await cloud.signIn(email, password);
      $('cloudPassword').value = '';
      cloudMessage('Signed in to Supabase. Cloud actions are ready.', 'ok');
    }));
    $('cloudSignOut').addEventListener('click', () => runCloudAction(async () => {
      await cloud.signOut();
      $('cloudPassword').value = '';
      cloudMessage('Signed out of cloud sync. Local data is unchanged.');
    }));
    $('cloudPush').addEventListener('click', () => runCloudAction(pushCloudBackup));
    $('cloudPull').addEventListener('click', () => runCloudAction(pullCloudBackup));
    $('cloudSync').addEventListener('click', () => runCloudAction(syncCloud));

    $('setProvider').addEventListener('change', () => {
      syncProviderFields();
      const def = PROVIDER_DEFAULTS[$('setProvider').value];
      if (def && !$('setModel').value) $('setModel').value = def.model;
      if (def && !$('setBaseUrl').value && def.baseUrl) $('setBaseUrl').value = def.baseUrl;
      $('testResult').textContent = '';
    });
    $('testBtn').addEventListener('click', async () => {
      // Apply current form values to a temporary settings object for the test
      const prev = { ...state.settings };
      Object.assign(state.settings, {
        provider: $('setProvider').value,
        model: $('setModel').value.trim(),
        baseUrl: $('setBaseUrl').value.trim(),
        apiKey: $('setApiKey').value.trim(),
      });
      const res = $('testResult');
      res.textContent = 'Testing…'; res.className = 'test-result';
      const out = await brain.testConnection();
      res.textContent = out.text;
      res.className = 'test-result ' + (out.ok ? 'ok' : 'err');
      Object.assign(state.settings, prev);
    });

    $('themeBtn').addEventListener('click', () => {
      state.settings.theme = state.settings.theme === 'light' ? 'dark' : 'light';
      save(); applyTheme();
    });
    $('menuBtn').addEventListener('click', () => $('sidebar').classList.add('open'));
    $('sidebarClose').addEventListener('click', () => $('sidebar').classList.remove('open'));

    $('exportBtn').addEventListener('click', () => {
      const c = activeConv();
      if (!c) return;
      const mdText = `# ${c.title}\n\n` + c.messages.map(m => `## ${m.role === 'user' ? 'You' : state.settings.name}\n\n${m.content}`).join('\n\n');
      download((c.title || 'conversation').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase() + '.md', mdText, 'text/markdown');
      showToast('Conversation exported.');
    });
    $('exportAllBtn').addEventListener('click', () => {
      download(`${(state.settings.name || 'axiom').toLowerCase()}-data.json`, JSON.stringify(state, null, 2), 'application/json');
      showToast('All data exported.');
    });
    $('importBtn').addEventListener('click', () => $('importFile').click());
    $('importFile').addEventListener('change', async () => {
      const file = $('importFile').files[0];
      $('importFile').value = '';
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { showToast('Choose a backup smaller than 5 MB.'); return; }
      try {
        const parsed = JSON.parse(await file.text());
        const imported = normalizeImportedState(parsed);
        if (!confirm('Replace your current conversations, tasks, memories, notes, and settings with this backup?')) return;
        stopSpeaking(); cancelVoiceInput();
        state = imported;
        if (!state.conversations.length) {
          const conv = { id: uid(), title: 'New conversation', createdAt: nowISO(), updatedAt: nowISO(), messages: [] };
          state.conversations.push(conv); state.activeId = conv.id;
        }
        brain.settings = state.settings;
        cloud.configure(state.settings);
        brain.fallbackCount = 0;
        save(); closeSettings(); renderAll();
        showToast(`Imported ${state.conversations.length} conversation${state.conversations.length === 1 ? '' : 's'} and ${state.documents.length} note${state.documents.length === 1 ? '' : 's'}.`);
      } catch (err) {
        showToast('Import failed: ' + err.message);
      }
    });
    $('resetBtn').addEventListener('click', () => {
      if (!confirm('Delete all conversations, tasks, memories, notes, and settings? This cannot be undone.')) return;
      stopSpeaking(); cancelVoiceInput();
      localStorage.removeItem(KEY);
      state = { settings: { ...DEFAULT_SETTINGS }, conversations: [], activeId: null, tasks: [], memories: [], documents: [], nextTaskId: 1, nextMemoryId: 1, nextDocumentId: 1, updatedAt: nowISO() };
      brain.settings = state.settings;
      cloud.configure(state.settings);
      cloud.writeSession(null);
      newConversation(); closeSettings();
      showToast('Everything reset.');
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeSettings(); $('sidebar').classList.remove('open'); }
    });
  }

  bind();
  if (!state.conversations.length) {
    state.conversations.push({ id: uid(), title: 'New conversation', createdAt: nowISO(), updatedAt: nowISO(), messages: [] });
    state.activeId = state.conversations[0].id;
    save();
  }
  renderAll();
})();
