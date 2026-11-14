import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getGroups, getGroupsByIds, Group } from '@parent-ai/shared';
import { summarizeGroup, SummaryResult } from './summarize.js';
import { sendTelegram } from './telegram.service.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SHARED_PKG = join(__dirname, '..', '..', '..', 'shared');
const KNOWLEDGE_DIR = join(SHARED_PKG, 'knowledge');

export interface RangeSummaryParams {
  groupIds?: string[];
  hoursBack?: number;
  startTime?: Date;
  endTime?: Date;
  customPrompt?: string;
}

export interface ChildConfig {
  name: string;
  grade: string;
  emoji: string;
  envVar: string;
  defaultIds: string[];
}

export const CHILDREN: ChildConfig[] = [
  {
    name: 'Ömer',
    grade: '8. Sınıf (8/G)',
    emoji: '👦',
    envVar: 'GROUPS_OMER',
    defaultIds: ['120363412859582428@g.us'],
  },
  {
    name: 'Kerem',
    grade: '7. Sınıf (7/D)',
    emoji: '🧑',
    envVar: 'GROUPS_KEREM',
    defaultIds: [
      '120363409466041263@g.us', // 7/D ÖDEV GRUBU
      '120363319916985261@g.us', // KAPTAN 7D SINIFI İNGİLİZCE 🇹🇷
      '120363315749907618@g.us', // CTESİ ÖĞLEN ORTA (13.30-17.30)
      '120363420955440465@g.us', // CTESİ ÖĞLEN ORTA - 2 (13.30-17.30)
      '120363425873745020@g.us', // KAPTAN AİLESİ (1)
      '120363425485465902@g.us', // KAPTAN AİLESİ (2)
    ],
  },
  {
    name: 'Fatih',
    grade: '3. Sınıf (3/E)',
    emoji: '👶',
    envVar: 'GROUPS_FATIH',
    defaultIds: [
      '120363315447236605@g.us', // 3-E 🎈 Gazi Ahmet M. P. İlkokulu
      '120363343838541442@g.us', // 3/E sınıf velileri🌸
    ],
  },
];

function getChildGroupIds(child: ChildConfig): string[] {
  const envVal = process.env[child.envVar];
  if (envVal) {
    return envVal.split(',').map((id) => id.trim()).filter(Boolean);
  }
  return child.defaultIds;
}

