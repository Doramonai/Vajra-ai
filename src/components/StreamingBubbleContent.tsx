/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Isolated grapheme-safe token reveal loop for the active/latest assistant
 * message bubble. Moving `revealState` and `requestAnimationFrame` out of
 * `ChatView` eliminates 60–120fps full-tree re-renders while preserving:
 * - Zero-blink unified block keys in `FormattedMessage`
 * - `Intl.Segmenter` grapheme-cluster safety across all 36 languages/scripts
 * - Monotonic `resolveMonotonicEffectiveContent` guard
 * - Crisp 165–220ms end-of-stream catch-up drain
 * - Immediate flush on Stop/Abort, hidden tab, error, or content reset
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeNextRevealIndex,
  resolveMonotonicEffectiveContent,
  shouldFlushRevealImmediately,
} from '../lib/streamingReveal';

interface StreamingBubbleContentProps {
  messageId: string;
  targetContent: string;
  isStreaming: boolean;
  isLatestAssistantMessage: boolean;
  easeInOnMount?: boolean;
  abortNonce: number;
  onAutoScroll?: () => void;
  children: (displayedContent: string, effectiveIsStreaming: boolean) => React.ReactNode;
}

const REVEAL_COMMIT_INTERVAL_MS = 40;

export const StreamingBubbleContent: React.FC<StreamingBubbleContentProps> = React.memo(({
  messageId,
  targetContent,
  isStreaming,
  isLatestAssistantMessage,
  easeInOnMount = false,
  abortNonce,
  onAutoScroll,
  children,
}) => {
  const startEmpty = Boolean(isStreaming || (easeInOnMount && targetContent.length > 0));
  const targetRef = useRef<string>(targetContent);
  const displayedRef = useRef<string>(startEmpty ? '' : targetContent);
  const activeIdRef = useRef<string>(messageId);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameAtRef = useRef<number>(0);
  const lastCommitAtRef = useRef<number>(0);
  const catchupDeadlineRef = useRef<number>(0);
  const lastAbortNonceRef = useRef<number>(abortNonce);
  const hasStreamedRef = useRef<boolean>(startEmpty);
  const autoScrollRef = useRef(onAutoScroll);
  autoScrollRef.current = onAutoScroll;

  const [revealState, setRevealState] = useState<{
    id: string;
    content: string;
    isDraining: boolean;
  }>(() => ({
    id: messageId,
    content: startEmpty ? '' : targetContent,
    isDraining: false,
  }));

  // Track monotonic effective content so completion never snaps backward
  const lastEffectiveRef = useRef<{ id: string; content: string } | null>(null);

  // Stop any pending RAF loop cleanly on unmount
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  // Attach visibilitychange listener only while actively streaming or draining
  useEffect(() => {
    if (!isStreaming && !revealState.isDraining) return undefined;
    if (typeof document === 'undefined') return undefined;

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        const target = targetRef.current;
        displayedRef.current = target;
        catchupDeadlineRef.current = 0;
        lastCommitAtRef.current = performance.now();
        setRevealState({ id: activeIdRef.current, content: target, isDraining: false });
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [isStreaming, revealState.isDraining]);

  useEffect(() => {
    const incomingText = targetContent || '';
    const isHiddenTab = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const userAborted = abortNonce !== lastAbortNonceRef.current;
    lastAbortNonceRef.current = abortNonce;

    const isNewMessage = activeIdRef.current !== messageId;
    if (isNewMessage) {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      activeIdRef.current = messageId;
      targetRef.current = incomingText;
      catchupDeadlineRef.current = 0;
      lastFrameAtRef.current = 0;
      lastCommitAtRef.current = 0;
      hasStreamedRef.current = isStreaming;

      // Only ease-in brand-new live streams or freshly arrived single-chunk replies
      const shouldStartEmpty = isStreaming || (easeInOnMount && incomingText.length > 0 && !userAborted && !isHiddenTab);
      if (shouldStartEmpty) {
        displayedRef.current = '';
        if (incomingText.length === 0) {
          setRevealState({ id: messageId, content: '', isDraining: false });
          return;
        }
      } else {
        displayedRef.current = incomingText;
        setRevealState({ id: messageId, content: incomingText, isDraining: false });
        return;
      }
    } else {
      targetRef.current = incomingText;
      if (isStreaming) hasStreamedRef.current = true;
    }

    const isErrorMsg = Boolean(incomingText.startsWith('⚠️') && incomingText.length < 280);
    const contentShrunkOrDiverged =
      incomingText.length < displayedRef.current.length ||
      !incomingText.startsWith(displayedRef.current);

    if (
      shouldFlushRevealImmediately({
        aborted: userAborted,
        isHiddenTab,
        contentShrunkOrDiverged,
        isErrorReplacement: isErrorMsg && !isStreaming,
      })
    ) {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      displayedRef.current = incomingText;
      catchupDeadlineRef.current = 0;
      lastCommitAtRef.current = performance.now();
      setRevealState((prev) =>
        prev.id === messageId && prev.content === incomingText && !prev.isDraining
          ? prev
          : { id: messageId, content: incomingText, isDraining: false }
      );
      autoScrollRef.current?.();
      return;
    }

    // Already fully revealed
    if (displayedRef.current.length >= incomingText.length) {
      if (rafIdRef.current !== null && !isStreaming) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      catchupDeadlineRef.current = 0;
      setRevealState((prev) =>
        prev.id === messageId && prev.content === incomingText && !prev.isDraining
          ? prev
          : { id: messageId, content: incomingText, isDraining: false }
      );
      return;
    }

    // Trigger crisp 165–220ms end-of-stream catch-up drain when finalizing
    const isFinalDrain = !isStreaming && (hasStreamedRef.current || isLatestAssistantMessage);
    if (isFinalDrain && catchupDeadlineRef.current === 0) {
      const backlog = incomingText.length - displayedRef.current.length;
      catchupDeadlineRef.current = performance.now() + (backlog > 600 ? 220 : 165);
    }

    if (rafIdRef.current !== null) {
      return;
    }

    lastFrameAtRef.current = performance.now();

    const tick = (frameNow: number) => {
      const target = targetRef.current;
      const currentId = activeIdRef.current;
      const currentLen = displayedRef.current.length;
      const backlog = target.length - currentLen;

      if (backlog <= 0) {
        catchupDeadlineRef.current = 0;
        rafIdRef.current = null;
        lastCommitAtRef.current = frameNow;
        setRevealState((prev) =>
          prev.id === currentId && prev.content === target && !prev.isDraining
            ? prev
            : { id: currentId, content: target, isDraining: false }
        );
        return;
      }

      const elapsedFrameMs = Math.max(
        8,
        Math.min(50, frameNow - (lastFrameAtRef.current || frameNow))
      );
      lastFrameAtRef.current = frameNow;

      const deadline = catchupDeadlineRef.current;
      const draining = deadline > 0;
      const catchupRemainingMs = draining ? Math.max(elapsedFrameMs, deadline - frameNow) : undefined;

      const nextLen =
        draining && deadline <= frameNow
          ? target.length
          : computeNextRevealIndex(target, currentLen, {
              elapsedFrameMs,
              catchupRemainingMs,
              isFinalDrain: draining,
            });

      const nextDisplayed = target.slice(0, nextLen);
      displayedRef.current = nextDisplayed;
      const stillPending = nextLen < target.length;

      // Commit smoothly every ~28ms (and always on final frame) solely inside this isolated bubble
      if (!stillPending || frameNow - lastCommitAtRef.current >= REVEAL_COMMIT_INTERVAL_MS) {
        lastCommitAtRef.current = frameNow;
        setRevealState({
          id: currentId,
          content: nextDisplayed,
          isDraining: stillPending,
        });
        autoScrollRef.current?.();
      }

      if (stillPending) {
        rafIdRef.current = requestAnimationFrame(tick);
      } else {
        catchupDeadlineRef.current = 0;
        rafIdRef.current = null;
      }
    };

    rafIdRef.current = requestAnimationFrame(tick);
  }, [messageId, targetContent, isStreaming, isLatestAssistantMessage, easeInOnMount, abortNonce]);

  const rawDisplayed = revealState.id === messageId ? revealState.content : (isStreaming ? '' : targetContent);
  const effectiveIsStreaming = Boolean(isStreaming || (revealState.id === messageId && revealState.isDraining));

  const effectiveContent = useMemo(() => {
    return resolveMonotonicEffectiveContent(lastEffectiveRef.current, {
      id: messageId,
      content: targetContent,
      isStreaming: effectiveIsStreaming,
      incomingDirectContent: rawDisplayed,
      deferredContent: rawDisplayed,
    });
  }, [messageId, targetContent, effectiveIsStreaming, rawDisplayed]);

  useEffect(() => {
    lastEffectiveRef.current = { id: messageId, content: effectiveContent };
  }, [messageId, effectiveContent]);

  return <>{children(effectiveContent, effectiveIsStreaming)}</>;
});

StreamingBubbleContent.displayName = 'StreamingBubbleContent';
