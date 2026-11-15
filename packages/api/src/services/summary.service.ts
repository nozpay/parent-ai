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

  const isMultiDay = (endTime.getTime() - startTime.getTime()) > 30 * 60 * 60 * 1000;
  let headerDate = '';
  if (isMultiDay) {
    const startStr = startTime.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
    const endStr = endTime.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
    headerDate = `${startStr} - ${endStr}`;
  } else {
    headerDate = endTime.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
  }

  let fullMessage = `📅 <b>Okul & Ödev Özeti</b> <i>(${headerDate})</i>\n`;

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

    const prompt = `Sen meşgul veliler için okul WhatsApp mesajlarını özetleyen akıllı ve dikkatli bir asistansın.
Aşağıda ${child.name} (${child.grade}) için okul WhatsApp gruplarından gelen son mesajlar yer almaktadır.

Lütfen bunu MOBİL EKRANDA ÇOK RAHAT VE HIZLI OKUNACAK ŞEKİLDE SADE VE NET özetle.
Format tam olarak şu 2 satırdan oluşmalıdır:
• <b>Ödev:</b> [Ders adı, yapılacak somut görev, kitap/fasikül adı, sayfa/ünite numaraları ve kontrol tarihi. Eğer öğretmen grupta bir PDF, çalışma kağıdı veya tahta görseli paylaşmışsa mutlaka buna referans ver (örn: "Grupta paylaşılan fotoğraftaki/görseldeki konu anlatımı deftere yazılacak", "Öğretmenin paylaştığı PDF çözülecek" gibi). Grupta sayfa bilgisi belirtilmemişse bunu parantez içinde belirt. Ödev yoksa sadece "Ödev yok" yaz]
• <b>Duyuru:</b> [Sınav/deneme tarihi ve saati, yarışma teslim tarihi, etkinlik veya malzeme duyurusu. İsimleri sadece mesajda varsa yaz, asla kendin isim uydurma. Duyuru yoksa sadece "Duyuru yok" yaz]

ÇOK ÖNEMLİ KURALLAR:
1. SADECE mesajlarda açıkça yazan gerçek bilgileri kullan. Asla uydurma, tahmin etme, isim üretme.
2. Veli sohbetlerini, teşekkürleri, günaydın mesajlarını tamamen atla.
3. Ne yapılacağını çok net ve somut anlat: Kitap/fasikül adı, sayfa numarası ve paylaşılan görsel/PDF/belge referansını mutlaka belirt.
4. Çıktıda başka hiçbir başlık veya açıklama verme, doğrudan bu 2 maddeyi yaz.

Mesajlar:
${messagesText}`;

    try {
      let responseText = '';
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: prompt,
          });
          responseText = res.text?.trim() || '';
          if (responseText) break;
        } catch (geminiErr) {
          console.warn(`[gemini] ${child.name} attempt ${attempt} failed:`, geminiErr);
          if (attempt === 3) throw geminiErr;
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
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
  const now = new Date();
  const day = now.getDay(); // 0 = Sunday, 1 = Monday, 6 = Saturday

  // Weekend intelligence:
  // On Friday evening (after 16:00), Saturday, Sunday, or Monday morning (before 12:00),
  // look back to Friday 00:00 so weekend homework assigned on Friday is never hidden.
  let hoursBack = 24;
  if (day === 0) {
    // Sunday: cover Friday 00:00 to now (~55-65 hours)
    const friday = new Date(now);
    friday.setDate(now.getDate() - 2);
    friday.setHours(0, 0, 0, 0);
    hoursBack = Math.ceil((now.getTime() - friday.getTime()) / (1000 * 60 * 60));
  } else if (day === 6) {
    // Saturday: cover Friday 00:00 to now (~30-40 hours)
    const friday = new Date(now);
    friday.setDate(now.getDate() - 1);
    friday.setHours(0, 0, 0, 0);
    hoursBack = Math.ceil((now.getTime() - friday.getTime()) / (1000 * 60 * 60));
  } else if (day === 1 && now.getHours() < 12) {
    // Monday morning before school: cover Friday 00:00 to now
    const friday = new Date(now);
    friday.setDate(now.getDate() - 3);
    friday.setHours(0, 0, 0, 0);
    hoursBack = Math.ceil((now.getTime() - friday.getTime()) / (1000 * 60 * 60));
  }

  return rangeSummary({ hoursBack });
}

export async function schoolSummary(opts?: { groupIds?: string[]; promptFile?: string; scheduleFile?: string }) {
  return dailySummary();
}
