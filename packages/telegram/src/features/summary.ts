import { Composer } from 'grammy';
import * as api from '../api-client.js';

export const summaryFeature = new Composer();

summaryFeature.command('summary', async (ctx) => {
  console.log(`[bot] /summary from ${ctx.from?.first_name || 'unknown'}`);
  await ctx.reply('⏳ Günlük okul ve ödev özeti hazırlanıyor, lütfen bekleyin...');
  try {
    const result = await api.triggerDailySummary();
    console.log(`[bot] /summary done: ${result.groupsSummarized} groups`);
    let reply = `✅ Günlük özet hazırlandı ve paylaşıldı (${result.groupsSummarized} grup)`;
    if (result.errors.length > 0) {
      reply += `\n\n⚠️ Hatalar:\n${result.errors.join('\n')}`;
    }
    await ctx.reply(reply);
  } catch (err) {
    console.error('[bot] /summary error:', err);
    await ctx.reply(`❌ Hata: ${err instanceof Error ? err.message : String(err)}`);
  }
});

summaryFeature.command('today', async (ctx) => {
  console.log(`[bot] /today from ${ctx.from?.first_name || 'unknown'}`);
  await ctx.reply('⏳ Günlük program kontrol ediliyor...');
  try {
    const result = await api.executeTaskByName('todays-schedule');
    if (result.success) {
      console.log(`[bot] /today done: ${result.steps?.length ?? 0} steps`);
      await ctx.reply(`✅ Program gönderildi!`);
    } else {
      console.error(`[bot] /today failed: ${result.error}`);
      await ctx.reply(`❌ Başarısız: ${result.error}`);
    }
  } catch (err) {
    console.error('[bot] /today error:', err);
    await ctx.reply(`❌ Hata: ${err instanceof Error ? err.message : String(err)}`);
  }
});

summaryFeature.command('report', async (ctx) => {
  console.log(`[bot] /report from ${ctx.from?.first_name || 'unknown'}`);
  await ctx.reply('⏳ Okul günlük raporu hazırlanıyor...');
  try {
    const result = await api.executeTaskByName('school-daily-report');
    if (result.success) {
      console.log(`[bot] /report done: ${result.steps?.length ?? 0} steps`);
      await ctx.reply(`✅ Rapor oluşturuldu ve gönderildi!`);
    } else {
      console.error(`[bot] /report failed: ${result.error}`);
      await ctx.reply(`❌ Başarısız: ${result.error}`);
    }
  } catch (err) {
    console.error('[bot] /report error:', err);
    await ctx.reply(`❌ Hata: ${err instanceof Error ? err.message : String(err)}`);
  }
});
