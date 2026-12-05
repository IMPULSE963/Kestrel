import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';

export type CollabConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface CollabPeer {
  peerId: string;
  name: string;
  color: string;
  line: number;
  col: number;
  selectionStart: number;
  selectionEnd: number;
  updatedAt: number;
}

interface LocalPeerIdentity {
  peerId: string;
  name: string;
  color: string;
}

const PEER_COLORS = [
  '#38BDF8', // sky
  '#34D399', // emerald
  '#F59E0B', // amber
  '#A78BFA', // violet
  '#FB7185', // rose
  '#2DD4BF', // teal
  '#F97316', // orange
];

const SESSION_PEER_KEY = 'kestrel_collab_peer_v1';

function getOrCreateLocalPeer(): LocalPeerIdentity {
  try {
    const raw = sessionStorage.getItem(SESSION_PEER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalPeerIdentity>;
      if (parsed.peerId && parsed.name && parsed.color) {
        return {
          peerId: parsed.peerId,
          name: parsed.name,
          color: parsed.color,
        };
      }
    }
  } catch {
    // Fall back to fresh ephemeral identity
  }

  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const identity: LocalPeerIdentity = {
    peerId: `peer-${Date.now()}-${suffix.toLowerCase()}`,
    name: `Dev-${suffix}`,
    color: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)],
  };

  try {
    sessionStorage.setItem(SESSION_PEER_KEY, JSON.stringify(identity));
  } catch {
    // Ignore sessionStorage errors
  }

  return identity;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function computeLineAndCol(text: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, col: clamped - lastNewline };
}

/**
 * Applies a minimal character-level splice to a Y.Text so concurrent edits
 * merge conflict-free at character granularity.
 */
function applyMinimalSplice(doc: Y.Doc, yText: Y.Text, nextValue: string, origin: string) {
  const prevValue = yText.toString();
  if (prevValue === nextValue) return;

  let start = 0;
  const minLen = Math.min(prevValue.length, nextValue.length);
  while (start < minLen && prevValue.charCodeAt(start) === nextValue.charCodeAt(start)) {
    start += 1;
  }

  let prevEnd = prevValue.length;
  let nextEnd = nextValue.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prevValue.charCodeAt(prevEnd - 1) === nextValue.charCodeAt(nextEnd - 1)
  ) {
    prevEnd -= 1;
    nextEnd -= 1;
  }

  const deleteCount = prevEnd - start;
  const insertText = nextValue.slice(start, nextEnd);

  doc.transact(() => {
    if (deleteCount > 0) {
      yText.delete(start, deleteCount);
    }
    if (insertText.length > 0) {
      yText.insert(start, insertText);
    }
  }, origin);
}

