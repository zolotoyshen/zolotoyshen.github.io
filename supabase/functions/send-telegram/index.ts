// Supabase Edge Function · отправка заказа в Telegram (Deno)
// Секреты: TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID (Settings → Edge Functions → Secrets)
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' } });

const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max);
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rub = (n: number) => new Intl.NumberFormat('ru-RU').format(Math.round(Number(n) || 0)) + ' ₽';

function buildMessage(o: any) {
  const items = Array.isArray(o.items) ? o.items.slice(0, 40) : [];
  const lines = items.map((i: any) => {
    const size = i.size ? ` · ${esc(clean(i.size, 24))}` : '';
    const spice = i.spice && i.spice !== 'Не остро' ? `, ${esc(clean(i.spice, 24))}` : '';
    const qty = Number(i.qty) || 1;
    return `• ${esc(clean(i.name, 70))}${size}${spice} × ${qty} — ${rub((Number(i.price) || 0) * qty)}`;
  });
  const method = o.method === 'delivery' ? 'доставка по ЖК' : 'самовывоз';
  const pay = o.payment_type === 'sbp' ? 'СБП · ждёт подтверждения' : 'при получении';
  const tail = [
    o.discount ? `Скидка: −${rub(o.discount)}` : '',
    o.delivery_fee ? `Доставка: +${rub(o.delivery_fee)}` : '',
    `<b>Итого: ${rub(o.total_price)}</b>`,
    '',
    `Гость: <b>${esc(clean(o.customer_name, 80))}</b>`,
    `Телефон: ${esc(clean(o.phone, 30))}`,
    o.pickup_time ? `Время: ${esc(clean(o.pickup_time, 40))}` : '',
    o.comment ? `Комментарий: ${esc(clean(o.comment, 300))}` : '',
    o.promo ? `Промокод: ${esc(clean(o.promo, 20))}` : '',
  ].filter(Boolean);
  return ['🥢 <b>Новый заказ · Золотой Шен</b>', `№ <b>${esc(clean(o.order_number, 20))}</b> · ${esc(method)} · ${esc(pay)}`, '', ...lines, '', ...tail].join('\n');
}

async function tg(token: string, chatId: string, text: string) {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  const r = await res.json().catch(() => ({}));
  return { chat_id: chatId, ok: !!(res.ok && r.ok), message_id: r?.result?.message_id ?? null, error: r?.description ?? null };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const token = Deno.env.get('TELEGRAM_BOT_TOKEN') || '';
  const ids = (Deno.env.get('TELEGRAM_ADMIN_CHAT_ID') || '').split(/[,\s;]+/).map(s => s.trim()).filter(Boolean);
  if (!token || !ids.length) return json({ error: 'server_not_configured' }, 500);

  const raw = await req.text();
  if (raw.length > 16000) return json({ error: 'payload_too_large' }, 413);
  let data: any;
  try { data = JSON.parse(raw); } catch { return json({ error: 'bad_json' }, 400); }

  if (data?.ping === true) {
    const sent = [];
    for (const id of ids) sent.push(await tg(token, id, '✅ <b>Уведомления о заказах подключены</b>\nЗолотой Шен · это тестовое сообщение, заказов пока нет.'));
    return json({ ok: sent.some(s => s.ok), sent });
  }

  const orderNumber = clean(data.order_number, 20);
  const name = clean(data.customer_name, 80);
  const phone = clean(data.phone, 30);
  const total = Number(data.total_price) || 0;
  if (!/^[A-Za-z0-9-]{4,20}$/.test(orderNumber)) return json({ error: 'bad_order_number' }, 400);
  if (name.length < 1) return json({ error: 'bad_name' }, 400);
  if (phone.replace(/\D/g, '').length < 10) return json({ error: 'bad_phone' }, 400);
  if (total < 0 || total > 200000) return json({ error: 'bad_total' }, 400);

  const text = buildMessage({ ...data, order_number: orderNumber, customer_name: name, phone, total_price: total });
  const sent = [];
  for (const id of ids) sent.push(await tg(token, id, text));
  if (!sent.some(s => s.ok)) return json({ error: 'telegram_failed', sent }, 502);
  return json({ ok: true, sent });
});
