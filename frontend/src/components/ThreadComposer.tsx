import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { postThread, type ThreadResponse } from '../api/thread.api';
import { errorMessage } from '../utility/errors';
import { getSpeechRecognition, type SpeechRec } from '../utility/speech';

interface Props {
  onSent: (response: ThreadResponse, content: string) => void;
}

function voiceErrorText(code: string): string | null {
  if (code === 'no-speech' || code === 'aborted') return null;
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return 'Microphone blocked. Allow it in your browser settings.';
  }
  if (code === 'network') return 'Voice dictation needs an internet connection.';
  return `Voice error: ${code}`;
}

export default function ThreadComposer({ onSent }: Props) {
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [showUrl, setShowUrl] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const SpeechCtor = useMemo(() => getSpeechRecognition(), []);

  // Grow the textarea with its content, up to a cap.
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, [text]);

  useEffect(() => () => recRef.current?.abort(), []);

  const attachedUrl = showUrl ? url.trim() : '';

  async function submit() {
    const content = text.trim();
    if (!content || sending) return;

    if (attachedUrl && !/^https?:\/\//i.test(attachedUrl)) {
      setError('The URL must start with http:// or https://');
      return;
    }

    recRef.current?.stop();
    setSending(true);
    setError(null);
    try {
      const response = await postThread({
        content,
        ...(attachedUrl ? { url: attachedUrl } : {}),
      });
      // Clear only after the server accepted it.
      setText('');
      setUrl('');
      setShowUrl(false);
      onSent(response, content);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  function toggleMic() {
    if (!SpeechCtor) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    setVoiceError(null);
    try {
      const rec = new SpeechCtor();
      rec.lang = navigator.language || 'en-US';
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (event) => {
        let chunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result && result.isFinal) chunk += result[0]?.transcript ?? '';
        }
        const spoken = chunk.trim();
        if (spoken) {
          setText((prev) => `${prev}${prev && !/\s$/.test(prev) ? ' ' : ''}${spoken}`);
        }
      };
      rec.onerror = (event) => setVoiceError(voiceErrorText(event.error));
      rec.onend = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      setVoiceError('Could not start voice dictation.');
    }
  }

  const banner = error ?? voiceError;

  return (
    <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 border-t border-line bg-bg px-4 pt-3 pb-3">
      {banner && (
        <p
          role="alert"
          className="mb-2 rounded-md border border-danger px-3 py-2 text-xs text-danger"
        >
          {banner}
        </p>
      )}

      {showUrl && (
        <input
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={url}
          readOnly={sending}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://..."
          aria-label="Page URL"
          className="mb-2 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-loki"
        />
      )}

      <div className="flex items-end gap-2">
        <textarea
          ref={areaRef}
          rows={1}
          value={text}
          readOnly={sending}
          maxLength={10_000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="Dump it here… (Ctrl/Cmd + Enter to send)"
          aria-label="Message"
          className="min-h-10 flex-1 resize-none rounded-xl border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-loki"
        />

        {SpeechCtor && (
          <button
            type="button"
            onClick={toggleMic}
            disabled={sending}
            aria-pressed={listening}
            aria-label={listening ? 'Stop voice dictation' : 'Start voice dictation'}
            className={`grid size-10 shrink-0 place-items-center rounded-xl border disabled:opacity-50 ${
              listening ? 'border-danger text-danger' : 'border-line text-fg hover:bg-loki-tint'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
            </svg>
          </button>
        )}

        <button
          type="button"
          onClick={() => void submit()}
          disabled={sending || text.trim() === ''}
          className="min-h-10 max-w-36 shrink-0 rounded-xl bg-loki px-3 py-1 text-center text-sm font-semibold leading-tight text-black disabled:opacity-50"
        >
          {sending ? (attachedUrl ? 'Reading page & checking rules…' : 'Thinking…') : 'Send'}
        </button>
      </div>

      <div className="mt-2 flex items-center justify-between text-xs text-muted">
        <button
          type="button"
          disabled={sending}
          onClick={() => setShowUrl((v) => !v)}
          className="rounded-md px-1 py-0.5 hover:text-fg disabled:opacity-50"
        >
          {showUrl ? '− URL' : '+ URL'}
        </button>
        {listening && <span className="text-danger">Listening…</span>}
      </div>
    </div>
  );
}