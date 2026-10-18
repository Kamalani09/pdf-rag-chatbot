import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';
import './App.css';

const API_URL = 'http://localhost:5000';

function App() {
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [pdfReady, setPdfReady] = useState(false);
  const [pdfName, setPdfName] = useState('');
  const [chunks, setChunks] = useState(0);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleFileChange = (e) => {
    setFile(e.target.files[0]);
  };

  const uploadPdf = async () => {
    if (!file) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await axios.post(`${API_URL}/upload`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (response.data.success) {
        setPdfReady(true);
        setPdfName(response.data.filename);
        setChunks(response.data.chunks_created);
        setMessages([{
          role: 'ai',
          content: `Document indexed — ${response.data.chunks_created} passages ready. Ask me anything found within it.`
        }]);
      } else {
        alert('Error: ' + response.data.error);
      }
    } catch (error) {
      alert('Upload failed. Make sure the backend is running on port 5000.');
    }
    setUploading(false);
  };

  const sendMessage = async () => {
    if (input.trim() === '' || loading || !pdfReady) return;
    const question = input.trim();
    setInput('');
    setMessages(prev => [...prev, { role: 'user', content: question }]);
    setLoading(true);

    try {
      const response = await axios.post(`${API_URL}/ask`, { question });
      if (response.data.success) {
        setMessages(prev => [...prev, { role: 'ai', content: response.data.answer }]);
      } else {
        setMessages(prev => [...prev, { role: 'ai', content: 'Error: ' + response.data.error }]);
      }
    } catch (error) {
      setMessages(prev => [...prev, { role: 'ai', content: 'Connection error. Is the backend running?' }]);
    }
    setLoading(false);
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="app">
      <div className="header">
        <div className="brand">
          <span className="mark">Archive</span>
          <span className="tagline">Document Q&amp;A</span>
        </div>
        <div>
          <span className="status-dot live"></span>
          <span className="status-text">connected</span>
        </div>
      </div>

      {pdfReady && (
        <div className="doc-chip show">
          <div className="doc-icon">⟔</div>
          <div className="doc-meta">
            <div className="doc-name">{pdfName}</div>
            <div className="doc-sub">{chunks} PASSAGES INDEXED</div>
          </div>
        </div>
      )}

      {!pdfReady && (
        <div className="upload-stage">
          <label className="desk-doc">
            <div className="lines">
              <div></div><div></div><div></div><div></div>
              <div></div><div></div><div></div><div></div>
            </div>
            <input type="file" accept=".pdf" onChange={handleFileChange} hidden />
          </label>

          <div className="upload-copy">
            <h2>Place a document on the desk</h2>
            <p>Upload a PDF and ask anything it contains.</p>
          </div>

          <div className="filename-preview">{file ? file.name : ''}</div>

          <button
            className="process-btn"
            onClick={uploadPdf}
            disabled={!file || uploading}
          >
            {uploading ? 'Reading…' : 'Read & Index'}
          </button>
        </div>
      )}

      {pdfReady && (
        <div className="chat-stage show">
          <div className="messages">
            {messages.map((msg, i) => (
              <div key={i} className={`msg ${msg.role}`}>
                <div className="msg-mark">{msg.role === 'ai' ? 'AI' : 'K'}</div>
                <div className="msg-body">
                  <div className="msg-label">{msg.role === 'ai' ? 'Archive' : 'You'}</div>
                  <div className="msg-text">{msg.content}</div>
                </div>
              </div>
            ))}

            {loading && (
              <div className="msg ai">
                <div className="msg-mark">AI</div>
                <div className="msg-body">
                  <div className="msg-label">Archive</div>
                  <div className="typing"><span></span><span></span><span></span></div>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <div className="input-bar">
            <div className="input-shell">
              <textarea
                rows={1}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyPress={handleKeyPress}
                placeholder="Ask something about this document…"
                disabled={loading}
              />
              <button
                className="send-btn"
                onClick={sendMessage}
                disabled={loading || input.trim() === ''}
              >
                →
              </button>
            </div>
            <div className="input-hint">ENTER TO SEND · SHIFT+ENTER FOR NEW LINE</div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;