export async function rangeSummary(params: RangeSummaryParams): Promise<{
  groupsSummarized: number;
  errors: string[];
}> {
  const now = new Date();
  const endTime = params.endTime ?? now;
  const startTime = params.startTime ?? new Date(now.getTime() - (params.hoursBack ?? 24) * 60 * 60 * 1000);

  const allTracked = params.groupIds
    ? getGroupsByIds(params.groupIds)
    : getGroups().filter((g) => g.tracked);

  const errors: string[] = [];
  let totalGroupsSummarized = 0;

  // Map group ID to Group object
  const groupMap = new Map<string, Group>();
  for (const g of allTracked) {
    groupMap.set(g.id, g);
  }

  // Set of group IDs that have been assigned to a child
  const assignedGroupIds = new Set<string>();

  // Collect summaries per child
  interface ChildSummaryBlock {
    child: ChildConfig;
    summaries: { group: Group; result: SummaryResult }[];
  }

  const childBlocks: ChildSummaryBlock[] = [];

  for (const child of CHILDREN) {
    const childIds = getChildGroupIds(child);
    const childSummaries: { group: Group; result: SummaryResult }[] = [];

    for (const gid of childIds) {
      assignedGroupIds.add(gid);
      const group = groupMap.get(gid) || { id: gid, name: gid, tracked: true, hidden: false, updated_at: Date.now() };

      try {
        const result = await summarizeGroup(group.id, startTime, endTime, {
          customPrompt: params.customPrompt,
        });

        if (result.messageCount > 0 || params.customPrompt) {
          childSummaries.push({ group, result });
          totalGroupsSummarized++;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${group.name}: ${msg}`);
      }
    }

    childBlocks.push({ child, summaries: childSummaries });
  }

  // Handle any other tracked groups not belonging to a configured child
  const otherGroups = allTracked.filter((g) => !assignedGroupIds.has(g.id));
  const otherSummaries: { group: Group; result: SummaryResult }[] = [];

  for (const group of otherGroups) {
    try {
      const result = await summarizeGroup(group.id, startTime, endTime, {
        customPrompt: params.customPrompt,
      });

      if (result.messageCount > 0 || params.customPrompt) {
        otherSummaries.push({ group, result });
        totalGroupsSummarized++;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${group.name}: ${msg}`);
    }
  }

  // Format the reports
  const dateStr = startTime.toLocaleDateString('tr-TR') === endTime.toLocaleDateString('tr-TR')
    ? startTime.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })
    : `${startTime.toLocaleDateString('tr-TR', { day: 'numeric', month: 'numeric' })} - ${endTime.toLocaleDateString('tr-TR', { day: 'numeric', month: 'numeric', year: 'numeric' })}`;

  const header = `📅 <b>GÜNLÜK OKUL VE ÖDEV ÖZETİ</b>\n🗓️ <i>${dateStr}</i>\n`;

  const childMessages: string[] = [];

  for (const block of childBlocks) {
    let msg = `\n━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `${block.child.emoji} <b>${escapeHtml(block.child.name)} (${escapeHtml(block.child.grade)})</b>\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━\n`;

    if (block.summaries.length === 0) {
      msg += `<i>Bu dönemde gruplarda yeni mesaj veya ödev paylaşılmadı.</i>\n`;
    } else {
      for (const item of block.summaries) {
        msg += `\n🏫 <b>${escapeHtml(item.result.groupName)}</b> <i>(${item.result.messageCount} mesaj)</i>\n`;
        msg += `📌 <b>Özet:</b> ${escapeHtml(item.result.summary)}\n`;

        if (item.result.actionItems.length > 0) {
          msg += `✅ <b>Ödevler & Yapılacaklar:</b>\n`;
          msg += item.result.actionItems.map((act) => `• ${escapeHtml(act)}`).join('\n') + '\n';
        } else {
          msg += `✅ <i>Ödev veya yapılacak görev yok.</i>\n`;
        }

        if (item.result.keyTopics.length > 0) {
          msg += `🏷️ <i>Konular: ${escapeHtml(item.result.keyTopics.join(', '))}</i>\n`;
        }
      }
    }
    childMessages.push(msg.trim());
  }

  if (otherSummaries.length > 0) {
    let otherMsg = `\n━━━━━━━━━━━━━━━━━━━━\n`;
    otherMsg += `📂 <b>Diğer Gruplar</b>\n`;
    otherMsg += `━━━━━━━━━━━━━━━━━━━━\n`;
    for (const item of otherSummaries) {
      otherMsg += `\n🏫 <b>${escapeHtml(item.result.groupName)}</b> <i>(${item.result.messageCount} mesaj)</i>\n`;
      otherMsg += `📌 <b>Özet:</b> ${escapeHtml(item.result.summary)}\n`;
      if (item.result.actionItems.length > 0) {
        otherMsg += `✅ <b>Ödevler & Yapılacaklar:</b>\n`;
        otherMsg += item.result.actionItems.map((act) => `• ${escapeHtml(act)}`).join('\n') + '\n';
      }
    }
    childMessages.push(otherMsg.trim());
  }

  // Combine or split into messages based on Telegram's 4096 character limit
  const fullCombinedText = header + '\n' + childMessages.join('\n\n');

  if (fullCombinedText.length <= 3800) {
    await sendTelegram(fullCombinedText, 'HTML');
  } else {
    // Send header first, then each child's section
    await sendTelegram(header, 'HTML');
    for (const childMsg of childMessages) {
      await sendTelegram(childMsg, 'HTML');
    }
  }

  return { groupsSummarized: totalGroupsSummarized, errors };
}

// --- Daily summary ---
export async function dailySummary() {
  return rangeSummary({ hoursBack: 24 });
}

// --- School summary (configurable via knowledge files) ---
export async function schoolSummary(opts?: { groupIds?: string[]; promptFile?: string; scheduleFile?: string }) {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const promptFileName = opts?.promptFile || 'example_school_prompt.md';
  const scheduleFileName = opts?.scheduleFile || 'example_school_schedule.md';

  let prompt = '';
  try {
    const promptTemplate = readFileSync(join(KNOWLEDGE_DIR, promptFileName), 'utf-8');
    const schedule = readFileSync(join(KNOWLEDGE_DIR, scheduleFileName), 'utf-8');
    prompt = promptTemplate
      .replace('{{today}}', `${now.toLocaleDateString('tr-TR')}`)
      .replace('{{tomorrow}}', `${tomorrow.toLocaleDateString('tr-TR')}`)
      .replace('{{schedule}}', schedule);
  } catch (err) {
    console.warn('Knowledge files not found, using default Turkish summary');
  }

  return rangeSummary({
    groupIds: opts?.groupIds,
    hoursBack: 24,
    customPrompt: prompt || undefined,
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
