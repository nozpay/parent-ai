import { getGroups, getMessagesByGroup } from '@parent-ai/shared';
import { getGeminiClient, GEMINI_MODEL } from './gemini.service.js';
import { sendTelegram } from './telegram.service.js';

export interface ChildConfig {
  name: string;
  grade: string;
  emoji: string;
  envVar: string;
  defaultIds: string[];
}

export const CHILDREN: ChildConfig[] = [
  {
    name: 'Fatih',
    grade: '3/E',
    emoji: '👶',
    envVar: 'GROUPS_FATIH',
    defaultIds: [
      '120363315447236605@g.us', // 3-E Gazi Ahmet M. P. İlkokulu
      '120363343838541442@g.us', // 3/E sınıf velileri
    ],
  },
  {
    name: 'Kerem',
    grade: '7/D',
    emoji: '🧑',
    envVar: 'GROUPS_KEREM',
    defaultIds: [
      '120363409466041263@g.us', // 7/D ÖDEV GRUBU
      '120363319916985261@g.us', // KAPTAN 7D İNGİLİZCE
      '120363315749907618@g.us', // CTESİ ORTA
      '120363420955440465@g.us', // CTESİ ORTA - 2
      '120363425873745020@g.us', // KAPTAN AİLESİ
      '120363425485465902@g.us', // KAPTAN AİLESİ
      '120363411081652606@g.us', // MATEMATİK KURS
    ],
  },
  {
    name: 'Ömer',
    grade: '8/G',
    emoji: '👦',
    envVar: 'GROUPS_OMER',
    defaultIds: [
      '120363412859582428@g.us', // AY YILDIZ TAŞKÖPRÜ 8A1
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

export interface RangeSummaryParams {
  groupIds?: string[];
  hoursBack?: number;
  startTime?: Date;
  endTime?: Date;
  customPrompt?: string;
}

export async function rangeSummary(params: RangeSummaryParams): Promise<{
  groupsSummarized: number;
  errors: string[];
}> {
  const now = new Date();
  const endTime = params.endTime ?? now;
  const startTime = params.startTime ?? new Date(now.getTime() - (params.hoursBack ?? 24) * 60 * 60 * 1000);

  const errors: string[] = [];
  let totalGroupsSummarized = 0;

  const dateStr = startTime.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
  let fullMessage = `📅 <b>Okul & Ödev Özeti</b> <i>(${dateStr})</i>\n`;

  const ai = getGeminiClient();

  for (const child of CHILDREN) {
    const childIds = getChildGroupIds(child);

    // Collect all messages for this child across all their groups
    const childMessages: { sender_name: string; content: string; time: number }[] = [];

    for (const gid of childIds) {
      const { messages } = getMessagesByGroup(gid, startTime.getTime(), endTime.getTime());
      if (messages.length > 0) {
        totalGroupsSummarized++;
        for (const m of messages) {
          if (m.content) {
            childMessages.push({
              sender_name: m.sender_name || 'Öğretmen/Veli',
              content: m.content,
              time: m.timestamp,
            });
          }
        }
      }
    }

    fullMessage += `\n${child.emoji} <b>${child.name} (${child.grade})</b>\n`;

    if (childMessages.length === 0) {
      fullMessage += `• <i>Yeni bir ödev veya duyuru yok.</i>\n`;
      continue;
    }

    // Sort messages chronologically
    childMessages.sort((a, b) => a.time - b.time);
    const messagesText = childMessages.map((m) => `${m.sender_name}: ${m.content}`).join('\n');

    const prompt = `Sen meşgul anne ve babalar için okul mesajlarını özetleyen akıllı bir asistansın.
Aşağıda ${child.name} (${child.grade}) için okul WhatsApp gruplarından gelen son mesajlar var.

Lütfen bunu MOBİL EKRANDA 5 SANİYEDE OKUNACAK ŞEKİLDE ÇOK KISA VE SADE özetle.
Format tam olarak şu 2 satırdan oluşmalıdır:
• <b>Ödev:</b> [Varsa ders adı, kitap, sayfa, konu ve teslim tarihi. Eğer ödev yoksa sadece "Ödev yok" yaz]
• <b>Duyuru:</b> [Varsa sınav tarihi, etkinlik, malzeme veya önemli gelişme. Önemli bir şey yoksa sadece "Duyuru yok" yaz]

ÇOK ÖNEMLİ KURALLAR:
1. SADECE mesajlarda açıkça yazan gerçek bilgileri kullan. Asla uydurma, tahmin etme.
2. Veli sohbetlerini, teşekkürleri, günaydın/iyi günler mesajlarını tamamen atla.
3. Her madde tek ve akıcı bir cümle olsun.
4. Çıktıda başka hiçbir başlık veya açıklama verme, doğrudan maddeleri yaz.

Mesajlar:
${messagesText}`;

    try {
      let responseText = '';
      try {
        const res = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
        });
        responseText = res.text?.trim() || '';
      } catch (geminiErr) {
        console.warn(`[gemini] Error with ${GEMINI_MODEL}, trying fallback...`, geminiErr);
        const fallback = GEMINI_MODEL === 'gemini-3.5-flash-lite' ? 'gemini-flash-lite-latest' : 'gemini-3.5-flash-lite';
        const res = await ai.models.generateContent({
          model: fallback,
          contents: prompt,
        });
        responseText = res.text?.trim() || '';
      }

      // Format response text cleanly for Telegram HTML
      let cleanText = responseText
        .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
        .replace(/^-\s*/gm, '• ');

      fullMessage += `${cleanText}\n`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${child.name}: ${msg}`);
      fullMessage += `• <i>Özet alınamadı.</i>\n`;
    }
  }

  // Send single concise Telegram message
  await sendTelegram(fullMessage.trim(), 'HTML');

  return { groupsSummarized: totalGroupsSummarized, errors };
}

export async function dailySummary() {
  return rangeSummary({ hoursBack: 24 });
}

export async function schoolSummary(opts?: { groupIds?: string[]; promptFile?: string; scheduleFile?: string }) {
  return dailySummary();
}
