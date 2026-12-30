import React, { useState, useEffect } from 'react';

function emphasis(text) {
  return text.split(/\*\*([^*]+)\*\*/g).map((part, i) =>
    i % 2 ? <strong key={i}>{part}</strong> : part
  );
}

export default function Answer({ text, canCopy }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 2200);
    return () => clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(clean.replace(/\*\*([^*]+)\*\*/g, '$1').trim());
      setFeedback('Copied');
    } catch {
      setFeedback('Select text to copy');
    }
  }
  const clean = text.replace(/[ \t]*\[pages?\s+\d+(?:\s*[-,\u2013]\s*(?:page\s+)?\d+)*\]/gi, '');
  const blocks = [];
  let list;
  for (const line of clean.split('\n').map(s => s.trim())) {
    if (!line) continue;
    const item = line.match(/^([-*+\u2022]|\d+[.)])\s+(.+)/);
    if (item) {
      const type = /^\d/.test(item[1]) ? 'ol' : 'ul';
      if (list?.type !== type) {
        list = { type, items: [] };
        blocks.push(list);
      }
      list.items.push(item[2]);
    } else {
      list = null;
      blocks.push({ type: /^#{1,6}\s/.test(line) ? 'h3' : 'p', text: line.replace(/^#{1,6}\s+/, '') });
    }
  }
  return (
    <div className="answer">
      {blocks.map(({ type: Tag, items, text }, i) => (
        <Tag key={i}>
          {items ? items.map((item, j) => <li key={j}>{emphasis(item)}</li>) : emphasis(text)}
        </Tag>
      ))}
      {canCopy && (
        <button className="copy" onClick={copy} aria-live="polite">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1"/>
          </svg>
          {feedback || 'Copy'}
        </button>
      )}
    </div>
  );
}
