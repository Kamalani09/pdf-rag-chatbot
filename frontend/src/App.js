import Answer from './Answer';
import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';
import './App.css';

const API_URL = process.env.REACT_APP_API_URL ?? (process.env.NODE_ENV === 'development' ? 'http://localhost:5000' : '');

function App() {
  const [dark, setDark] = useState(() => localStorage.getItem('archive-theme') === 'dark');
  const token = useRef(null);
  const sessionHeaders = () => ({ Authorization: 'Bearer ' + token.current });
  const editor = useRef(null);
  const follow = useRef(true);

  const [error, setError] = useState("");
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [pdfReady, setPdfReady] = useState(false);
  const [pdfName, setPdfName] = useState('');
  const [chunks, setChunks] = useState(0);
  const [suggestions, setSuggestions] = useState([]);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const picker = useRef(null);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    localStorage.setItem('archive-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    const box = editor.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = box.scrollHeight + 'px';
  }, [input]);

  useEffect(() => {
    if (follow.current) messagesEndRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages, loading]);

  const choose = candidate => {
    if (!candidate || uploading) return;
    const valid = /\.pdf$/i.test(candidate.name);
    setError(valid ? '' : 'Choose a PDF file.');
    setFile(valid ? candidate : null);
  };

  const uploadPdf = async () => {
    if (!file) return;
    setError("");
    follow.current = true;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await axios.post(`${API_URL}/upload`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (response.data.success && response.data.token) {
        token.current = response.data.token;
        setPdfReady(true);
        setPdfName(response.data.filename);
        setChunks(response.data.chunks_created);
        setSuggestions(response.data.suggestions || []);

        const initialContent = response.data.summary || 'Your document is ready.';

        setMessages([{
          role: 'ai',
          content: initialContent,
          sources: []
        }]);
      } else {
        setError(response.data.error || 'Session unavailable. Please reload.');
      }
    } catch (error) {
      setError(error.response?.data?.error || 'Upload failed. Check the backend connection and try again.');
    }
    setUploading(false);
  };

  const resetDocument = async () => {
    if (loading) return;
    setLoading(true);
    try {
      await axios.post(`${API_URL}/reset`, {}, { headers: sessionHeaders() });
    } catch {
      setError('Could not close this session. Try switching again.');
      return;
    } finally {
      setLoading(false);
    }
    token.current = null;
    setError('');
    setPdfReady(false);
    setFile(null);
    setPdfName('');
    setChunks(0);
    setSuggestions([]);
    setMessages([]);
    setInput('');
  };

  const sendMessage = async (questionText = null) => {
    const question = (questionText || input).trim();
    if (question === '' || loading || !pdfReady) return;

    follow.current = true;
    setInput('');
    // Remove suggestion chips once the conversation starts
    if (suggestions.length > 0) {
      setSuggestions([]);
    }

    // Format chat history for conversational memory
    const historyPayload = messages.slice(1).filter(m => !m.failed).slice(-4).map(m => ({
      role: m.role === 'ai' ? 'assistant' : 'user',
      content: m.content.slice(0, 4000)
    }));

    // Append user question and placeholder for AI streaming answer
    setMessages(prev => [
      ...prev,
      { role: 'user', content: question },
      { role: 'ai', content: '', sources: [], streaming: true }
    ]);
    setLoading(true);

    try {
      // Try streaming response first
      const response = await fetch(`${API_URL}/ask-stream`, {
        method: 'POST',
        headers: { ...sessionHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, history: historyPayload })
      });

      if ([400, 401, 413, 429, 503].includes(response.status)) {
        const body = await response.json().catch(() => ({}));
        setMessages(prev => [...prev.slice(0, -1), {
          role: 'ai', failed: true,
          content: body.error || 'Request unavailable. Please try again later.'
        }]);
        setLoading(false);
        return;
      }
      if (!response.ok || !response.body) {
        throw new Error('Streaming failed, falling back to standard response');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedText = '';
      let pending = '';
      let complete = false;

      const updateCurrentAIMessage = (newContent, newSources, isDone) => {
        setMessages(prev => {
          const updated = [...prev];
          const lastIdx = updated.length - 1;
          if (lastIdx < 0) return updated;
          updated[lastIdx] = {
            ...updated[lastIdx],
            content: newContent !== null ? newContent : updated[lastIdx].content,
            sources: newSources !== null ? newSources : updated[lastIdx].sources,
            streaming: !isDone
          };
          return updated;
        });
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        pending += decoder.decode(value, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop();

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim();
            if (!dataStr) continue;
            {
              const data = JSON.parse(dataStr);
              if (data.type === 'metadata') {
                updateCurrentAIMessage(null, data.sources || [], false);
              } else if (data.type === 'token') {
                accumulatedText += data.token;
                updateCurrentAIMessage(accumulatedText, null, false);
              } else if (data.type === 'done') {
                complete = true;
                updateCurrentAIMessage(null, null, true);
              } else if (data.type === 'error') {
                throw new Error('Stream failed');
              }
            }
          }
        }
      }
      if (!complete || !accumulatedText.trim()) throw new Error('Incomplete reply');
    } catch (err) {
      // Fallback to standard non-streaming /ask endpoint
      try {
        const res = await axios.post(`${API_URL}/ask`, {
          question,
          history: historyPayload
        }, { headers: sessionHeaders() });
        if (res.data.success) {
          setMessages(prev => {
            const updated = [...prev];
            const lastIdx = updated.length - 1;
            updated[lastIdx] = {
              role: 'ai',
              content: res.data.answer,
              sources: res.data.sources || [],
              streaming: false
            };
            return updated;
          });
        }
      } catch (fallbackErr) {
        setMessages(prev => {
          const updated = [...prev];
          const lastIdx = updated.length - 1;
          updated[lastIdx] = {
            role: 'ai',
            failed: true,
            content: fallbackErr.response?.data?.error || (fallbackErr.response?.status === 401
              ? 'This session expired. Select Switch PDF and upload your document again.'
              : 'Could not generate an answer. Check the backend and model connection, then try again.'),
            sources: [],
            streaming: false
          };
          return updated;
        });
      }
    }

    setLoading(false);
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className={dark ? "app dark" : "app"}>
      <div className="header">
        <div className="brand">
          <span className="mark">Archive</span>
          <span className="tagline">PDF workspace</span>
        </div>
        <div className="header-actions">
          <button className="theme" aria-label={dark ? 'Use light mode' : 'Use dark mode'}
            onClick={() => setDark(!dark)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              {dark ? <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>
                : <path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>}
            </svg>
          </button>
          {pdfReady && (
            <button disabled={loading} className="reset-btn" onClick={resetDocument} title="Upload a different document">
              Switch PDF
            </button>
          )}

        </div>
      </div>

      {pdfReady && (
        <div className="doc-chip show">
          <div className="doc-icon">PDF</div>
          <div className="doc-meta">
            <div className="doc-name">{pdfName}</div>
            <div className="doc-sub">{chunks} passages indexed</div>
          </div>
        </div>
      )}

      {!pdfReady && (
        <main className="upload-stage">
          <div className="paper" aria-hidden="true"><b>PDF</b><i/><i/><i/><i/></div>
          <h1>Ask your PDF anything</h1>
          <p>Start with a summary, then ask about the details that matter to you.</p>
          <div className="drop" onDragOver={e => e.preventDefault()}
            onDrop={e => {e.preventDefault(); choose(e.dataTransfer.files[0]);}}>
            <input ref={picker} type="file" accept=".pdf" hidden
              onChange={e => { choose(e.target.files[0]); e.target.value = ''; }} />
            {file && <strong>{file.name}</strong>}
            <button disabled={uploading} onClick={file ? uploadPdf : () => picker.current.click()}>
              {uploading ? 'Reading document...' : file ? 'Open document' : 'Choose PDF'}
            </button>
            {file ? <button className="change" disabled={uploading} onClick={() => picker.current.click()}>Choose another file</button>
              : <span>or drop a PDF here</span>}
            {error && <span role="alert">{error}</span>}
          </div>
          <small>PDF passages and recent chat are sent to Groq. Sessions expire after 30 minutes idle or 2 hours total. Reloading closes access.</small>
        </main>
      )}

      {pdfReady && (
        <div className="chat-stage show">
          <div className="messages" onScroll={({currentTarget: box}) => {
            follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 70;
          }}>
            {messages.map((msg, i) => (
              <div key={i} className={`msg ${msg.role}`}>
                <div className="msg-body">
                  <div className="msg-label">{msg.role === 'ai' ? i === 0 ? 'Document overview' : 'Archive' : 'You'}</div>

                  {msg.role === 'ai' ? (
                    <Answer canCopy={!msg.streaming && !msg.failed} text={msg.content || 'Searching your PDF...'} />
                  ) : (
                    <div className="msg-text">{msg.content}</div>
                  )}
                </div>
              </div>
            ))}

            {/* Feature 2: Clickable Suggestion Chips */}
            {suggestions.length > 0 && (
              <div className="suggestions-box">
                <div className="suggestions-header">SUGGESTED QUESTIONS</div>
                <div className="suggestions-list">
                  {suggestions.map((q, idx) => (
                    <button
                      key={idx}
                      className="suggestion-chip"
                      onClick={() => sendMessage(q)}
                      disabled={loading}
                    >
                      <span className="chip-spark">✦</span> {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          <div className="input-bar">
            {error && <div role="alert">{error}</div>}
            <div className="input-shell">
              <textarea
                ref={editor}
                maxLength={2000}
                rows={1}
                value={input}
                onChange={e => setInput(e.target.value)}
                aria-label="Ask a question" onKeyDown={handleKeyPress}
                placeholder="Ask about your PDF..."
                disabled={loading}
              />
              <button
                className="send-btn"
                onClick={() => sendMessage()}
                disabled={loading || input.trim() === ''}
              >
                Send <span aria-hidden="true">&uarr;</span>
              </button>
            </div>
            <div className="input-hint">Enter to send &middot; Shift + Enter for a new line</div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
