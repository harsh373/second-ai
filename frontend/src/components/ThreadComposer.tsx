import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { postThread, type ThreadResponse } from '../api/thread.api';
import { errorMessage } from '../utility/errors';
import { getSpeechRecognition, type SpeechRec } from '../utility/speech';

export interface ComposerHandle {
  prefill: (value: string) => void;
}

// What the Thread shows while the server is still working.
export interface PendingSend {
  content: string;
  hasUrl: boolean;
}

interface Props {
  onPending: (pending: PendingSend) => void;
  onFailed: () => void;
  onSent: (response: ThreadResponse, content: string) => void;
  ref?: Ref<ComposerHandle>;
}

function voiceErrorText(code: string): string | null {
  if (code === 'no-speech' || code === 'aborted') return null;
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return 'Microphone blocked. Allow it in your browser settings.';
  }
  if (code === 'network') return 'Voice dictation needs an internet connection.';
  return `Voice error: ${code}`;
}

export default function ThreadComposer({ onPending, onFailed, onSent, ref }: Props) {
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [showUrl, setShowUrl] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const lastPrefill = useRef('');
  const SpeechCtor = useMemo(() => getSpeechRecognition(), []);

  // A starter chip never overwrites something you typed yourself.
  useImperativeHandle(
    ref,
    () => ({
      prefill(value: string) {
        const previous = lastPrefill.current;
        lastPrefill.current = value;
        setText((current) => (!current.trim() || current === previous ? value : current));
        areaRef.current?.focus();
      },
    }),
    [],
  );

  // Grow the textarea with its content, up to a cap. Clearing the text shrinks it back.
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

    const sentUrl = attachedUrl;
    if (sentUrl && !/^https?:\/\//i.test(sentUrl)) {
      setError('The URL must start with http:// or https://');
      return;
    }

    recRef.current?.stop();
    setSending(true);
    setError(null);

    // Optimistic: clear the composer and show the pending turn right now.
    setText('');
    setUrl('');
    setShowUrl(false);
    onPending({ content, hasUrl: sentUrl !== '' });
    areaRef.current?.focus();

    try {
      const response = await postThread({
        content,
        ...(sentUrl ? { url: sentUrl } : {}),
      });
      onSent(response, content);
    } catch (err) {
      // Rollback: drop the pending turn and give everything back. Nothing is lost.
      onFailed();
      // If you already started the next message, the old one goes above it.
      setText((current) => (current.trim() ? `${content}\n\n${current}` : content));
      if (sentUrl) {
        setUrl((current) => (current.trim() ? current : sentUrl));
        setShowUrl(true);
      }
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
    <div className="sticky bottom-[calc(var(--nav-h)+0.5rem)] z-10 mb-2">
      {banner && (
        <p
          role="alert"
          className="liquid-glass mb-2 rounded-2xl border-danger px-4 py-2 text-[13px] text-danger"
        >
          {banner}
        </p>
      )}

      <div className="liquid-bar rounded-3xl p-1.5 focus-within:border-loki">
        {showUrl && (
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            aria-label="Page URL"
            className="block w-full bg-transparent px-3 py-2 text-base outline-none transition-all duration-150 ease-out starting:-translate-y-1 starting:opacity-0"
          />
        )}

        {/* Always mounted so screen readers announce it. */}
        <span
          role="status"
          className={listening ? 'block px-3 pt-1 text-[12px] text-danger' : 'sr-only'}
        >
          {listening ? 'Listening…' : ''}
        </span>

        <div className="flex items-end gap-0.5">
          <textarea
            ref={areaRef}
            rows={1}
            value={text}
            maxLength={10_000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Dump it here…"
            title="Ctrl/Cmd + Enter to send"
            aria-label="Message"
            className="block min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-base leading-6 outline-none"
          />

          <button
            type="button"
            aria-expanded={showUrl}
            aria-label={showUrl ? 'Remove URL' : 'Add URL'}
            onClick={() => setShowUrl((v) => !v)}
            className={`grid size-11 shrink-0 place-items-center rounded-full ${
              showUrl ? 'text-loki' : 'text-muted hover:text-fg'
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
              aria-hidden
            >
              <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
              <path d="M14 11a5 5 0 0 0-7.500-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
            </svg>
          </button>

          {SpeechCtor && (
            <button
              type="button"
              onClick={toggleMic}
              aria-pressed={listening}
              aria-label={listening ? 'Stop voice dictation' : 'Start voice dictation'}
              className={`grid size-11 shrink-0 place-items-center rounded-full ${
                listening ? 'bg-surface-2 text-danger' : 'text-muted hover:text-fg'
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
                aria-hidden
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
            aria-label="Send"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-loki text-black disabled:opacity-40"
          >
            {sending ? (
              <span className="size-4 animate-spin rounded-full border-2 border-black border-t-transparent" />
            ) : (
              <svg
                viewBox="0 0 24 24"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}