// Aurora AI Voice Assistant
// Browser speech recognition + backend OpenRouter chat + speech synthesis.

const BACKEND_CHAT_URL = '/api/chat';
const BACKEND_TRANSCRIPT_URL = '/api/speech-transcripts';
const BACKEND_CHAT_SAVE_URL = '/api/chat-save';
const BACKEND_CHAT_HISTORY_URL = '/api/chat-history';
const BACKEND_CLEAR_CHAT_HISTORY_URL = '/api/chat-history';
const STORAGE_KEY = 'aurora_ai_voice_assistant_v1';

// Utility to generate a UUID-like conversation ID
function generateConversationId() {
  return `conv_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

const state = {
  recognition: null,
  recognizing: false,
  autoRestart: true,
  committedTranscript: '',
  conversation: [],
  lastAI: '',
  speaking: false,
  pending: false,
  pageSize: 8,
  currentPage: null,
  conversationId: null,
  chatHistory: [],
};

const dom = {
  startBtn: document.getElementById('startBtn'),
  stopBtn: document.getElementById('stopBtn'),
  sendBtn: document.getElementById('sendBtn'),
  speakBtn: document.getElementById('speakBtn'),
  clearBtn: document.getElementById('clearBtn'),
  clearAllBtn: document.getElementById('clearAllBtn'),
  input: document.getElementById('input'),
  chat: document.getElementById('chat'),
  micPulse: document.getElementById('micPulse'),
  listeningIndicator: document.getElementById('listeningIndicator'),
  typingIndicator: document.getElementById('typingIndicator'),
  speechStatus: document.getElementById('speechStatus'),
  aiStatus: document.getElementById('aiStatus'),
  voiceSelect: document.getElementById('voiceSelect'),
  rate: document.getElementById('rate'),
  newChatBtn: document.getElementById('newChatBtn'),
  pager: document.getElementById('pager'),
  historyBtn: document.getElementById('historyBtn'),
  historyModal: document.getElementById('historyModal'),
  historyList: document.getElementById('historyList'),
  closeHistoryBtn: document.getElementById('closeHistoryBtn'),
};

function init() {
  populateVoices();
  loadConversation();
  // Initialize conversation ID for current session
  state.conversationId = generateConversationId();
  setupRecognition();
  attachEvents();
  renderConversation();
}

function populateVoices() {
  const synth = window.speechSynthesis;

  const refresh = () => {
    const voices = synth.getVoices();
    const previous = localStorage.getItem(`${STORAGE_KEY}:voice`) || '';
    dom.voiceSelect.innerHTML = '';

    voices.forEach((voice) => {
      const option = document.createElement('option');
      option.value = voice.name;
      option.textContent = `${voice.name} (${voice.lang})${voice.default ? ' — default' : ''}`;
      dom.voiceSelect.appendChild(option);
    });

    if (previous && voices.some((voice) => voice.name === previous)) {
      dom.voiceSelect.value = previous;
    }
  };

  refresh();
  synth.onvoiceschanged = refresh;

  const savedRate = localStorage.getItem(`${STORAGE_KEY}:rate`);
  if (savedRate) {
    dom.rate.value = savedRate;
  }
}

function setupRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    dom.listeningIndicator.textContent = 'Speech recognition unsupported in this browser';
    dom.speechStatus.textContent = 'Speech: Unsupported';
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = navigator.language || 'en-US';

  recognition.onstart = () => {
    state.recognizing = true;
    dom.micPulse.classList.add('listening');
    dom.listeningIndicator.textContent = '● Listening...';
    dom.speechStatus.textContent = 'Speech: Listening';
  };

  recognition.onresult = (event) => {
    let finalTranscript = '';
    let interimTranscript = '';

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = (result[0].transcript || '').trim();
      if (!transcript) {
        continue;
      }

      if (result.isFinal) {
        finalTranscript += `${transcript} `;
      } else {
        interimTranscript += `${transcript} `;
      }
    }

    if (finalTranscript) {
      const committed = finalTranscript.trim();
      state.committedTranscript = state.committedTranscript
        ? `${state.committedTranscript} ${committed}`
        : committed;
      dom.input.value = state.committedTranscript;
      autoResizeInput();
      void storeSpeechTranscript(committed);
    }

    dom.input.placeholder = interimTranscript.trim() || 'Speak or type your prompt...';
  };

  recognition.onerror = (event) => {
    console.error('[Aurora] recognition error', event);
    const errorMessageMap = {
      'network': 'Speech: Network error',
      'no-speech': 'Speech: No speech detected',
      'audio-capture': 'Speech: Microphone unavailable',
      'not-allowed': 'Speech: Permission denied',
      'service-not-allowed': 'Speech: Service not allowed',
      'aborted': 'Speech: Aborted',
    };

    dom.listeningIndicator.textContent = errorMessageMap[event.error] || `Speech: ${event.error || 'Error'}`;
    dom.speechStatus.textContent = 'Speech: Error';

    if (event.error === 'not-allowed' || event.error === 'audio-capture') {
      state.autoRestart = false;
    }
  };

  recognition.onend = () => {
    state.recognizing = false;
    dom.micPulse.classList.remove('listening');
    dom.listeningIndicator.textContent = '● Idle';
    dom.speechStatus.textContent = 'Speech: Idle';

    if (state.autoRestart) {
      setTimeout(() => {
        if (!state.recognizing) {
          try {
            recognition.start();
          } catch (error) {
            console.warn('[Aurora] recognition restart failed', error);
          }
        }
      }, 300);
    }
  };

  state.recognition = recognition;
}

function attachEvents() {
  dom.startBtn.addEventListener('click', startRecognition);
  dom.stopBtn.addEventListener('click', stopRecognition);
  dom.sendBtn.addEventListener('click', sendPromptToLLM);
  dom.speakBtn.addEventListener('click', speakLatestAnswer);
  dom.clearBtn.addEventListener('click', clearCurrentChat);
  if (dom.clearAllBtn) dom.clearAllBtn.addEventListener('click', clearAllChats);
  if (dom.newChatBtn) dom.newChatBtn.addEventListener('click', newChat);
  if (dom.historyBtn) dom.historyBtn.addEventListener('click', openHistoryModal);
  if (dom.closeHistoryBtn) dom.closeHistoryBtn.addEventListener('click', closeHistoryModal);
  if (dom.historyModal) {
    dom.historyModal.addEventListener('click', (e) => {
      if (e.target === dom.historyModal) closeHistoryModal();
    });
  }

  dom.rate.addEventListener('input', () => {
    localStorage.setItem(`${STORAGE_KEY}:rate`, dom.rate.value);
  });

  dom.voiceSelect.addEventListener('change', () => {
    localStorage.setItem(`${STORAGE_KEY}:voice`, dom.voiceSelect.value);
  });

  dom.input.addEventListener('input', () => {
    autoResizeInput();
  });

  dom.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendPromptToLLM();
    }
  });

  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.code === 'Space') {
      event.preventDefault();
      if (state.recognizing) {
        stopRecognition();
      } else {
        startRecognition();
      }
    }

    if (event.key === 'Escape') {
      stopRecognition();
      window.speechSynthesis.cancel();
      closeHistoryModal();
    }
  });
}

function newChat() {
  const confirmed = true; // could add confirm() if desired
  if (!confirmed) return;
  // Reset conversation to start fresh
  state.conversation = [];
  state.committedTranscript = '';
  state.lastAI = '';
  state.currentPage = null;
  // Generate new conversation ID for next chat session
  state.conversationId = generateConversationId();
  dom.chat.innerHTML = '';
  dom.input.value = '';
  dom.aiStatus.textContent = 'AI: New chat';
  saveConversation();
  savePage();
  autoResizeInput();
  renderConversation();
}

function clearCurrentChat() {
  state.conversation = [];
  state.committedTranscript = '';
  state.lastAI = '';
  state.currentPage = null;
  dom.chat.innerHTML = '';
  dom.input.value = '';
  dom.typingIndicator.textContent = '';
  dom.aiStatus.textContent = 'AI: Idle';
  saveConversation();
  savePage();
  autoResizeInput();
  renderConversation();
}

async function clearAllChats() {
  const confirmed = window.confirm('Clear all saved chats from history? This will remove the chat history stored in the database.');
  if (!confirmed) {
    return;
  }

  try {
    const response = await fetch(BACKEND_CLEAR_CHAT_HISTORY_URL, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || payload.details || `Request failed with ${response.status}`);
    }

    clearCurrentChat();
    state.chatHistory = [];
    if (dom.historyList) {
      dom.historyList.innerHTML = '<div class="history-empty">All chats cleared</div>';
    }
    dom.aiStatus.textContent = 'AI: History cleared';
  } catch (error) {
    console.error('[Aurora] failed to clear all chats', error);
    dom.aiStatus.textContent = 'AI: Failed to clear history';
  }
}

async function startRecognition() {
  if (!state.recognition || state.recognizing) {
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());

    state.autoRestart = true;
    state.recognition.start();
  } catch (error) {
    console.error('[Aurora] microphone permission error', error);
    dom.listeningIndicator.textContent = 'Microphone access denied';
    dom.speechStatus.textContent = 'Speech: Permission Denied';
    state.autoRestart = false;
  }
}

function stopRecognition() {
  if (!state.recognition) {
    return;
  }

  state.autoRestart = false;
  try {
    state.recognition.stop();
  } catch (error) {
    console.warn('[Aurora] stop recognition failed', error);
  }
}

async function sendPromptToLLM() {
  const prompt = dom.input.value.trim();
  if (!prompt || state.pending) {
    return;
  }

  const historyBeforePrompt = state.conversation.map((entry) => ({
    role: entry.role,
    content: entry.content,
  }));

  addMessage('user', prompt);
  state.conversation.push({ role: 'user', content: prompt, ts: Date.now() });
  saveConversation();

  dom.input.value = '';
  state.committedTranscript = '';
  autoResizeInput();

  state.pending = true;
  setUiBusy(true);
  dom.typingIndicator.textContent = 'AI is thinking...';
  dom.typingIndicator.classList.add('active');
  dom.aiStatus.textContent = 'AI: Thinking';

  try {
    const response = await fetch(BACKEND_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: prompt,
        history: historyBeforePrompt,
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || payload.details || `Request failed with ${response.status}`);
    }

    const answer = normalizeAssistantText((payload.reply || '').trim());
    if (!answer) {
      throw new Error('Empty response from the model');
    }

    state.lastAI = answer;
    state.conversation.push({ role: 'assistant', content: answer, ts: Date.now() });
    // after pushing, jump to the last page so user sees the newest messages
    const total = Math.max(1, Math.ceil(state.conversation.length / state.pageSize));
    state.currentPage = total;
    addMessage('assistant', answer);
    saveConversation();
    // Save to database when Send is clicked
    void saveChatExchange(prompt, answer, payload.model || 'unknown');
    dom.aiStatus.textContent = `AI: ${payload.model || 'Ready'}`;
  } catch (error) {
    console.error('[Aurora] send prompt failed', error);
    addMessage('assistant', `Error: ${error.message}`);
    state.lastAI = '';
    dom.aiStatus.textContent = 'AI: Error';
  } finally {
    state.pending = false;
    dom.typingIndicator.textContent = '';
    dom.typingIndicator.classList.remove('active');
    setUiBusy(false);
    savePage();
    renderPager();
  }
}

function detectSpeechLanguage(text) {
  if (/[\u0B80-\u0BFF]/.test(text)) {
    return 'ta-IN';
  }

  if (/[\u0C80-\u0CFF]/.test(text)) {
    return 'kn-IN';
  }

  return navigator.language || 'en-US';
}

function pickVoiceForLanguage(voices, selectedVoiceName, languageCode) {
  if (!voices.length) {
    return null;
  }

  const selected = voices.find((item) => item.name === selectedVoiceName) || null;
  const wantedPrefix = String(languageCode || '').toLowerCase().split('-')[0];

  if (selected && selected.lang && selected.lang.toLowerCase().startsWith(wantedPrefix)) {
    return selected;
  }

  const languageMatch = voices.find((item) => item.lang && item.lang.toLowerCase().startsWith(wantedPrefix));
  if (languageMatch) {
    return languageMatch;
  }

  return selected || voices[0];
}

function speakLatestAnswer() {
  const text = state.lastAI.trim();
  if (!text) {
    dom.aiStatus.textContent = 'AI: No response to speak';
    return;
  }

  const speechText = toSpeechText(text);
  if (!speechText) {
    dom.aiStatus.textContent = 'AI: No response to speak';
    return;
  }

  const synth = window.speechSynthesis;
  if (synth.speaking) {
    synth.cancel();
  }

  const utterance = new SpeechSynthesisUtterance(speechText);
  const languageCode = detectSpeechLanguage(speechText);
  const selectedVoice = dom.voiceSelect.value;
  const voices = synth.getVoices();
  const voice = pickVoiceForLanguage(voices, selectedVoice, languageCode);

  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang || languageCode;
  } else {
    utterance.lang = languageCode;
  }

  utterance.rate = Number(dom.rate.value) || 1;
  utterance.onstart = () => {
    state.speaking = true;
    dom.aiStatus.textContent = 'AI: Speaking';
    dom.micPulse.classList.add('speaking');
  };
  utterance.onend = () => {
    state.speaking = false;
    if (!state.pending) {
      dom.aiStatus.textContent = 'AI: Ready';
    }
    dom.micPulse.classList.remove('speaking');
  };
  utterance.onerror = (event) => {
    console.error('[Aurora] speech synthesis error', event);
    state.speaking = false;
    dom.aiStatus.textContent = 'AI: Speech error';
    dom.micPulse.classList.remove('speaking');
  };

  synth.speak(utterance);
}

function addMessage(role, text) {
  const message = document.createElement('article');
  message.className = `message ${role === 'user' ? 'message-user' : 'message-ai'}`;
  const displayText = role === 'assistant' ? normalizeAssistantText(text) : text;
  message.innerHTML = `
    <div>${role === 'assistant' ? renderMarkdown(displayText) : escapeHtml(displayText).replace(/\n/g, '<br/>')}</div>
    <span class="message-meta">${formatTime(new Date())}</span>
  `;
  dom.chat.appendChild(message);
  dom.chat.scrollTop = dom.chat.scrollHeight;
}

function renderConversation() {
  dom.chat.innerHTML = '';
  // pagination: determine page to show
  const totalPages = Math.max(1, Math.ceil(state.conversation.length / state.pageSize));
  if (!state.currentPage || state.currentPage < 1 || state.currentPage > totalPages) {
    state.currentPage = totalPages; // default to last (newest)
  }

  const start = (state.currentPage - 1) * state.pageSize;
  const pageSlice = state.conversation.slice(start, start + state.pageSize);
  pageSlice.forEach((entry) => addMessage(entry.role, entry.content));
  renderPager();
  if (state.conversation.length) {
    const lastAssistant = [...state.conversation].reverse().find((entry) => entry.role === 'assistant');
    state.lastAI = lastAssistant ? lastAssistant.content : '';
  }
}

function renderPager() {
  if (!dom.pager) return;
  dom.pager.innerHTML = '';
  const totalPages = Math.max(1, Math.ceil(state.conversation.length / state.pageSize));
  if (totalPages <= 1) {
    dom.pager.style.display = 'none';
    return;
  }
  dom.pager.style.display = 'flex';

  for (let i = 1; i <= totalPages; i += 1) {
    const btn = document.createElement('button');
    btn.textContent = String(i);
    btn.className = i === state.currentPage ? 'active' : '';
    btn.addEventListener('click', () => {
      state.currentPage = i;
      savePage();
      renderConversation();
    });
    dom.pager.appendChild(btn);
  }

  if (totalPages > 1) {
    const endBtn = document.createElement('button');
    endBtn.textContent = 'End';
    endBtn.className = 'end';
    endBtn.addEventListener('click', () => {
      state.currentPage = totalPages;
      savePage();
      renderConversation();
    });
    dom.pager.appendChild(endBtn);
  }
}

function savePage() {
  try {
    localStorage.setItem(`${STORAGE_KEY}:page`, String(state.currentPage || ''));
  } catch (e) {
    /* ignore */
  }
}

async function storeSpeechTranscript(text) {
  const transcript = String(text || '').trim();
  if (!transcript) {
    return;
  }

  try {
    const response = await fetch(BACKEND_TRANSCRIPT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: transcript,
        response: state.lastAI || '',
        source: 'speech_recognition',
        language: navigator.language || 'en-US',
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || payload.details || `Request failed with ${response.status}`);
    }

    console.log('[Aurora] transcript stored', payload);
  } catch (error) {
    console.error('[Aurora] failed to store transcript', error);
  }
}

async function saveChatExchange(userMessage, aiResponse, model) {
  const userMsg = String(userMessage || '').trim();
  const aiMsg = String(aiResponse || '').trim();
  if (!userMsg || !aiMsg || !state.conversationId) {
    return;
  }

  try {
    const response = await fetch(BACKEND_CHAT_SAVE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        conversation_id: state.conversationId,
        user_message: userMsg,
        ai_response: aiMsg,
        model: model || '',
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || payload.details || `Request failed with ${response.status}`);
    }

    console.log('[Aurora] chat exchange saved to DB', payload);
  } catch (error) {
    console.error('[Aurora] failed to save chat exchange to DB', error);
  }
}

async function loadChatHistory() {
  try {
    const response = await fetch(BACKEND_CHAT_HISTORY_URL, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || payload.details || `Request failed with ${response.status}`);
    }

    state.chatHistory = payload.history || [];
    console.log('[Aurora] chat history loaded', state.chatHistory);
    return state.chatHistory;
  } catch (error) {
    console.error('[Aurora] failed to load chat history', error);
    return [];
  }
}

async function openHistoryModal() {
  if (!dom.historyModal) return;
  dom.historyModal.style.display = 'flex';
  // Load history and display
  await displayChatHistory();
}

function closeHistoryModal() {
  if (dom.historyModal) {
    dom.historyModal.style.display = 'none';
  }
}

async function displayChatHistory() {
  if (!dom.historyList) return;
  dom.historyList.innerHTML = '';

  // Load history from backend
  const history = await loadChatHistory();

  if (!history || history.length === 0) {
    dom.historyList.innerHTML = '<div class="history-empty">No chat history found</div>';
    return;
  }

  // Group by date_key (date-wise grouping)
  const grouped = {};
  history.forEach((item) => {
    const dateKey = item.date_key || 'unknown';
    const dateLabel = item.date_group || 'Unknown';
    if (!grouped[dateKey]) {
      grouped[dateKey] = {
        label: dateLabel,
        messages: []
      };
    }
    grouped[dateKey].messages.push(item);
  });

  // Display grouped by date (maintaining order from backend which is DESC by created_at)
  Object.entries(grouped).forEach(([dateKey, dateGroup]) => {
    // Add date header
    const dateHeaderDiv = document.createElement('div');
    dateHeaderDiv.style.marginBottom = '8px';
    dateHeaderDiv.style.marginTop = '16px';
    dateHeaderDiv.style.paddingBottom = '8px';
    dateHeaderDiv.style.borderBottom = '2px solid rgba(0, 255, 200, 0.3)';
    dateHeaderDiv.innerHTML = `<div style="font-weight: 600; color: #00ffc8; font-size: 14px;">${escapeHtml(dateGroup.label)} (${dateGroup.messages.length} messages)</div>`;
    dom.historyList.appendChild(dateHeaderDiv);

    // Add messages for this date
    dateGroup.messages.forEach((msg) => {
      const item = document.createElement('div');
      item.className = 'history-item';
      const timestamp = msg.created_at
        ? new Date(msg.created_at).toLocaleString()
        : 'Unknown time';

      item.innerHTML = `
        <div class="history-item-header">
          <span class="history-item-model">${escapeHtml(msg.model || 'Unknown Model')}</span>
          <span>${timestamp}</span>
        </div>
        <div class="history-item-user">
          <strong>You:</strong> ${escapeHtml(msg.user_message)}
        </div>
        <div class="history-item-ai">
          <strong>Aurora:</strong> ${escapeHtml(msg.ai_response)}
        </div>
      `;
      dom.historyList.appendChild(item);
    });
  });
}

function saveConversation() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.conversation));
}

function loadConversation() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    state.conversation = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(state.conversation)) {
      state.conversation = [];
    }
    // restore pagination state if available
    const pageRaw = localStorage.getItem(`${STORAGE_KEY}:page`);
    if (pageRaw) {
      const p = parseInt(pageRaw, 10);
      if (!Number.isNaN(p) && p > 0) state.currentPage = p;
    }
  } catch (error) {
    console.warn('[Aurora] failed to load conversation', error);
    state.conversation = [];
  }
}

function setUiBusy(isBusy) {
  dom.sendBtn.disabled = isBusy;
  dom.startBtn.disabled = isBusy;
  dom.stopBtn.disabled = false;
  dom.speakBtn.disabled = !state.lastAI.trim();
}

function autoResizeInput() {
  dom.input.style.height = 'auto';
  dom.input.style.height = `${Math.max(dom.input.scrollHeight, 120)}px`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
    .replace(/\n/g, '<br/>');
}

function latexToReadable(value) {
  let text = String(value || '');

  // Remove LaTeX math delimiters while preserving content.
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, '$1');
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, '$1');
  text = text.replace(/^\s*\\\[\s*$/gm, '');
  text = text.replace(/^\s*\\\]\s*$/gm, '');
  text = text.replace(/^\s*\\\(\s*$/gm, '');
  text = text.replace(/^\s*\\\)\s*$/gm, '');

  // Convert common fraction forms first.
  text = text.replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)');
  text = text.replace(/\\sqrt\s*\{([^{}]+)\}/g, 'sqrt($1)');

  // Remove common wrapper commands.
  text = text.replace(/\\(?:mathbf|mathrm|text|boxed|displaystyle|overline|underline|vec|hat|bar|tilde)\s*\{([^{}]+)\}/g, '$1');

  // Replace common symbols/operators.
  const replacements = {
    '\\cdot': ' dot ',
    '\\times': ' times ',
    '\\approx': ' approximately ',
    '\\neq': ' not equal to ',
    '\\leq': ' <= ',
    '\\geq': ' >= ',
    '\\pm': ' plus/minus ',
    '\\mp': ' minus/plus ',
    '\\to': ' -> ',
    '\\infty': ' infinity ',
    '\\varepsilon': ' epsilon ',
    '\\epsilon': ' epsilon ',
    '\\theta': ' theta ',
    '\\alpha': ' alpha ',
    '\\beta': ' beta ',
    '\\gamma': ' gamma ',
    '\\Delta': ' Delta ',
    '\\delta': ' delta ',
    '\\pi': ' pi ',
    '\\mu': ' mu ',
    '\\lambda': ' lambda ',
    '\\rho': ' rho ',
    '\\sigma': ' sigma ',
  };
  Object.entries(replacements).forEach(([from, to]) => {
    text = text.replace(new RegExp(from, 'g'), to);
  });

  // Remove spacing commands and escaped braces/parens left by LaTeX.
  text = text.replace(/\\[,;!]/g, ' ');
  text = text.replace(/\\([{}()[\]])/g, '$1');

  // Remove any remaining command marker while keeping token text (e.g. \mathbf ->mathbf).
  text = text.replace(/\\([a-zA-Z]+)/g, '$1');

  return text;
}

function normalizeAssistantText(value) {
  let text = latexToReadable(String(value || '').replace(/\r\n/g, '\n'));
  text = text.replace(/[ \t]+\n/g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function toSpeechText(value) {
  let text = normalizeAssistantText(value);
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/\*([^*]+)\*/g, '$1');
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/^\s*[-*•]\s+/gm, '');
  text = text.replace(/^\s*\d+[.)]\s+/gm, '');
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
  text = text.replace(/[ \t]*\n[ \t]*/g, '. ');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function renderMarkdown(value) {
  const lines = String(value || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let listMode = null;
  let listItems = [];
  let codeMode = false;
  let codeLines = [];

  const flushList = () => {
    if (!listMode || listItems.length === 0) {
      listMode = null;
      listItems = [];
      return;
    }
    const tag = listMode === 'ol' ? 'ol' : 'ul';
    blocks.push(`<${tag}>${listItems.map((item) => `<li>${item}</li>`).join('')}</${tag}>`);
    listMode = null;
    listItems = [];
  };

  const flushCode = () => {
    if (!codeMode) return;
    blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    codeMode = false;
    codeLines = [];
  };

  const inlineFormat = (text) => {
    let output = escapeHtml(text);
    output = output.replace(/`([^`]+)`/g, '<code>$1</code>');
    output = output.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    output = output.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    return output;
  };

  lines.forEach((line) => {
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      if (codeMode) {
        flushCode();
      } else {
        flushList();
        codeMode = true;
      }
      return;
    }

    if (codeMode) {
      codeLines.push(line);
      return;
    }

    if (!trimmed) {
      flushList();
      blocks.push('<p></p>');
      return;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      flushList();
      const level = headingMatch[1].length;
      blocks.push(`<h${level}>${inlineFormat(headingMatch[2])}</h${level}>`);
      return;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (listMode !== 'ul') {
        flushList();
        listMode = 'ul';
      }
      listItems.push(inlineFormat(bulletMatch[1]));
      return;
    }

    const orderedMatch = trimmed.match(/^\d+[.)]\s+(.*)$/);
    if (orderedMatch) {
      if (listMode !== 'ol') {
        flushList();
        listMode = 'ol';
      }
      listItems.push(inlineFormat(orderedMatch[1]));
      return;
    }

    flushList();
    blocks.push(`<p>${inlineFormat(trimmed)}</p>`);
  });

  flushCode();
  flushList();

  return blocks.join('');
}

function formatTime(date) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

document.addEventListener('DOMContentLoaded', init);

window.Aurora = {
  startRecognition,
  stopRecognition,
  sendPromptToLLM,
  speakLatestAnswer,
  clearCurrentChat,
  newChat,
  loadChatHistory,
  openHistoryModal,
  closeHistoryModal,
  displayChatHistory,
};
