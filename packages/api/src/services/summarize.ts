import { getGeminiClient, GEMINI_MODEL } from './gemini.service.js';
import { getMessagesByGroup, getConnectionGaps, Message } from '@parent-ai/shared';

export interface SummaryResult {
  groupName: string;
  period: { start: Date; end: Date };
  messageCount: number;
  summary: string;
  actionItems: string[];
  keyTopics: string[];
  gaps: { start: Date; end: Date; minutes: number }[];
}

export interface SummarizeOptions {
  customPrompt?: string;
}

export async function summarizeGroup(
  groupIdentifier: string,
  startTime: Date,
  endTime: Date,
  options?: SummarizeOptions
): Promise<SummaryResult> {
  const { group, messages } = getMessagesByGroup(
    groupIdentifier,
    startTime.getTime(),
    endTime.getTime()
  );

  const groupName = group?.name || groupIdentifier;

  if (!group) {
    return {
      groupName,
      period: { start: startTime, end: endTime },
      messageCount: 0,
      summary: `Grup bulunamadı: ${groupIdentifier}`,
      actionItems: [],
      keyTopics: [],
      gaps: [],
    };
  }

  if (messages.length === 0 && !options?.customPrompt) {
    return {
      groupName,
      period: { start: startTime, end: endTime },
      messageCount: 0,
      summary: 'Bu dönemde yeni mesaj bulunmuyor.',
      actionItems: [],
      keyTopics: [],
      gaps: [],
    };
  }

  const hoursBack = (Date.now() - startTime.getTime()) / 1000 / 60 / 60;
  const allGaps = getConnectionGaps(Math.ceil(hoursBack));
  const relevantGaps = allGaps.filter(
    g => g.start >= startTime.getTime() && g.end <= endTime.getTime()
  );

  const formattedMessages = formatMessagesForPrompt(messages);

  const messagesBlock = formattedMessages || '(Bu dönemde yeni mesaj yok)';
  const prompt = options?.customPrompt
    ? `${options.customPrompt}\n\nİşte mesajlar:\n\n${messagesBlock}`
    : buildSummaryPrompt(groupName, formattedMessages, startTime, endTime);

  const ai = getGeminiClient();
  let responseText = '';

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
    });
    responseText = response.text || '';
  } catch (err) {
    console.warn(`[gemini] Model ${GEMINI_MODEL} failed, trying fallback model...`, err instanceof Error ? err.message : String(err));
    const fallbackModel = GEMINI_MODEL === 'gemini-3.5-flash-lite' ? 'gemini-flash-lite-latest' : 'gemini-3.5-flash-lite';
    try {
      const fallbackResponse = await ai.models.generateContent({
        model: fallbackModel,
        contents: prompt,
      });
      responseText = fallbackResponse.text || '';
    } catch (fallbackErr) {
      console.error('[gemini] Fallback model also failed:', fallbackErr);
      throw fallbackErr;
    }
  }

  const parsed = parseSummaryResponse(responseText);

  return {
    groupName,
    period: { start: startTime, end: endTime },
    messageCount: messages.length,
    summary: parsed.summary,
    actionItems: parsed.actionItems,
    keyTopics: parsed.keyTopics,
    gaps: relevantGaps.map(g => ({
      start: new Date(g.start),
      end: new Date(g.end),
      minutes: g.duration_minutes,
    })),
  };
}

function formatMessagesForPrompt(messages: Message[]): string {
  return messages
    .map((m) => {
      const time = new Date(m.timestamp).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
      const sender = m.sender_name || m.sender_id.split('@')[0];
      const content = m.content || `[${m.message_type}]`;
      return `[${time}] ${sender}: ${content}`;
    })
    .join('\n');
}

