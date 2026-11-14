import { WASocket, proto, normalizeMessageContent } from '@whiskeysockets/baileys';
import { saveMessage, saveGroup, isGroupTracked, Message, getGroups } from '@parent-ai/shared';
import { isSchedulerChat, handleSchedulerMessage } from './scheduler.js';

interface GroupMetadata {
  id: string;
  subject: string;
  participants: Map<string, string>; // jid -> pushName/notify
}

const groupCache = new Map<string, GroupMetadata>();

export async function syncAllGroups(sock: WASocket): Promise<void> {
  try {
    const groups = await sock.groupFetchAllParticipating();
    let count = 0;
    for (const [id, metadata] of Object.entries(groups)) {
      const participants = new Map<string, string>();
      for (const p of metadata.participants) {
        if (p.id) participants.set(p.id, p.id.split('@')[0]);
      }
      groupCache.set(id, { id, subject: metadata.subject, participants });
      saveGroup(id, metadata.subject);
      count++;
    }
    console.log(`🔄 Synced ${count} groups (names/membership refreshed)`);
  } catch (err) {
    console.warn('⚠️ Could not sync full group list:', err instanceof Error ? err.message : String(err));
  }
}

export async function requestHistoryForTrackedGroups(sock: WASocket): Promise<void> {
  const tracked = getGroups().filter((g) => g.tracked);
  console.log(`📥 Requesting history sync on demand for ${tracked.length} tracked groups...`);

  for (const group of tracked) {
    try {
      await sock.sendPeerDataOperationMessage({
        peerDataOperationRequestType: proto.Message.PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND,
        historySyncOnDemandRequest: {
          chatJid: group.id,
          oldestMsgFromMe: false,
          oldestMsgId: '',
          oldestMsgTimestampMs: Date.now(),
          onDemandMsgCount: 50,
        },
      });
      console.log(`📡 History sync requested for: ${group.name} (${group.id})`);
    } catch (err) {
      console.warn(`⚠️ Could not request history for ${group.name}:`, err instanceof Error ? err.message : String(err));
    }
  }
}

export function setupMessageListener(sock: WASocket): void {
  sock.ev.process(async (events) => {
    const groupUpdates = events['groups.update'];
    if (groupUpdates) {
      for (const update of groupUpdates) {
        if (update.id && update.subject) {
          const existing = groupCache.get(update.id);
          groupCache.set(update.id, {
            id: update.id,
            subject: update.subject,
            participants: existing?.participants || new Map(),
          });
          saveGroup(update.id, update.subject);
        }
      }
    }

    const participantsUpdate = events['group-participants.update'];
    if (participantsUpdate) {
      await refreshParticipants(sock, participantsUpdate.id);
    }

    // Real-time and synced messages
    const upsert = events['messages.upsert'];
    if (upsert) {
      const isHistorical = upsert.type === 'append';
      for (const msg of upsert.messages) {
        if (!isHistorical && isSchedulerChat(msg.key?.remoteJid)) {
          await handleSchedulerMessage(sock, msg);
          continue;
        }
        await processMessage(sock, msg, isHistorical);
      }
    }

    // Initial history sync (when device is first linked or history received)
    const history = events['messaging-history.set'];
    if (history) {
      console.log(`\n📜 Receiving history sync (${history.messages.length} messages, syncType: ${history.syncType})...`);
      let saved = 0;
      for (const msg of history.messages) {
        const wasNew = await processMessage(sock, msg, true);
        if (wasNew) saved++;
      }
      console.log(`\n✅ History sync complete: ${saved} messages saved to database`);
    }
  });

  console.log(`👂 Listening for messages (tracking controlled via DB)`);
}

async function refreshParticipants(sock: WASocket, groupId: string): Promise<void> {
  const existing = groupCache.get(groupId);
  if (!existing) return;

  try {
    const metadata = await sock.groupMetadata(groupId);
    const participants = new Map<string, string>();
    for (const p of metadata.participants) {
      if (p.id) participants.set(p.id, p.id.split('@')[0]);
    }
    groupCache.set(groupId, { ...existing, participants });
  } catch {
    // best-effort
  }
}