interface UseCollaborativeFileOptions {
  roomId: string;
  filePath: string;
  currentContent: string;
  onRemoteContentChange: (nextContent: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}

export function useCollaborativeFile({
  roomId,
  filePath,
  currentContent,
  onRemoteContentChange,
  textareaRef,
}: UseCollaborativeFileOptions) {
  const [localPeer, setLocalPeer] = useState<LocalPeerIdentity>(() => getOrCreateLocalPeer());
  const [connectionStatus, setConnectionStatus] =
    useState<CollabConnectionStatus>('connecting');
  const [peers, setPeers] = useState<CollabPeer[]>([]);
  const [crdtOpsCount, setCrdtOpsCount] = useState(0);

  const docRef = useRef<Y.Doc | null>(null);
  const yTextRef = useRef<Y.Text | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const latestContentRef = useRef(currentContent);
  const onRemoteChangeRef = useRef(onRemoteContentChange);
  const localPeerRef = useRef(localPeer);
  const lastCursorRef = useRef({ line: 1, col: 1, selectionStart: 0, selectionEnd: 0 });
  const presenceThrottleRef = useRef<number | null>(null);
  const pendingLocalUpdatesRef = useRef<Uint8Array[]>([]);
  const isSyncedRef = useRef(false);

  latestContentRef.current = currentContent;
  onRemoteChangeRef.current = onRemoteContentChange;
  localPeerRef.current = localPeer;

  const setLocalName = useCallback((rawName: string) => {
    const clean = rawName.trim().slice(0, 32);
    if (!clean) return;
    setLocalPeer((prev) => {
      const updated = { ...prev, name: clean };
      try {
        sessionStorage.setItem(SESSION_PEER_KEY, JSON.stringify(updated));
      } catch {
        // Ignore
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'presence',
            name: updated.name,
            color: updated.color,
            ...lastCursorRef.current,
          })
        );
      }
      return updated;
    });
  }, []);

  // Connect & maintain authoritative Y.Doc synced over /ws/collab
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;

    isSyncedRef.current = false;
    pendingLocalUpdatesRef.current = [];
    setPeers([]);
    setCrdtOpsCount(0);
    setConnectionStatus('connecting');

    const doc = new Y.Doc();
    const yText = doc.getText('content');
    docRef.current = doc;
    yTextRef.current = yText;

    const handleDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      setCrdtOpsCount((c) => c + 1);
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && isSyncedRef.current) {
        ws.send(
          JSON.stringify({
            type: 'yjs-update',
            update: uint8ToBase64(update),
          })
        );
      } else {
        pendingLocalUpdatesRef.current.push(update);
      }
    };

    doc.on('update', handleDocUpdate);

    const applyRemoteUpdateWithCursor = (binary: Uint8Array) => {
      const el = textareaRef.current;
      const hasFocus = Boolean(el && document.activeElement === el);
      let relStart: Y.RelativePosition | null = null;
      let relEnd: Y.RelativePosition | null = null;

      if (hasFocus && el) {
        try {
          relStart = Y.createRelativePositionFromTypeIndex(yText, el.selectionStart);
          relEnd = Y.createRelativePositionFromTypeIndex(yText, el.selectionEnd);
        } catch {
          relStart = null;
          relEnd = null;
        }
      }

      Y.applyUpdate(doc, binary, 'remote');
      const merged = yText.toString();
      setCrdtOpsCount((c) => c + 1);

      if (merged !== latestContentRef.current) {
        latestContentRef.current = merged;
        onRemoteChangeRef.current(merged);
      }

      if (hasFocus && el && relStart && relEnd) {
        const absStart = Y.createAbsolutePositionFromRelativePosition(relStart, doc);
        const absEnd = Y.createAbsolutePositionFromRelativePosition(relEnd, doc);
        if (absStart && absEnd) {
          requestAnimationFrame(() => {
            if (textareaRef.current === el) {
              el.setSelectionRange(absStart.index, absEnd.index);
            }
          });
        }
      }
    };

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const peer = localPeerRef.current;
      const params = new URLSearchParams({
        room: roomId,
        file: filePath,
        peerId: peer.peerId,
        name: peer.name,
        color: peer.color,
      });
      const wsUrl = `${protocol}//${window.location.host}/ws/collab?${params.toString()}`;

      setConnectionStatus(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        setConnectionStatus('connected');
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            seeded?: boolean;
            update?: string;
            peers?: CollabPeer[];
          };

          if (msg.type === 'sync') {
            if (typeof msg.update === 'string' && msg.update.length > 0) {
              applyRemoteUpdateWithCursor(base64ToUint8(msg.update));
            }
            if (Array.isArray(msg.peers)) {
              setPeers(msg.peers);
            }

            isSyncedRef.current = true;

            if (!msg.seeded && yText.length === 0) {
              // Ask the authoritative server to seed the room from our initial workspace file
              ws.send(
                JSON.stringify({
                  type: 'seed',
                  content: latestContentRef.current,
                })
              );
            } else if (pendingLocalUpdatesRef.current.length > 0) {
              // Merge any edits made while temporarily disconnected
              const mergedPending = Y.mergeUpdates(pendingLocalUpdatesRef.current);
              pendingLocalUpdatesRef.current = [];
              ws.send(
                JSON.stringify({
                  type: 'yjs-update',
                  update: uint8ToBase64(mergedPending),
                })
              );
            }

            // Broadcast current cursor immediately upon sync
            ws.send(
              JSON.stringify({
                type: 'presence',
                name: localPeerRef.current.name,
                color: localPeerRef.current.color,
                ...lastCursorRef.current,
              })
            );
            return;
          }

          if (msg.type === 'yjs-update' && typeof msg.update === 'string') {
            applyRemoteUpdateWithCursor(base64ToUint8(msg.update));
            return;
          }

          if (msg.type === 'presence-list' && Array.isArray(msg.peers)) {
            setPeers(msg.peers);
          }
        } catch {
          // Ignore malformed server frame
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        isSyncedRef.current = false;
        reconnectAttempt += 1;
        setConnectionStatus(reconnectAttempt <= 5 ? 'reconnecting' : 'offline');
        const delay = Math.min(10000, 900 * Math.pow(1.6, Math.min(reconnectAttempt, 5)));
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // onclose will handle reconnect backoff cleanly
      };
    };

    connect();

    return () => {
      disposed = true;
      isSyncedRef.current = false;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (presenceThrottleRef.current !== null) {
        window.clearTimeout(presenceThrottleRef.current);
        presenceThrottleRef.current = null;
      }
      doc.off('update', handleDocUpdate);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
      doc.destroy();
      docRef.current = null;
      yTextRef.current = null;
    };
  }, [roomId, filePath, textareaRef]);

  // Keep Y.Doc in sync if external actions (AI Apply, Git Revert) mutate currentContent directly
  useEffect(() => {
    const doc = docRef.current;
    const yText = yTextRef.current;
    if (!doc || !yText || !isSyncedRef.current) return;
    if (yText.toString() !== currentContent) {
      applyMinimalSplice(doc, yText, currentContent, 'external');
    }
  }, [currentContent]);

  const applyLocalTextChange = useCallback((nextText: string) => {
    latestContentRef.current = nextText;
    const doc = docRef.current;
    const yText = yTextRef.current;
    if (doc && yText) {
      applyMinimalSplice(doc, yText, nextText, 'local');
    }
  }, []);

  const updateCursor = useCallback(
    (selectionStart: number, selectionEnd: number, content: string) => {
      const { line, col } = computeLineAndCol(content, selectionStart);
      lastCursorRef.current = { line, col, selectionStart, selectionEnd };

      if (presenceThrottleRef.current !== null) return;
      presenceThrottleRef.current = window.setTimeout(() => {
        presenceThrottleRef.current = null;
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'presence',
              name: localPeerRef.current.name,
              color: localPeerRef.current.color,
              ...lastCursorRef.current,
            })
          );
        }
      }, 75);
    },
    []
  );

  const remotePeers = useMemo(
    () => peers.filter((p) => p.peerId !== localPeer.peerId),
    [peers, localPeer.peerId]
  );

  return {
    connectionStatus,
    peers,
    remotePeers,
    localPeer,
    setLocalName,
    applyLocalTextChange,
    updateCursor,
    crdtOpsCount,
  };
}