function buildSummaryPrompt(
  groupName: string,
  messages: string,
  startTime: Date,
  endTime: Date
): string {
  return `Sen "${groupName}" adlı okul/sınıf/veli WhatsApp grubunun mesajlarını anne ve babalar için analiz eden akıllı bir asistansın.
Tarih Aralığı: ${startTime.toLocaleDateString('tr-TR')} - ${endTime.toLocaleDateString('tr-TR')}.

SIFIR HALÜSİNASYON VE GERÇEKLİK KURALI (EN KRİTİK KURAL):
- YALNIZCA VE YALNIZCA aşağıdaki "WhatsApp Mesajları" bölümünde AÇIKÇA YAZAN gerçek bilgileri kullan.
- Mesajlarda geçmeyen hiçbir ödevi, dersi, sınavı, konuyu, sayfa numarasını veya materyali ASLA UYDURMA, TAHMİN ETME VEYA GENELLEME YAPMA!
- Mesajlarda öğretmen ödev vermediyse veya görev belirtilmediyse Action Items kısmına KESİNLİKLE "Ödev veya görev yok" yaz.
- Mesajlar sadece velilerin tebrik, günaydın, teşekkür mesajlarından ibaretse Summary kısmına "Grupta önemli bir duyuru veya ders bilgisi paylaşılmadı." yaz.

FORMAT KURALLARI:
1. ÖZET: Çok kısa ve net (en fazla 1-3 cümle). Sadece öğretmenin yazdığı gerçek duyuruları aktar.
2. ÖDEVLER VE YAPILACAKLAR:
   - Sadece mesajlarda öğretmenin açıkça verdiği gerçek ödevleri yaz.
   - Öğretmen somut olarak PDF/dosya paylaştıysa dosya adını ve ne yapılacağını belirt.
   - Tahtadan veya kitaptan görsel paylaşıldıysa ve öğretmen soru çözüleceğini yazdıysa belirt.
   - Sayfa numarası veya kitap adı mesajda açıkça yazıyorsa belirt.
   - Görev yoksa sadece "Ödev veya görev yok" yaz.
3. BAŞLIK FORMATI: İngilizce başlıkları koru, içeriği Türkçe yaz:

## Summary
[Kısa ve sadece gerçek mesajlara dayalı Türkçe özet]

## Action Items
- [Mesajda açıkça yazan gerçek ödev/görev]
(veya: - Ödev veya görev yok)

## Key Topics
- [Mesajlarda gerçekten konuşulan ana konu]

WhatsApp Mesajları:
${messages}`;
}

function parseSummaryResponse(response: string): {
  summary: string;
  actionItems: string[];
  keyTopics: string[];
} {
  const summaryMatch = response.match(/(?:##?|\*\*)\s*Summary:?\s*\n([\s\S]*?)(?=\n(?:##?|\*\*)\s*Action Items|$)/i);
  const actionsMatch = response.match(/(?:##?|\*\*)\s*Action Items:?\s*\n([\s\S]*?)(?=\n(?:##?|\*\*)\s*Key Topics|$)/i);
  const topicsMatch = response.match(/(?:##?|\*\*)\s*Key Topics:?\s*\n([\s\S]*?)$/i);

  const summary = summaryMatch?.[1]?.trim() || response.trim();

  const ignoredActionPhrases = [
    'ödev veya görev yok',
    'görev yok',
    'belirlenen bir görev yok',
    'none identified',
    'yok',
    'ödev yok',
    'yapılacak bir şey yok'
  ];

  const actionItems = actionsMatch?.[1]
    ?.split('\n')
    .map((line) => line.trim().replace(/^[-*•]\s*/, ''))
    .filter((item) => {
      if (!item || item.startsWith('(')) return false;
      const lower = item.toLowerCase();
      return !ignoredActionPhrases.some(phrase => lower.includes(phrase));
    }) || [];

  const keyTopics = topicsMatch?.[1]
    ?.split('\n')
    .map((line) => line.trim().replace(/^[-*•]\s*/, ''))
    .filter((line) => line.length > 0 && !line.startsWith('(')) || [];

  return { summary, actionItems, keyTopics };
}

export function formatSummaryForDisplay(result: SummaryResult): string {
  const lines: string[] = [];
  lines.push(`📋 Grup: ${result.groupName}`);
  lines.push(`📅 Tarih: ${result.period.start.toLocaleDateString('tr-TR')} - ${result.period.end.toLocaleDateString('tr-TR')}`);
  lines.push(`💬 Mesaj Sayısı: ${result.messageCount}\n`);
  lines.push(`📌 Özet:\n${result.summary}\n`);

  if (result.actionItems.length > 0) {
    lines.push(`✅ Ödevler & Yapılacaklar:`);
    for (const item of result.actionItems) {
      lines.push(`  • ${item}`);
    }
    lines.push('');
  }

  if (result.keyTopics.length > 0) {
    lines.push(`🏷️ Konular: ${result.keyTopics.join(', ')}\n`);
  }

  return lines.join('\n');
}
