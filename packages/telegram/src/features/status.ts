import { Composer } from 'grammy';
import * as api from '../api-client.js';
import { replyFormatted } from '../reply.js';

export const statusFeature = new Composer();

statusFeature.command('status', async (ctx) => {
  console.log(`[bot] /status from ${ctx.from?.first_name || 'unknown'}`);
  try {
    const status = await api.getStatus();
    console.log(`[bot] /status: ${status.groupCount} groups, ${status.totalMessages} messages`);
    let text = `📊 *Sistem Durumu*\n\n`;
    text += `👥 Takip Edilen Gruplar: ${status.groupCount}\n`;
    text += `💬 Toplam Kayıtlı Mesaj: ${status.totalMessages}\n`;

    if (status.gaps.length > 0) {
      text += `\n⚠️ Bağlantı Kesintileri (Son 24 saat): ${status.gaps.length} adet\n`;
      for (const gap of status.gaps) {
        const start = new Date(gap.start).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
        const end = new Date(gap.end).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
        text += `  • ${start} - ${end} (${gap.duration_minutes} dk)\n`;
      }
    } else {
      text += `\n🟢 Son 24 saatte bağlantı kesintisi yaşanmadı.`;
    }

    await replyFormatted(ctx, text);
  } catch (err) {
    console.error('[bot] /status error:', err);
    await ctx.reply(`Hata: ${err instanceof Error ? err.message : String(err)}`);
  }
});

statusFeature.command('groups', async (ctx) => {
  console.log(`[bot] /groups from ${ctx.from?.first_name || 'unknown'}`);
  try {
    const data = await api.getGroups();
    console.log(`[bot] /groups: ${data.groups.length} groups`);
    if (data.groups.length === 0) {
      await ctx.reply('Takip edilen herhangi bir grup bulunamadı.');
      return;
    }

    let text = `🏫 *Takip Edilen Okul Grupları (${data.groups.length})*\n\n`;
    for (const g of data.groups) {
      text += `• *${g.name}*\n  (Kayıtlı mesaj: ${g.messageCount})\n\n`;
    }
    await replyFormatted(ctx, text);
  } catch (err) {
    console.error('[bot] /groups error:', err);
    await ctx.reply(`Hata: ${err instanceof Error ? err.message : String(err)}`);
  }
});