async function processMessage(
  sock: WASocket,
  msg: proto.IWebMessageInfo,
  isHistorical: boolean
): Promise<boolean> {
  const remoteJid = msg.key?.remoteJid;
  if (!remoteJid || !remoteJid.endsWith('@g.us')) {
    return false;
  }

  // Get group metadata
  let groupMeta = groupCache.get(remoteJid);
  if (!groupMeta) {
    try {
      const metadata = await sock.groupMetadata(remoteJid);
      const participants = new Map<string, string>();
      for (const p of metadata.participants) {
        if (p.id) {
          participants.set(p.id, p.id.split('@')[0]);
        }
      }
      groupMeta = {
        id: remoteJid,
        subject: metadata.subject,
        participants,
      };
      groupCache.set(remoteJid, groupMeta);
      saveGroup(remoteJid, metadata.subject);
    } catch {
      // Group might not be accessible
    }
  }

  // Check if this group is tracked in the DB
  if (!isGroupTracked(remoteJid)) {
    return false;
  }

  // Extract message content with normalizeMessageContent
  const content = extractMessageContent(msg);
  const messageType = getMessageType(msg);

  // Skip empty messages
  if (!content && messageType === 'unknown') {
    return false;
  }

  // Get sender info
  const senderId = msg.key?.participant || msg.key?.remoteJid || 'unknown';
  let senderName = msg.pushName || null;
  if (!senderName && groupMeta) {
    senderName = groupMeta.participants.get(senderId) || senderId.split('@')[0];
  } else if (!senderName) {
    senderName = senderId.split('@')[0];
  } else if (groupMeta) {
    groupMeta.participants.set(senderId, senderName);
  }

  const messageRecord: Message & { raw_json: string } = {
    id: msg.key?.id || `${Date.now()}-${Math.random()}`,
    group_id: remoteJid,
    sender_id: senderId,
    sender_name: senderName,
    content: content,
    message_type: messageType,
    timestamp: (msg.messageTimestamp as number) * 1000 || Date.now(),
    raw_json: JSON.stringify(msg),
  };

  const isNew = saveMessage(messageRecord);

  const groupLabel = groupMeta?.subject || remoteJid;
  const preview = content ? content.substring(0, 60) : `[${messageType}]`;

  if (isNew && !isHistorical) {
    console.log(`📨 [${groupLabel}] ${senderName}: ${preview}${content && content.length > 60 ? '...' : ''}`);
  } else if (isNew && isHistorical) {
    console.log(`📜 [Geçmiş] [${groupLabel}] ${senderName}: ${preview}${content && content.length > 60 ? '...' : ''}`);
  }

  return isNew;
}

function extractMessageContent(msg: proto.IWebMessageInfo): string | null {
  const m = normalizeMessageContent(msg.message);
  if (!m) return null;

  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return `[Görsel / Fotoğraf] ${m.imageMessage.caption}`;
  if (m.imageMessage) return '[Görsel / Fotoğraf paylaşıldı]';
  if (m.documentMessage?.caption) return `[Belge: ${m.documentMessage.fileName || 'Dosya'}] ${m.documentMessage.caption}`;
  if (m.documentMessage) return `[Belge: ${m.documentMessage.fileName || 'Dosya'} paylaşıldı]`;
  if (m.videoMessage?.caption) return `[Video] ${m.videoMessage.caption}`;
  if (m.videoMessage) return '[Video]';
  if (m.audioMessage) return '[Ses Kaydı]';
  if (m.contactMessage) return `[Kişi: ${m.contactMessage.displayName || 'İletişim'}]`;
  if (m.locationMessage) return '[Konum]';

  return null;
}

function getMessageType(msg: proto.IWebMessageInfo): string {
  const m = normalizeMessageContent(msg.message);
  if (!m) return 'unknown';

  if (m.conversation || m.extendedTextMessage) return 'text';
  if (m.imageMessage) return 'image';
  if (m.videoMessage) return 'video';
  if (m.audioMessage) return 'audio';
  if (m.stickerMessage) return 'sticker';
  if (m.documentMessage) return 'document';
  if (m.contactMessage) return 'contact';
  if (m.locationMessage) return 'location';

  return 'unknown';
}
