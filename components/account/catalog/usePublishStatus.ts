'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getPublishStatus,
  publishCatalog,
  type PublishStatus,
} from '@/lib/api/catalogAdminClient';
import type { NoticeState } from '../../ui/ActionNotice';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';

/** How often the console asks again while the store is being published. */
const POLL_MS = 15_000;

/** The publication as every screen of the catalog shares it (FC 116 T2.2). */
export interface Publication {
  /** What the server says; null until it answered once. */
  status: PublishStatus | null;
  /** A publication ended well while this console was open. */
  justPublished: boolean;
  /** The request is on its way. */
  busy: boolean;
  /** Why the last request was refused, or null. */
  note: NoticeState;
  /** Closes that notice. */
  clearNote: () => void;
  /** Asks the server again, as after every save. */
  reload: () => Promise<void>;
  /** Asks for a publication. */
  publish: () => Promise<void>;
}

/** Whether the person is looking at this tab. */
const isVisible = () => document.visibilityState === 'visible';

/**
 * The state of the publication, read from the server when the console opens, after each save and
 * every 15 s only while a publication runs and the tab is in view. Nothing is kept in the browser.
 *
 * @param texts - `account.catalog` texts, for a refusal.
 * @returns The publication.
 */
export function usePublishStatus(texts: CatalogTexts): Publication {
  const [status, setStatus] = useState<PublishStatus | null>(null);
  const [justPublished, setJustPublished] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const publishing = status?.state === 'publishing';
  const wasPublishing = useRef(false);

  const reload = useCallback(async () => {
    const result = await getPublishStatus();
    // A read that failed keeps what was known; the next one corrects it.
    if (!result.ok) return;
    const { state } = result.data;
    if (state === 'publishing') setJustPublished(false);
    else if (wasPublishing.current) {
      setJustPublished(state === 'clean' || state === 'pending');
    }
    wasPublishing.current = state === 'publishing';
    setStatus(result.data);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!publishing) return;
    const ask = () => {
      if (isVisible()) void reload();
    };
    const timer = setInterval(ask, POLL_MS);
    document.addEventListener('visibilitychange', ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [publishing, reload]);

  const publish = useCallback(async () => {
    setBusy(true);
    setNote(null);
    const result = await publishCatalog();
    if (!result.ok) {
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
    }
    await reload();
    setBusy(false);
  }, [texts, reload]);

  return {
    status,
    justPublished,
    busy,
    note,
    clearNote: useCallback(() => setNote(null), []),
    reload,
    publish,
  };
}
