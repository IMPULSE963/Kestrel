import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Link2,
  Loader2,
  Radio,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  CollabConnectionStatus,
  CollabPeer,
} from '../../hooks/useCollaborativeFile';

interface CollaborativeBarProps {
  roomId: string;
  onChangeRoomId: (room: string) => void;
  connectionStatus: CollabConnectionStatus;
  peers: CollabPeer[];
  remotePeers: CollabPeer[];
  localPeer: { peerId: string; name: string; color: string };
  onChangeLocalName: (name: string) => void;
  crdtOpsCount: number;
  onCopyInviteLink: () => void;
  copiedInvite: boolean;
}

export function CollaborativeBar({
  roomId,
  onChangeRoomId,
  connectionStatus,
  peers,
  remotePeers,
  localPeer,
  onChangeLocalName,
  crdtOpsCount,
  onCopyInviteLink,
  copiedInvite,
}: CollaborativeBarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [roomDraft, setRoomDraft] = useState(roomId);
  const [nameDraft, setNameDraft] = useState(localPeer.name);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setRoomDraft(roomId);
  }, [roomId]);

  useEffect(() => {
    setNameDraft(localPeer.name);
  }, [localPeer.name]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [popoverOpen]);

  const statusMeta =
    connectionStatus === 'connected'
      ? { label: 'Yjs Synced', color: 'text-emerald-400', icon: Radio }
      : connectionStatus === 'connecting'
      ? { label: 'Connecting', color: 'text-amber-300', icon: Loader2 }
      : connectionStatus === 'reconnecting'
      ? { label: 'Reconnecting', color: 'text-amber-300', icon: Loader2 }
      : { label: 'Offline', color: 'text-red-400', icon: WifiOff };

  const StatusIcon = statusMeta.icon;

  return (
    <div className="px-4 py-1.5 border-b border-[#242A35] bg-[#101319] flex flex-wrap items-center justify-between gap-2 text-[11px]">
      {/* Left: CRDT Connection + Room Selector */}
      <div className="flex items-center gap-3 min-w-0">
        <span
          className={`inline-flex items-center gap-1.5 font-mono whitespace-nowrap ${statusMeta.color}`}
          title={`Real-time Yjs CRDT synchronization (${crdtOpsCount} updates applied)`}
        >
          <StatusIcon
            className={`w-3 h-3 shrink-0 ${
              connectionStatus === 'connecting' || connectionStatus === 'reconnecting'
                ? 'animate-spin'
                : ''
            }`}
          />
          <span>{statusMeta.label}</span>
        </span>

        <div ref={popoverRef} className="relative">
          <button
            type="button"
            onClick={() => setPopoverOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-[#CBD5E1] hover:text-[#F1F5F9] font-mono transition-colors whitespace-nowrap cursor-pointer"
          >
            <Users className="w-3 h-3 text-[#60A5FA]" />
            <span>room:{roomId}</span>
            <span className="text-[#64748B] tabular-nums">({peers.length || 1})</span>
          </button>

          {popoverOpen && (
            <div className="absolute left-0 top-full mt-1.5 z-40 w-72 rounded-md border border-[#242A35] bg-[#12151B] shadow-2xl p-3 space-y-3">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#F1F5F9]">
                  Real-Time Yjs Collaboration
                </p>
                <p className="text-[11px] text-[#94A3B8] leading-snug">
                  Open this room link in another tab or share it to edit this file simultaneously
                  with conflict-free CRDT sync.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleanRoom = roomDraft.trim().replace(/[^a-zA-Z0-9._-]+/g, '-');
                  if (cleanRoom) onChangeRoomId(cleanRoom);
                  if (nameDraft.trim()) onChangeLocalName(nameDraft.trim());
                  setPopoverOpen(false);
                }}
                className="space-y-2"
              >
                <div className="space-y-1">
                  <label className="block text-[10px] uppercase tracking-wider text-[#64748B]">
                    Your Display Name
                  </label>
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    maxLength={32}
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] uppercase tracking-wider text-[#64748B]">
                    Room ID
                  </label>
                  <input
                    type="text"
                    value={roomDraft}
                    onChange={(e) => setRoomDraft(e.target.value)}
                    maxLength={48}
                    className="w-full bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>

                <div className="flex items-center justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setPopoverOpen(false)}
                    className="px-2 py-1 rounded text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
              </form>

              <div className="border-t border-[#242A35] pt-2 space-y-1.5">
                <span className="block text-[10px] uppercase tracking-wider text-[#64748B]">
                  Active in File ({peers.length || 1})
                </span>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {(peers.length > 0
                    ? peers
                    : [
                        {
                          peerId: localPeer.peerId,
                          name: localPeer.name,
                          color: localPeer.color,
                          line: 1,
                          col: 1,
                          selectionStart: 0,
                          selectionEnd: 0,
                          updatedAt: Date.now(),
                        },
                      ]
                  ).map((peer) => {
                    const isSelf = peer.peerId === localPeer.peerId;
                    return (
                      <div
                        key={peer.peerId}
                        className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded bg-[#0B0D11] border border-[#242A35]/70"
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: peer.color }}
                          />
                          <span className="text-[#E2E8F0] truncate">
                            {peer.name}
                            {isSelf ? ' (you)' : ''}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] text-[#64748B] tabular-nums shrink-0">
                          Ln {peer.line}:{peer.col}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: Live Collaborator Cursors + Invite Link */}
      <div className="flex items-center gap-2 min-w-0">
        {remotePeers.length > 0 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-[260px]">
            {remotePeers.slice(0, 4).map((peer) => (
              <span
                key={peer.peerId}
                title={`${peer.name} editing at Line ${peer.line}, Column ${peer.col}`}
                className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[#181C24] border border-[#242A35] text-[10px] font-mono text-[#E2E8F0] whitespace-nowrap shrink-0 tabular-nums"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: peer.color }}
                />
                <span className="max-w-[72px] truncate">{peer.name}</span>
                <span className="text-[#94A3B8]">
                  L{peer.line}:{peer.col}
                </span>
              </span>
            ))}
            {remotePeers.length > 4 && (
              <span className="text-[10px] font-mono text-[#94A3B8]">
                +{remotePeers.length - 4}
              </span>
            )}
          </div>
        ) : (
          <span className="hidden xl:inline text-[11px] text-[#64748B] whitespace-nowrap">
            {localPeer.name} · Open room link in another tab to co-edit
          </span>
        )}

        <button
          type="button"
          onClick={onCopyInviteLink}
          title="Copy room invite link to collaborate in real time"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#242A35] bg-[#181C24] hover:border-[#3B82F6]/60 text-[#CBD5E1] hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copiedInvite ? (
            <Check className="w-3 h-3 text-emerald-400" />
          ) : (
            <Link2 className="w-3 h-3 text-[#60A5FA]" />
          )}
          <span>{copiedInvite ? 'Link Copied' : 'Share Room'}</span>
        </button>
      </div>
    </div>
  );
}
