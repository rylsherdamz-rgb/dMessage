'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, CheckCheck, File, Download, Loader2, LockOpen, KeyRound } from 'lucide-react';
import { motion } from 'framer-motion';
import { Avatar } from '@/components/ui/Avatar';
import { useProfile } from '@/hooks/useProfile';
import { bodyQuery, type MessageData } from '@/hooks/useMessages';
import { isCid, type FileRef } from '@/lib/crypto';
import { displayName } from '@/lib/registry';
import { relativeTime } from '@/lib/time';
import { downloadBlob, fetchLegacyPayload, getIpfsUrl } from '@/lib/ipfs';

/**
 * Image types safe to render. The type comes from this list, never from the
 * sender, and SVG is excluded because it can carry script.
 */
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

function imageType(filename?: string): string | undefined {
  return IMAGE_TYPES[filename?.split('.').pop()?.toLowerCase() ?? ''];
}

const MAX_SHOWN = 10_000;

interface MessageBubbleProps {
  message: MessageData;
  isOwn: boolean;
  index: number;
}

export function MessageBubble({ message, isOwn, index }: MessageBubbleProps) {
  const { sender, timestamp, read, state } = message;
  const { data: senderProfile } = useProfile(sender);
  const name = displayName(sender, senderProfile);

  // Long messages and attachments live on IPFS behind an encrypted pointer.
  const pointer = message.body?.p;
  const resolved = useQuery(bodyQuery(pointer));
  const body = pointer ? resolved.data : message.body;

  // Messages from before encryption shipped may be a bare CID of public JSON.
  const legacyCid = state === 'plain' && isCid(message.content) ? message.content : null;
  const legacy = useQuery({
    queryKey: ['legacy-payload', legacyCid],
    enabled: !!legacyCid,
    queryFn: () => fetchLegacyPayload(legacyCid!),
    staleTime: Infinity,
  });

  const loading = (!!pointer && resolved.isPending) || (!!legacyCid && legacy.isPending);
  const failed = (!!pointer && resolved.isError) || (!!legacyCid && legacy.isError);
  const text = state === 'plain' ? (legacyCid ? legacy.data?.t : message.content) : body?.t;
  const [expanded, setExpanded] = useState(false);
  // A peer can send megabytes of text, which would freeze the page.
  const shown = expanded ? text : text?.slice(0, MAX_SHOWN);
  const timeStr = relativeTime(timestamp);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15, delay: Math.min(index, 10) * 0.02 }}
      className={`flex max-w-[88%] items-end gap-1.5 sm:max-w-[75%] sm:gap-2 ${
        isOwn ? 'ml-auto flex-row-reverse' : 'mr-auto'
      }`}
      role="article"
      aria-label={`Message from ${name}, ${timeStr}${read ? ', read' : ''}`}
    >
      {!isOwn && <Avatar seed={sender} size={24} className="mb-5 sm:h-7 sm:w-7" />}
      <div className="min-w-0">
        {!isOwn && (
          <p className="mb-1 ml-1 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            {name}
          </p>
        )}
        <div
          className={`border-2 px-3 py-2 sm:px-4 sm:py-2.5 ${
            isOwn
              ? 'border-[var(--accent)] bg-black text-[var(--accent-text)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text)]'
          }`}
        >
          {loading && (
            <Loader2 className="h-4 w-4 animate-spin text-[var(--text-faint)]" strokeWidth={2} />
          )}
          {failed && (
            <p className="font-mono text-[11px] italic text-[var(--text-faint)] sm:text-xs">
              Failed to load message
            </p>
          )}
          {state === 'locked' && (
            <p className="flex items-center gap-2 font-mono text-[11px] italic text-[var(--text-muted)] sm:text-xs">
              <KeyRound className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              Can&apos;t decrypt: no matching key on this device
            </p>
          )}
          {text && (
            <p className="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words sm:text-sm">
              {shown}
              {shown !== text && (
                <button
                  onClick={() => setExpanded(true)}
                  className="mt-2 block text-[11px] font-bold underline underline-offset-2"
                >
                  Show all ({text.length.toLocaleString()} characters)
                </button>
              )}
            </p>
          )}
          {body?.f && (
            <div className={text ? 'mt-2' : ''}>
              <Attachment file={body.f} />
            </div>
          )}
          {legacy.data?.f && (
            <a
              href={getIpfsUrl(legacy.data.f)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] font-bold underline underline-offset-2"
            >
              <Download className="h-3 w-3" strokeWidth={2} aria-hidden />
              {legacy.data.n ?? 'Attachment'}
            </a>
          )}
        </div>
        <div
          className={`mt-1 flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-faint)] ${isOwn ? 'justify-end' : 'justify-start'}`}
        >
          {state === 'plain' && (
            <span
              className="flex items-center gap-1 text-[var(--amber-text)]"
              title="Sent without encryption. Anyone can read it on the public blockchain."
            >
              <LockOpen className="h-3 w-3" strokeWidth={2} aria-hidden />
              Not encrypted
            </span>
          )}
          {message.unconfirmed && (
            <span
              className="flex items-center gap-1 text-[var(--amber-text)]"
              title="Written with an encryption key you have not accepted. It may not be from the person you know."
            >
              <KeyRound className="h-3 w-3" strokeWidth={2} aria-hidden />
              Unconfirmed key
            </span>
          )}
          <span>{timeStr}</span>
          {isOwn &&
            (read ? (
              <CheckCheck className="h-3 w-3 text-[var(--accent-text)]" strokeWidth={2} />
            ) : (
              <Check className="h-3 w-3 text-[var(--text-faint)]" strokeWidth={2} />
            ))}
        </div>
      </div>
    </motion.div>
  );
}

/** Downloads and decrypts an attachment locally. Images load on their own. */
function Attachment({ file }: { file: FileRef }) {
  const type = imageType(file.n);
  const [requested, setRequested] = useState(!!type);
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['attachment', file.c, file.k],
    enabled: requested,
    queryFn: async () =>
      new Blob([await downloadBlob(file)], { type: type ?? 'application/octet-stream' }),
    staleTime: Infinity,
  });

  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const next = URL.createObjectURL(data);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URL lifecycle
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [data]);

  const label = 'font-mono text-[10px] font-bold uppercase tracking-wider underline underline-offset-2';

  // `download` matters: opening a blob: URL would run it as a page on this origin.
  return (
    <div className="flex flex-col gap-2">
      {url && type && (
        // eslint-disable-next-line @next/next/no-img-element -- locally decrypted blob
        <img src={url} alt={file.n} className="max-h-48 w-full object-contain sm:max-h-64" />
      )}
      <div className="flex items-center gap-2">
        <File className="h-5 w-5 shrink-0" strokeWidth={1.5} aria-hidden />
        <span className="min-w-0 truncate font-mono text-xs">{file.n}</span>
        {isFetching ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-label="Decrypting" />
        ) : url ? (
          <a href={url} download={file.n} className={label}>
            Save
          </a>
        ) : (
          <button
            onClick={() => (requested ? void refetch() : setRequested(true))}
            className={label}
          >
            {isError ? 'Retry' : 'Decrypt'}
          </button>
        )}
      </div>
    </div>
  );
}
