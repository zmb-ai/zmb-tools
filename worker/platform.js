// Multi-bot platform: one Worker serves every bot on the account.
// A new bot = a row in `bots` (BotFather token + kind), no code change.

const VERSION = '1.1.0';

// One line at the end of every /start welcome, in every bot. The owner's exact
// wording, kept in one place so it can be changed once.
const FATHER_DUA = '🤲 ادعُ لوالدي بالرحمة، وصلِّ على النبي ﷺ';


const MAX_UPLOAD = 49 * 1024 * 1024;
const USER_DAILY = 25;
const GLOBAL_DAILY = 3500;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

/* ---------------- telegram ---------------- */
async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  let j = {};
  try { j = await r.json(); } catch (e) { j = { ok: false, description: 'bad json' }; }
  if (!j.ok) console.log('tg_fail', method, j.error_code, j.description);
  return j;
}

async function tgForm(env, method, form) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: 'POST', body: form });
  let j = {};
  try { j = await r.json(); } catch (e) { j = { ok: false, description: 'bad json' }; }
  if (!j.ok) console.log('tg_fail', method, j.error_code, j.description);
  return j;
}

/* ---------------- d1 ---------------- */
async function q(env, sql, ...args) { return env.DB.prepare(sql).bind(...args).all(); }
async function q1(env, sql, ...args) { return env.DB.prepare(sql).bind(...args).first(); }
async function run(env, sql, ...args) { return env.DB.prepare(sql).bind(...args).run(); }

function todayUTC(d = new Date()) { return d.toISOString().slice(0, 10); }

async function getUser(env, chatId, from) {
  const bk = env.BOT_KEY;
  let u = await q1(env, 'SELECT * FROM users WHERE bot_key = ? AND chat_id = ?', bk, chatId);
  if (u) {
    await run(env, 'UPDATE users SET last_seen = ? WHERE bot_key = ? AND chat_id = ?', Date.now(), bk, chatId);
    return u;
  }
  const lang = (from && from.language_code || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';
  await run(env,
    'INSERT OR IGNORE INTO users (bot_key, chat_id, lang, created_at, last_seen, day, day_count, referred_by) VALUES (?,?,?,?,?,?,0,?)',
    bk, chatId, lang, Date.now(), Date.now(), todayUTC(), 0);
  u = await q1(env, 'SELECT * FROM users WHERE bot_key = ? AND chat_id = ?', bk, chatId);
  return u;
}

async function getConfig(env, key, fallback = null) {
  const row = await q1(env, 'SELECT v FROM config WHERE bot_key = ? AND k = ?', env.BOT_KEY, key);
  return row ? row.v : fallback;
}
async function setConfig(env, key, value) {
  return run(env, 'INSERT INTO config (bot_key, k, v) VALUES (?,?,?) ON CONFLICT(bot_key,k) DO UPDATE SET v = excluded.v', env.BOT_KEY, key, String(value));
}

// Comma-separated chat ids in the per-bot `admins` config row. Owner-only commands.
async function isAdmin(env, chatId) {
  const raw = await getConfig(env, 'admins', '');
  const ids = String(raw).split(',').map(s => s.trim()).filter(Boolean);
  return ids.includes(String(chatId));
}

/* ---------------- counters ---------------- */
async function bump(env, metric, by = 1) {
  const day = todayUTC();
  return run(env,
    'INSERT INTO counters (bot_key, day, metric, n) VALUES (?,?,?,?) ON CONFLICT(bot_key,day,metric) DO UPDATE SET n = n + excluded.n',
    env.BOT_KEY, day, metric, by);
}
async function readCounters(env, day) {
  const rows = await q(env, 'SELECT metric, n FROM counters WHERE bot_key = ? AND day = ?', env.BOT_KEY, day);
  const out = {};
  for (const r of rows.results || []) out[r.metric] = r.n;
  return out;
}

/* ---------------- quota ---------------- */
async function takeQuota(env, user) {
  const day = todayUTC();
  const global = await readCounters(env, day);
  if ((global.links || 0) >= GLOBAL_DAILY) return { ok: false, reason: 'global' };
  if (user.day !== day) {
    await run(env, 'UPDATE users SET day = ?, day_count = 0 WHERE bot_key = ? AND chat_id = ?', day, env.BOT_KEY, user.chat_id);
    user.day = day; user.day_count = 0;
  }
  if ((user.day_count || 0) >= USER_DAILY) return { ok: false, reason: 'user' };
  await run(env, 'UPDATE users SET day_count = day_count + 1 WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, user.chat_id);
  await bump(env, 'links');
  return { ok: true, left: USER_DAILY - (user.day_count + 1) };
}

/* ---------------- languages ---------------- */
const L = {
  ar: {
    name: 'العربية',
    welcome: (first) => `أهلاً${first ? ' ' + first : ''} 👋\n\nابعتلي أي لينك فيديو من تيك توك أو إكس (تويتر) وأنا أنزّله لك هنا على طول، من غير علامة مائية ومن غير إعلانات مزعجة.\n\nالاستخدام مجاني بالكامل.`,
    help: `إزاي تستخدمني:\n\n١. انسخ لينك الفيديو\n٢. الصقه هنا وابعته\n٣. هجيلك بالفيديو في ثواني\n\nبشتغل مع: تيك توك، إكس/تويتر، وأي لينك مباشر لصورة أو فيديو.\n\nأوامر: /start /help /lang /quota /share`,
    working: '⏳ بجيب الفيديو...',
    unsupported: 'اللينك ده مش مدعوم لسه. بشتغل مع تيك توك وإكس (تويتر) واللينكات المباشرة للملفات.\n\nابعتلي لينك تيك توك أو إكس، أو لينك ملف مباشر، وأنا هنزّله لك ببلاش ومن غير علامة مائية.',
    notALink: 'ابعتلي لينك فيديو من تيك توك أو إكس وأنا هنزّله لك.',
    ctReady: 'تمام، أنت صاحب البوت دلوقتي وأي رسالة تيجي هتوصلك هنا.',
    ctStart: 'ابعت رسالتك، وهتوصل لصاحب البوت ومعاها اسمك ويوزرك على تيليجرام.',
    ctOwner: (n) => 'أنت صاحب البوت. عدد الرسائل اللي وصلتك: ' + n,
    ctHead: (who, body) => 'رسالة جديدة\nمن: ' + who + '\n\n' + body,
    ctThanks: 'وصلت رسالتك. بنبعت لصاحب البوت رسالتك ومعاها اسمك ويوزرك على تيليجرام.',
    failed: 'مقدرتش أحمّل الفيديو ده. ممكن يكون خاص أو محذوف أو المنصة رفضت الطلب. جرّب لينك تاني.',
    xNoVideo: 'البوست ده مفيش فيه فيديو ولا صورة. ابعت لينك البوست اللي فيه الفيديو نفسه.',
    xGone: 'البوست ده مش موجود — غالباً اتحذف.',
    xPrivate: 'الحساب ده خاص، فمش هقدر أجيب الفيديو.',
    xNotTweet: 'ده مش لينك بوست. ابعت لينك التغريدة نفسها اللي فيها الفيديو.',
    tooBig: (mb) => `الفيديو حجمه ${mb} ميجا، وأكبر حجم أقدر أبعته هنا ٤٩ ميجا. ده اللينك المباشر تحمّله بنفسك:`,
    quotaUser: (n) => `خلصت الـ ${n} لينك بتوع النهاردة. رجّعلي بكرة وأنا تحت أمرك 🙏`,
    quotaGlobal: 'الضغط عالي جداً دلوقتي. جرّب تاني بعد شوية.',
    quotaLeft: (n) => `فاضل لك ${n} لينك النهاردة.`,
    share: 'عايز تنزّل حاجة تانية؟ ابعت اللينك 👇',
    shareBtn: '📤 شارك البوت',
    addGroup: '➕ ضيفني لمجموعتك',
    sponsorTag: 'إعلان',
    langSet: 'تمام، هكلّمك بالعربي من دلوقتي.',
    langAsk: 'اختار اللغة اللي تحب أكلمك بيها:',
    mvAsk: 'ابعتلي اسم فيلم أو مسلسل، بالعربي أو بالإنجليزي، وأنا أقولك عنه كل حاجة وفين تشوفه قانوني في مصر.',
    mvNotFound: (q) => `مش لاقي حاجة اسمها «${q}». جرّب تكتبها بشكل تاني، أو ابعت الاسم الإنجليزي.`,
    mvRating: (r, v) => `⭐ ${r}/10${v ? ' من ' + Number(v).toLocaleString('en-US') + ' تقييم' : ''}`,
    mvRuntime: (h, m) => '⏱ ' + (h ? h + ' ساعة ' : '') + (m ? m + ' دقيقة' : ''),
    mvSeasons: (n) => `📺 ${n} موسم`,
    mvWhereHead: '📺 فين تشوفه قانوني في مصر:',
    mvFreeTag: 'مجاني',
    mvAdsTag: 'بإعلانات',
    mvSubTag: 'اشتراك',
    mvRentTag: 'إيجار',
    mvBuyTag: 'شراء',
    mvJustWatch: 'بيانات المنصات من JustWatch.',
    mvNoWhere: '📺 مش متاح على أي منصة قانونية في مصر دلوقتي. لو عايز تنبيه أول ما ينزل، اكتب /watch واسم الفيلم.',
    mvTrailerTag: 'تريلر',
    mvTrailerBtn: '▶️ التريلر',
    mvWhereBtn: '📺 المنصات',
    mvBusy: 'الخدمة مش راضية ترد دلوقتي. جرّب تاني بعد شوية.',
    mvAlso: (t, y) => `فيه كمان: ${t}${y ? ' (' + y + ')' : ''}`,
    mvNoPirate: 'أنا بعرض معلومات الأفلام وفين تشوفها قانوني بس. مفيش تحميل ولا بث ولا روابط مواقع قرصنة، وده مش هعمله.',
    mvTrendHead: '🔥 الأكثر رواجاً الأسبوع ده:',
    mvFreeHead: '🆓 مجاني دلوقتي في مصر:',
    mvFreeNote: 'دول متاحين على خدمات مجانية أو بإعلانات في مصر. اضغط على أي اسم تشوف تفاصيله.',
    mvFreeEmpty: 'مفيش أفلام مجانية ظاهرة في مصر دلوقتي. جرّب تاني بعد شوية.',
    mvWatchAsk: 'اكتب /watch واسم الفيلم، وأنا أبعتلك أول ما ينزل على منصة قانونية في مصر أو يبقى مجاني.',
    mvWatchNow: (t, w) => `✅ سجّلت «${t}».\n\nمتاح دلوقتي: ${w}\n\nهبعتلك أول ما يتغير حاجة، منصة جديدة أو نسخة مجانية.`,
    mvWatchNone: (t) => `✅ سجّلت «${t}».\n\nمش على أي منصة في مصر دلوقتي، وهبعتلك أول ما ينزل.`,
    mvWatchHint: 'قائمتك بـ /watch، وتشيل حاجة بـ /unwatch واسمها.',
    mvWatchEmpty: 'مفيش حاجة متسجلة عندك. اكتب /watch واسم فيلم وأنا أتابعهولك.',
    mvWatchListHead: '🔔 بتتابع:',
    mvWatchRemoveHint: 'عايز تشيل حاجة؟ اكتب /unwatch واسم الفيلم.',
    mvWatchRemoveMiss: (n) => `مفيش حاجة اسمها «${n}» في قائمتك.`,
    mvWatchRemoved: (t) => `شلت «${t}» من قائمتك.`,
    mvAlertFree: (t) => `🆓 «${t}» بقى متاح مجاناً في مصر!`,
    mvAlertNew: (t) => `📺 «${t}» نزل على منصة قانونية في مصر.`,
    mvMaybe: 'يمكن تقصد:',
    mvAttrib: 'بيانات الأفلام من TMDB. البوت بيستخدم TMDB API بس مش معتمد ولا مدعوم من TMDB.',
    mvSep: '\u060C ',
    noteArabic: '',
    adhBtn: '📖 الأذكار',
    remind6: '٦ الصبح',
    remind12: '١٢ الظهر',
    remind20: '٨ بالليل',
    remindOff: 'لا شكراً',
    stats: 'الإحصائيات',
    noStats: 'مفيش إحصائيات لسه.',
    prayerAsk: 'ابعتلي اسم المدينة وأنا أجيبلك مواعيد الصلاة النهاردة.',
    prayerNotFound: 'مش لاقي المدينة دي. جرّب تكتبها بشكل تاني.',
    prayerErr: 'مقدرتش أجيب المواعيد دلوقتي. جرّب تاني بعد شوية.',
    prayerHeader: (city, date) => `مواعيد الصلاة في ${city}${date ? ' — ' + date : ''}`,
    prayerFajr: 'الفجر',
    prayerDhuhr: 'الظهر',
    prayerAsr: 'العصر',
    prayerMaghrib: 'المغرب',
    prayerIsha: 'العشاء',
    prayerNext: (name, h, m) => `الصلاة الجاية: ${name} بعد ${h} ساعة و ${m} دقيقة`,
    prayerNextShort: (name, m) => `الصلاة الجاية: ${name} بعد ${m} دقيقة`,
    weatherAsk: 'ابعتلي اسم المدينة وأنا أقولك الطقس.',
    weatherNotFound: 'مش لاقي المدينة دي. جرّب اسم تاني.',
    weatherErr: 'خدمة الطقس مش راضية ترد دلوقتي. جرّب بعد شوية.',
    weatherTemp: 'الحرارة',
    weatherHum: 'الرطوبة',
    weatherWind: 'الرياح',
    weatherHigh: 'العليا',
    weatherLow: 'الصغرى',
    qrAsk: 'ابعتلي أي نص أو لينك وأنا أعملك كود QR.',
    qrTooLong: 'النص طويل أوي على كود QR. خليه أقل من 400 حرف.',
    qrBusy: 'خدمة الكود مشغولة دلوقتي. جرّب تاني بعد شوية.',
    tbAsk: 'اضغط الزر تحت كل ما تسبّح.',
    tbBtnAdd: 'سبّح +١',
    tbBtnReset: 'تصفير',
    tbToday: (n) => `النهاردة: ${n}`,
    tbAll: (n) => `المجموع الكلي: ${n}`,
    tbStreak: (n) => `🔥 ${n} أيام على التوالي`,
    tbMilestone: (n) => `ما شاء الله، ${n} تسبيحة النهاردة 🤍`,
    tbKeep: (n) => `${n} ✔️ كمّل`,
    tbResetDone: 'اتصفّر. نبدأ من الأول 🤍',
    tbDua: 'قبل ما تبدأ: ادعي بالرحمة لوالد صاحب البوت، محمد خليل إسماعيل 🤍 وصلّي على النبي ﷺ.',
    zkAsk: 'ابعت أي كلمة أو جملة وأنا أرجّعهالك مزخرفة، وتختار الشكل اللي يعجبك.',
    zkPick: 'اضغط على أي شكل تاخده لوحده:',
    zkSafe: 'كل الأشكال دي بتشتغل في تليجرام وواتساب. لو شكل طلع مربعات على موبايل قديم، جرّب اللي بعده.',
    zkBtnOne: 'شكل واحد بس',
    tbFirstText: 'دي عدّاد تسبيح: كل مرة تضغط «سبّح +١» بتتسجل، والعداد بيحفظ مجموعك. حسبتلك أول واحدة 👇',
    tbAskRemind: 'أفكّرك كل يوم؟ اختار وقت، ومش هبعت لحد ما تختار.',
    tbRemindSet: (hm) => `تمام، هفكّرك كل يوم الساعة ${hm}.`,
    tbRemindOff: 'مفيش تذكير. لو غيرت رأيك اكتب /remind.',
    tbRemindPing: (n) => `🕌 وقت التسبيح\nالنهاردة: ${n}`,
    tbHelp: 'إزاي تستخدمني:\n\n١. اضغط زر «سبّح +١» كل ما تخلّص تسبيحة\n٢. العداد بيتحفظ لوحده، لو قفلت تليجرام وفتحته تاني هتلاقيه زي ما هو\n٣. «تصفير» بيبدأ عدّ النهاردة من الأول، والمجموع الكلي بيفضل محفوظ\n\nأوامر: /start /tasbih /reset /remind /lang /share',
    aiAsk: 'اكتب سؤالك وأنا أرد عليك. شرح، فكرة، كود، أو أي حاجة في الدراسة.',
    aiTooLong: (n) => 'رسالتك طويلة أوي. خليها أقل من ' + n + ' حرف.',
    aiQuota: (n) => 'خلصت الـ ' + n + ' رسالة بتوع النهاردة. البوت مجاني والكوتة بترجع بكرة 🙏',
    aiBusyQuota: 'الضغط عالي دلوقتي والبوت مش هيلحق يرد. جرّب بعد شوية.',
    aiErr: 'مقدرتش أرد دلوقتي. جرّب تاني بعد لحظة.',
    aiNoKey: 'الخدمة مش متظبطة دلوقتي. جرّب بعد شوية.',
    aiLeft: (n) => 'فاضل لك ' + n + ' رسائل النهاردة.',
    aiCut: 'الرد اتقطع في النص. ابعت «كمل» لو محتاج الباقي.',
    aiLinkHead: '📄 ملخص الصفحة',
    aiLinkFail: 'مقدرتش أفتح اللينك ده. ممكن يكون مقفول أو مش صفحة عادية. جرّب لينك تاني أو ابعت النص نفسه.',
    trAsk: 'ابعت نص أو لينك أو رسالة صوتية وأنا أترجمها، وأقولك اللغة الأصلية كانت إيه.',
    trVoiceFail: 'مقدرتش أسمع الرسالة الصوتية. ابعت النص مكتوب وأنا أترجمه.',
    trLinkFail: 'مقدرتش أقرا اللينك ده، ممكن يكون مقفول أو مش صفحة. ابعت النص نفسه.',
    trFail: 'الترجمة مش راجعة دلوقتي. جرّب تاني بعد لحظة.',
    trQuota: (n) => 'خلصت الـ ' + n + ' ترجمة بتوع النهاردة. الكوتة بترجع بكرة 🙏',
    trHead: (src, tgt) => '🌐 من ' + src + ' إلى ' + tgt,
    trHeard: (t) => '📝 اللي سمعته: ' + t,
    trCut: '✂️ النص كان طويل فترجمت أوله.',
    pxErr: 'مصادر الأسعار مش راجعة دلوقتي. جرّب بعد دقيقة.',
    pxUpdated: (t) => '⏱ آخر تحديث ' + t + ' (القاهرة)',
    imAsk: 'اكتب وصف الصورة اللي عايزها وأنا أرسمها. وينفع كمان تبعت صورة ومعاها وصف وأنا أعدّلها.',
    imWorking: '🎨 برسم...',
    imEditWorking: '🎨 بعدّل الصورة...',
    imQuota: (n) => 'خلصت الـ ' + n + ' صور بتوع النهاردة. الكوتة بترجع بكرة 🙏',
    imBlocked: 'الوصف ده مش مسموح. البوت مش بيعمل محتوى +18 أو عنيف. جرّب وصف تاني.',
    imFail: 'مقدرتش أعمل الصورة دلوقتي. جرّب تاني بعد لحظة.',
    imEditFail: 'التعديل مش راضي يشتغل على الصورة دي. جرّب صورة تانية أو وصف أبسط.',
    imNoCaption: 'ابعت الصورة ومعاها كلام بيقول عايز تعدّل إيه فيها.',
    imTooLong: (n) => 'الوصف طويل أوي. خليه أقل من ' + n + ' حرف.',
    imLeft: (n) => 'فاضل لك ' + n + ' صور النهاردة.',
    aiHelp: 'إزاي تستخدمني:\n\n١. اكتب سؤالك في أي حاجة وأنا أرد\n٢. الرد بلغة اللي بتكتب بيها: عربي أو إنجليزي\n٣. ٢٠ رسالة في اليوم لكل واحد، مجاني\n\nأوامر: /start /help /lang /quota /share\n\nوينفع كمان تكتب «ارسم ...» وأنا أرسمهالك (٥ صور في اليوم).',
    trHelp: 'إزاي تستخدمني:\n\n١. ابعت نص وأنا أترجمه\n٢. ابعت لينك صفحة وأنا أترجم محتواها\n٣. ابعت رسالة صوتية وأنا أسمعها وأترجمها\n\nالترجمة بتبقى للعربي لو لغتك عربي، وللإنجليزي لو لغتك إنجليزي، وبتقولك اللغة الأصلية كانت إيه.\n\nأوامر: /start /help /lang /quota /share',
    pxHelp: 'إزاي تستخدمني:\n\nابعت «سعر» وأنا أجبلك الدولار والدهب والعملات الرقمية كلهم.\nأو اسأل عن حاجة واحدة: «الدهب»، «الدولار»، «بيتكوين».\n\nالسعر بيتحدث أول ما تسأل، مش كل ثانية.\n\nأوامر: /start /help /lang /share',
    imHelp: 'إزاي تستخدمني:\n\n١. اكتب وصف الصورة اللي عايزها وأنا أرسمها\n٢. ابعت صورة ومعاها كلام بيقول التعديل وأنا أعدّلها\n٣. ٨ صور في اليوم لكل واحد، مجاني\n\nممنوع أي محتوى +18 أو عنيف.\n\nأوامر: /start /help /lang /quota /share',
  },
  en: {
    name: 'English',
    welcome: (first) => `Hey${first ? ' ' + first : ''} 👋\n\nSend me any TikTok or X (Twitter) video link and I'll send the file back here, no watermark, no fuss.\n\nFree to use.`,
    help: `How to use me:\n\n1. Copy a video link\n2. Paste it here\n3. I send the file back in seconds\n\nWorks with: TikTok, X/Twitter, and any direct image or video link.\n\nCommands: /start /help /lang /quota /share`,
    working: '⏳ Fetching your file...',
    unsupported: "That link isn't supported yet. I handle TikTok, X (Twitter) and direct file links.\n\nSend me a TikTok or X link, or a direct file link, and I'll download it for you, free and with no watermark.",
    notALink: 'Send me a TikTok or X video link and I will fetch it.',
    ctReady: 'Done. You are the owner of this bot; anything people send here comes to you.',
    ctStart: 'Send your message. It reaches the bot owner together with your Telegram name and username.',
    ctOwner: (n) => 'You are the owner. Messages received: ' + n,
    ctHead: (who, body) => 'New message\nFrom: ' + who + '\n\n' + body,
    ctThanks: 'Sent. Your message, your Telegram name and your username went to the bot owner.',
    failed: "Couldn't fetch that one. It may be private, deleted, or the platform refused the request. Try another link.",
    xNoVideo: "That post has no video or image. Send the link to the post that actually has the video.",
    xGone: "That post doesn't exist — it was probably deleted.",
    xPrivate: "That account is private, so I can't fetch the video.",
    xNotTweet: "That isn't a post link. Send the link to the tweet itself.",
    tooBig: (mb) => `That file is ${mb} MB and I can only send up to 49 MB here. Here is the direct link:`,
    quotaUser: (n) => `You've used your ${n} links for today. Come back tomorrow 🙏`,
    quotaGlobal: 'Heavy load right now. Try again in a bit.',
    quotaLeft: (n) => `${n} links left today.`,
    share: 'Want another one? Send the link 👇',
    shareBtn: '📤 Share this bot',
    addGroup: '➕ Add me to your group',
    sponsorTag: 'Ad',
    langSet: 'Done, I will talk to you in English from now on.',
    langAsk: 'Choose the language you want me to use:',
    mvAsk: 'Send me a film or series name, in Arabic or English, and I will tell you all about it and where it is legally available in Egypt.',
    mvNotFound: (q) => `Nothing found for "${q}". Try another spelling, or send the English title.`,
    mvRating: (r, v) => `⭐ ${r}/10${v ? ' from ' + Number(v).toLocaleString('en-US') + ' ratings' : ''}`,
    mvRuntime: (h, m) => '⏱ ' + (h ? h + 'h ' : '') + (m ? m + 'm' : ''),
    mvSeasons: (n) => `📺 ${n} season${n === 1 ? '' : 's'}`,
    mvWhereHead: '📺 Where to watch it legally in Egypt:',
    mvFreeTag: 'Free',
    mvAdsTag: 'With ads',
    mvSubTag: 'Subscription',
    mvRentTag: 'Rent',
    mvBuyTag: 'Buy',
    mvJustWatch: 'Availability data by JustWatch.',
    mvNoWhere: '📺 Not on any legal service in Egypt right now. Want a heads-up the moment it lands? Send /watch and the title.',
    mvTrailerTag: 'Trailer',
    mvTrailerBtn: '▶️ Trailer',
    mvWhereBtn: '📺 Where to watch',
    mvBusy: 'The service is not answering right now. Try again in a bit.',
    mvAlso: (t, y) => `Also found: ${t}${y ? ' (' + y + ')' : ''}`,
    mvNoPirate: 'I only show film information and where to watch it legally. No downloads, no streams, no pirate links, and that is not something I will do.',
    mvTrendHead: '🔥 Trending this week:',
    mvFreeHead: '🆓 Free in Egypt right now:',
    mvFreeNote: 'These are on free or ad-supported services in Egypt. Tap a title for the full card.',
    mvFreeEmpty: 'No free titles showing for Egypt right now. Try again in a bit.',
    mvWatchAsk: 'Send /watch and the film name, and I will message you the moment it lands on a legal service in Egypt or turns free.',
    mvWatchNow: (t, w) => `✅ Watching "${t}".\n\nAvailable now: ${w}\n\nI will message you when anything changes: a new service, or a free copy.`,
    mvWatchNone: (t) => `✅ Watching "${t}".\n\nNot on any Egyptian service right now. I will message you the moment it lands.`,
    mvWatchHint: 'Your list is /watch, and /unwatch plus a name removes one.',
    mvWatchEmpty: 'Nothing on your list yet. Send /watch and a film name and I will track it.',
    mvWatchListHead: '🔔 You are watching:',
    mvWatchRemoveHint: 'Want to remove one? Send /unwatch and the title.',
    mvWatchRemoveMiss: (n) => `"${n}" is not on your list.`,
    mvWatchRemoved: (t) => `Removed "${t}" from your list.`,
    mvAlertFree: (t) => `🆓 "${t}" is free in Egypt now!`,
    mvAlertNew: (t) => `📺 "${t}" just landed on a legal service in Egypt.`,
    mvMaybe: 'Did you mean:',
    mvAttrib: 'Film data from TMDB. This bot uses the TMDB API but is not endorsed or certified by TMDB.',
    mvSep: ', ',
    noteArabic: '',
    adhBtn: '📖 Adhkar',
    remind6: '6 AM',
    remind12: '12 PM',
    remind20: '8 PM',
    remindOff: 'No thanks',
    stats: 'Stats',
    noStats: 'No stats yet.',
    prayerAsk: 'Send me a city name and I will get today\'s prayer times.',
    prayerNotFound: 'I could not find that city. Try another spelling.',
    prayerErr: 'Could not fetch the times right now. Try again shortly.',
    prayerHeader: (city, date) => `Prayer times in ${city}${date ? ' — ' + date : ''}`,
    prayerFajr: 'Fajr',
    prayerDhuhr: 'Dhuhr',
    prayerAsr: 'Asr',
    prayerMaghrib: 'Maghrib',
    prayerIsha: 'Isha',
    prayerNext: (name, h, m) => `Next: ${name} in ${h}h ${m}m`,
    prayerNextShort: (name, m) => `Next: ${name} in ${m}m`,
    weatherAsk: 'Send me a city name and I will tell you the weather.',
    weatherNotFound: 'I could not find that city. Try another name.',
    weatherErr: 'The weather service is not answering right now. Try again shortly.',
    weatherTemp: 'Temp',
    weatherHum: 'Humidity',
    weatherWind: 'Wind',
    weatherHigh: 'High',
    weatherLow: 'Low',
    qrAsk: 'Send me any text or link and I will make a QR code.',
    qrTooLong: 'That is too long for a QR code. Keep it under 400 characters.',
    qrBusy: 'The QR service is busy. Try again in a moment.',
    tbAsk: 'Tap the button each time you finish a tasbih.',
    tbBtnAdd: 'Count +1',
    tbBtnReset: 'Reset',
    tbToday: (n) => `Today: ${n}`,
    tbAll: (n) => `All time: ${n}`,
    tbStreak: (n) => `🔥 ${n} days in a row`,
    tbMilestone: (n) => `MashaAllah, ${n} today 🤍`,
    tbKeep: (n) => `${n} ✔️ keep going`,
    tbResetDone: 'Reset. Starting fresh 🤍',
    tbDua: 'Before you start: make dua for the bot owner\'s father, Mohamed Khalil Ismail 🤍 and send blessings on the Prophet ﷺ.',
    zkAsk: 'Send any word or sentence and I will give it back in fancy styles you can copy anywhere.',
    zkPick: 'Tap a style to get it on its own:',
    zkSafe: 'These render in Telegram and WhatsApp. If a style shows as empty boxes on an old phone, try the next one.',
    zkBtnOne: 'One style only',
    tbFirstText: 'This is a tasbih counter: tap "Count +1" each time and it keeps your total. I counted your first one 👇',
    tbAskRemind: 'Shall I remind you every day? Pick a time, and I will not message you unless you do.',
    tbRemindSet: (hm) => `Done, I will remind you every day at ${hm}.`,
    tbRemindOff: 'No reminders. Type /remind if you change your mind.',
    tbRemindPing: (n) => `🕌 Tasbih time\nToday: ${n}`,
    tbHelp: 'How I work:\n\n1. Tap "Count +1" each time you finish a tasbih\n2. The count saves itself, close Telegram and it is still there\n3. "Reset" restarts today\'s count and keeps your all-time total\n\nCommands: /start /tasbih /reset /remind /lang /share',
    aiAsk: 'Type your question and I answer it. Explanations, ideas, code, homework help.',
    aiTooLong: (n) => 'That is too long. Keep it under ' + n + ' characters.',
    aiQuota: (n) => 'You used your ' + n + ' messages for today. The bot is free and the limit resets tomorrow 🙏',
    aiBusyQuota: 'Heavy load right now, I cannot answer. Try again in a bit.',
    aiErr: 'Could not answer right now. Try again in a moment.',
    aiNoKey: 'The service is not configured right now. Try again shortly.',
    aiLeft: (n) => n + ' messages left today.',
    aiCut: 'The answer was cut off. Send "continue" if you need the rest.',
    aiLinkHead: '📄 Page summary',
    aiLinkFail: 'I could not open that link. It may be private or not a normal page. Try another link or send the text itself.',
    trAsk: 'Send text, a link, or a voice note and I translate it and tell you the original language.',
    trVoiceFail: 'I could not hear that voice note. Type the text and I will translate it.',
    trLinkFail: 'I could not read that link, it may be private or not a page. Send the text itself.',
    trFail: 'The translation did not come back. Try again in a moment.',
    trQuota: (n) => 'You used your ' + n + ' translations for today. It resets tomorrow 🙏',
    trHead: (src, tgt) => '🌐 From ' + src + ' to ' + tgt,
    trHeard: (t) => '📝 What I heard: ' + t,
    trCut: '✂️ The text was long, so I translated the first part.',
    pxErr: 'The price sources are not answering right now. Try again in a minute.',
    pxUpdated: (t) => '⏱ Updated ' + t + ' (Cairo)',
    imAsk: 'Describe the image you want and I will draw it. You can also send a photo with a caption and I will edit it.',
    imWorking: '🎨 Drawing...',
    imEditWorking: '🎨 Editing your photo...',
    imQuota: (n) => 'You used your ' + n + ' images for today. It resets tomorrow 🙏',
    imBlocked: 'That description is not allowed. No adult or violent content here. Try another description.',
    imFail: 'Could not make the image right now. Try again in a moment.',
    imEditFail: 'The edit did not work on that photo. Try another photo or a simpler description.',
    imNoCaption: 'Send the photo with a caption saying what to change.',
    imTooLong: (n) => 'That description is too long. Keep it under ' + n + ' characters.',
    imLeft: (n) => n + ' images left today.',
    aiHelp: 'How I work:\n\n1. Type your question and I answer it\n2. I answer in the language you write in\n3. 20 messages a day per person, free\n\nCommands: /start /help /lang /quota /share\n\nYou can also write "draw ..." and I draw it (5 images a day).',
    trHelp: 'How I work:\n\n1. Send text and I translate it\n2. Send a page link and I translate its content\n3. Send a voice note and I listen to it and translate it\n\nThe translation goes to Arabic when your language is Arabic, English when it is English, and I tell you what the original language was.\n\nCommands: /start /help /lang /quota /share',
    pxHelp: 'How I work:\n\nSend "price" and I give you the dollar, gold, and crypto board.\nOr ask for one thing: "gold", "dollar", "bitcoin".\n\nPrices refresh when you ask, not every second.\n\nCommands: /start /help /lang /share',
    imHelp: 'How I work:\n\n1. Describe the image and I draw it\n2. Send a photo with a caption and I edit it\n3. 8 images a day per person, free\n\nNo adult or violent content.\n\nCommands: /start /help /lang /quota /share',
  },
  es: {
    name: "Español",
    welcome: (first) => `Hola${first ? ' ' + first : ''} 👋

Envíame un enlace de vídeo de TikTok o X (Twitter) y te devuelvo el archivo aquí, sin marca de agua y sin molestias.

Es gratis.`,
    help: "Cómo usarme:\n\n1. Copia el enlace del vídeo\n2. Pégalo aquí\n3. Te devuelvo el archivo en segundos\n\nFunciona con: TikTok, X/Twitter y cualquier enlace directo de imagen o vídeo.\n\nComandos: /start /help /lang /quota /share",
    working: "⏳ Buscando tu archivo...",
    unsupported: "Ese enlace aún no está soportado. Trabajo con TikTok, X (Twitter) y enlaces directos a archivos.\n\nMándame un enlace de TikTok o de X, o un enlace directo a un archivo, y te lo descargo gratis y sin marca de agua.",
    notALink: "Envíame un enlace de TikTok o X y te lo descargo.",
    ctReady: "Listo. Ahora eres el dueño de este bot y todo lo que la gente envíe aquí te llegará a ti.",
    ctStart: "Envía tu mensaje. Llega al dueño del bot junto con tu nombre y tu usuario de Telegram.",
    ctOwner: (n) => `Eres el dueño. Mensajes recibidos: ${n}`,
    ctHead: (who, body) => `Mensaje nuevo
De: ${who}

${body}`,
    ctThanks: "Enviado. Tu mensaje, tu nombre y tu usuario de Telegram llegaron al dueño del bot.",
    failed: "No pude bajar ese archivo. Puede ser privado, borrado o la plataforma rechazó la petición. Prueba otro enlace.",
    xNoVideo: 'Ese post no tiene vídeo ni imagen. Manda el enlace del post que sí tiene el vídeo.',
    xGone: 'Ese post no existe — probablemente fue borrado.',
    xPrivate: 'Esa cuenta es privada, no puedo bajar el vídeo.',
    xNotTweet: 'Eso no es un enlace a un post. Manda el enlace del tuit.',
    tooBig: (mb) => `El archivo pesa ${mb} MB y aquí solo puedo enviar hasta 49 MB. Este es el enlace directo:`,
    quotaUser: (n) => `Ya usaste tus ${n} enlaces de hoy. Vuelve mañana 🙏`,
    quotaGlobal: "Hay mucha carga ahora. Inténtalo en un rato.",
    quotaLeft: (n) => `Te quedan ${n} enlaces hoy.`,
    share: "¿Quieres otro? Manda el enlace 👇",
    shareBtn: "📤 Compartir el bot",
    addGroup: "➕ Añádeme a tu grupo",
    sponsorTag: "Anuncio",
    langSet: "Listo, hablo contigo en español desde ahora.",
    stats: "Estadísticas",
    noStats: "Todavía no hay estadísticas.",
    prayerAsk: "Envíame el nombre de una ciudad y te doy los horarios de oración de hoy.",
    prayerNotFound: "No encontré esa ciudad. Prueba con otra forma de escribirla.",
    prayerErr: "No pude obtener los horarios ahora. Inténtalo en un rato.",
    prayerHeader: (city, date) => `Horarios de oración en ${city}${date ? ' — ' + date : ''}`,
    prayerFajr: "Fajr",
    prayerDhuhr: "Dhuhr",
    prayerAsr: "Asr",
    prayerMaghrib: "Maghrib",
    prayerIsha: "Isha",
    prayerNext: (name, h, m) => `Siguiente: ${name} en ${h}h ${m}m`,
    prayerNextShort: (name, m) => `Siguiente: ${name} en ${m}m`,
    weatherAsk: "Envíame una ciudad y te digo el tiempo.",
    weatherNotFound: "No encontré esa ciudad. Prueba con otro nombre.",
    weatherErr: "El servicio del tiempo no responde ahora. Inténtalo en un rato.",
    weatherTemp: "Temp",
    weatherHum: "Humedad",
    weatherWind: "Viento",
    weatherHigh: "Máx",
    weatherLow: "Mín",
    qrAsk: "Envíame un texto o un enlace y te hago un código QR.",
    qrTooLong: "Eso es demasiado largo para un código QR. Que no pase de 400 caracteres.",
    qrBusy: "El servicio de QR está ocupado. Inténtalo en un momento.",
    tbAsk: "Pulsa el botón cada vez que termines un tasbih.",
    tbBtnAdd: "Contar +1",
    tbBtnReset: "Reiniciar",
    tbToday: (n) => `Hoy: ${n}`,
    tbAll: (n) => `Total: ${n}`,
    tbStreak: (n) => `🔥 ${n} días seguidos`,
    tbMilestone: (n) => `MashaAllah, ${n} hoy 🤍`,
    tbKeep: (n) => `${n} ✔️ sigue así`,
    tbResetDone: "Reiniciado. Empezamos de nuevo 🤍",
    tbDua: "Antes de empezar: pide misericordia para el padre del dueño del bot, Mohamed Khalil Ismail 🤍 y bendiciones para el Profeta ﷺ.",
    zkAsk: "Envía cualquier palabra o frase y te la devuelvo con estilos decorativos que puedes copiar donde quieras.",
    zkPick: "Toca un estilo para recibirlo solo:",
    zkSafe: "Todos estos estilos se ven en Telegram y WhatsApp. Si uno sale como cuadros vacíos en un teléfono viejo, prueba el siguiente.",
    zkBtnOne: "Solo un estilo",
    tbFirstText: "Este es un contador de tasbih: pulsa «Contar +1» cada vez y guarda tu total. Te conté el primero 👇",
    tbAskRemind: "¿Te recuerdo cada día? Elige una hora, y no te escribo si no eliges.",
    tbRemindSet: (hm) => `Hecho, te recuerdo cada día a las ${hm}.`,
    tbRemindOff: "Sin recordatorios. Escribe /remind si cambias de idea.",
    tbRemindPing: (n) => `🕌 Hora del tasbih
Hoy: ${n}`,
    tbHelp: "Cómo funciono:\n\n1. Pulsa «Contar +1» cada vez que termines un tasbih\n2. El contador se guarda solo, cierra Telegram y sigue ahí\n3. «Reiniciar» empieza el día de cero y guarda tu total\n\nComandos: /start /tasbih /reset /remind /lang /share",
    noteArabic: "El texto del dhikr está en árabe.",
    adhBtn: "📖 Adhkar (en árabe)",
    langAsk: "Elige tu idioma:",
    remind6: "6 AM",
    remind12: "12 PM",
    remind20: "8 PM",
    remindOff: "No, gracias",
    zkGroups: { ar: "Árabe", latin: "Latino", sym: "Símbolos", safe: "Seguro" },
    adhMenu: "Elige una sección:",
    adhPrev: "◀ Anterior",
    adhNext: "Siguiente ▶",
    adhCounter: "🔢 Contador",
    adhSec: { morning: "Adhkar de la mañana", evening: "Adhkar de la tarde", sleep: "Adhkar antes de dormir", prayer: "Adhkar después de la oración" },
  },
  fr: {
    name: "Français",
    welcome: (first) => `Salut${first ? ' ' + first : ''} 👋

Envoie-moi un lien vidéo TikTok ou X (Twitter) et je te renvoie le fichier ici, sans filigrane et sans pub.

C'est gratuit.`,
    help: "Comment m'utiliser :\n\n1. Copie le lien de la vidéo\n2. Colle-le ici\n3. Je te renvoie le fichier en quelques secondes\n\nFonctionne avec : TikTok, X/Twitter et tout lien direct d'image ou de vidéo.\n\nCommandes : /start /help /lang /quota /share",
    working: "⏳ Je récupère ton fichier...",
    unsupported: "Ce lien n'est pas encore pris en charge. Je gère TikTok, X (Twitter) et les liens directs vers des fichiers.\n\nEnvoie-moi un lien TikTok ou X, ou un lien direct vers un fichier, et je te le télécharge gratuitement et sans filigrane.",
    notALink: "Envoie-moi un lien TikTok ou X et je te le télécharge.",
    ctReady: "C'est fait. Tu es maintenant le propriétaire de ce bot et tout ce qu'on lui envoie t'arrive ici.",
    ctStart: "Envoie ton message. Il arrive au propriétaire du bot avec ton nom et ton identifiant Telegram.",
    ctOwner: (n) => `Tu es le propriétaire. Messages reçus : ${n}`,
    ctHead: (who, body) => `Nouveau message
De : ${who}

${body}`,
    ctThanks: "Envoyé. Ton message, ton nom et ton identifiant Telegram sont arrivés au propriétaire du bot.",
    failed: "Je n'ai pas pu récupérer ce fichier. Il est peut-être privé, supprimé, ou la plateforme a refusé. Essaie un autre lien.",
    xNoVideo: "Ce post n'a ni vidéo ni image. Envoie le lien du post qui contient la vidéo.",
    xGone: "Ce post n'existe pas — il a probablement été supprimé.",
    xPrivate: 'Ce compte est privé, je ne peux pas récupérer la vidéo.',
    xNotTweet: "Ce n'est pas un lien de post. Envoie le lien du tweet.",
    tooBig: (mb) => `Ce fichier fait ${mb} Mo et je ne peux envoyer que 49 Mo ici. Voici le lien direct :`,
    quotaUser: (n) => `Tu as utilisé tes ${n} liens du jour. Reviens demain 🙏`,
    quotaGlobal: "Trop de charge en ce moment. Réessaie dans un moment.",
    quotaLeft: (n) => `Il te reste ${n} liens aujourd'hui.`,
    share: "Tu en veux un autre ? Envoie le lien 👇",
    shareBtn: "📤 Partager le bot",
    addGroup: "➕ Ajoute-moi à ton groupe",
    sponsorTag: "Annonce",
    langSet: "C'est noté, je te parle en français à partir de maintenant.",
    stats: "Statistiques",
    noStats: "Pas encore de statistiques.",
    prayerAsk: "Envoie le nom d'une ville et je te donne les horaires de prière du jour.",
    prayerNotFound: "Je n'ai pas trouvé cette ville. Essaie une autre orthographe.",
    prayerErr: "Impossible d'obtenir les horaires maintenant. Réessaie bientôt.",
    prayerHeader: (city, date) => `Horaires de prière à ${city}${date ? ' — ' + date : ''}`,
    prayerFajr: "Fajr",
    prayerDhuhr: "Dhuhr",
    prayerAsr: "Asr",
    prayerMaghrib: "Maghrib",
    prayerIsha: "Isha",
    prayerNext: (name, h, m) => `Suivante : ${name} dans ${h}h ${m}m`,
    prayerNextShort: (name, m) => `Suivante : ${name} dans ${m}m`,
    weatherAsk: "Envoie le nom d'une ville et je te donne la météo.",
    weatherNotFound: "Je n'ai pas trouvé cette ville. Essaie un autre nom.",
    weatherErr: "Le service météo ne répond pas. Réessaie bientôt.",
    weatherTemp: "Temp",
    weatherHum: "Humidité",
    weatherWind: "Vent",
    weatherHigh: "Max",
    weatherLow: "Min",
    qrAsk: "Envoie un texte ou un lien et je te fais un QR code.",
    qrTooLong: "C'est trop long pour un QR code. Reste sous 400 caractères.",
    qrBusy: "Le service QR est occupé. Réessaie dans un instant.",
    tbAsk: "Appuie sur le bouton chaque fois que tu termines un tasbih.",
    tbBtnAdd: "Compter +1",
    tbBtnReset: "Remettre à zéro",
    tbToday: (n) => `Aujourd'hui : ${n}`,
    tbAll: (n) => `Total : ${n}`,
    tbStreak: (n) => `🔥 ${n} jours de suite`,
    tbMilestone: (n) => `MashaAllah, ${n} aujourd'hui 🤍`,
    tbKeep: (n) => `${n} ✔️ continue`,
    tbResetDone: "Remis à zéro. On repart 🤍",
    tbDua: "Avant de commencer : demande la miséricorde pour le père du propriétaire du bot, Mohamed Khalil Ismail 🤍 et les bénédictions sur le Prophète ﷺ.",
    zkAsk: "Envoie un mot ou une phrase et je te la rends avec des styles décoratifs à copier partout.",
    zkPick: "Touche un style pour le recevoir seul :",
    zkSafe: "Tous ces styles s'affichent dans Telegram et WhatsApp. Si un style apparaît en carrés vides sur un vieux téléphone, essaie le suivant.",
    zkBtnOne: "Un seul style",
    tbFirstText: "C'est un compteur de tasbih : appuie sur « Compter +1 » chaque fois et il garde ton total. J'ai compté le premier 👇",
    tbAskRemind: "Je te le rappelle chaque jour ? Choisis une heure, et je ne t'écris pas si tu ne choisis pas.",
    tbRemindSet: (hm) => `C'est noté, je te rappelle chaque jour à ${hm}.`,
    tbRemindOff: "Pas de rappels. Écris /remind si tu changes d'avis.",
    tbRemindPing: (n) => `🕌 Heure du tasbih
Aujourd'hui : ${n}`,
    tbHelp: "Comment je marche :\n\n1. Appuie sur « Compter +1 » chaque fois que tu termines un tasbih\n2. Le compteur se sauvegarde seul, ferme Telegram et il est toujours là\n3. « Remettre à zéro » repart pour la journée et garde ton total\n\nCommandes : /start /tasbih /reset /remind /lang /share",
    noteArabic: "Le texte du dhikr est en arabe.",
    adhBtn: "📖 Adhkar (en arabe)",
    langAsk: "Choisis ta langue :",
    remind6: "6 h",
    remind12: "12 h",
    remind20: "20 h",
    remindOff: "Non merci",
    zkGroups: { ar: "Arabe", latin: "Latin", sym: "Symboles", safe: "Sûr" },
    adhMenu: "Choisis une section :",
    adhPrev: "◀ Précédent",
    adhNext: "Suivant ▶",
    adhCounter: "🔢 Compteur",
    adhSec: { morning: "Adhkar du matin", evening: "Adhkar du soir", sleep: "Adhkar du sommeil", prayer: "Adhkar après la prière" },
  },
  hi: {
    name: "हिन्दी",
    welcome: (first) => `नमस्ते${first ? ' ' + first : ''} 👋

मुझे TikTok या X (Twitter) का कोई वीडियो लिंक भेजिए, मैं फ़ाइल यहीं वापस भेज दूँगा — बिना वॉटरमार्क, बिना झंझट।

पूरी तरह मुफ़्त।`,
    help: "मुझे कैसे इस्तेमाल करें:\n\n1. वीडियो का लिंक कॉपी करें\n2. यहाँ पेस्ट करें\n3. कुछ सेकंड में फ़ाइल वापस मिल जाएगी\n\nकाम करता है: TikTok, X/Twitter और कोई भी सीधा इमेज या वीडियो लिंक।\n\nकमांड: /start /help /lang /quota /share",
    working: "⏳ आपकी फ़ाइल ला रहा हूँ...",
    unsupported: "यह लिंक अभी सपोर्टेड नहीं है। मैं TikTok, X (Twitter) और सीधे फ़ाइल लिंक संभालता हूँ।\n\nमुझे TikTok या X का लिंक, या सीधा फ़ाइल लिंक भेजिए, मैं उसे मुफ़्त और बिना वॉटरमार्क के डाउनलोड कर दूँगा।",
    notALink: "मुझे TikTok या X का वीडियो लिंक भेजिए, मैं डाउनलोड कर दूँगा।",
    ctReady: "हो गया। अब आप इस बॉट के मालिक हैं और यहाँ जो भी भेजा जाएगा वह आपको मिलेगा।",
    ctStart: "अपना संदेश भेजिए। यह बॉट के मालिक तक आपके नाम और Telegram यूज़रनेम के साथ पहुँचेगा।",
    ctOwner: (n) => `आप मालिक हैं। मिले संदेश: ${n}`,
    ctHead: (who, body) => `नया संदेश
से: ${who}

${body}`,
    ctThanks: "भेज दिया। आपका संदेश, नाम और Telegram यूज़रनेम बॉट के मालिक तक पहुँच गया।",
    failed: "यह फ़ाइल नहीं ला सका। हो सकता है यह प्राइवेट हो, हटा दी गई हो, या प्लेटफ़ॉर्म ने मना कर दिया हो। दूसरा लिंक आज़माइए।",
    xNoVideo: 'इस पोस्ट में कोई वीडियो या तस्वीर नहीं है। उस पोस्ट का लिंक भेजिए जिसमें वीडियो है।',
    xGone: 'यह पोस्ट मौजूद नहीं है — शायद हटा दी गई है।',
    xPrivate: 'यह अकाउंट प्राइवेट है, वीडियो नहीं ला सकता।',
    xNotTweet: 'यह पोस्ट का लिंक नहीं है। ट्वीट का सीधा लिंक भेजिए।',
    tooBig: (mb) => `यह फ़ाइल ${mb} MB की है और मैं यहाँ 49 MB तक ही भेज सकता हूँ। यह सीधा लिंक है:`,
    quotaUser: (n) => `आज के ${n} लिंक पूरे हो गए। कल फिर आइए 🙏`,
    quotaGlobal: "अभी बहुत लोड है। थोड़ी देर बाद कोशिश कीजिए।",
    quotaLeft: (n) => `आज ${n} लिंक बाकी हैं।`,
    share: "एक और चाहिए? लिंक भेजिए 👇",
    shareBtn: "📤 बॉट शेयर करें",
    addGroup: "➕ मुझे अपने ग्रुप में जोड़िए",
    sponsorTag: "विज्ञापन",
    langSet: "ठीक है, अब मैं आपसे हिन्दी में बात करूँगा।",
    stats: "आँकड़े",
    noStats: "अभी कोई आँकड़े नहीं।",
    prayerAsk: "किसी शहर का नाम भेजिए, मैं आज की नमाज़ के समय बता दूँगा।",
    prayerNotFound: "यह शहर नहीं मिला। दूसरी स्पेलिंग आज़माइए।",
    prayerErr: "अभी समय नहीं ला सका। थोड़ी देर बाद कोशिश कीजिए।",
    prayerHeader: (city, date) => `${city} में नमाज़ के समय${date ? ' — ' + date : ''}`,
    prayerFajr: "फ़ज्र",
    prayerDhuhr: "ज़ुहर",
    prayerAsr: "अस्र",
    prayerMaghrib: "मग़रिब",
    prayerIsha: "इशा",
    prayerNext: (name, h, m) => `अगली: ${name}, ${h} घंटे ${m} मिनट में`,
    prayerNextShort: (name, m) => `अगली: ${name}, ${m} मिनट में`,
    weatherAsk: "किसी शहर का नाम भेजिए, मैं मौसम बता दूँगा।",
    weatherNotFound: "यह शहर नहीं मिला। दूसरा नाम आज़माइए।",
    weatherErr: "मौसम सेवा अभी जवाब नहीं दे रही। थोड़ी देर बाद कोशिश कीजिए।",
    weatherTemp: "तापमान",
    weatherHum: "नमी",
    weatherWind: "हवा",
    weatherHigh: "अधिकतम",
    weatherLow: "न्यूनतम",
    qrAsk: "कोई टेक्स्ट या लिंक भेजिए, मैं QR कोड बना दूँगा।",
    qrTooLong: "QR कोड के लिए यह बहुत लंबा है। 400 अक्षरों से कम रखिए।",
    qrBusy: "QR सेवा व्यस्त है। थोड़ी देर बाद कोशिश कीजिए।",
    tbAsk: "हर तस्बीह पूरी होने पर बटन दबाइए।",
    tbBtnAdd: "गिनती +1",
    tbBtnReset: "रीसेट",
    tbToday: (n) => `आज: ${n}`,
    tbAll: (n) => `कुल: ${n}`,
    tbStreak: (n) => `🔥 लगातार ${n} दिन`,
    tbMilestone: (n) => `MashaAllah, आज ${n} 🤍`,
    tbKeep: (n) => `${n} ✔️ जारी रखिए`,
    tbResetDone: "रीसेट हो गया। फिर से शुरू 🤍",
    tbDua: "शुरू करने से पहले: बॉट के मालिक के पिता, मोहम्मद खलील इस्माइल के लिए रहमत की दुआ कीजिए 🤍 और नबी ﷺ पर दरूद भेजिए।",
    zkAsk: "कोई शब्द या वाक्य भेजिए, मैं उसे सजावटी अंदाज़ में लौटा दूँगा जिसे आप कहीं भी कॉपी कर सकते हैं।",
    zkPick: "किसी स्टाइल पर टैप कीजिए, वह अकेला मिल जाएगा:",
    zkSafe: "ये सभी स्टाइल Telegram और WhatsApp में दिखते हैं। पुराने फ़ोन पर अगर कोई स्टाइल खाली डिब्बे दिखे तो अगला आज़माइए।",
    zkBtnOne: "सिर्फ़ एक स्टाइल",
    tbFirstText: "यह तस्बीह काउंटर है: हर बार «गिनती +1» दबाइए और यह आपका कुल जोड़ता रहता है। मैंने पहली गिन ली 👇",
    tbAskRemind: "क्या मैं रोज़ याद दिलाऊँ? एक समय चुनिए, वरना मैं संदेश नहीं भेजूँगा।",
    tbRemindSet: (hm) => `ठीक है, मैं रोज़ ${hm} पर याद दिलाऊँगा।`,
    tbRemindOff: "कोई रिमाइंडर नहीं। मन बदले तो /remind लिखिए।",
    tbRemindPing: (n) => `🕌 तस्बीह का समय
आज: ${n}`,
    tbHelp: "मैं कैसे काम करता हूँ:\n\n1. हर तस्बीह पूरी होने पर «गिनती +1» दबाइए\n2. गिनती खुद से सेव होती है, Telegram बंद करके खोलिए तो भी वहीं मिलेगी\n3. «रीसेट» आज की गिनती शून्य से शुरू करता है और कुल जोड़ बना रहता है\n\nकमांड: /start /tasbih /reset /remind /lang /share",
    noteArabic: "धिक्र का पाठ अरबी में है।",
    adhBtn: "📖 अज़्कार (अरबी में)",
    langAsk: "अपनी भाषा चुनिए:",
    remind6: "सुबह 6",
    remind12: "दोपहर 12",
    remind20: "रात 8",
    remindOff: "नहीं, धन्यवाद",
    zkGroups: { ar: "अरबी", latin: "लैटिन", sym: "सिंबल", safe: "सुरक्षित" },
    adhMenu: "कोई अनुभाग चुनिए:",
    adhPrev: "◀ पिछला",
    adhNext: "अगला ▶",
    adhCounter: "🔢 काउंटर",
    adhSec: { morning: "सुबह के अज़्कार", evening: "शाम के अज़्कार", sleep: "सोने के अज़्कार", prayer: "नमाज़ के बाद के अज़्कार" },
  },
  zh: {
    name: "中文",
    welcome: (first) => `你好${first ? ' ' + first : ''} 👋

把 TikTok 或 X（推特）的视频链接发给我，我把文件直接发回这里，无水印，不啰嗦。

完全免费。`,
    help: "使用方法：\n\n1. 复制视频链接\n2. 粘贴到这里\n3. 几秒内把文件发回给你\n\n支持：TikTok、X/推特，以及任何图片或视频直链。\n\n命令：/start /help /lang /quota /share",
    working: "⏳ 正在获取文件……",
    unsupported: "这个链接还不支持。我支持 TikTok、X（推特）和直链文件。\n\n把 TikTok 或 X 的链接，或者直链文件发给我，我免费帮你下载，而且没有水印。",
    notALink: "把 TikTok 或 X 的视频链接发给我，我来下载。",
    ctReady: "好了。你现在是这个机器人的主人，别人发来的消息都会到你这里。",
    ctStart: "发送你的消息。它会连同你的 Telegram 名字和用户名一起送到机器人主人那里。",
    ctOwner: (n) => `你是主人。已收到消息：${n}`,
    ctHead: (who, body) => `新消息
来自：${who}

${body}`,
    ctThanks: "已发送。你的消息、名字和 Telegram 用户名已经送到机器人主人那里。",
    failed: "这个文件没取到。可能是私密的、已删除的，或者平台拒绝了请求。换一个链接试试。",
    xNoVideo: '这个帖子没有视频也没有图片。请发那个带视频的帖子链接。',
    xGone: '这个帖子不存在，可能已被删除。',
    xPrivate: '这个账号是私密的，我拿不到视频。',
    xNotTweet: '这不是帖子链接。请发推文本身的链接。',
    tooBig: (mb) => `这个文件有 ${mb} MB，这里最多只能发 49 MB。这是直链：`,
    quotaUser: (n) => `今天的 ${n} 个链接已经用完了。明天再来 🙏`,
    quotaGlobal: "现在负载很高，请稍后再试。",
    quotaLeft: (n) => `今天还剩 ${n} 个链接。`,
    share: "还要一个？把链接发来 👇",
    shareBtn: "📤 分享这个机器人",
    addGroup: "➕ 把我加到你的群",
    sponsorTag: "广告",
    langSet: "好的，从现在开始我用中文和你说话。",
    stats: "统计",
    noStats: "还没有统计。",
    prayerAsk: "发一个城市名，我给你今天的礼拜时间。",
    prayerNotFound: "没找到这个城市，换个写法试试。",
    prayerErr: "现在取不到时间，请稍后再试。",
    prayerHeader: (city, date) => `${city} 的礼拜时间${date ? ' — ' + date : ''}`,
    prayerFajr: "晨礼",
    prayerDhuhr: "晌礼",
    prayerAsr: "晡礼",
    prayerMaghrib: "昏礼",
    prayerIsha: "宵礼",
    prayerNext: (name, h, m) => `下一番：${name}，还有 ${h} 小时 ${m} 分`,
    prayerNextShort: (name, m) => `下一番：${name}，还有 ${m} 分`,
    weatherAsk: "发一个城市名，我告诉你天气。",
    weatherNotFound: "没找到这个城市，换个名字试试。",
    weatherErr: "天气服务暂时没回应，请稍后再试。",
    weatherTemp: "气温",
    weatherHum: "湿度",
    weatherWind: "风",
    weatherHigh: "最高",
    weatherLow: "最低",
    qrAsk: "发任意文字或链接，我给你做一个二维码。",
    qrTooLong: "这对二维码来说太长了，请控制在 400 个字符以内。",
    qrBusy: "二维码服务忙，请稍后再试。",
    tbAsk: "每念完一遍赞念，就按一次按钮。",
    tbBtnAdd: "计数 +1",
    tbBtnReset: "清零",
    tbToday: (n) => `今天：${n}`,
    tbAll: (n) => `累计：${n}`,
    tbStreak: (n) => `🔥 连续 ${n} 天`,
    tbMilestone: (n) => `MashaAllah，今天 ${n} 🤍`,
    tbKeep: (n) => `${n} ✔️ 继续`,
    tbResetDone: "已清零，重新开始 🤍",
    tbDua: "开始之前：请为机器人主人的父亲 Mohamed Khalil Ismail 祈求慈悯 🤍，并祝福先知 ﷺ。",
    zkAsk: "发一个词或一句话，我用各种花样样式回给你，随便复制到哪里都行。",
    zkPick: "点一个样式，单独给你：",
    zkSafe: "这些样式在 Telegram 和 WhatsApp 里都能显示。如果老手机上某个样式显示成方框，试下一个。",
    zkBtnOne: "只要一个样式",
    tbFirstText: "这是一个赞念计数器：每按一次「计数 +1」就记一次，总数会一直保存。第一遍我已经帮你记上了 👇",
    tbAskRemind: "要我每天提醒你吗？选一个时间；你不选我就不发消息。",
    tbRemindSet: (hm) => `好，我每天 ${hm} 提醒你。`,
    tbRemindOff: "不提醒。改变主意就发 /remind。",
    tbRemindPing: (n) => `🕌 赞念时间
今天：${n}`,
    tbHelp: "我的用法：\n\n1. 每念完一遍赞念，按一次「计数 +1」\n2. 计数自动保存，关掉 Telegram 再打开还在\n3. 「清零」把今天的计数归零，累计总数保留\n\n命令：/start /tasbih /reset /remind /lang /share",
    noteArabic: "赞念原文为阿拉伯语。",
    adhBtn: "📖 赞念（阿拉伯语）",
    langAsk: "选择你的语言：",
    remind6: "早上 6 点",
    remind12: "中午 12 点",
    remind20: "晚上 8 点",
    remindOff: "不用了",
    zkGroups: { ar: "阿拉伯", latin: "拉丁", sym: "符号", safe: "安全" },
    adhMenu: "选择一个分类：",
    adhPrev: "◀ 上一个",
    adhNext: "下一个 ▶",
    adhCounter: "🔢 计数器",
    adhSec: { morning: "晨间赞念", evening: "晚间赞念", sleep: "睡前赞念", prayer: "礼拜后赞念" },
  },

};
const LANGS = [
  { code: 'ar', label: '\u0627\u0644\u0639\u0631\u0628\u064a\u0629' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Espa\u00f1ol' },
  { code: 'fr', label: 'Fran\u00e7ais' },
  { code: 'hi', label: '\u0939\u093f\u0928\u094d\u0926\u0940' },
  { code: 'zh', label: '\u4e2d\u6587' },
];

// A language is offered only when every screen of that bot is translated and tested.
const KIND_LANGS = {
  tasbih: ['ar', 'en', 'es', 'fr', 'hi', 'zh'],
  zakhrafa: ['ar', 'en', 'es', 'fr', 'hi', 'zh'],
  azkar: ['ar', 'en', 'es', 'fr', 'hi', 'zh'],
};
const DEFAULT_LANGS = ['ar', 'en'];

function langsFor(kind) { return KIND_LANGS[kind] || DEFAULT_LANGS; }
function langOk(kind, code) { return langsFor(kind).indexOf(code) >= 0; }
function t(lang) { return L[lang] || L.en; }

function langKb(kind) {
  const codes = langsFor(kind);
  const rows = [];
  for (let i = 0; i < codes.length; i += 2) {
    const row = [{ text: L[codes[i]].name, callback_data: 'lg:' + codes[i] }];
    if (codes[i + 1]) row.push({ text: L[codes[i + 1]].name, callback_data: 'lg:' + codes[i + 1] });
    rows.push(row);
  }
  return { inline_keyboard: rows };
}

/* ---------------- link detection ---------------- */
const URL_RE = /https?:\/\/[^\s<>"']+/i;

function detect(text) {
  const m = (text || '').match(URL_RE);
  if (!m) return null;
  const raw = m[0].replace(/[).,،]+$/, '');
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const platform =
    /(^|\.)tiktok\.com$/.test(host) ? 'tiktok' :
    /(^|\.)(twitter|x)\.com$/.test(host) ? 'x' :
    /(^|\.)instagram\.com$/.test(host) ? 'instagram' :
    /(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(host) ? 'youtube' :
    /(^|\.)facebook\.com$|(^|\.)fb\.watch$/.test(host) ? 'facebook' :
    /(^|\.)pinterest\./.test(host) ? 'pinterest' :
    /(^|\.)reddit\.com$/.test(host) ? 'reddit' :
    'direct';
  return { platform, url: u.toString(), host };
}

/* ---------------- resolvers ---------------- */
// Every resolver returns {kind, url, title, author, size, thumb} or throws.

async function getText(url, extraHeaders = {}, signal) {
  const r = await fetch(url, {
    headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9,ar;q=0.8', ...extraHeaders },
    redirect: 'follow',
    signal,
  });
  if (!r.ok) throw new Error(`http ${r.status}`);
  return await r.text();
}

function pickTikTokVideo(data) {
  const scope = data?.__DEFAULT_SCOPE__ || {};
  const detail = scope['webapp.video-detail'] || {};
  const item = detail?.itemInfo?.itemStruct;
  if (!item) return null;
  const v = item.video || {};
  let best = v.playAddr || v.downloadAddr;
  const list = (v.bitrateInfo || []).map(b => b?.PlayAddr?.UrlList?.[0]).filter(Boolean);
  if (list.length) best = list[0] || best;
  return {
    kind: 'video',
    url: best,
    title: (item.desc || '').slice(0, 400),
    author: item.author?.nickname || item.author?.uniqueId || '',
    thumb: v.cover || v.originCover || null,
  };
}

/* ---- tiktok resolver chain: page first, then two public resolvers in parallel ---- */
const TIKTOK_TIMEOUT_MS = 8000;
const MIN_MEDIA_BYTES = 10000;

async function withTimeout(fn, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } finally {
    clearTimeout(timer);
  }
}

// A URL only counts if it really serves video bytes: right type, sane size.
async function probeMedia(url) {
  const hdr = { 'user-agent': UA, referer: 'https://www.tiktok.com/' };
  try {
    const r = await fetch(url, { method: 'HEAD', headers: hdr });
    if (r.ok) {
      const ct = r.headers.get('content-type') || '';
      const len = Number(r.headers.get('content-length') || 0);
      if (ct.startsWith('video/') && (!len || len >= MIN_MEDIA_BYTES)) return true;
    }
  } catch (e) { /* fall through to ranged GET */ }
  try {
    const r = await fetch(url, { headers: { ...hdr, range: 'bytes=0-2047' } });
    if (!(r.ok || r.status === 206)) return false;
    const ct = r.headers.get('content-type') || '';
    const cr = r.headers.get('content-range') || '';
    const total = Number((cr.match(/\/(\d+)/) || [])[1] || 0);
    if (!ct.startsWith('video/')) return false;
    if (total && total < MIN_MEDIA_BYTES) return false;
    return true;
  } catch (e) {
    return false;
  }
}

async function strategyPage(url, signal) {
  const html = await getText(url, {}, signal);
  const marker = 'id="__UNIVERSAL_DATA_FOR_REHYDRATION__"';
  const i = html.indexOf(marker);
  if (i > -1) {
    const start = html.indexOf('>', i) + 1;
    const end = html.indexOf('</script>', start);
    try {
      const data = JSON.parse(html.slice(start, end));
      const code = data?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.statusCode;
      if (code && Number(code) !== 0) throw new Error('video_unavailable_' + code);
      const media = pickTikTokVideo(data);
      if (media && media.url) return media;
    } catch (e) {
      if (String(e && e.message).startsWith('video_unavailable')) throw e;
    }
  }
  const m = html.match(/"playAddr":"(https:[^"]+)"/) || html.match(/"downloadAddr":"(https:[^"]+)"/);
  if (!m) throw new Error('no_media_in_page');
  return { kind: 'video', url: m[1].replace(/\\u002F/g, '/').replace(/\\\//g, '/'), title: '', author: '' };
}

async function strategyTikwm(url, signal) {
  const r = await fetch('https://tikwm.com/api/?url=' + encodeURIComponent(url), { headers: { 'user-agent': UA }, signal });
  if (!r.ok) throw new Error('http_' + r.status);
  const j = await r.json();
  if (j.code !== 0 || !j.data) throw new Error('bad_payload');
  const d = j.data;
  const media = d.hdplay || d.play || d.wmplay;
  if (!media) throw new Error('no_media');
  return { kind: 'video', url: media, title: (d.title || '').slice(0, 400), author: d.author?.nickname || '', thumb: d.cover || null };
}

async function strategyTikmate(url, signal) {
  const r = await fetch('https://api.tikmate.app/api/lookup', {
    method: 'POST',
    headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ url }).toString(),
    signal,
  });
  if (!r.ok) throw new Error('http_' + r.status);
  const j = await r.json();
  if (!j.success || !j.token || !j.id) throw new Error('bad_payload');
  return {
    kind: 'video',
    url: `https://tikmate.app/download/${j.token}/${j.id}.mp4`,
    title: (j.desc || '').slice(0, 400),
    author: j.author_name || '',
    thumb: j.cover || null,
  };
}

// ---- TikTok URL hygiene -------------------------------------------------
// Only a canonical public video URL ever reaches a resolver. Short share links
// are resolved here, to TikTok itself, and reduced to /@user/video/<id>.
// Every query parameter (share tokens, tracking, account ids) is dropped.
const TIKTOK_VIDEO_PATH = /^\/@([A-Za-z0-9._]{1,64})\/video\/(\d{6,25})\/?$/;

async function canonicalTikTokUrl(raw, signal) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  let host = u.hostname.replace(/^www\./, '').toLowerCase();
  const shortHost = host === 'vm.tiktok.com' || host === 'vt.tiktok.com';
  if (shortHost) {
    // A short share link is resolved once, to TikTok itself, and only the
    // canonical video URL is kept from the answer.
    try {
      const r = await fetch(u.toString(), { method: 'GET', redirect: 'follow', headers: { 'user-agent': UA }, signal });
      try { if (r.body && r.body.cancel) await r.body.cancel(); } catch (e) { /* ignore */ }
      u = new URL(r.url);
      host = u.hostname.replace(/^www\./, '').toLowerCase();
    } catch (e) { return null; }
  }
  if (host !== 'tiktok.com' && host !== 'm.tiktok.com') return null;
  const m = u.pathname.match(TIKTOK_VIDEO_PATH);
  if (!m) return null;
  return { url: 'https://www.tiktok.com/@' + m[1] + '/video/' + m[2], user: m[1], id: m[2] };
}

async function resolveTikTok(rawUrl) {
  const clean = await canonicalTikTokUrl(rawUrl);
  if (!clean) throw new Error('tiktok_url_not_public');
  const url = clean.url;   // canonical, query-free: the only form sent anywhere
  const failures = [];

  try {
    const media = await withTimeout((signal) => strategyPage(url, signal), TIKTOK_TIMEOUT_MS);
    if (media && media.url && (await withTimeout(() => probeMedia(media.url), TIKTOK_TIMEOUT_MS))) {
      return { ...media, via: 'page' };
    }
    failures.push('page:not_playable');
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (msg.startsWith('video_unavailable')) throw e;   // dead or private: no resolver will fix it
    failures.push('page:' + msg.slice(0, 30));
  }

  const racers = [
    { name: 'tikwm', run: strategyTikwm },
    { name: 'tikmate', run: strategyTikmate },
  ].map(async (r) => {
    const media = await withTimeout((signal) => r.run(url, signal), TIKTOK_TIMEOUT_MS);
    if (!media || !media.url) throw new Error('no_url');
    if (!(await withTimeout(() => probeMedia(media.url), TIKTOK_TIMEOUT_MS))) throw new Error('not_playable');
    return { ...media, via: r.name };
  });

  const settled = await Promise.allSettled(racers);
  for (const r of settled) if (r.status === 'fulfilled') return r.value;
  settled.forEach((r, i) => failures.push(racers[i] ? 'x' : 'x'));
  failures.push('tikwm:' + String(settled[0].reason && settled[0].reason.message || 'fail').slice(0, 30));
  failures.push('tikmate:' + String(settled[1].reason && settled[1].reason.message || 'fail').slice(0, 30));
  throw new Error('tiktok_all_failed(' + failures.join(',') + ')');
}

async function resolveX(url) {
  const m = url.match(/status(?:es)?\/(\d+)/);
  if (!m) throw new Error('x_not_a_tweet');
  const id = m[1];
  let r;
  try {
    r = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=a`, {
      headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' },
      redirect: 'follow',
    });
  } catch (e) { throw new Error('x_network'); }
  if (r.status === 404) throw new Error('x_deleted');
  if (r.status === 401 || r.status === 403) throw new Error('x_protected');
  if (!r.ok) throw new Error('x_http_' + r.status);
  const raw = await r.text();
  let data;
  try { data = JSON.parse(raw); } catch (e) { throw new Error('x_bad_json'); }
  if (!data || typeof data !== 'object' || (!data.id_str && !data.id && !data.text)) throw new Error('x_deleted');
  if (data.__typename === 'TweetTombstone' || data.tombstone) {
    const hint = JSON.stringify(data.tombstone || data).toLowerCase();
    if (hint.indexOf('protect') >= 0 || hint.indexOf('blocked') >= 0) throw new Error('x_protected');
    throw new Error('x_unavailable');
  }
  const media = (data.mediaDetails || [])[0];
  if (!media) {
    if (data.card || data.quoted_tweet) throw new Error('x_no_media_in_post');
    throw new Error('x_text_only');
  }
  if (media.type === 'video' || media.type === 'animated_gif') {
    const variants = (media.video_info?.variants || [])
      .filter(v => v.content_type === 'video/mp4' && v.url)
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    if (!variants.length) throw new Error('x_no_video_variant');
    return { kind: 'video', url: variants[0].url, title: (data.text || '').slice(0, 400), author: data.user?.name || '', thumb: media.media_url_https || null, referer: 'https://x.com/' };
  }
  if (media.type === 'photo' || media.media_url_https) {
    return { kind: 'image', url: media.media_url_https, title: (data.text || '').slice(0, 400), author: data.user?.name || '', referer: 'https://x.com/' };
  }
  throw new Error('x_media_type_' + String(media.type || 'unknown').slice(0, 20));
}

async function resolveDirect(url) {
  let ctype = '';
  let len = 0;
  try {
    const head = await fetch(url, { method: 'HEAD', headers: { 'user-agent': UA }, redirect: 'follow' });
    ctype = head.headers.get('content-type') || '';
    len = Number(head.headers.get('content-length') || 0);
  } catch (e) { ctype = ''; }
  if (!/^(video|image|audio)\//.test(ctype)) {
    // some hosts refuse HEAD or answer with a generic type; sniff one byte with a ranged GET
    try {
      const r = await fetch(url, { method: 'GET', headers: { 'user-agent': UA, range: 'bytes=0-0' }, redirect: 'follow' });
      const ct = r.headers.get('content-type') || '';
      if (/^(video|image|audio)\//.test(ct)) ctype = ct;
      const m = (r.headers.get('content-range') || '').match(/\/(\d+)$/);
      if (m) len = Number(m[1]) || len;
      try { if (r.body) await r.body.cancel(); } catch (e2) {}
    } catch (e) {}
  }
  if (ctype.startsWith('video/')) return { kind: 'video', url, size: len || null, title: '' };
  if (ctype.startsWith('image/')) return { kind: 'image', url, size: len || null, title: '' };
  if (ctype.startsWith('audio/')) return { kind: 'audio', url, size: len || null, title: '' };
  throw new Error('direct_unsupported');
}

async function resolveLink(found) {
  switch (found.platform) {
    case 'tiktok': return await resolveTikTok(found.url);
    case 'x': return await resolveX(found.url);
    case 'direct': return await resolveDirect(found.url);
    default: throw new Error('unsupported_platform');
  }
}

async function mediaSize(url) {
  try {
    const r = await fetch(url, { method: 'HEAD', headers: { 'user-agent': UA } });
    const n = Number(r.headers.get('content-length') || 0);
    return n || null;
  } catch (e) { return null; }
}

// Anonymous download stats: size, type and platform only. Never a link, a
// file name, a chat id or any user identifier.
async function dlStat(env, platform, size, mime, kind, ok, reason) {
  try {
    await run(env, 'INSERT INTO dl_stats (ts, bot_key, platform, size_bytes, mime, kind, ok, reason) VALUES (?,?,?,?,?,?,?,?)',
      Date.now(), env.BOT_KEY, platform || null, Number(size) || null, mime ? String(mime).slice(0, 60) : null,
      kind ? String(kind).slice(0, 20) : null, ok ? 1 : 0, reason ? String(reason).slice(0, 60) : null);
  } catch (e) { /* stats must never break a download */ }
}

function techReason(e) {
  const msg = String((e && e.message) || e || 'unknown');
  return msg.replace(/https?:\/\/\S+/gi, '[url]').replace(/\s+/g, ' ').slice(0, 80);
}

/* ---------------- sending ---------------- */
async function sendText(env, chatId, text, keyboard) {
  const body = { chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true };
  if (keyboard) body.reply_markup = keyboard;
  return tg(env, 'sendMessage', body);
}

function shareKeyboard(env, lang, botUsername, shareText) {
  const S = t(lang);
  const rows = [];
  if (botUsername) {
    const text = shareText || welcomeFor(lang, env.BOT_KIND || 'saver');
    rows.push([{ text: S.shareBtn, url: `https://t.me/share/url?url=${encodeURIComponent('https://t.me/' + botUsername)}&text=${encodeURIComponent(text)}` }]);
    rows.push([{ text: S.addGroup, url: `https://t.me/${botUsername}?startgroup=true` }]);
  }
  return rows.length ? { inline_keyboard: rows } : null;
}

function sponsorKeyboard(env, sponsor) {
  if (!sponsor || !sponsor.url) return null;
  return { inline_keyboard: [[{ text: sponsor.btn || '↗', url: sponsor.url }]] };
}

async function loadSponsor(env, lang) {
  const on = await getConfig(env, 'sponsor_on', '0');
  if (on !== '1') return null;
  const text = await getConfig(env, 'sponsor_' + lang, '');
  if (!text) return null;
  return {
    text,
    url: await getConfig(env, 'sponsor_url', ''),
    btn: await getConfig(env, 'sponsor_btn_' + lang, lang === 'ar' ? 'اعرف أكتر' : 'Learn more'),
    every: Number(await getConfig(env, 'sponsor_every', '5')) || 5,
  };
}

async function maybeSponsor(env, lang, downloads) {
  const sponsor = await loadSponsor(env, lang);
  if (!sponsor) return null;
  if (downloads % sponsor.every !== 0) return null;
  await bump(env, 'sponsor_impr');
  return sponsor;
}

// A per-chat sponsor fills the welcome slot only, for chats that belong to a partner channel.
// The 100 milestone always stays with the owner's own channel.
async function chatSponsor(env, chatId, lang) {
  const row = await q1(env, 'SELECT text_ar, text_en, url, btn_ar, btn_en FROM chat_sponsor WHERE chat_id = ?', String(chatId));
  if (!row || !row.url) return null;
  const text = lang === 'en' ? (row.text_en || row.text_ar) : (row.text_ar || row.text_en);
  if (!text) return null;
  const btn = lang === 'en' ? (row.btn_en || row.btn_ar) : (row.btn_ar || row.btn_en);
  await bump(env, 'sponsor_impr');
  return {
    text: `${t(lang).sponsorTag}: ${text}`,
    kb: { inline_keyboard: [[{ text: btn || (lang === 'en' ? 'Join' : 'اشترك'), url: row.url }]] },
  };
}

// The dhikr counter shows the sponsor twice at most: on the welcome and every 100 counts.
// Never between taps, so the counter itself never reads as an ad.
async function sponsorLine(env, lang) {
  const sp = await loadSponsor(env, lang);
  if (!sp || !sp.url) return null;
  await bump(env, 'sponsor_impr');
  return { text: `${t(lang).sponsorTag}: ${sp.text}`, kb: sponsorKeyboard(env, sp) };
}

async function uploadToTelegram(env, chatId, media, lang) {
  const S = t(lang);
  const referer = media.referer || 'https://www.tiktok.com/';
  const head = await fetch(media.url, { headers: { 'user-agent': UA, referer } });
  if (!head.ok) throw new Error('media_http_' + head.status);
  const len = Number(head.headers.get('content-length') || media.size || 0);
  if (len && len > MAX_UPLOAD) {
    await sendText(env, chatId, `${S.tooBig((len / 1048576).toFixed(1))}\n${media.url}`);
    return { sent: false, big: true, size: len || null, mime: null, kind: media.kind || null, via: media.via || 'direct' };
  }
  const ctype = (head.headers.get('content-type') || '').toLowerCase();
  if (ctype && !/^(video|image|audio|application\/octet-stream)/.test(ctype)) throw new Error('bad_media_type_' + ctype.slice(0, 30));
  const buf = await head.arrayBuffer();
  if (buf.byteLength < 5000) throw new Error('media_too_small_' + buf.byteLength);
  if (buf.byteLength > MAX_UPLOAD) {
    await sendText(env, chatId, `${S.tooBig((buf.byteLength / 1048576).toFixed(1))}\n${media.url}`);
    return { sent: false, big: true, size: len || null, mime: null, kind: media.kind || null, via: media.via || 'direct' };
  }
  const esc = (x) => String(x || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const caption = esc([media.title, media.author ? '— ' + media.author : ''].filter(Boolean).join(' ')).slice(0, 900);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  const blob = new Blob([buf], { type: media.kind === 'image' ? 'image/jpeg' : media.kind === 'audio' ? 'audio/mpeg' : 'video/mp4' });
  let method = 'sendVideo';
  let field = 'video';
  if (media.kind === 'image') { method = 'sendPhoto'; field = 'photo'; }
  if (media.kind === 'audio') { method = 'sendAudio'; field = 'audio'; }
  form.append(field, blob, media.kind === 'image' ? 'photo.jpg' : media.kind === 'audio' ? 'audio.mp3' : 'video.mp4');
  if (caption) { form.append('caption', caption); form.append('parse_mode', 'HTML'); }
  if (media.kind === 'video') form.append('supports_streaming', 'true');
  let res = await tgForm(env, method, form);
  if (!res.ok) {
    // fall back to a plain document so the user still gets the file
    const form2 = new FormData();
    form2.append('chat_id', String(chatId));
    form2.append('document', blob, 'file.mp4');
    if (caption) form2.append('caption', caption.slice(0, 900));
    res = await tgForm(env, 'sendDocument', form2);
  }
  return { sent: !!res.ok, big: false, size: buf.byteLength, mime: ctype || null, kind: media.kind || null, via: media.via || 'direct' };
}


/* ---------------- azkar data (inlined at build) ---------------- */
const AZKAR = {"am":[{"ar":"أَعُوذُ بِاللَّهِ مِنَ الشَّيطَانِ الرَّجِيمِ ﴿اللَّهُ لاَ إِلَهَ إِلاَّ هُوَ الْحَيُّ الْقَيُّومُ لاَ تَأْخُذُهُ سِنَةٌ وَلاَ نَوْمٌ لَّهُ مَا فِي السَّمَوَاتِ وَمَا فِي الأَرْضِ مَن ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلاَّ بِإِذْنِهِ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ وَلاَ يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلاَّ بِمَا شَاء وَسِعَ كُرْسِيُّهُ السَّمَوَاتِ وَالْأَرْضَ وَلاَ يَؤُودُهُ حِفْظُهُمَا وَهُوَ الْعَلِيُّ الْعَظِيمُ﴾.","en":"Allah - there is no deity except Him, the Ever-Living, the Sustainer of [all] existence. Neither drowsiness overtakes Him nor sleep. To Him belongs whatever is in the heavens and whatever is on the earth. Who is it that can intercede with Him except by His permission? He knows what is [presently] before them and what will be after them, and they encompass not a thing of His knowledge except for what He wills. His Kursi extends over the heavens and the earth, and their preservation tires Him not. And He is the Most High, the Most Great.","count":1},{"ar":"بسم الله الرحمن الرحيم ﴿قُلْ هُوَ اللَّهُ أَحَدٌ* اللَّهُ الصَّمَدُ* لَمْ يَلِدْ وَلَمْ يُولَدْ* وَلَمْ يَكُن لَّهُ كُفُواً أَحَدٌ﴾.  بسم الله الرحمن الرحيم ﴿قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ* مِن شَرِّ مَا خَلَقَ* وَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ* وَمِن شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ* وَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ﴾.  بسم الله الرحمن الرحيم ﴿قُلْ أَعُوذُ بِرَبِّ النَّاسِ* مَلِكِ النَّاسِ* إِلَهِ النَّاسِ* مِن شَرِّ الْوَسْوَاسِ الْخَنَّاسِ* الَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ* مِنَ الْجِنَّةِ وَ النَّاسِ﴾ (ثلاثَ مرَّاتٍ).","en":"([Soorah al-Ikhlaas (112)]( 1 )   Say, He is Allah, [who is] One,( 2 )   Allah, the Eternal Refuge.( 3 )   He neither begets nor is born,( 4 )   Nor is there to Him any equivalent.)([Soorah al-Falaq (113)] ( 1 )   Say, I seek refuge in the Lord of daybreak( 2 )   From the evil of that which He created( 3 )   And from the evil of darkness when it settles( 4 )   And from the evil of the blowers in knots( 5 )   And from the evil of an envier when he envies. )([Soorah an-Naas (114)])( 1 )   Say, I seek refuge in the Lord of mankind,( 2 )   The Sovereign of mankind.( 3 )   The God of mankind,( 4 )   From the evil of the retreating whisperer -( 5 )   Who whispers [evil] into the breasts of mankind -( 6 )   From among the jinn and mankind.","count":3},{"ar":"((أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ ، وَالْحَمْدُ لِلَّهِ، لاَ إِلَهَ إلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ، رَبِّ أَسْأَلُكَ خَيْرَ مَا فِي هَذَا الْيَوْمِ وَخَيرَ مَا بَعْدَهُ ، وَأَعُوذُ بِكَ مِنْ شَرِّ مَا فِي  هَذَا الْيَوْمِ وَشَرِّ مَا بَعْدَهُ، رَبِّ أَعُوذُ بِكَ مِنَ الْكَسَلِ وَسُوءِ الْكِبَرِ، رَبِّ أَعُوذُ بِكَ مِنْ عَذَابٍ فِي النَّارِ وَعَذَابٍ فِي الْقَبْرِ)). [ وإذا أمسى قال: أمسينا وأمسى الملك للَّه] [وإذا أمسى قال: رب أسألك خير ما في هذه الليلة، وخير ما بعدها، وأعوذ بك من شر ما في هذه الليلة، وشر ما بعدها.]","en":"‘We have reached the morning and at this very time unto Allaah, belongs all sovereignty , and all praise is for Allaah. None has the right to be worshipped except Allaah, alone, without any partner, to Him belong all sovereignty and praise and He is over all things omnipotent. My Lord, I ask You for the good of this day and the good of what follows it and I take refuge in You from the evil of this day and the evil of what follows it . My Lord, I take refuge in You from laziness and senility. My Lord, I take refuge in You from torment in the Fire and punishment in the grave.’","count":1},{"ar":"((اللَّهُمَّ بِكَ أَصْبَحْنَا، وَبِكَ أَمْسَيْنَا ، وَبِكَ نَحْيَا، وَبِكَ نَمُوتُ وَإِلَيْكَ النُّشُورُ)). [وإذا أمسى قال: اللَّهم بك أمسينا، وبك أصبحنا، وبك نحيا، وبك نموت، وإليك المصير.]","en":"(O Allah, by your leave we have reached the morning and by Your leave we have reached the evening, by Your leave we live and die and unto You is our resurrection.)[In the evening:](O Allah, by Your leave we have reached the evening and by Your leave we have reached the morning, by Your leave we live and die and unto You is our return.)","count":1},{"ar":"((اللَّهُمَّ أَنْتَ رَبِّي لَا إِلَهَ إِلاَّ أَنْتَ، خَلَقْتَنِي وَأَنَا عَبْدُكَ، وَأَنَا عَلَى عَهْدِكَ وَوَعْدِكَ مَا اسْتَطَعْتُ، أَعُوذُ بِكَ مِنْ شَرِّ مَا صَنَعْتُ، أَبُوءُ لَكَ بِنِعْمَتِكَ عَلَيَّ، وَأَبُوءُ بِذَنْبِي فَاغْفِرْ لِي فَإِنَّهُ لاَ يَغْفِرُ الذُّنوبَ إِلاَّ أَنْتَ)).","en":"(O Allah, You are my Lord, none has the right to be worshipped except You, You created me and I am Your servant and I abide to Your covenant and promise as best I can, I take refuge in You from the evil of which I have committed.  I acknowledge Your favour upon me and I acknowledge my sin, so forgive me, for verily none can forgive sin except You.)","count":1},{"ar":"((اللَّهُمَّ إِنِّي أَصْبَحْتُ أُشْهِدُكَ، وَأُشْهِدُ حَمَلَةَ عَرْشِكَ، وَمَلاَئِكَتِكَ، وَجَمِيعَ خَلْقِكَ، أَنَّكَ أَنْتَ اللَّهُ لَا إِلَهَ إِلاَّ أَنْتَ وَحْدَكَ لاَ شَرِيكَ لَكَ، وَأَنَّ مُحَمَّداً عَبْدُكَ وَرَسُولُكَ)) (أربعَ مَرَّاتٍ).[ وإذا أمسى قال: اللَّهم إني أمسيت...]","en":"(O Allah, verily I have reached the morning and call on You, the bearers of Your throne, Your angles, and all of Your creation to witness that You are Allah, none has the right to be worshipped except You, alone, without partner and that Muhammad is Your Servant and Messenger.) (four times in the morning & evening)(Note: for the evening, one reads (amsaytu) instead of (asbahtu).)","count":4},{"ar":"((اللَّهُمَّ مَا أَصْبَحَ بِي مِنْ نِعْمَةٍ أَوْ بِأَحَدٍ مِنْ خَلْقِكَ فَمِنْكَ وَحْدَكَ لاَ شَرِيكَ لَكَ، فَلَكَ الْحَمْدُ وَلَكَ الشُّكْرُ)). [وإذا أمسى قال: اللَّهم ما أمسى بي...]","en":"(O Allah, what blessing I or any of Your creation have risen upon, is from You alone, without partner, so for You is all praise and unto You all thanks.)(…whoever says this in the morning has indeed offered his day’s thanks and whoever says this in the evening has indeed offered his night’s thanks.)(Note: for the evening, one reads (amsa) instead of (asbaha).)","count":1},{"ar":"((اللَّهُمَّ عَافِنِي فِي بَدَنِي، اللَّهُمَّ عَافِنِي فِي سَمْعِي، اللَّهُمَّ عَافِنِي فِي بَصَرِي، لاَ إِلَهَ إِلاَّ أَنْتَ. اللَّهُمَّ  إِنِّي أَعُوذُ بِكَ مِنَ الْكُفْرِ، وَالفَقْرِ، وَأَعُوذُ بِكَ مِنْ عَذَابِ القَبْرِ، لاَ إِلَهَ إِلاَّ أَنْتَ)) (ثلاثَ مرَّاتٍ).","en":"(O Allah, grant my body health, O Allah, grant my hearing health, O Allah, grant my sight health.  None has the right to be worshipped except You.)(three times) (O Allah, I take refuge with You from disbelief and poverty, and I take refuge with You from the punishment of the grave.  None has the right to be worshipped except You. (three times))","count":3},{"ar":"((حَسْبِيَ اللَّهُ لاَ إِلَهَ إِلاَّ هُوَ عَلَيهِ تَوَكَّلتُ وَهُوَ رَبُّ الْعَرْشِ الْعَظِيمِ)) (سَبْعَ مَرّاتٍ).","en":"Allah is Sufficient for me, none has the right to be worshipped except Him, upon Him I rely and He is Lord of the exalted throne.’ (Recite seven times in Arabic.)","count":1},{"ar":"((اللَّهُمَّ إِنِّي أَسْأَلُكَ الْعَفْوَ وَالْعَافِيَةَ فِي الدُّنْيَا وَالآخِرَةِ، اللَّهُمَّ إِنِّي أَسْأَلُكَ الْعَفْوَ وَالْعَافِيَةَ: فِي دِينِي وَدُنْيَايَ وَأَهْلِي، وَمَالِي، اللَّهُمَّ اسْتُرْ عَوْرَاتِي، وَآمِنْ رَوْعَاتِي، اللَّهُمَّ احْفَظْنِي مِنْ بَينِ يَدَيَّ، وَمِنْ خَلْفِي، وَعَنْ يَمِينِي، وَعَنْ شِمَالِي، وَمِنْ فَوْقِي، وَأَعُوذُ بِعَظَمَتِكَ أَنْ أُغْتَالَ مِنْ تَحْتِي)).","en":"O Allah, I ask You for pardon and well-being in this life and the next. O Allah, I ask You for pardon and well-being in my religious and worldly affairs, and my family and my wealth. O Allah, veil my weaknesses and set at ease my dismay. O Allah, preserve me from the front and from behind and on my right and on my left and from above, and I take refuge with You lest I be swallowed up by the earth.","count":1},{"ar":"((اللَّهُمَّ عَالِمَ الغَيْبِ وَالشَّهَادَةِ فَاطِرَ السَّمَوَاتِ وَالْأَرْضِ، رَبَّ كُلِّ شَيْءٍ وَمَلِيكَهُ، أَشْهَدُ أَنْ لاَ إِلَهَ إِلاَّ أَنْتَ، أَعُوذُ بِكَ مِنْ شَرِّ نَفْسِي، وَمِنْ شَرِّ الشَّيْطانِ وَشَرَكِهِ، وَأَنْ أَقْتَرِفَ عَلَى  نَفْسِي سُوءاً، أَوْ أَجُرَّهُ إِلَى مُسْلِمٍ)).","en":"(O Allah, Knower of the unseen and the seen, Creator of the heavens and the Earth, Lord and Sovereign of all things, I bear witness that none has the right to be worshipped except You. I take refuge in You from the evil of my soul and from the evil and shirk of the devil, and from committing wrong against my soul or bringing such upon another Muslim.)(shirk: to associate others with Allah in those things which are specific to Him.  This can occur in (1) belief, e.g. to believe that other than Allah has the power to benefit or harm, (2) speech, e.g. to swear by other than Allah and (3) action, e.g. to bow or prostrate to other than Allah.)","count":1},{"ar":"((بِسْمِ اللَّهِ الَّذِي لاَ يَضُرُّ مَعَ اسْمِهِ شَيْءٌ فِي الْأَرْضِ وَلاَ فِي السّمَاءِ وَهُوَ السَّمِيعُ الْعَلِيمُ)) (ثلاثَ مرَّاتٍ).","en":"(In the name of Allah with whose name nothing is harmed on earth nor in the heavens and He is The All-Seeing, The All-Knowing.’(three times))","count":3},{"ar":"((رَضِيتُ بِاللَّهِ رَبَّاً، وَبِالْإِسْلاَمِ دِيناً، وَبِمُحَمَّدٍ صلى الله عليه وسلم نَبِيّاً)) (ثلاثَ مرَّاتٍ).","en":"(I am pleased with Allah as a Lord, and Islam as a religion and Muhammad  as a Prophet.’(three times))","count":3},{"ar":"((يَا حَيُّ يَا قَيُّومُ بِرَحْمَتِكَ أَسْتَغيثُ أَصْلِحْ لِي شَأْنِيَ كُلَّهُ وَلاَ تَكِلْنِي إِلَى نَفْسِي طَرْفَةَ عَيْنٍ)).","en":"(O Ever Living, O Self-Subsisting and Supporter of all, by Your mercy I seek assistance, rectify for me all of my affairs and do not leave me to myself, even for the blink of an eye.)","count":1},{"ar":"((أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ رَبِّ الْعَالَمِينَ، اللَّهُـمَّ إِنِّي أَسْأَلُكَ خَيْرَ هَذَا الْيَوْمِ:فَتْحَهُ، وَنَصْرَهُ، وَنورَهُ، وَبَرَكَتَهُ، وَهُدَاهُ، وَأَعُوذُ بِكَ مِنْ شَرِّ مَا فِيهِ وَشَرِّ مَا بَعْدَهُ)). [وإذا أمسى قال: أمسينا وأمسى الملك للَّه ربّ العالمين اللَّهم إني أسألك خير هذه الليلة: فتحها، ونصرها، ونورها، وبركتها، وهداها، وأعوذ بك من شر ما فيها، وشر ما بعدها.]","en":"(We have reached the morning and at this very time all sovereignty belongs to Allah, Lord of the worlds. O Allah, I ask You for the good of this day, its triumphs and its victories, its light and its blessings and its guidance, and I take refuge in You from the evil of this day and the evil that follows it.)[For the evening, the supplication is read as follows:](We have reached the evening and at this very time all sovereignty belongs to Allah, Lord of the worlds. O Allah, I ask You for the good of tonight, its triumphs and its victories, its light and its blessings and its guidance, and I take refuge in You from the evil of tonight and the evil that follows it.)","count":1},{"ar":"((أَصْبَحْنا عَلَى فِطْرَةِ الْإِسْلاَمِ، وَعَلَى كَلِمَةِ الْإِخْلاَصِ، وَعَلَى دِينِ نَبِيِّنَا مُحَمَّدٍ صلى الله عليه وسلم، وَعَلَى مِلَّةِ أَبِينَا إِبْرَاهِيمَ، حَنِيفاً مُسْلِماً وَمَا كَانَ مِنَ الْمُشرِكِينَ)). [وإذا أمسى قال: أمسينا على فطرة الإسلام...]","en":"(We rise upon the fitrah of Islam, and the word of pure faith, and upon the religion of our Prophet Muhammad  and the religion of our forefather Ibraheem, who was a Muslim and of true faith and was not of those who associate others with Allah.)(fitrah: the religion of Islam, the way of Ibraheem u.)(Note: for the evening, one reads amsayna instead of asbahna.)","count":1},{"ar":"((سُبْحَانَ اللَّهِ وَبِحَمْدِهِ)) (مائة مرَّةٍ).","en":"(How perfect Allah is and I praise Him.)(one hundred times)","count":100},{"ar":"((لاَ إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ، وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ)) (عشرَ مرَّات) ، أَوْ (مرَّةً واحدةً عندَ الكَسَلِ).","en":"(None has the right to be worshipped except Allah, alone, without partner, to Him belongs all sovereignty and praise, and He is over all things omnipotent.)( [ten times or once if lazy])","count":10},{"ar":"((لاَ إِلَهَ إِلاَّ اللَّهُ، وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ)) (مائةَ مرَّةٍ إذا أصبحَ).","en":"(None has the right to be worshipped except Allah, alone, without partner, to Him belongs all sovereignty and praise, and He is over all things omnipotent.)((one hundred times every day))","count":100},{"ar":"((سُبْحَانَ اللَّهِ وَبِحَمْدِهِ: عَدَدَ خَلْقِهِ، وَرِضَا نَفْسِهِ، وَزِنَةَ عَرْشِهِ، وَمِدَادَ كَلِمَاتِهِ)) (ثلاثَ مرَّاتٍ إذا أصبحَ).","en":"(How perfect Allah is and I praise Him by the number of His creation and His pleasure, and by the weight of His throne, and the ink of His words.)(three times)","count":3},{"ar":"((اللَّهُمَّ إِنِّي أَسْأَلُكَ عِلْماً نَافِعاً، وَرِزْقاً طَيِّباً، وَعَمَلاً مُتَقَبَّلاً)) (إذا أصبحَ).","en":"(O Allah, I ask You for knowledge which is beneficial and sustenance which is good, and deeds which are acceptable.)","count":1},{"ar":"((أَسْتَغْفِرُ اللَّهَ وَأَتُوبُ إِلَيْهِ)) (مِائَةَ مَرَّةٍ فِي الْيَوْمِ).","en":"‘I seek Allaah’s forgiveness and I turn to Him in repentance.’ [one hundred times a day]","count":100},{"ar":"((أَعُوذُ بِكَلِمَاتِ اللَّهِ التَّامَّاتِ مِنْ شَرِّ مَا خَلَقَ)) (ثلاثَ مرَّاتٍ إذا أمسى).","en":"(I take refuge in Allah’s perfect words from the evil He has created.)(three times in the evening)","count":3},{"ar":"((اللَّهُمَّ صَلِّ وَسَلِّمْ عَلَى نَبَيِّنَا مُحَمَّدٍ)) (عشرَ مرَّاتٍ).","en":"‘O Allaah, send prayers and peace upon our Prophet Muhammad.’ [ten times]","count":10}],"sleep":[{"ar":"((يَجْمَعُ كَفَّيْهِ ثُمَّ يَنْفُثُ فِيهِمَا فَيَقْرَأُ فِيهِمَا:بسم الله الرحمن الرحيم ﴿قُلْ هُوَ اللَّهُ أَحَدٌ * اللَّهُ الصَّمَدُ* لَمْ يَلِدْ وَلَمْ يُولَدْ* وَلَمْ يَكُن لَّهُ كُفُواً أَحَدٌ﴾.  بسم الله الرحمن الرحيم ﴿قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ* مِن شَرِّ مَا خَلَقَ* وَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ* وَمِن شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ* وَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ﴾.  بسم الله الرحمن الرحيم ﴿قُلْ أَعُوذُ بِرَبِّ النَّاسِ* مَلِكِ النَّاسِ* إِلَهِ النَّاسِ* مِن شَرِّ الْوَسْوَاسِ الْخَنَّاسِ* الَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ* مِنَ الْجِنَّةِ وَ النَّاسِ﴾ ثُمَّ يَمْسَحُ بِهِمَا مَا اسْتَطَاعَ مِنْ جَسَدِهِ يَبْدَأُ بِهِمَا عَلَى رَأْسِهِ وَوَجْهِهِ وَمَا أَقبَلَ مِنْ جَسَدِهِ)) (يفعلُ ذلك ثلاثَ مرَّاتٍ).","en":"(When retiring to his bed every night, the Prophet  would hold his palms together, spit (A form of spitting comprising mainly of air with little spittle) in them, recite the last three chapters (Al-Ikhlas, Al-Falaq, An-Nas) of the Quran and then wipe over his entire body as much as possible with his hands, beginning with his head and face and then all parts of the body, he would do this three times.)","count":3},{"ar":"﴿اللَّهُ لاَ إِلَهَ إِلاَّ هُوَ الْحَيُّ الْقَيُّومُ لاَ تَأْخُذُهُ سِنَةٌ وَلاَ نَوْمٌ لَّهُ مَا فِي السَّمَوَاتِ وَمَا فِي الأَرْضِ مَن ذَا الَّذِي يَشْفَعُ عِنْـــــــــــدَهُ إِلاَّ بِإِذْنِهِ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ وَلاَ يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلاَّ بِمَا شَاء وَسِعَ كُرْسِيُّهُ السَّمَوَاتِ وَالأَرْضَ وَلاَ يَؤُودُهُ حِفْظُهُمَا وَهُوَ الْعَلِيُّ الْعَظِيمُ﴾.","en":"Allah - there is no deity except Him, the Ever-Living, the Sustainer of [all] existence. Neither drowsiness overtakes Him nor sleep. To Him belongs whatever is in the heavens and whatever is on the earth. Who is it that can intercede with Him except by His permission? He knows what is [presently] before them and what will be after them, and they encompass not a thing of His knowledge except for what He wills. His Kursi extends over the heavens and the earth, and their preservation tires Him not. And He is the Most High, the Most Great.","count":1},{"ar":"﴿آمَنَ الرَّسُولُ بِمَا أُنزِلَ إِلَيْهِ مِن رَّبِّهِ وَالْمُؤْمِنُونَ كُلٌّ آمَنَ بِاللَّهِ وَمَلآئِكَتِهِ وَكُتُبِهِ وَرُسُلِهِ لاَ نُفَرِّقُ بَيْنَ أَحَدٍ مِّن رُّسُلِهِ وَقَالُواْ سَمِعْنَا وَأَطَعْنَا غُفْرَانَكَ رَبَّنَا وَإِلَيْكَ الْمَصِيرُ* لاَ يُكَلِّفُ اللَّهُ نَفْساً إِلاَّ وُسْعَهَا لَهَا مَا كَسَبَتْ وَعَلَيْهَا مَا اكْتَسَبَتْ رَبَّنَا لاَ تُؤَاخِذْنَا إِن نَّسِينَا أَوْ أَخْطَأْنَا رَبَّنَا وَلاَ تَحْمِلْ عَلَيْنَا إِصْراً كَمَا حَمَلْتَهُ عَلَى الَّذِينَ مِن قَبْلِنَا رَبَّنَا وَلاَ تُحَمِّلْنَا مَا لاَ طَاقَةَ لَنَا بِهِ وَاعْفُ عَنَّا وَاغْفِرْ لَنَا وَارْحَمْنَآ أَنتَ مَوْلاَنَا فَانصُرْنَا عَلَى الْقَوْمِ الْكَافِرِينَ﴾.","en":"( 285 )   The Messenger has believed in what was revealed to him from his Lord, and [so have] the believers. All of them have believed in Allah and His angels and His books and His messengers, [saying], We make no distinction between any of His messengers. And they say, We hear and we obey. [We seek] Your forgiveness, our Lord, and to You is the [final] destination.( 286 )   Allah does not charge a soul except [with that within] its capacity. It will have [the consequence of] what [good] it has gained, and it will bear [the consequence of] what [evil] it has earned. Our Lord, do not impose blame upon us if we have forgotten or erred. Our Lord, and lay not upon us a burden like that which You laid upon those before us. Our Lord, and burden us not with that which we have no ability to bear. And pardon us; and forgive us; and have mercy upon us. You are our protector, so give us victory over the disbelieving people.","count":1},{"ar":"((بِاسْمِكَ رَبِّي وَضَعْتُ جَنْبِي، وَبِكَ أَرْفَعُهُ، فَإِن أَمْسَكْتَ نَفْسِي فارْحَمْهَا، وَإِنْ أَرْسَلْتَهَا فَاحْفَظْهَا، بِمَا تَحْفَظُ بِهِ عِبَادَكَ الصَّالِحِينَ)).","en":"(In Your name my Lord, I lie down and in Your name I rise, so if You should take my soul then have mercy upon it, and if You should return my soul then protect it in the manner You do so with Your righteous servants.)","count":1},{"ar":"((اللَّهُمَّ إِنَّكَ خَلَقْتَ نَفْسِي وَأَنْتَ تَوَفَّاهَا، لَكَ مَمَاتُهَا وَمَحْياهَا، إِنْ أَحْيَيْتَهَا فَاحْفَظْهَا، وَإِنْ أَمَتَّهَا فَاغْفِرْ لَهَا. اللَّهُمَّ إِنِّي أَسْأَلُكَ العَافِيَةَ)).","en":"(O Allah, verily You have created my soul and You shall take it’s life, to You belongs it’s life and death. If You should keep my soul alive then protect it, and if You should take it’s life then forgive it. O Allah, I ask You to grant me good health.)","count":1},{"ar":"((اللَّهُمَّ قِنِي عَذَابَكَ يَوْمَ تَبْعَثُ عِبَادَكَ)).","en":"(O Allah, protect me from Your punishment on the day Your servants are resurrected.)","count":1},{"ar":"((بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا)).","en":"(In Your name O Allah, I live and die.)","count":1},{"ar":"((سُبْحَانَ اللَّهِ (ثلاثاً وثلاثين) وَالْحَمْدُ لِلَّهِ (ثلاثاً وثلاثين) وَاللَّهُ أَكْبَرُ (أربعاً وثلاثينَ))).","en":"(How Perfect Allah is. (thirty-three times) All praise is for Allah.(thirty-three times) Allah is the greatest.(thirty-four times))","count":1},{"ar":"((اللَّهُمَّ رَبَّ السَّمَوَاتِ السَّبْعِ وَرَبَّ الأَرْضِ، وَرَبَّ الْعَرْشِ الْعَظِيمِ، رَبَّنَا وَرَبَّ كُلِّ شَيْءٍ، فَالِقَ الْحَبِّ وَالنَّوَى، وَمُنْزِلَ التَّوْرَاةِ وَالْإِنْجِيلِ، وَالْفُرْقَانِ، أَعُوذُ بِكَ مِنْ شَرِّ كُلِّ شَيْءٍ أَنْتَ آخِذٌ بِنَاصِيَتِهِ. اللَّهُمَّ أَنْتَ الأَوَّلُ فَلَيْسَ قَبْلَكَ شَيْءٌ، وَأَنْتَ الآخِرُ فَلَيسَ بَعْدَكَ شَيْءٌ، وَأَنْتَ الظَّاهِرُ فَلَيْسَ فَوْقَكَ شَيْءٌ، وَأَنْتَ الْبَاطِنُ فَلَيْسَ دُونَكَ شَيْءٌ، اقْضِ عَنَّا الدَّيْنَ وَأَغْنِنَا مِنَ الْفَقْرِ)).","en":"(O Allah, Lord of the seven heavens and the exalted throne, our Lord and Lord of all things, Splitter of the seed and the date stone, Revealer of the Tawrah, the Injeel and the Furqan, I take refuge in You from the evil of all things You shall seize by the forelock (i.e. You have total mastery over). O Allah, You are The First so there is nothing before You and You are The Last so there is nothing after You.You are Aththahir so there is nothing above You and You are Al-Batin so there is nothing closer than You.Settle our debt for us and spare us from poverty.)(Tawrah: The book revealed to Moosa u.)(Injeel: The book revealed to Easa u.)(Furqan: One of the many names of the Quran, means: The Criterion which distinguishes between truth and falsehood.)(Aththahir: Indicates the greatness of His attributes and the insignificance of every single creation in respect to His greatness and Highness, for He is above all of His creation as regards His essence and attributes.)(Al-Batin: Indicates His awareness and knowledge of all secrets, of that which is in the hearts and the most intimate of things just as it indicates His closeness and nearness to all in a manner which befits His majesty.)","count":1},{"ar":"((الْحَمْدُ لِلَّهِ الَّذِي أَطْعَمَنَا وَسَقَانَا، وَكَفَانَا، وَآوَانَا، فَكَمْ مِمَّنْ لاَ كَافِيَ لَهُ وَلاَ مُؤْوِيَ)).","en":"(All praise is for Allah, Who fed us and gave us drink, and Who is sufficient for us and has sheltered us, for how many have none to suffice them or shelter them.)","count":1},{"ar":"((اللَّهُمَّ عَالِمَ الغَيْبِ وَالشَّهَادَةِ فَاطِرَ السَّمَوَاتِ وَالْأَرْضِ، رَبَّ كُلِّ شَيْءٍ وَمَلِيكَهُ، أَشْهَدُ أَنْ لاَ إِلَهَ إِلاَّ أَنْتَ، أَعُوذُ بِكَ مِنْ شَرِّ نَفْسِي، وَمِنْ شَرِّ الشَّيْطانِ وَشِرْكِهِ، وَأَنْ أَقْتَرِفَ عَلَى نَفْسِي سُوءاً، أَوْ أَجُرَّهُ إِلَى مُسْلِمٍ)).","en":"(O Allah, Knower of the seen and the unseen, Creator of the heavens and the earth, Lord and Sovereign of all things I bear witness that none has the right to be worshipped except You.  I take refuge in You from the evil of my soul and from the evil and shirk of the devil, and from committing wrong against my soul or bringing such upon another Muslim.)(shirk: to associate others with Allah in those things which are specific to Him.  This can occur in (1) belief, e.g. to believe that other than Allah has the power to benefit or harm, (2) speech, e.g. to swear by other than Allah and (3) action, e.g. to bow or prostrate to other than Allah.)","count":1},{"ar":"((يَقْرَأُ ﴿الم﴾ تَنْزِيلَ السَّجْدَة ِ،  وَتَبَارَكَ الَّذي بِيَدِهِ الْمُلْكُ)).","en":"(The Prophet  never used to sleep until he had recited Soorat As-Sajdah (chapter 32) and Soorat Al-Mulk (chapter 67).)","count":1},{"ar":"((اللَّهُمَّ أَسْلَمْتُ نَفْسِي إِلَيْكَ، وَفَوَّضْتُ أَمْرِي إِلَيْكَ، وَوَجَّهْتُ وَجْهِي إِلَيْكَ، وَأَلْجَأْتُ ظَهْرِي إِلَيْكَ، رَغْبَةً وَرَهْبَةً إِلَيْكَ، لاَ مَلْجَأَ وَلاَ مَنْجَا مِنْكَ إِلاَّ إِلَيْكَ، آمَنْتُ بِكِتَابِكَ الَّذِي أَنْزَلْتَ، وَبِنَبِيِّكَ الَّذِي أَرْسَلْتَ)).","en":"(O Allah, I submit my soul unto You, and I entrust my affair unto You, and I turn my face towards You, and I totally rely on You, in hope and fear of You.Verily there is no refuge nor safe haven from You except with You.  I believe in Your Book which You have revealed and in Your Prophet whom You have sent.)(If you then die, you will die upon the fitrah.)(fitrah: the religion of Islam, the way of Ibraheem u.)","count":1}],"wake":[{"ar":"( الْحَمْدُ للَّهِ الَّذِي أَحْيَانَا بَعْدَ مَا أَمَاتَنَا، وَإِلَيْهِ النُّشُورُ )","en":"(All praise is for Allah who gave us life after having taken it from us and unto Him is the resurrection.)","count":1},{"ar":"( لاَ إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَريكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ، وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ، سُبْحَانَ اللَّهِ، وَالْحَمْدُ للَّهِ، وَلاَ إِلَهَ إِلاَّ اللَّهُ، وَاللَّهُ أَكبَرُ، وَلاَ حَوْلَ وَلاَ قُوَّةَ إِلاَّ بِاللَّهِ الْعَلِيِّ الْعَظِيمِ، رَبِّ اغْفرْ لِي ).","en":"(None has the right to be worshipped except Allah, alone without associate, to Him belongs sovereignty and praise and He is over all things wholly capable.  How perfect Allah is, and all praise is for Allah, and none has the right to be worshipped except Allah, Allah is the greatest and there is no power nor might except with Allah, The Most High, The Supreme.O my Lord forgive me)","count":1},{"ar":"( الْحَمْدُ لِلَّهِ الَّذِي عَافَانِي فِي جَسَدِي، وَرَدَّ عَلَيَّ رُوحِي، وَأَذِنَ لي بِذِكْرِهِ )","en":"(All praise is for Allah who restored to me my health and returned my soul and  has allowed me to remember Him.)","count":1},{"ar":"﴿ إِنَّ فِي خَلْقِ السَّمَوَاتِ وَالأَرْضِ وَاخْتِلاَفِ اللَّيْلِ وَالنَّهَارِ لَآيَاتٍ لأُوْلِي الألْبَابِ * الَّذِينَ يَذْكُرُونَ اللَّهَ قِيَاماً وَقُعُوداً وَعَلَىَ جُنُوبِهِمْ وَيَتَفَكَّرُونَ فِي خَلْقِ السَّمَوَاتِ وَالأَرْضِ رَبَّنَا مَا خَلَقْتَ هَذا بَاطِلاً سُبْحَانَكَ فَقِنَا عَذَابَ النَّارِ* رَبَّنَا إِنَّكَ مَن تُدْخِلِ النَّارَ فَقَدْ أَخْزَيْتَهُ وَمَا لِلظَّالِمِينَ مِنْ أَنصَارٍ* رَّبَّنَا إِنَّنَا سَمِعْنَا مُنَادِياً يُنَادِي لِلإِيمَانِ أَنْ آمِنُواْ بِرَبِّكُمْ فَآمَنَّا رَبَّنَا فَاغْفِرْ لَنَا ذُنُوبَنَا وَكَفِّرْ عَنَّا سَيِّئَاتِنَا وَتَوَفَّنَا مَعَ الأبْرَارِ* رَبَّنَا وَآتِنَا مَا وَعَدتَّنَا عَلَى رُسُلِكَ وَلاَ تُخْزِنَا يَوْمَ الْقِيَامَةِ إِنَّكَ لاَ تُخْلِفُ الْمِيعَادَ* فَاسْتَجَابَ لَهُمْ رَبُّهُمْ أَنِّي لاَ أُضِيعُ عَمَلَ عَامِلٍ مِّنكُم مِّن ذَكَرٍ أَوْ أُنثَى بَعْضُكُم مِّن بَعْضٍ فَالَّذِينَ هَاجَرُواْ وَأُخْرِجُواْ مِن دِيَارِهِمْ وَأُوذُواْ فِي سَبِيلِي وَقَاتَلُواْ وَقُتِلُواْ لأُكَفِّرَنَّ عَنْهُمْ سَيِّئَاتِهِمْ وَلأُدْخِلَنَّهُمْ جَنَّاتٍ تَجْرِي مِن تَحْتِهَا الأَنْهَارُ ثَوَاباً مِّن عِندِ اللَّهِ وَاللَّهُ عِندَهُ حُسْنُ الثَّوَابِ * لاَ يَغُرَّنَّكَ تَقَلُّبُ الَّذِينَ كَفَرُواْ فِي الْبِلاَدِ * مَتَاعٌ قَلِيلٌ ثُمَّ مَأْوَاهُمْ جَهَنَّمُ وَبِئْسَ الْمِهَادُ * لَكِنِ الَّذِينَ اتَّقَوْاْ رَبَّهُمْ لَهُمْ جَنَّاتٌ تَجْرِي مِنْ تَحْتِهَا الأَنْهَارُ خَالِدِينَ فِيهَا نُزُلاً مِّنْ عِندِ اللَّهِ وَمَا عِندَ اللَّهِ خَيْرٌ لِّلأَبْرَارِ * وَإِنَّ مِنْ أَهْلِ الْكِتَابِ لَمَن يُؤْمِنُ بِاللَّهِ وَمَا أُنزِلَ إِلَيْكُمْ وَمَآ أُنزِلَ إِلَيْهِمْ خَاشِعِينَ لِلَّهِ لاَ يَشْتَرُونَ بِآيَاتِ اللَّهِ ثَمَناً قَلِيلاً أُوْلَئِكَ لَهُمْ أَجْرُهُمْ عِندَ رَبِّهِمْ إِنَّ اللَّهَ سَرِيعُ الْحِسَابِ*يَا أَيُّهَا الَّذِينَ آمَنُواْ اصْبِرُواْ وَصَابِرُواْ وَرَابِطُواْ وَاتَّقُواْ اللَّهَ لَعَلَّكُمْ تُفْلِحُونَ ﴾","en":"( 190 )   Indeed, in the creation of the heavens and the earth and the alternation of the night and the day are signs for those of understanding.( 191 )   Who remember Allah while standing or sitting or [lying] on their sides and give thought to the creation of the heavens and the earth, [saying], Our Lord, You did not create this aimlessly; exalted are You [above such a thing]; then protect us from the punishment of the Fire.( 192 )   Our Lord, indeed whoever You admit to the Fire - You have disgraced him, and for the wrongdoers there are no helpers.( 193 )   Our Lord, indeed we have heard a caller calling to faith, [saying], 'Believe in your Lord,' and we have believed. Our Lord, so forgive us our sins and remove from us our misdeeds and cause us to die with the righteous.( 194 )   Our Lord, and grant us what You promised us through Your messengers and do not disgrace us on the Day of Resurrection. Indeed, You do not fail in [Your] promise.( 195 )   And their Lord responded to them, Never will I allow to be lost the work of [any] worker among you, whether male or female; you are of one another. So those who emigrated or were evicted from their homes or were harmed in My cause or fought or were killed - I will surely remove from them their misdeeds, and I will surely admit them to gardens beneath which rivers flow as reward from Allah, and Allah has with Him the best reward.( 196 )   Be not deceived by the [uninhibited] movement of the disbelievers throughout the land.( 197 )   [It is but] a small enjoyment; then their [final] refuge is Hell, and wretched is the resting place.( 198 )   But those who feared their Lord will have gardens beneath which rivers flow, abiding eternally therein, as accommodation from Allah. And that which is with Allah is best for the righteous.( 199 )   And indeed, among the People of the Scripture are those who believe in Allah and what was revealed to you and what was revealed to them, [being] humbly submissive to Allah. They do not exchange the verses of Allah for a small price.Those will have their reward with their Lord. Indeed, Allah is swift in account.( 200 )   O you who have believed, persevere and endure and remain stationed and fear Allah that you may be successful.","count":1}],"after":[{"ar":"((أَسْتَغْفِرُ اللَّهَ (ثَلاَثَاً) اللَّهُمَّ أَنْتَ السَّلاَمُ، وَمِنْكَ السَّلاَمُ، تَبَارَكْتَ يَا ذَا الْجَلاَلِ وَالْإِكْرَامِ)).","en":"(I ask Allah for forgiveness.(three times) (O Allah, You are As-Salam and from You is all peace, blessed are You, O Possessor of majesty and honour.) (AS-Salam: The One Who is free from all defects and deficiencies.))","count":1},{"ar":"((لاَ إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ [ثلاثاً]، اللَّهُمَّ لاَ مَانِعَ لِمَا أَعْطَيْتَ، وَلاَ مُعْطِيَ لِمَا مَنَعْتَ، وَلاَ يَنْفَعُ ذَا الْجَدِّ مِنْكَ الجَدُّ)).","en":"(None has the right to be worshipped except Allah, alone, without partner, to Him belongs all sovereignty and praise and He is over all things omnipotent.O Allah, none can prevent what You have willed to bestow and none can bestow what You have willed to prevent, and no wealth or majesty can benefit anyone, as from You is all wealth and majesty.)","count":1},{"ar":"((لَا إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ، وَلَهُ الْحَمدُ، وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ. لاَ حَوْلَ وَلاَ قُوَّةَ إِلاَّ بِاللَّهِ، لاَ إِلَهَ إِلاَّ اللَّهُ، وَلاَ نَعْبُدُ إِلاَّ إِيَّاهُ, لَهُ النِّعْمَةُ وَلَهُ الْفَضْلُ وَلَهُ الثَّنَاءُ الْحَسَنُ، لَا إِلَهَ إِلاَّ اللَّهُ مُخْلِصِينَ لَهُ الدِّينَ وَلَوْ كَرِهَ الكَافِرُونَ)).","en":"(None has the right to be worshipped except Allah, alone, without partner, to Him belongs all sovereignty and praise and He is over all things omnipotent.  There is no might nor power except with Allah, none has the right to be worshipped except Allah and we worship none except Him.  For Him is all favour, grace, and glorious praise.  None has the right to be worshipped except Allah and we are sincere in faith and devotion to Him although the disbelievers detest it.)","count":1},{"ar":"((سُبْحَانَ اللَّهِ، وَالْحَمْدُ لِلَّهِ، وَاللَّهُ أَكْبَرُ (ثلاثاً وثلاثين) لاَ إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ)).","en":"(How perfect Allah is, all praise is for Allah, and Allah is the greatest.(thirty-three times) (None has the right to be worshipped except Allah, alone, without partner, to Him belongs all sovereignty and praise and He is over all things omnipotent.))","count":33},{"ar":"بسم الله الرحمن الرحيم ﴿قُلْ هُوَ اللَّهُ أَحَدٌ* اللَّهُ الصَّمَدُ* لَمْ يَلِدْ وَلَمْ يُولَدْ* وَلَمْ يَكُن لَّهُ كُفُواً أَحَدٌ﴾، بسم الله الرحمن الرحيم ﴿قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ* مِن شَرِّ مَا خَلَقَ* وَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ* وَمِن شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ* وَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ﴾،بسم الله الرحمن الرحيم ﴿قُلْ أَعُوذُ بِرَبِّ النَّاسِ* مَلِكِ النَّاسِ* إِلَهِ النَّاسِ* مِن شَرِّ الْوَسْوَاسِ الْخَنَّاسِ* الَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ* مِنَ الْجِنَّةِ وَ النَّاسِ﴾ بَعْدَ كُلِّ صَلاَةٍ.","en":"The following three Soorahs should be recited once after Zuhr, 'Asr and 'Ishaa prayers and thrice after the Fajr and Maghrib prayers.[Soorah al-Ikhlaas (112)] [Soorah al-Falaq (113)] [Soorah an-Naas (114)]","count":1},{"ar":"﴿اللَّهُ لاَ إِلَهَ إِلاَّ هُوَ الْحَيُّ الْقَيُّومُ لاَ تَأْخُذُهُ سِنَةٌ وَلاَ نَوْمٌ لَّهُ مَا فِي السَّمَوَاتِ وَمَا فِي الأَرْضِ مَن ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلاَّ بِإِذْنِهِ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ وَلاَ يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلاَّ بِمَا شَاءَ وَسِعَ كُرْسِيُّهُ السَّمَوَاتِ وَالأَرْضَ وَلاَ يَؤُودُهُ حِفْظُهُمَا وَهُوَ الْعَلِيُّ الْعَظِيمُ﴾ عَقِبَ كلِّ صَلاَةٍ.","en":"It is also from the Sunnah to recite Aayat ul-Kursee after each prayer:[Soorah al-Baqarah, Aayah 255]","count":1},{"ar":"((لاَ إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ يُحْيِي وَيُمِيتُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ)) عَشْرَ مَرّاتٍ بَعْدَ صَلاةِ الْمَغْرِبِ وَالصُّبْحِ.","en":"(None has the right to be worshipped except Allah, alone, without partner, to Him belongs all sovereignty and praise, He gives life and causes death and He is over all things omnipotent.(ten times after the maghrib and fajr prayers))","count":10},{"ar":"((اللَّهُمَّ إِنِّي أَسْأَلُكَ عِلْماً نافِعاً، وَرِزْقاً طَيِّباً، وَعَمَلاً مُتَقَبَّلاً)) بَعْدَ السّلامِ مِنْ صَلاَةِ الفَجْرِ.","en":"(O Allah, I ask You for knowledge which is beneficial and sustenance which is good, and deeds which are acceptable.)(To be said after giving salam for the fajr prayer)","count":1}]};

/* ---------------- kinds: azkar ---------------- */
const SET_LABEL = {
  ar: { am: 'أذكار الصباح', pm: 'أذكار المساء', sleep: 'أذكار النوم', wake: 'أذكار الاستيقاظ', after: 'أذكار بعد الصلاة' },
  en: { am: 'Morning adhkar', pm: 'Evening adhkar', sleep: 'Before sleep', wake: 'When you wake', after: 'After prayer' },
  es: { am: 'Adhkar de la mañana', pm: 'Adhkar de la tarde', sleep: 'Antes de dormir', wake: 'Al despertar', after: 'Después de la oración' },
  fr: { am: 'Adhkar du matin', pm: 'Adhkar du soir', sleep: 'Avant de dormir', wake: 'Au réveil', after: 'Après la prière' },
  hi: { am: 'सुबह के अज़्कार', pm: 'शाम के अज़्कार', sleep: 'सोने से पहले', wake: 'उठने पर', after: 'नमाज़ के बाद' },
  zh: { am: '晨间赞念', pm: '晚间赞念', sleep: '睡前赞念', wake: '醒来时', after: '礼拜后赞念' },
};

const AZ_NAV = {
  ar: { back: '◀️ السابق', next: 'التالي ▶️', sets: '🏠 الأذكار', rep: (n) => `\n\n(تُقال ${n} مرات)` },
  en: { back: '◀️ Back', next: 'Next ▶️', sets: '🏠 Sets', rep: (n) => `\n\n(repeat ${n}x)` },
  es: { back: '◀️ Atrás', next: 'Siguiente ▶️', sets: '🏠 Conjuntos', rep: (n) => `\n\n(repetir ${n} veces)` },
  fr: { back: '◀️ Précédent', next: 'Suivant ▶️', sets: '🏠 Ensembles', rep: (n) => `\n\n(à répéter ${n} fois)` },
  hi: { back: '◀️ पिछला', next: 'अगला ▶️', sets: '🏠 समूह', rep: (n) => `\n\n(${n} बार दोहराएँ)` },
  zh: { back: '◀️ 上一个', next: '下一个 ▶️', sets: '🏠 分类', rep: (n) => `\n\n(重复 ${n} 次)` },
};

function azkarView(lang, set, idx) {
  const items = AZKAR[set] || AZKAR.am;
  const i = Math.max(0, Math.min(idx, items.length - 1));
  const item = items[i];
  const body = (lang === 'en' ? (item.en || item.ar) : item.ar);
  const N = AZ_NAV[lang] || AZ_NAV.en;
  const count = item.count > 1 ? N.rep(item.count) : '';
  const head = `${(SET_LABEL[lang] || SET_LABEL.en)[set] || (SET_LABEL[lang] || SET_LABEL.en).am}  ${i + 1}/${items.length}`;
  const text = `${head}\n\n${body}${count}`.slice(0, 4000);
  const nav = [];
  if (i > 0) nav.push({ text: N.back, callback_data: `az:${set}:${i - 1}` });
  if (i < items.length - 1) nav.push({ text: N.next, callback_data: `az:${set}:${i + 1}` });
  const kb = { inline_keyboard: [nav, [{ text: N.sets, callback_data: 'az:menu' }]] };
  return { text, kb };
}

const AZ_MENU_TITLE = { ar: 'اختار الأذكار:', en: 'Pick a set:', es: 'Elige un conjunto:', fr: 'Choisis un ensemble :', hi: 'एक समूह चुनें:', zh: '选择一个分类：' };

function azkarMenu(lang) {
  const sets = ['am', 'pm', 'sleep', 'wake', 'after'];
  const kb = sets.map(s => [{ text: (SET_LABEL[lang] || SET_LABEL.en)[s] || SET_LABEL.en[s], callback_data: `az:${s}:0` }]);
  return { text: AZ_MENU_TITLE[lang] || AZ_MENU_TITLE.en, kb: { inline_keyboard: kb } };
}

async function azkarOnText(env, chatId, lang, text) {
  const low = text.toLowerCase();
  const map = { 'صباح': 'am', 'morning': 'am', 'مساء': 'pm', 'evening': 'pm', 'نوم': 'sleep', 'sleep': 'sleep', 'استيقاظ': 'wake', 'wake': 'wake', 'صلاة': 'after', 'prayer': 'after' };
  for (const [k, v] of Object.entries(map)) if (low.includes(k)) {
    const v2 = azkarView(lang, v, 0);
    return sendText(env, chatId, v2.text, v2.kb);
  }
  const m = azkarMenu(lang);
  return sendText(env, chatId, m.text, m.kb);
}

/* ---------------- kinds: currency ---------------- */
const CUR_WORDS = {
  'دولار': 'USD', 'جنيه': 'EGP', 'جنية': 'EGP', 'يورو': 'EUR', 'ريال': 'SAR', 'درهم': 'AED',
  'دينار': 'KWD', 'ليرة': 'TRY', 'استرليني': 'GBP', 'ين': 'JPY', 'روبية': 'INR', 'فرنك': 'CHF',
};

async function fxRates(env) {
  const today = todayUTC();
  const cached = await getConfig(env, 'fx_cache', '');
  if (cached) {
    try {
      const c = JSON.parse(cached);
      if (c.date === today && c.rates) return c;
    } catch (e) { /* ignore */ }
  }
  const r = await fetch('https://open.er-api.com/v6/latest/USD', { headers: { 'user-agent': UA } });
  const j = await r.json();
  if (j.result !== 'success' || !j.rates) throw new Error('fx_failed');
  const out = { date: today, updated: j.time_last_update_utc, rates: j.rates };
  await setConfig(env, 'fx_cache', JSON.stringify(out));
  return out;
}

function parseFx(text) {
  let s = ' ' + text.toLowerCase() + ' ';
  for (const [w, code] of Object.entries(CUR_WORDS)) s = s.split(w).join(' ' + code.toLowerCase() + ' ');
  const amount = Number((s.match(/(\d+(?:[.,]\d+)?)/) || [])[1] || 1);
  const codes = (s.match(/\b[a-z]{3}\b/g) || []).filter(c => c.length === 3);
  return { amount: isNaN(amount) ? 1 : amount, codes };
}

async function currencyAnswer(env, chatId, lang, text) {
  const { amount, codes } = parseFx(text);
  const { rates } = await fxRates(env);
  const known = codes.filter(c => rates[c.toUpperCase()]);
  if (!known.length) {
    return sendText(env, chatId, lang === 'en'
      ? 'Send something like: 100 USD to EGP'
      : 'ابعت مثلاً: 100 دولار بالجنيه');
  }
  const from = (known[0] || 'USD').toUpperCase();
  const to = (known[1] || 'EGP').toUpperCase();
  if (!rates[from] || !rates[to]) return sendText(env, chatId, `? ${from}/${to}`);
  const rate = rates[to] / rates[from];
  const value = amount * rate;
  const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  const line = `${fmt(amount)} ${from} = ${fmt(value)} ${to}\n1 ${from} = ${fmt(rate)} ${to}`;
  return sendText(env, chatId, line);
}

/* ---------------- kinds: units ---------------- */
const UNITS = {
  m: ['length', 1], meter: ['length', 1], meters: ['length', 1], متر: ['length', 1],
  km: ['length', 1000], kilometer: ['length', 1000], كيلو: ['length', 1000],
  cm: ['length', 0.01], mm: ['length', 0.001],
  mi: ['length', 1609.344], mile: ['length', 1609.344], miles: ['length', 1609.344], ميل: ['length', 1609.344],
  yd: ['length', 0.9144], ft: ['length', 0.3048], feet: ['length', 0.3048], قدم: ['length', 0.3048],
  inch: ['length', 0.0254], inches: ['length', 0.0254], in: ['length', 0.0254],
  kg: ['mass', 1], kilo: ['mass', 1], كجم: ['mass', 1], كيلوجرام: ['mass', 1],
  g: ['mass', 0.001], gram: ['mass', 0.001], جرام: ['mass', 0.001],
  lb: ['mass', 0.45359237], lbs: ['mass', 0.45359237], pound: ['mass', 0.45359237], رطل: ['mass', 0.45359237],
  oz: ['mass', 0.0283495231], ton: ['mass', 1000], طن: ['mass', 1000],
  l: ['volume', 1], liter: ['volume', 1], litre: ['volume', 1], لتر: ['volume', 1],
  ml: ['volume', 0.001], gal: ['volume', 3.785411784], gallon: ['volume', 3.785411784],
  kmh: ['speed', 1], kph: ['speed', 1], mph: ['speed', 1.609344],
  ms: ['speed', 3.6], 'm/s': ['speed', 3.6],
  kb: ['data', 0.0009765625], mb: ['data', 1], gb: ['data', 1024], tb: ['data', 1048576],
  c: ['temp'], f: ['temp'], k: ['temp'],
  celsius: ['temp'], fahrenheit: ['temp'], kelvin: ['temp'],
};

function convertTemp(v, from, to) {
  const toC = from === 'c' ? v : from === 'f' ? (v - 32) * 5 / 9 : v - 273.15;
  return to === 'c' ? toC : to === 'f' ? toC * 9 / 5 + 32 : toC + 273.15;
}

function parseUnits(text) {
  const s = ' ' + text.toLowerCase().replace(/,/g, ' ') + ' ';
  const amount = Number((s.match(/(\d+(?:\.\d+)?)/) || [])[1]);
  if (isNaN(amount)) return null;
  const words = s.replace(/(\d+(?:\.\d+)?)/g, ' ').match(/[a-z\u0600-\u06FF/]+/g) || [];
  const found = words.filter(w => UNITS[w]);
  if (found.length < 2) return null;
  const a = found[0], b = found[found.length - 1];
  if (UNITS[a][0] !== UNITS[b][0]) return null;
  return { amount, a, b, kind: UNITS[a][0] };
}

function unitsAnswer(lang, text) {
  const p = parseUnits(text);
  if (!p) return lang === 'en' ? 'Send something like: 10 km to miles' : 'ابعت مثلاً: 10 كيلو بالميل';
  let out;
  if (p.kind === 'temp') out = convertTemp(p.amount, p.a, p.b);
  else out = p.amount * UNITS[p.a][1] / UNITS[p.b][1];
  const fmt = (n) => Number(n.toFixed(6)).toLocaleString('en-US', { maximumFractionDigits: 6 });
  return `${fmt(p.amount)} ${p.a} = ${fmt(out)} ${p.b}`;
}



/* ---------------- zakhrafa (fancy text) ---------------- */
function zkOverlay(s, mark) {
  let out = '';
  for (const ch of s) out += (ch === ' ' || ch === '\n') ? ch : ch + mark;
  return out;
}

function zkBoldLatin(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const B = '𝐀𝐁𝐂𝐃𝐄𝐅𝐆𝐇𝐈𝐉𝐊𝐋𝐌𝐍𝐎𝐏𝐐𝐑𝐒𝐓𝐔𝐕𝐖𝐗𝐘𝐙𝐚𝐛𝐜𝐝𝐞𝐟𝐠𝐡𝐢𝐣𝐤𝐥𝐦𝐧𝐨𝐩𝐪𝐫𝐬𝐭𝐮𝐯𝐰𝐱𝐲𝐳𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗';
  const Bm = [...B];
  let out = '';
  for (const ch of s) {
    const i = A.indexOf(ch);
    out += i >= 0 ? Bm[i] : ch;
  }
  return out;
}

function zkItalicLatin(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const B = '𝐴𝐵𝐶𝐷𝐸𝐹𝐺𝐻𝐼𝐽𝐾𝐿𝑀𝑁𝑂𝑃𝑄𝑅𝑆𝑇𝑈𝑉𝑊𝑋𝑌𝑍𝑎𝑏𝑐𝑑𝑒𝑓𝑔ℎ𝑖𝑗𝑘𝑙𝑚𝑛𝑜𝑝𝑞𝑟𝑠𝑡𝑢𝑣𝑤𝑥𝑦𝑧';
  const Bm = [...B];
  let out = '';
  for (const ch of s) {
    const i = A.indexOf(ch);
    out += i >= 0 ? Bm[i] : ch;
  }
  return out;
}

const ZK_GROUPS = [
  { id: 'ar', ar: 'عربي', en: 'Arabic' },
  { id: 'latin', ar: 'لاتيني', en: 'Latin' },
  { id: 'sym', ar: 'رموز', en: 'Symbols' },
  { id: 'safe', ar: 'آمن في كل حاجة', en: 'Safe everywhere' },
];

const ZK_NO_JOIN = '\u0627\u0623\u0625\u0622\u062F\u0630\u0631\u0632\u0648\u0621\u0629\u0649';

function zkTatweel(s) {
  let out = '';
  const arr = [...s];
  for (let i = 0; i < arr.length; i++) {
    out += arr[i];
    const nx = arr[i + 1];
    if (i < arr.length - 1 && arr[i] !== ' ' && nx !== ' ' && nx !== '\n' && !ZK_NO_JOIN.includes(arr[i])) out += '\u0640';
  }
  return out;
}

function zkTatweelHaraka(s) {
  const arr = [...s];
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i];
    const nx = arr[i + 1];
    if (i < arr.length - 1 && arr[i] !== ' ' && nx !== ' ' && nx !== '\n' && !ZK_NO_JOIN.includes(arr[i])) out += '\u0640\u064E';
  }
  return out;
}

function zkHaraka(s, mark) {
  let out = '';
  for (const ch of s) out += (ch === ' ' || ch === '\n') ? ch : ch + mark;
  return out;
}

function zkSpace(s) {
  return [...s].filter((c) => c !== '\n').join(' ');
}

function zkReverse(s) {
  return [...s].reverse().join('');
}

function zkSubst(s) {
  const m = { '\u0628': '\u067E', '\u062C': '\u0686', '\u0641': '\u06A4', '\u0642': '\u06A8', '\u0643': '\u06AF', '\u064A': '\u06CC', '\u0647': '\u06BE' };
  let out = '';
  for (const ch of s) out += (m[ch] || ch);
  return out;
}

function zkBetween(s, sep) {
  const arr = [...s];
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i];
    const nx = arr[i + 1];
    if (nx && arr[i] !== ' ' && arr[i] !== '\n' && nx !== ' ' && nx !== '\n') out += sep;
  }
  return out;
}

const ZK = [
  { id: 'a1', grp: 'ar', ar: 'تطويل', en: 'Tatweel', fn: (s) => zkTatweel(s) },
  { id: 'a2', grp: 'ar', ar: 'إطار مزخرف ﴿﴾', en: 'Ornate frame', risky: true, fn: (s) => '\uFD3F ' + s + ' \uFD3E' },
  { id: 'a3', grp: 'ar', ar: 'نجوم', en: 'Stars', fn: (s) => '\u2726 ' + s + ' \u2726' },
  { id: 'a4', grp: 'ar', ar: 'زهور', en: 'Flowers', fn: (s) => '\u2740 ' + s + ' \u2740' },
  { id: 'a5', grp: 'ar', ar: 'إطار مربع', en: 'Box frame', fn: (s) => '\u3010 ' + s + ' \u3011' },
  { id: 'a6', grp: 'ar', ar: 'هلال', en: 'Crescent', fn: (s) => '\u263E ' + s + ' \u263D' },
  { id: 'a7', grp: 'ar', ar: 'إطار معكوس ﴾﴿', en: 'Reversed frame', fn: (s) => '\uFD3E ' + s + ' \uFD3F' },
  { id: 'a8', grp: 'ar', ar: 'تشكيل بالفتح', en: 'Fatha', fn: (s) => zkHaraka(s, '\u064E') },
  { id: 'a9', grp: 'ar', ar: 'تشكيل بالضم', en: 'Damma', fn: (s) => zkHaraka(s, '\u064F') },
  { id: 'a10', grp: 'ar', ar: 'تشكيل بالكسر', en: 'Kasra', fn: (s) => zkHaraka(s, '\u0650') },
  { id: 'a11', grp: 'ar', ar: 'سكون', en: 'Sukun', fn: (s) => zkHaraka(s, '\u0652') },
  { id: 'a12', grp: 'ar', ar: 'تطويل وفتح', en: 'Tatweel + fatha', fn: (s) => zkTatweelHaraka(s) },
  { id: 'a13', grp: 'ar', ar: 'مدّة', en: 'Madda', fn: (s) => zkHaraka(s, '\u0653') },
  { id: 'a14', grp: 'ar', ar: 'منقّط', en: 'Dotted', fn: (s) => [...s].filter((c) => c !== '\n').join('\u066D') },
  { id: 'a15', grp: 'ar', ar: 'متباعد', en: 'Spaced out', fn: (s) => zkSpace(s) },
  { id: 'a16', grp: 'ar', ar: 'مقلوب', en: 'Reversed', fn: (s) => zkReverse(s) },
  { id: 'a17', grp: 'ar', ar: 'حروف بديلة (ڤ ڨ ژ چ گ)', en: 'Letter variants', fn: (s) => zkSubst(s) },
  { id: 'a18', grp: 'ar', ar: 'نقاط بين الحروف', en: 'Dots between letters', fn: (s) => zkBetween(s, '\u2022') },
  { id: 'a19', grp: 'ar', ar: 'إطار ماسة', en: 'Diamond frame', fn: (s) => '\u2756 ' + s + ' \u2756' },
  { id: 'a20', grp: 'ar', ar: 'إطار سهم', en: 'Arrow frame', fn: (s) => '\u27A4 ' + s + ' \u27A4' },
];

const ZK_MAPS = {
  bold: ['\u{1D400}', 'A'], italic: ['\u{1D434}', 'A'], bolditalic: ['\u{1D468}', 'A'],
  sansbold: ['\u{1D5D4}', 'A'], mono: ['\u{1D670}', 'A'], script: ['\u{1D49C}', 'A'],
  double: ['\u{1D538}', 'A'], circled: ['\u24B6}', 'A'], wide: ['\uFF21', 'A'],
};
const ZK_DIGITS = {
  bold: '\u{1D7CE}', bolditalic: '\u{1D7CE}', sansbold: '\u{1D7EC}', mono: '\u{1D7F6}',
  double: '\u{1D7D8}', circled: '\u24EA', wide: '\uFF10',
};

function zkMap(s, kind) {
  const up = ZK_MAPS[kind];
  const low = String.fromCodePoint(up[0].codePointAt(0) + 26);
  const dig = ZK_DIGITS[kind];
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c >= 65 && c <= 90) out += String.fromCodePoint(up[0].codePointAt(0) + (c - 65));
    else if (c >= 97 && c <= 122) out += String.fromCodePoint(low.codePointAt(0) + (c - 97));
    else if (c >= 48 && c <= 57 && dig) out += String.fromCodePoint(dig.codePointAt(0) + (c - 48));
    else out += ch;
  }
  return out;
}

/* ---------------- adhkar sections (source: sunnah.com/hisn, Hisn al-Muslim) ---------------- */
const ADH = {
 "source": "sunnah.com/hisn (Hisn al-Muslim)",
 "fetched": "2026-12-14",
 "sections": [
  {
   "key": "morning",
   "title": "أذكار الصباح",
   "items": [
    {
     "n": 75,
     "text": "(أعوذ بالله من الشيطان الرجيم)\n﴿اللّهُ لاَ إِلَـهَ إِلاَّ هُوَ الْحَيُّ الْقَيُّومُ\nلاَ تَأْخُذُهُ سِنَةٌ وَلاَ نَوْمٌ\nلَّهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الأَرْضِ\nمَن ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلاَّ بِإِذْنِهِ\nيَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ\nوَلاَ يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلاَّ بِمَا شَاء\nوَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالأَرْضَ\nوَلاَ يَؤُودُهُ حِفْظُهُمَا\nوَهُوَ الْعَلِيُّ الْعَظِيمُ﴾",
     "src": "حصن المسلم 75 — آية الكرسي، البقرة ٢:٢٥٥"
    },
    {
     "n": 76,
     "text": "بسم الله الرحمن الرحيم\n{ قُلْ هُوَ اللَّهُ أَحَدٌ *\nاللَّهُ الصَّمَدُ *\nلَمْ يَلِدْ وَلَمْ يُولَدْ * \nلَمْ يَكُن لَّهُ كُفُواً أَحَدٌ } \nبسم الله الرحمن الرحيم\n{ قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ * \nمِن شَرِّ مَا خَلَقَ *\nوَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ * \nوَمِن شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ * \nوَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ } \nبسم الله الرحمن الرحيم\n{ قُلْ أَعُوذُ بِرَبِّ النَّاسِ * \nمَلِكِ النَّاسِ * \nإِلَهِ النَّاسِ *\nمِن شَرِّ الْوَسْوَاسِ الْخَنَّاسِ * \nالَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ *\nمِنَ الْجِنَّةِ وَالنَّاسِ }\n(ثلاث مرات)",
     "src": "حصن المسلم 76 — الإخلاص والفلق والناس"
    },
    {
     "n": 77,
     "text": "أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ وَالْحَمْدُ لِلَّهِ،\nلاَ إِلَهَ إلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، \nلَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ،\nرَبِّ أَسْأَلُكَ خَيْرَ مَا فِي هَذَا الْيَوْمِ وَخَيرَ مَا بَعْدَهُ،\nوَأَعُوذُ بِكَ مِنْ شَرِّ مَا فِي هَذَا الْيَوْمِ وَشَرِّ مَا بَعْدَهُ،\nرَبِّ أَعُوذُ بِكَ مِنَ الْكَسَلِ وَسُوءِ الْكِبَرِ،\nرَبِّ أَعُوذُ بِكَ مِنْ عَذَابٍ فِي النَّارِ وَعَذَابٍ فِي القَـبْر.",
     "src": "حصن المسلم 77"
    },
    {
     "n": 79,
     "text": "اللّهـمَّ أَنْتَ رَبِّـي لا إلهَ إلاّ أَنْتَ\nخَلَقْتَنـي وَأَنا عَبْـدُك \nوَأَنا عَلـى عَهْـدِكَ وَوَعْـدِكَ ما اسْتَـطَعْـت\nأَعـوذُ بِكَ مِنْ شَـرِّ ما صَنَـعْت\nأَبـوءُ لَـكَ بِنِعْـمَتِـكَ عَلَـيَّ\nوَأَبـوءُ بِذَنْـبي فَاغْفـِرْ لي\nفَإِنَّـهُ لا يَغْـفِرُ الذُّنـوبَ إِلاّ أَنْتَ",
     "src": "حصن المسلم 79"
    },
    {
     "n": 88,
     "text": "يا حَـيُّ يا قَيّـومُ بِـرَحْمَـتِكِ أَسْتَـغـيث ،\nأَصْلِـحْ لي شَـأْنـي كُلَّـه ،\nوَلا تَكِلـني إِلى نَفْـسي طَـرْفَةَ عَـين",
     "src": "حصن المسلم 88"
    },
    {
     "n": 96,
     "text": "أَسْتَغْفِرُ اللَّهَ وَأَتُوبُ إِلَيْهِ \n(مِائَةَ مَرَّةٍ فِي الْيَوْمِ)",
     "src": "حصن المسلم 96"
    }
   ]
  },
  {
   "key": "evening",
   "title": "أذكار المساء",
   "items": [
    {
     "n": 75,
     "text": "(أعوذ بالله من الشيطان الرجيم)\n﴿اللّهُ لاَ إِلَـهَ إِلاَّ هُوَ الْحَيُّ الْقَيُّومُ\nلاَ تَأْخُذُهُ سِنَةٌ وَلاَ نَوْمٌ\nلَّهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الأَرْضِ\nمَن ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلاَّ بِإِذْنِهِ\nيَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ\nوَلاَ يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلاَّ بِمَا شَاء\nوَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالأَرْضَ\nوَلاَ يَؤُودُهُ حِفْظُهُمَا\nوَهُوَ الْعَلِيُّ الْعَظِيمُ﴾",
     "src": "حصن المسلم 75 — آية الكرسي، البقرة ٢:٢٥٥"
    },
    {
     "n": 76,
     "text": "بسم الله الرحمن الرحيم\n{ قُلْ هُوَ اللَّهُ أَحَدٌ *\nاللَّهُ الصَّمَدُ *\nلَمْ يَلِدْ وَلَمْ يُولَدْ * \nلَمْ يَكُن لَّهُ كُفُواً أَحَدٌ } \nبسم الله الرحمن الرحيم\n{ قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ * \nمِن شَرِّ مَا خَلَقَ *\nوَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ * \nوَمِن شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ * \nوَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ } \nبسم الله الرحمن الرحيم\n{ قُلْ أَعُوذُ بِرَبِّ النَّاسِ * \nمَلِكِ النَّاسِ * \nإِلَهِ النَّاسِ *\nمِن شَرِّ الْوَسْوَاسِ الْخَنَّاسِ * \nالَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ *\nمِنَ الْجِنَّةِ وَالنَّاسِ }\n(ثلاث مرات)",
     "src": "حصن المسلم 76 — الإخلاص والفلق والناس"
    },
    {
     "n": 77,
     "text": "أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ وَالْحَمْدُ لِلَّهِ،\nلاَ إِلَهَ إلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، \nلَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ،\nرَبِّ أَسْأَلُكَ خَيْرَ مَا فِي هَذَا الْيَوْمِ وَخَيرَ مَا بَعْدَهُ،\nوَأَعُوذُ بِكَ مِنْ شَرِّ مَا فِي هَذَا الْيَوْمِ وَشَرِّ مَا بَعْدَهُ،\nرَبِّ أَعُوذُ بِكَ مِنَ الْكَسَلِ وَسُوءِ الْكِبَرِ،\nرَبِّ أَعُوذُ بِكَ مِنْ عَذَابٍ فِي النَّارِ وَعَذَابٍ فِي القَـبْر.",
     "src": "حصن المسلم 77"
    },
    {
     "n": 79,
     "text": "اللّهـمَّ أَنْتَ رَبِّـي لا إلهَ إلاّ أَنْتَ\nخَلَقْتَنـي وَأَنا عَبْـدُك \nوَأَنا عَلـى عَهْـدِكَ وَوَعْـدِكَ ما اسْتَـطَعْـت\nأَعـوذُ بِكَ مِنْ شَـرِّ ما صَنَـعْت\nأَبـوءُ لَـكَ بِنِعْـمَتِـكَ عَلَـيَّ\nوَأَبـوءُ بِذَنْـبي فَاغْفـِرْ لي\nفَإِنَّـهُ لا يَغْـفِرُ الذُّنـوبَ إِلاّ أَنْتَ",
     "src": "حصن المسلم 79"
    },
    {
     "n": 88,
     "text": "يا حَـيُّ يا قَيّـومُ بِـرَحْمَـتِكِ أَسْتَـغـيث ،\nأَصْلِـحْ لي شَـأْنـي كُلَّـه ،\nوَلا تَكِلـني إِلى نَفْـسي طَـرْفَةَ عَـين",
     "src": "حصن المسلم 88"
    },
    {
     "n": 96,
     "text": "أَسْتَغْفِرُ اللَّهَ وَأَتُوبُ إِلَيْهِ \n(مِائَةَ مَرَّةٍ فِي الْيَوْمِ)",
     "src": "حصن المسلم 96"
    }
   ]
  },
  {
   "key": "sleep",
   "title": "أذكار النوم",
   "items": [
    {
     "n": 100,
     "text": "((اللَّهُ لاَ إِلَهَ إِلاَّ هُوَ الْحَيُّ الْقَيُّومُ\nلاَ تَأْخُذُهُ سِنَةٌ وَلاَ نَوْمٌ\nلَّهُ مَا فِي السَّمَوَاتِ وَمَا فِي الأَرْضِ\nمَن ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلاَّ بِإِذْنِهِ\nيَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ\nوَلاَ يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلاَّ بِمَا شَاء\nوَسِعَ كُرْسِيُّهُ السَّمَوَاتِ وَالأَرْضَ\nوَلاَ يَؤُودُهُ حِفْظُهُمَا\nوَهُوَ الْعَلِيُّ الْعَظِيمُ))",
     "src": "حصن المسلم 100 — آية الكرسي، البقرة ٢:٢٥٥"
    },
    {
     "n": 101,
     "text": "((ءامَنَ الرَّسُولُ بِمَا أُنزِلَ إِلَيْهِ مِن رَّبِّهِ وَالْمُؤْمِنُونَ \nكُلٌّ ءامَنَ بِاللهِ وَمَلآئِكَتِهِ وَكُتُبِهِ وَرُسُلِهِ\nلاَ نُفَرِّقُ بَيْنَ أَحَدٍ مِّن رُّسُلِهِ\nوَقَالُواْ سَمِعْنَا وَأَطَعْنَا\nغُفْرَانَكَ رَبَّنَا وَإِلَيْكَ الْمَصِيرُ {285}\nلاَ يُكَلِّفُ اللهُ نَفْسًا إِلاَّ وُسْعَهَا\nلَهَا مَا كَسَبَتْ وَعَلَيْهَا مَا اكْتَسَبَتْ\nرَبَّنَا لاَ تُؤَاخِذْنَا إِن نَّسِينَا أَوْ أَخْطَأْنَا\nرَبَّنَا وَلاَ تَحْمِلْ عَلَيْنَا إِصْرًا كَمَا حَمَلْتَهُ عَلَى الَّذِينَ مِن قَبْلِنَا\nرَبَّنَا وَلاَ تُحَمِّلْنَا مَا لاَ طَاقَةَ لَنَا بِهِ\nوَاعْفُ عَنَّا وَاغْفِرْ لَنَا وَارْحَمْنَآ\nأَنتَ مَوْلاَنَا فَانصُرْنَا عَلَى الْقَوْمِ الْكَافِرِينَ {286}))",
     "src": "حصن المسلم 101 — خواتيم البقرة ٢:٢٨٥-٢٨٦"
    },
    {
     "n": 103,
     "text": "اللَّهُمَّ إِنَّكَ خَلَقْتَ نَفْسِي\nوَأَنْتَ تَوَفَّاهَا،\nلَكَ مَمَاتُهَا وَمَحْياهَا،\nإِنْ أَحْيَيْتَهَا فَاحْفَظْهَا،\nوَإِنْ أَمَتَّهَا فَاغْفِرْ لَهَا.\nاللَّهُمَّ إِنِّي أَسْأَلُكَ العَافِيَةَ",
     "src": "حصن المسلم 103 — Muslim 4/2083"
    },
    {
     "n": 104,
     "text": "اللّهُـمَّ قِنـي عَذابَـكَ يَـوْمَ تَبْـعَثُ عِبـادَك .",
     "src": "حصن المسلم 104"
    }
   ]
  },
  {
   "key": "prayer",
   "title": "أذكار بعد الصلاة",
   "items": [
    {
     "n": 66,
     "text": "أَسْـتَغْفِرُ الله (ثَلاثاً) \nاللّهُـمَّ أَنْـتَ السَّلامُ\nوَمِـنْكَ السَّلام\nتَبارَكْتَ يا ذا الجَـلالِ وَالإِكْـرام",
     "src": "حصن المسلم 66 — Muslim 1/414"
    },
    {
     "n": 67,
     "text": "لا إلهَ إلاّ اللّهُ\nوحدَهُ لا شريكَ لهُ \nلهُ المُـلْكُ ولهُ الحَمْد \nوهوَ على كلّ شَيءٍ قَدير \nاللّهُـمَّ لا مانِعَ لِما أَعْطَـيْت \nوَلا مُعْطِـيَ لِما مَنَـعْت \nوَلا يَنْفَـعُ ذا الجَـدِّ مِنْـكَ الجَـد",
     "src": "حصن المسلم 67 — Al-Bukhari 1/255"
    },
    {
     "n": 68,
     "text": "لا إلهَ إلاّ اللّه\nوحدَهُ لا شريكَ لهُ \nلهُ الملكُ ولهُ الحَمد \nوهوَ على كلّ شيءٍ قدير \nلا حَـوْلَ وَلا قـوَّةَ إِلاّ بِاللهِ \nلا إلهَ إلاّ اللّـه \nوَلا نَعْـبُـدُ إِلاّ إيّـاه\nلَهُ النِّعْـمَةُ وَلَهُ الفَضْل\nوَلَهُ الثَّـناءُ الحَـسَن \nلا إلهَ إلاّ اللّهُ \nمخْلِصـينَ لَـهُ الدِّينَ \nوَلَوْ كَـرِهَ الكـافِرون",
     "src": "حصن المسلم 68 — Muslim 1/415"
    },
    {
     "n": 69,
     "text": "سُـبْحانَ اللهِ \nوالحَمْـدُ لله \nواللهُ أكْـبَر\n(ثلاثاً وثلاثين) \nلا إلهَ إلاّ اللّهُ\nوَحْـدَهُ لا شريكَ لهُ\nلهُ الملكُ ولهُ الحَمْد\nوهُوَ على كُلّ شَيءٍ قَـدير",
     "src": "حصن المسلم 69 — Muslim 1/418"
    },
    {
     "n": 72,
     "text": "لاَ إِلَهَ إِلاَّ اللَّهُ\nوَحْدَهُ لاَ شَرِيكَ لَهُ\nلَهُ الْمُلْكُ وَلَهُ الْحَمْدُ\nيُحْيِي وَيُمِيتُ\nوَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ\n(عَشْرَ مَرّاتٍ بَعْدَ صَلاةِ الْمَغْرِبِ وَالصُّبْحِ)",
     "src": "حصن المسلم 72 — At-Tirmidhi 5/515"
    }
   ]
  }
 ]
};

const ADH_SEC_LABEL = {
  ar: { morning: 'أذكار الصباح', evening: 'أذكار المساء', sleep: 'أذكار النوم', prayer: 'أذكار بعد الصلاة' },
  en: { morning: 'Morning adhkar', evening: 'Evening adhkar', sleep: 'Before sleep', prayer: 'After prayer' },
  es: { morning: 'Adhkar de la mañana', evening: 'Adhkar de la tarde', sleep: 'Adhkar antes de dormir', prayer: 'Adhkar después de la oración' },
  fr: { morning: 'Adhkar du matin', evening: 'Adhkar du soir', sleep: 'Adhkar du sommeil', prayer: 'Adhkar après la prière' },
  hi: { morning: 'सुबह के अज़्कार', evening: 'शाम के अज़्कार', sleep: 'सोने के अज़्कार', prayer: 'नमाज़ के बाद के अज़्कार' },
  zh: { morning: '晨间赞念', evening: '晚间赞念', sleep: '睡前赞念', prayer: '礼拜后赞念' },
};

function adhTitle(lang, s) {
  const t2 = ADH_SEC_LABEL[lang] || ADH_SEC_LABEL.en;
  return t2[s.key] || s.title;
}

const ADH_UI = {
  ar: { menu: 'اختار القسم:', prev: '◀ السابق', next: 'التالي ▶', list: '☰ الأقسام', counter: '🔢 العداد',
        note: 'الصباح والمساء نفس قائمة الأذكار، والصيغة المسائية مكتوبة في موضعها.',
        arabicNote: '', pos: (i, n) => `${i + 1} من ${n}` },
  en: { menu: 'Pick a section:', prev: '◀ Back', next: 'Next ▶', list: '☰ Sections', counter: '🔢 Counter',
        note: 'Morning and evening share one list; the evening wording is given where the source has one.',
        arabicNote: '', pos: (i, n) => `${i + 1} of ${n}` },
  es: { menu: 'Elige una sección:', prev: '◀ Anterior', next: 'Siguiente ▶', list: '☰ Secciones', counter: '🔢 Contador',
        note: '', arabicNote: 'El texto del dhikr está en árabe.', pos: (i, n) => `${i + 1} de ${n}` },
  fr: { menu: 'Choisis une section :', prev: '◀ Précédent', next: 'Suivant ▶', list: '☰ Sections', counter: '🔢 Compteur',
        note: '', arabicNote: 'Le texte du dhikr est en arabe.', pos: (i, n) => `${i + 1} sur ${n}` },
  hi: { menu: 'कोई अनुभाग चुनिए:', prev: '◀ पिछला', next: 'अगला ▶', list: '☰ अनुभाग', counter: '🔢 काउंटर',
        note: '', arabicNote: 'धिक्र का पाठ अरबी में है।', pos: (i, n) => `${n} में से ${i + 1}` },
  zh: { menu: '选择一个分类：', prev: '◀ 上一个', next: '下一个 ▶', list: '☰ 分类', counter: '🔢 计数器',
        note: '', arabicNote: '赞念原文为阿拉伯语。', pos: (i, n) => `第 ${i + 1} / ${n}` },
};

function adhL(lang) {
  const u = ADH_UI[lang] || ADH_UI.en;
  return {
    btn: t(lang).adhBtn,
    menu: u.menu, prev: u.prev, next: u.next, list: u.list, counter: u.counter,
    note: u.note, arabicNote: u.arabicNote, pos: u.pos,
  };
}

function adhMenu(lang) {
  const L2 = adhL(lang);
  const rows = ADH.sections.map((s) => [{ text: adhTitle(lang, s), callback_data: 'adh:s:' + s.key }]);
  rows.push([{ text: L2.counter, callback_data: 'adh:back' }]);
  return { text: L2.menu + '\n' + L2.note, kb: { inline_keyboard: rows } };
}

function adhItem(lang, key, idx) {
  const L2 = adhL(lang);
  const s = ADH.sections.find((x) => x.key === key) || ADH.sections[0];
  const i = Math.max(0, Math.min(Number(idx) || 0, s.items.length - 1));
  const it = s.items[i];
  const note = L2.arabicNote ? '\n\n' + L2.arabicNote : '';
  const text = `📖 ${adhTitle(lang, s)}\n\n${it.text}\n\n🔖 ${it.src}\n\n${L2.pos(i, s.items.length)}${note}`;
  const nav = [];
  if (i > 0) nav.push({ text: L2.prev, callback_data: `adh:i:${key}:${i - 1}` });
  if (i < s.items.length - 1) nav.push({ text: L2.next, callback_data: `adh:i:${key}:${i + 1}` });
  const rows = [];
  if (nav.length) rows.push(nav);
  rows.push([{ text: L2.list, callback_data: 'adh:menu' }]);
  return { text, kb: { inline_keyboard: rows } };
}

function zkLabel(lang, st) {
  const base = lang === 'en' ? st.en : st.ar;
  return (st.risky ? '\u26A0\uFE0F ' : '') + base;
}

function zkKeyboard(lang, grp) {
  const g = grp || 'ar';
  const rows = [];
  const items = ZK.filter((x) => x.grp === g);
  for (let i = 0; i < items.length; i += 2) {
    const row = [{ text: zkLabel(lang, items[i]), callback_data: 'zk:' + items[i].id }];
    if (items[i + 1]) row.push({ text: zkLabel(lang, items[i + 1]), callback_data: 'zk:' + items[i + 1].id });
    rows.push(row);
  }
  const grow = [];
  for (const gr of ZK_GROUPS) {
    const lab = lang === 'en' ? gr.en : gr.ar;
    grow.push({ text: (gr.id === g ? '\u2022 ' : '') + lab, callback_data: 'zk:g:' + gr.id });
  }
  rows.push(grow.slice(0, 2));
  if (grow.length > 2) rows.push(grow.slice(2));
  return { inline_keyboard: rows };
}

function zkPreview(lang, text, grp) {
  const S = t(lang);
  const g = grp || 'ar';
  const items = ZK.filter((x) => x.grp === g).slice(0, 6);
  const lines = items.map((st, i) => `${i + 1}) ${st.fn(text)}${st.risky ? ' \u26A0\uFE0F' : ''}`);
  return `${text}\n\n${lines.join('\n')}\n\n${S.zkSafe}\n\n${S.zkPick}`;
}

async function zkRemember(env, chatId, text) {
  await run(env, 'INSERT INTO zakhrafa (bot_key, chat_id, last_text, updated_at) VALUES (?,?,?,?) ON CONFLICT(bot_key,chat_id) DO UPDATE SET last_text = excluded.last_text, updated_at = excluded.updated_at',
    env.BOT_KEY, chatId, text.slice(0, 400), Date.now());
}

async function zkLast(env, chatId) {
  const r = await q1(env, 'SELECT last_text FROM zakhrafa WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, chatId);
  return r ? r.last_text : '';
}

async function zakhrafaAnswer(env, chatId, lang, text) {
  const S = t(lang);
  const v = String(text || '').trim();
  if (!v) return sendText(env, chatId, S.zkAsk);
  await zkRemember(env, chatId, v);
  await bump(env, 'zk_made');
  return sendText(env, chatId, zkPreview(lang, v, 'ar'), zkKeyboard(lang, 'ar'));
}

/* ---------------- tasbih counter ---------------- */
const DHIKR = {
  ar: ['سبحان الله وبحمده', 'سبحان الله العظيم', 'لا إله إلا الله', 'الله أكبر', 'أستغفر الله وأتوب إليه'],
  en: ['SubhanAllah wa bihamdih', 'SubhanAllah al-Adheem', 'La ilaha illa Allah', 'Allahu Akbar', 'Astaghfirullah'],
};

function dayBefore(day) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function tasbihKb(lang) {
  const S = t(lang);
  return { inline_keyboard: [
    [
      { text: S.tbBtnAdd, callback_data: 'tb:+' },
      { text: S.tbBtnReset, callback_data: 'tb:0' },
    ],
    [{ text: adhL(lang).btn, callback_data: 'adh:menu' }],
  ] };
}

function remindKb(lang) {
  const S = t(lang);
  return { inline_keyboard: [
    [{ text: S.remind6, callback_data: 'tbrm:0600' }, { text: S.remind12, callback_data: 'tbrm:1200' }],
    [{ text: S.remind20, callback_data: 'tbrm:2000' }, { text: S.remindOff, callback_data: 'tbrm:off' }],
  ] };
}

function cairoNow() {
  const now = new Date();
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return { hm, day };
}

async function remindPass(env) {
  const { hm, day } = cairoNow();
  const bots = await q(env, "SELECT * FROM bots WHERE enabled = 1 AND kind = 'tasbih'");
  for (const b of (bots.results || [])) {
    const rows = await q(env, 'SELECT chat_id, count FROM tasbih WHERE bot_key = ? AND remind_hm = ? AND (last_remind_day IS NULL OR last_remind_day != ?)', b.key, hm, day);
    for (const r of (rows.results || [])) {
      const benv = botEnv(env, b);
      const u = await q1(env, 'SELECT lang FROM users WHERE bot_key = ? AND chat_id = ?', b.key, r.chat_id);
      const lang = (u && u.lang) || 'ar';
      await sendText(benv, r.chat_id, t(lang).tbRemindPing(r.count || 0), tasbihKb(lang));
      await run(env, 'UPDATE tasbih SET last_remind_day = ? WHERE bot_key = ? AND chat_id = ?', day, b.key, r.chat_id);
      await bump(benv, 'remind_sent');
    }
  }
}

function tasbihText(lang, st) {
  const S = t(lang);
  const list = DHIKR[lang === 'en' ? 'en' : 'ar'];
  const lines = [`🕌 ${list[st.count % list.length]}`];
  if (lang !== 'ar' && lang !== 'en') lines.push(t(lang).noteArabic);
  lines.push(S.tbToday(st.count));
  lines.push(S.tbAll(st.total));
  if ((st.streak || 0) > 1) lines.push(S.tbStreak(st.streak));
  if (st.count && st.count % 100 === 0) lines.push(S.tbMilestone(st.count));
  else if (st.count === 33 || st.count === 66) lines.push(S.tbKeep(st.count));
  return lines.join('\n');
}

async function tasbihGet(env, chatId) {
  const day = todayUTC();
  let r = await q1(env, 'SELECT count, total, day, streak, last_day, remind_hm FROM tasbih WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, chatId);
  if (!r) {
    await run(env, 'INSERT OR IGNORE INTO tasbih (bot_key, chat_id, count, total, day, streak, last_day, updated_at) VALUES (?,?,0,0,?,0,NULL,?)', env.BOT_KEY, chatId, day, Date.now());
    r = { count: 0, total: 0, day, streak: 0, last_day: null, remind_hm: null };
  }
  if (r.day !== day) {
    await run(env, 'UPDATE tasbih SET count = 0, day = ? WHERE bot_key = ? AND chat_id = ?', day, env.BOT_KEY, chatId);
    r.count = 0;
    r.day = day;
  }
  return r;
}

async function tasbihAdd(env, chatId) {
  const day = todayUTC();
  const r = await tasbihGet(env, chatId);
  let streak = r.streak || 0;
  if (r.last_day !== day) streak = (r.last_day === dayBefore(day)) ? streak + 1 : 1;
  await run(env, 'UPDATE tasbih SET count = count + 1, total = total + 1, streak = ?, last_day = ?, updated_at = ? WHERE bot_key = ? AND chat_id = ?',
    streak, day, Date.now(), env.BOT_KEY, chatId);
  await bump(env, 'tasbih_add');
  return tasbihGet(env, chatId);
}

async function tasbihReset(env, chatId) {
  await tasbihGet(env, chatId);
  await run(env, 'UPDATE tasbih SET count = 0, updated_at = ? WHERE bot_key = ? AND chat_id = ?', Date.now(), env.BOT_KEY, chatId);
  await bump(env, 'tasbih_reset');
  return tasbihGet(env, chatId);
}

async function tasbihShow(env, chatId, lang) {
  const st = await tasbihGet(env, chatId);
  let text = tasbihText(lang, st);
  let kb = tasbihKb(lang);
  if (st.count === 3 && !st.remind_hm) {
    text += '\n\n' + t(lang).tbAskRemind;
    kb = remindKb(lang);
  }
  if (st.count && st.count % 100 === 0) {
    const sp = await sponsorLine(env, lang);
    if (sp) { text += '\n\n' + sp.text; kb = mergeKb(kb, sp.kb); }
  }
  return sendText(env, chatId, text, kb);
}

/* ---------------- per-kind start copy ---------------- */
const KIND_WELCOME = {
  ar: {
    support: () => sup('ar').welcome(),
    movies: (f) => `ابعتلي اسم أي فيلم أو مسلسل، وأنا أقولك السنة والنوع والتقييم والقصى وأبرز الممثلين، وفين تشوفه قانوني في مصر.\n\nكمان /trending للأكثر رواجاً، /free للمجاني دلوقتي، و/watch واسم فيلم عشان أبلّغك أول ما ينزل.`,
    saver: (f) => `ابعتلي لينك فيديو من تيك توك أو إكس وأنا أرجّعهولك هنا من غير علامة مائية.\n\nلو الطريق المباشر فشل، التنزيل بيمر على خدمة تحويل عامة بتاخد لينك الفيديو بس.`,
    azkar: (f) => `أذكار الصباح والمساء والنوم، كارت كارت، عشان تقراها بتركيز.`,
    currency: (f) => `ابعت أي تحويل وأنا أحسبه على طول، بأسعار محدّثة يومياً.`,
    units: (f) => `حوّل أي وحدة في ثانية: «10 كيلو بالميل»، «100 فهرنهايت بالسيليزي».`,
    prayer: (f) => `ابعت اسم مدينتك وأنا أجبلك مواعيد الصلاة النهاردة والصلاة الجاية بعد كام.`,
    weather: (f) => `ابعت اسم أي مدينة وأنا أقولك الطقس دلوقتي والحرارة العليا والصغرى.`,
    qr: (f) => `ابعت أي نص أو لينك وأنا أرجّعلك كود QR جاهز.`,
    tasbih: (f) => `اضغط الزر وكل تسبيحة بتتحسب لوحدها، والعداد بيفضل معاك.`,
    zakhrafa: (f) => `أهلاً${f ? ' ' + f : ''} 👋\n\nابعت أي كلمة أو جملة وأنا أرجّعهالك مزخرفة بأكتر من شكل، تختار اللي يعجبك وتنسخه على طول.\n\nمجاني.`,
    ai: (f) => `أهلاً${f ? ' ' + f : ''} 👋\n\nاكتب أي سؤال وأنا أرد عليك: شرح، فكرة، كود، مسألة، أو تنظيم شغل.\n\nمجاني، و٢٠ رسالة في اليوم.`,
    translate: (f) => `أهلاً${f ? ' ' + f : ''} 👋\n\nابعت نص أو لينك أو رسالة صوتية وأنا أترجمها، وأقولك اللغة الأصلية كانت إيه.\n\nمجاني.`,
    price: (f) => `أهلاً${f ? ' ' + f : ''} 👋\n\nاسألني عن سعر أي حاجة: الدولار، الدهب، أو العملات الرقمية، وأنا أجبلك السعر دلوقتي.`,
    imagine: (f) => `أهلاً${f ? ' ' + f : ''} 👋\n\nاكتب وصف الصورة اللي في دماغك وأنا أرسمهالك. وينفع تبعت صورة ومعاها وصف وأنا أعدّلها.\n\nمجاني، و٨ صور في اليوم.`,
  },
  es: {
    azkar: (f) => `Recordatorios de la mañana, la tarde y la noche, tarjeta a tarjeta.`,
    tasbih: (f) => `Pulsa el botón y cada tasbih se cuenta solo. El total se queda contigo.`,
    zakhrafa: (f) => `Hola${f ? ' ' + f : ''} 👋\n\nEnvía cualquier palabra o frase y te la devuelvo con varios estilos decorativos; elige uno y cópialo donde quieras.\n\nEs gratis.`,
  },
  fr: {
    azkar: (f) => `Rappels du matin, du soir et du coucher, carte par carte.`,
    tasbih: (f) => `Appuie sur le bouton et chaque tasbih se compte tout seul. Le total reste avec toi.`,
    zakhrafa: (f) => `Salut${f ? ' ' + f : ''} 👋\n\nEnvoie un mot ou une phrase et je te la rends avec plusieurs styles décoratifs ; choisis-en un et copie-le partout.\n\nC'est gratuit.`,
  },
  hi: {
    azkar: (f) => `सुबह, शाम और सोने के ज़िक्र, एक-एक कार्ड में।`,
    tasbih: (f) => `बटन दबाइए और हर तस्बीह अपने आप गिनी जाएगी। कुल जोड़ आपके पास रहेगा।`,
    zakhrafa: (f) => `नमस्ते${f ? ' ' + f : ''} 👋\n\nकोई शब्द या वाक्य भेजिए और मैं उसे कई सजावटी अंदाज़ में लौटा दूँगा; एक चुनिए और कहीं भी कॉपी कीजिए।\n\nमुफ़्त।`,
  },
  zh: {
    azkar: (f) => `晨间、晚间和睡前的记念，一张卡片一张卡片地读。`,
    tasbih: (f) => `按下按钮，每一遍赞念都会自动记上，总数一直保存在你这里。`,
    zakhrafa: (f) => `你好${f ? ' ' + f : ''} 👋\n\n发一个词或一句话，我用多种花样样式回给你；挑一个，随便复制到哪里。\n\n免费。`,
  },
  en: {
    support: () => sup('en').welcome(),
    movies: (f) => `Send me any film or series name and I will tell you the year, genre, rating, the story, the top cast, and where it is legally available in Egypt.\n\nAlso /trending for this week, /free for what is free right now, and /watch plus a title to get a message when it lands.`,
    saver: (f) => `Send me a TikTok or X video link and I'll send the file back here, no watermark.\n\nIf the direct route fails, the download goes through a public resolver that only gets the video link.`,
    azkar: (f) => `Morning, evening and sleep remembrances, one card at a time.`,
    currency: (f) => `Send any conversion and I'll do the math, daily rates.`,
    units: (f) => `Convert any unit in a second: 10 km to miles, 100 F to C.`,
    prayer: (f) => `Send your city and I'll give you today's prayer times and how long until the next one.`,
    weather: (f) => `Send any city and I'll tell you the weather now, plus today's high and low.`,
    qr: (f) => `Send any text or link and I'll send back a QR code.`,
    tasbih: (f) => `Tap the button and every tasbih counts itself. The count stays with you.`,
    zakhrafa: (f) => `Hey${f ? ' ' + f : ''} 👋\n\nSend any word or sentence and I will give it back in several fancy styles; pick one and copy it anywhere.\n\nFree.`,
    ai: (f) => `Hey${f ? ' ' + f : ''} 👋\n\nType any question and I answer it: explanations, ideas, code, a problem, or planning.\n\nFree, 20 messages a day.`,
    translate: (f) => `Hey${f ? ' ' + f : ''} 👋\n\nSend text, a link, or a voice note and I translate it and tell you the original language.\n\nFree.`,
    price: (f) => `Hey${f ? ' ' + f : ''} 👋\n\nAsk me the price of anything: dollar, gold, or crypto, and I get you the live number.`,
    imagine: (f) => `Hey${f ? ' ' + f : ''} 👋\n\nDescribe the image in your head and I draw it. You can send a photo with a caption and I edit it.\n\nFree, 8 images a day.`,
  },
};

function welcomeFor(lang, kind) {
  const table = KIND_WELCOME[lang] || KIND_WELCOME.en;
  const fn = table[kind] || table.saver || (KIND_WELCOME.en[kind] || KIND_WELCOME.en.saver);
  return fn('');
}

/* ---------------- saver flow ---------------- */
async function onLink(env, chatId, user, lang, found) {
  const S = t(lang);
  if (found.platform === 'instagram' || found.platform === 'youtube' || found.platform === 'facebook' || found.platform === 'pinterest' || found.platform === 'reddit') {
    await bump(env, 'unsupported_' + found.platform);
    return sendText(env, chatId, S.unsupported);
  }
  const quota = await takeQuota(env, user);
  if (!quota.ok) {
    await bump(env, 'quota_block');
    return sendText(env, chatId, quota.reason === 'user' ? S.quotaUser(USER_DAILY) : S.quotaGlobal);
  }
  await sendText(env, chatId, S.working);
  const started = Date.now();
  try {
    const media = await resolveLink(found);
    if (!media || !media.url) throw new Error('no_media');
    const out = await uploadToTelegram(env, chatId, media, lang);
    await bump(env, 'dl_' + found.platform);
    if (out.sent) {
      await bump(env, 'dl');
      const downloads = (await readCounters(env, todayUTC())).dl || 0;
      const sponsor = await maybeSponsor(env, lang, downloads);
      if (sponsor) {
        await sendText(env, chatId, `${t(lang).sponsorTag}: ${sponsor.text}`, sponsorKeyboard(env, sponsor));
      } else {
        await sendText(env, chatId, S.share, shareKeyboard(env, lang, env.BOT_USERNAME));
      }
    }
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, found.platform, out.sent ? 1 : 0, Date.now() - started, out.big ? 'big' : 'ok:' + (out.via || '-'));
    await dlStat(env, found.platform, out.size, out.mime, out.kind, !!out.sent, out.big ? 'too_big' : null);
  } catch (e) {
    const reason = techReason(e);
    await bump(env, 'fail_' + found.platform);
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, found.platform, 0, Date.now() - started, reason);
    await dlStat(env, found.platform, null, null, null, false, reason);
    let msg = S.failed;
    if (/^x_text_only|^x_no_media_in_post|^x_no_video_variant/.test(reason)) msg = S.xNoVideo;
    else if (/^x_deleted|^x_unavailable|^x_http_404/.test(reason)) msg = S.xGone;
    else if (/^x_protected/.test(reason)) msg = S.xPrivate;
    else if (/^x_not_a_tweet/.test(reason)) msg = S.xNotTweet;
    else if (/^direct_unsupported|^unsupported_platform/.test(reason)) { msg = S.unsupported; await bump(env, 'unsupported_other'); }
    await sendText(env, chatId, msg);
  }
}

/* ---------------- sponsor after any answer ---------------- */
async function afterAnswer(env, chatId, lang) {
  await bump(env, 'ans');
  const n = (await readCounters(env, todayUTC())).ans || 0;
  const sp = await maybeSponsor(env, lang, n);
  if (sp) return sendText(env, chatId, `${t(lang).sponsorTag}: ${sp.text}`, sponsorKeyboard(env, sp));
  return null;
}

/* ---------------- routing by kind ---------------- */

// Minimal QR encoder (byte mode, EC level M, versions 1-15). No dependencies.
// Structure follows the classic reference implementation: a function-module
// grid is computed first, data is placed in the remaining modules, then each
// mask is applied and scored.

const RS_BLOCKS = {
  1: [[1, 26, 16]],
  2: [[1, 44, 28]],
  3: [[1, 70, 44]],
  4: [[2, 50, 32]],
  5: [[2, 67, 43]],
  6: [[4, 43, 27]],
  7: [[4, 49, 31]],
  8: [[2, 60, 38], [2, 61, 39]],
  9: [[3, 58, 36], [2, 59, 37]],
  10: [[4, 69, 43], [1, 70, 44]],
  11: [[1, 80, 50], [4, 81, 51]],
  12: [[6, 58, 36], [2, 59, 37]],
  13: [[8, 59, 37], [1, 60, 38]],
  14: [[4, 64, 40], [5, 65, 41]],
  15: [[5, 65, 41], [5, 66, 42]],
};

const ALIGN = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
  7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62], 14: [6, 26, 46, 66],
  15: [6, 26, 48, 70],
};

const EC_BITS_M = 0; // EC level M -> format bits 00

function dataCapacityBytes(version) {
  let data = 0;
  for (const g of RS_BLOCKS[version]) data += g[0] * g[2];
  const overheadBits = 4 + (version <= 9 ? 8 : 16);
  return Math.floor((data * 8 - overheadBits) / 8);
}

function pickVersion(len) {
  for (let v = 1; v <= 15; v++) if (dataCapacityBytes(v) >= len) return v;
  return null;
}

function gfMul(a, b) {
  let r = 0;
  for (let i = 7; i >= 0; i--) {
    r = ((r << 1) ^ ((r >>> 7) * 0x11d)) & 0xff;
    if ((b >>> i) & 1) r ^= a;
  }
  return r & 0xff;
}

function gfPow2(i) {
  let v = 1;
  for (let k = 0; k < i; k++) v = gfMul(v, 2);
  return v;
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const alpha = gfPow2(i);
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], alpha);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, degree) {
  const gen = rsGenerator(degree);
  const res = new Array(degree).fill(0);
  for (const b of data) {
    const factor = b ^ res[0];
    res.shift();
    res.push(0);
    for (let i = 0; i < degree; i++) res[i] ^= gfMul(gen[i + 1], factor);
  }
  return res;
}

function buildCodewords(bytes, version) {
  const groups = RS_BLOCKS[version];
  let dataCw = 0;
  for (const g of groups) dataCw += g[0] * g[2];

  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  push(4, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const capBits = dataCw * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    dataBytes.push(v);
  }
  const pad = [0xec, 0x11];
  let p = 0;
  while (dataBytes.length < dataCw) { dataBytes.push(pad[p % 2]); p++; }

  const blocks = [];
  let off = 0;
  for (const g of groups) {
    for (let i = 0; i < g[0]; i++) {
      const d = dataBytes.slice(off, off + g[2]);
      off += g[2];
      blocks.push({ d, ec: rsRemainder(d, g[1] - g[2]) });
    }
  }
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.d.length));
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  const ecLen = blocks[0].ec.length;
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

function drawFunctionPatterns(version) {
  const size = version * 4 + 17;
  const m = [];
  const fn = [];
  for (let i = 0; i < size; i++) { m.push(new Array(size).fill(0)); fn.push(new Array(size).fill(false)); }
  const setF = (x, y, v) => { m[y][x] = v; fn[y][x] = true; };

  // timing
  for (let i = 0; i < size; i++) {
    setF(6, i, i % 2 === 0 ? 1 : 0);
    setF(i, 6, i % 2 === 0 ? 1 : 0);
  }
  // finders + separators
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setF(x, y, dist === 2 || dist === 4 ? 0 : 1);
      }
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);

  // alignment
  const pos = ALIGN[version];
  for (const cy of pos) {
    for (const cx of pos) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setF(cx + dx, cy + dy, dist === 1 ? 0 : 1);
        }
      }
    }
  }
  // reserve format areas (values written later)
  for (let i = 0; i <= 8; i++) { if (i !== 6) { setF(i, 8, 0); setF(8, i, 0); } }
  for (let i = 0; i < 8; i++) { setF(size - 1 - i, 8, 0); setF(8, size - 1 - i, 0); }
  // version info (v >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = (bits >>> i) & 1;
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      setF(a, b, bit);
      setF(b, a, bit);
    }
  }
  return { m, fn, size };
}

function drawFormatBits(m, mask) {
  const size = m.length;
  const data = (EC_BITS_M << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = (((data << 10) | rem) ^ 0x5412) & 0x7fff;
  for (let i = 0; i <= 5; i++) m[i][8] = (bits >>> i) & 1;
  m[7][8] = (bits >>> 6) & 1;
  m[8][8] = (bits >>> 7) & 1;
  m[8][7] = (bits >>> 8) & 1;
  for (let i = 9; i < 15; i++) m[8][14 - i] = (bits >>> i) & 1;
  for (let i = 0; i < 8; i++) m[8][size - 1 - i] = (bits >>> i) & 1;
  for (let i = 8; i < 15; i++) m[size - 15 + i][8] = (bits >>> i) & 1;
  m[size - 8][8] = 1;
}

function placeData(m, fn, codewords) {
  const size = m.length;
  let i = 0;
  const total = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x] && i < total) {
          m[y][x] = (codewords[i >>> 3] >>> (7 - (i & 7))) & 1;
          i++;
        }
      }
    }
  }
}

function maskFn(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
  return false;
}

function penalty(m) {
  const size = m.length;
  let score = 0;
  for (let y = 0; y < size; y++) {
    let run = 1;
    for (let x = 1; x < size; x++) {
      if (m[y][x] === m[y][x - 1]) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let x = 0; x < size; x++) {
    let run = 1;
    for (let y = 1; y < size; y++) {
      if (m[y][x] === m[y - 1][x]) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const v = m[y][x];
      if (v === m[y][x + 1] && v === m[y + 1][x] && v === m[y + 1][x + 1]) score += 3;
    }
  }
  const pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const match = (get, i, pat) => {
    for (let k = 0; k < 11; k++) if (get(i + k) !== pat[k]) return false;
    return true;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x + 11 <= size; x++) {
      if (match((k) => m[y][k], x, pat1) || match((k) => m[y][k], x, pat2)) score += 40;
    }
  }
  for (let x = 0; x < size; x++) {
    for (let y = 0; y + 11 <= size; y++) {
      if (match((k) => m[k][x], y, pat1) || match((k) => m[k][x], y, pat2)) score += 40;
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += m[y][x];
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

function qrMatrix(text, forcedMask) {
  const bytes = Array.from(new TextEncoder().encode(text));
  const version = pickVersion(bytes.length);
  if (!version) return null;
  const codewords = buildCodewords(bytes, version);
  const { m: base, fn, size } = drawFunctionPatterns(version);

  const masks = forcedMask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [forcedMask];
  let best = null;
  for (const mask of masks) {
    const m = base.map((row) => row.slice());
    placeData(m, fn, codewords);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) if (!fn[y][x] && maskFn(mask, x, y)) m[y][x] ^= 1;
    }
    drawFormatBits(m, mask);
    const score = penalty(m);
    if (!best || score < best.score) best = { score, matrix: m, mask, version };
  }
  return best;
}

// --- PNG ------------------------------------------------------------------
function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = c ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, data.length);
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes, 0);
  body.set(data, typeBytes.length);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32(body));
  const out = new Uint8Array(4 + body.length + 4);
  out.set(len, 0);
  out.set(body, 4);
  out.set(crc, 4 + body.length);
  return out;
}

async function qrPng(text, scale = 6, border = 4) {
  const res = qrMatrix(text);
  if (!res) return null;
  const m = res.matrix;
  const size = m.length;
  const dim = (size + border * 2) * scale;
  const raw = new Uint8Array((dim + 1) * dim);
  for (let y = 0; y < dim; y++) {
    const rowStart = y * (dim + 1);
    raw[rowStart] = 0;
    const my = Math.floor(y / scale) - border;
    for (let x = 0; x < dim; x++) {
      const mx = Math.floor(x / scale) - border;
      let dark = 0;
      if (my >= 0 && mx >= 0 && my < size && mx < size) dark = m[my][mx] ? 1 : 0;
      raw[rowStart + 1 + x] = dark ? 0 : 255;
    }
  }
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  writer.write(raw);
  writer.close();
  const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, dim);
  dv.setUint32(4, dim);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", compressed), pngChunk("IEND", new Uint8Array(0))];
  let total = 0;
  for (const p of parts) total += p.length;
  const png = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { png.set(p, o); o += p.length; }
  return { png, version: res.version, mask: res.mask, size };
}

const QR_MAX_BYTES = 400;

/* ---------------- prayer, weather, qr ---------------- */
async function getJSON(url, signal) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal });
  if (!r.ok) throw new Error('http ' + r.status);
  return await r.json();
}

// Minutes since midnight in a named timezone, so "next prayer" is measured in the
// city's own clock rather than the Worker's UTC.
function minutesInTZ(tz) {
  try {
    const s = new Date().toLocaleTimeString('en-GB', { timeZone: tz, hour12: false, hour: '2-digit', minute: '2-digit' });
    const parts = s.split(':').map(Number);
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) return parts[0] * 60 + parts[1];
  } catch (e) { /* fall through */ }
  const d = new Date();
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

async function prayerAnswer(env, chatId, lang, text) {
  const S = t(lang);
  const trimmed = String(text || '').trim();
  const cityKey = 'prayer_city_' + chatId;
  const cacheKey = 'prayer_cache_' + chatId;
  let city = trimmed;
  if (!city || city === '/now') city = await getConfig(env, cityKey, '');
  if (!city) return sendText(env, chatId, S.prayerAsk);

  let cache = null;
  try { cache = JSON.parse(await getConfig(env, cacheKey, 'null')); } catch (e) { cache = null; }
  let data = (cache && cache.city === city && Date.now() - cache.ts < 6 * 3600 * 1000) ? cache.data : null;

  if (!data) {
    const url = 'https://api.aladhan.com/v1/timingsByAddress?method=5&address=' + encodeURIComponent(city);
    let j = null;
    try { j = await withTimeout((signal) => getJSON(url, signal), 8000); } catch (e) { j = null; }
    const timings = j && j.data && j.data.timings;
    if (!timings) {
      await bump(env, 'prayer_notfound');
      return sendText(env, chatId, S.prayerNotFound);
    }
    data = {
      timings,
      tz: (j.data.meta && j.data.meta.timezone) || 'UTC',
      date: (j.data.date && j.data.date.readable) || '',
    };
    await setConfig(env, cityKey, city);
    await setConfig(env, cacheKey, JSON.stringify({ city, ts: Date.now(), data }));
  }

  const order = [
    ['Fajr', S.prayerFajr], ['Dhuhr', S.prayerDhuhr], ['Asr', S.prayerAsr],
    ['Maghrib', S.prayerMaghrib], ['Isha', S.prayerIsha],
  ];
  const lines = [S.prayerHeader(city, data.date)];
  const mins = [];
  for (const pair of order) {
    const raw = String(data.timings[pair[0]] || '').slice(0, 5);
    lines.push(pair[1] + ' ' + raw);
    const parts = raw.split(':').map(Number);
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) mins.push({ name: pair[1], at: parts[0] * 60 + parts[1] });
  }
  const nowMin = minutesInTZ(data.tz);
  let next = mins.find((p) => p.at >= nowMin) || null;
  if (!next && mins.length) next = { name: mins[0].name, at: mins[0].at + 24 * 60 };
  if (next) {
    const diff = Math.max(0, next.at - nowMin);
    const h = Math.floor(diff / 60), m = diff % 60;
    lines.push(h > 0 ? S.prayerNext(next.name, h, m) : S.prayerNextShort(next.name, m));
  }
  return sendText(env, chatId, lines.join('\n'));
}

function weatherCond(lang, code) {
  const c = Number(code);
  const ar = lang === 'ar';
  if (c === 0) return ar ? '☀️ صافي' : '☀️ Clear';
  if (c <= 3) return ar ? '⛅ غايم جزئياً' : '⛅ Partly cloudy';
  if (c <= 48) return ar ? '🌫️ شبورة' : '🌫️ Fog';
  if (c <= 57) return ar ? '🌦️ رذاذ' : '🌦️ Drizzle';
  if (c <= 67) return ar ? '🌧️ مطر' : '🌧️ Rain';
  if (c <= 77) return ar ? '🌨️ تلج' : '🌨️ Snow';
  if (c <= 82) return ar ? '🌧️ زخات مطر' : '🌧️ Showers';
  if (c <= 86) return ar ? '🌨️ زخات تلج' : '🌨️ Snow showers';
  if (c <= 99) return ar ? '⛈️ رعد وبرق' : '⛈️ Thunderstorm';
  return ar ? '❓' : '❓';
}

function weatherText(S, lang, d) {
  const place = d.country ? d.name + ', ' + d.country : d.name;
  return [
    place,
    weatherCond(lang, d.code),
    S.weatherTemp + ': ' + d.temp + '°C',
    S.weatherHum + ': ' + d.hum + '%',
    S.weatherWind + ': ' + d.wind + ' km/h',
    S.weatherHigh + ': ' + d.high + '°C',
    S.weatherLow + ': ' + d.low + '°C',
  ].join('\n');
}

async function weatherAnswer(env, chatId, lang, text) {
  const S = t(lang);
  const trimmed = String(text || '').trim();
  const cityKey = 'weather_city_' + chatId;
  const cacheKey = 'weather_cache_' + chatId;
  let city = trimmed;
  if (!city || city === '/now') city = await getConfig(env, cityKey, '');
  if (!city) return sendText(env, chatId, S.weatherAsk);

  let cache = null;
  try { cache = JSON.parse(await getConfig(env, cacheKey, 'null')); } catch (e) { cache = null; }
  if (cache && cache.city === city && Date.now() - cache.ts < 30 * 60 * 1000) {
    return sendText(env, chatId, weatherText(S, lang, cache.data));
  }

  const gurl = 'https://geocoding-api.open-meteo.com/v1/search?count=1&language=' + (lang === 'ar' ? 'ar' : 'en') + '&name=' + encodeURIComponent(city);
  let geo = null;
  try { geo = await withTimeout((signal) => getJSON(gurl, signal), 8000); } catch (e) { geo = null; }
  const place = geo && geo.results && geo.results[0];
  if (!place) {
    await bump(env, 'weather_notfound');
    return sendText(env, chatId, S.weatherNotFound);
  }

  const furl = 'https://api.open-meteo.com/v1/forecast?current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto'
    + '&latitude=' + place.latitude + '&longitude=' + place.longitude;
  let fc = null;
  try { fc = await withTimeout((signal) => getJSON(furl, signal), 8000); } catch (e) { fc = null; }
  if (!fc || !fc.current || !fc.daily) {
    await bump(env, 'weather_fail');
    return sendText(env, chatId, S.weatherErr);
  }

  const data = {
    name: place.name || city,
    country: place.country || '',
    temp: fc.current.temperature_2m,
    hum: fc.current.relative_humidity_2m,
    wind: fc.current.wind_speed_10m,
    code: fc.current.weather_code,
    high: (fc.daily.temperature_2m_max || [])[0],
    low: (fc.daily.temperature_2m_min || [])[0],
  };
  await setConfig(env, cityKey, city);
  await setConfig(env, cacheKey, JSON.stringify({ city, ts: Date.now(), data }));
  return sendText(env, chatId, weatherText(S, lang, data));
}

async function qrAnswer(env, chatId, lang, text) {
  const S = t(lang);
  const v = String(text || '').trim();
  if (!v) return sendText(env, chatId, S.qrAsk);
  // The image is built here and sent as bytes: the payload never leaves the Worker.
  if (new TextEncoder().encode(v).length > QR_MAX_BYTES) {
    await bump(env, 'qr_toolong');
    return sendText(env, chatId, S.qrTooLong);
  }
  let out = null;
  try { out = await qrPng(v); } catch (e) { out = null; }
  if (!out) {
    await bump(env, 'qr_toolong');
    return sendText(env, chatId, S.qrTooLong);
  }
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([out.png], { type: 'image/png' }), 'qr.png');
  const caption = v.slice(0, 60);
  if (caption) form.append('caption', caption);
  const r = await tgForm(env, 'sendPhoto', form);
  if (!r.ok) {
    await bump(env, 'qr_fail');
    return sendText(env, chatId, S.qrBusy);
  }
  await bump(env, 'qr_ok');
  return r;
}


/* ---------------- movies (kind: 'movies') ---------------- */
// This kind never prints the sponsor line: the TMDB developer key is licensed for
// non-commercial use, so the bot must not carry advertising while it uses it.
async function afterAnswerNoAds(env) {
  return bump(env, 'ans');
}

// Legal availability only: TMDB metadata plus the JustWatch-backed watch-provider
// feed for Egypt. Nothing here resolves a stream, a file or a torrent, and a
// request for one is answered with a plain refusal.

const MV_API = 'https://api.themoviedb.org/3';
const MV_REGION = 'EG';
const MV_TTL_DETAILS = 7 * 24 * 3600 * 1000;
const MV_TTL_PROV = 12 * 3600 * 1000;

// Asking the bot to fetch or play the film itself. Movie titles are never matched
// here: only an explicit request for a file, a stream or a pirate source.
const MV_PIRATE = /(تحميل|تنزيل|حمّل|نزّل|بث\s*مباشر|ببلاش\s*اشترك|كراك|قرصن|torrent|magnet:|download\s+(the\s+)?(movie|film)|free\s+(movie\s+)?stream|watch\s+(it\s+)?(free|online\s+free)|123movies|fmovies|putlocker|soap2day|egybest|mycima|arabseed|stream\s+it|link\s+تحميل)/i;

async function mvCacheGet(env, key) {
  const row = await q1(env, 'SELECT v FROM config WHERE bot_key = ? AND k = ?', '__mv', key);
  if (!row) return null;
  try { return JSON.parse(row.v); } catch (e) { return null; }
}
async function mvCacheSet(env, key, obj) {
  return run(env, 'INSERT INTO config (bot_key, k, v) VALUES (?,?,?) ON CONFLICT(bot_key,k) DO UPDATE SET v = excluded.v', '__mv', key, JSON.stringify(obj));
}

async function tmdb(env, path, params, signal) {
  const key = env.TMDB_KEY || '';
  if (!key) throw new Error('no tmdb key');
  const u = new URL(MV_API + path);
  u.searchParams.set('api_key', key);
  for (const k of Object.keys(params || {})) {
    if (params[k] !== undefined && params[k] !== null && params[k] !== '') u.searchParams.set(k, String(params[k]));
  }
  const r = await fetch(u.toString(), { headers: { accept: 'application/json' }, signal });
  if (!r.ok) throw new Error('tmdb http ' + r.status);
  return await r.json();
}

function mvLangParam(lang) { return lang === 'ar' ? 'ar' : 'en-US'; }

// The Egypt slice of TMDB's JustWatch feed: which services carry the title, and how.
function mvEgProviders(full) {
  const res = (full && full.results) || {};
  const eg = res[MV_REGION] || null;
  if (!eg) return { flatrate: [], rent: [], buy: [], free: [], ads: [], link: '' };
  const names = (list) => (list || []).map((p) => p.provider_name).filter(Boolean);
  return {
    flatrate: names(eg.flatrate),
    rent: names(eg.rent),
    buy: names(eg.buy),
    free: names(eg.free),
    ads: names(eg.ads),
    link: eg.link || '',
  };
}

function mvHasAny(p) {
  return !!(p && (p.flatrate.length || p.rent.length || p.buy.length || p.free.length || p.ads.length));
}

function mvIsFree(p) {
  return !!(p && (p.free.length || p.ads.length));
}

async function mvProviders(env, type, id) {
  const ck = 'p:' + type + ':' + id;
  const hit = await mvCacheGet(env, ck);
  if (hit && hit.ts && Date.now() - hit.ts < MV_TTL_PROV) return hit.eg;
  let eg = { flatrate: [], rent: [], buy: [], free: [], ads: [], link: '' };
  try {
    const j = await withTimeout((signal) => tmdb(env, '/' + type + '/' + id + '/watch/providers', {}, signal), 8000);
    eg = mvEgProviders(j);
  } catch (e) {
    if (hit && hit.eg) return hit.eg;
    throw e;
  }
  await mvCacheSet(env, ck, { ts: Date.now(), eg });
  return eg;
}

function mvNormalize(type, d, eg) {
  const isTv = type === 'tv';
  const date = isTv ? d.first_air_date : d.release_date;
  const cast = ((d.credits && d.credits.cast) || []).slice(0, 3).map((c) => c.name).filter(Boolean);
  let trailer = '';
  const vids = ((d.videos && d.videos.results) || []).filter((v) => v && v.site === 'YouTube' && v.key);
  const pick = vids.find((v) => v.type === 'Trailer' && v.official) || vids.find((v) => v.type === 'Trailer') || vids[0];
  if (pick) trailer = 'https://www.youtube.com/watch?v=' + pick.key;
  return {
    id: d.id,
    type: isTv ? 'tv' : 'movie',
    title: d.title || d.name || d.original_title || d.original_name || '',
    original: d.original_title || d.original_name || '',
    year: date ? String(date).slice(0, 4) : '',
    genres: (d.genres || []).map((g) => g.name).filter(Boolean).slice(0, 3),
    rating: typeof d.vote_average === 'number' ? Math.round(d.vote_average * 10) / 10 : 0,
    votes: d.vote_count || 0,
    runtime: isTv
      ? ((d.episode_run_time && d.episode_run_time[0]) || (d.last_episode_to_air && d.last_episode_to_air.runtime) || 0)
      : (d.runtime || 0),
    seasons: isTv ? (d.number_of_seasons || 0) : 0,
    overview: String(d.overview || '').trim(),
    cast,
    providers: eg,
    trailer,
    adult: !!d.adult,
  };
}

async function mvDetails(env, type, id, lang) {
  const ck = 'd:' + type + ':' + id + ':' + lang;
  const hit = await mvCacheGet(env, ck);
  if (hit && hit.ts && Date.now() - hit.ts < MV_TTL_DETAILS) return hit.data;
  const j = await withTimeout((signal) => tmdb(env, '/' + type + '/' + id, {
    language: mvLangParam(lang),
    append_to_response: 'credits,videos,watch/providers',
  }, signal), 9000);
  let eg = mvEgProviders(j['watch/providers']);
  let overview = String(j.overview || '').trim();
  // TMDB often has no Arabic synopsis; fall back to the English one rather than
  // showing an empty card.
  if (!overview && lang === 'ar') {
    try {
      const en = await withTimeout((signal) => tmdb(env, '/' + type + '/' + id, { language: 'en-US' }, signal), 8000);
      overview = String(en.overview || '').trim();
    } catch (e) { /* keep empty */ }
  }
  const data = mvNormalize(type, Object.assign({}, j, { overview }), eg);
  await mvCacheSet(env, ck, { ts: Date.now(), data });
  return data;
}

// TMDB's Arabic index covers translated titles, but a user's spelling varies:
// strip the Arabic article, diacritics and tatweel before retrying.
function mvClean(q) {
  return String(q || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[\u0625\u0623\u0622]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}\s:&'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    // "الجوكر" and "جوكر" are the same title to a person; TMDB files them apart.
    .map((w) => (w.length > 3 && w.startsWith('\u0627\u0644') ? w.slice(2) : w))
    .join(' ');
}

// Exact title match first, then popularity: an obscure film sharing a translated
// title must not beat the one everybody means.
function mvRank(list, query) {
  const q = mvClean(query);
  return (list || []).slice().sort((a, b) => {
    const at = mvClean(a.title || a.name || ''), bt = mvClean(b.title || b.name || '');
    const ae = at === q ? 1 : 0, be = bt === q ? 1 : 0;
    if (ae !== be) return be - ae;
    return (b.popularity || 0) - (a.popularity || 0);
  });
}

async function mvSearch(env, query, lang) {
  const j = await withTimeout((signal) => tmdb(env, '/search/multi', {
    query, language: mvLangParam(lang), include_adult: 'false', page: 1,
  }, signal), 9000);
  return ((j.results || []) || []).filter((r) => (r.media_type === 'movie' || r.media_type === 'tv') && !r.adult);
}

// List screens stay safe and useful: TMDB's adult flag, horror titles, and
// near-zero-vote entries are left out of trending and free lists.
function mvListOk(r) {
  if (!r || r.adult) return false;
  if ((r.genre_ids || []).indexOf(27) >= 0) return false;
  return (r.vote_count || 0) >= 50;
}

// The free/ad-supported tier in Egypt carries a lot of obscure and adult-leaning
// catalogue, so the free list holds a higher bar than trending does.
function mvFreeOk(r) {
  if (!mvListOk(r)) return false;
  return (r.vote_count || 0) >= 100 && (r.vote_average || 0) >= 6;
}

function mvLabel(type, lang) {
  const ar = lang === 'ar';
  if (type === 'tv') return ar ? 'مسلسل' : 'Series';
  return ar ? 'فيلم' : 'Film';
}

function mvRuntime(S, o) {
  if (o.type === 'tv') return o.seasons ? S.mvSeasons(o.seasons) : '';
  if (!o.runtime) return '';
  const h = Math.floor(o.runtime / 60), m = o.runtime % 60;
  return S.mvRuntime(h, m);
}

function mvCard(S, lang, o) {
  const lines = [];
  const title = o.title + (o.year ? ' (' + o.year + ')' : '');
  lines.push('🎬 ' + title);
  const bits = [mvLabel(o.type, lang)];
  if (o.genres.length) bits.push(o.genres.join(S.mvSep));
  lines.push(bits.join(' · '));
  if (o.rating) lines.push(S.mvRating(o.rating.toFixed(1), o.votes));
  const rt = mvRuntime(S, o);
  if (rt) lines.push(rt);
  if (o.overview) lines.push('📝 ' + o.overview.slice(0, 300));
  if (o.cast.length) lines.push('👥 ' + o.cast.join(S.mvSep));
  const p = o.providers || { flatrate: [], rent: [], buy: [], free: [], ads: [], link: '' };
  lines.push('');
  if (mvHasAny(p)) {
    lines.push(S.mvWhereHead);
    if (p.free.length) lines.push('🆓 ' + S.mvFreeTag + ': ' + p.free.join(S.mvSep));
    if (p.ads.length) lines.push('📢 ' + S.mvAdsTag + ': ' + p.ads.join(S.mvSep));
    if (p.flatrate.length) lines.push('📺 ' + S.mvSubTag + ': ' + p.flatrate.join(S.mvSep));
    if (p.rent.length) lines.push('💳 ' + S.mvRentTag + ': ' + p.rent.join(S.mvSep));
    if (p.buy.length) lines.push('🛒 ' + S.mvBuyTag + ': ' + p.buy.join(S.mvSep));
    lines.push(S.mvJustWatch);
  } else {
    lines.push(S.mvNoWhere);
  }
  if (o.trailer) lines.push('▶️ ' + S.mvTrailerTag + ': ' + o.trailer);
  lines.push('');
  lines.push(S.mvAttrib);
  return lines.join('\n');
}

function mvKb(S, o) {
  const rows = [];
  if (o.trailer) rows.push([{ text: S.mvTrailerBtn, url: o.trailer }]);
  if (o.providers && o.providers.link) rows.push([{ text: S.mvWhereBtn, url: o.providers.link }]);
  return rows.length ? { inline_keyboard: rows } : null;
}


async function moviesAnswer(env, chatId, lang, text) {
  const S = t(lang);
  const raw = String(text || '').trim();
  if (!raw) return sendText(env, chatId, S.mvAsk);
  if (MV_PIRATE.test(raw)) {
    await bump(env, 'mv_refuse');
    return sendText(env, chatId, S.mvNoPirate);
  }

  let results = [];
  const used = raw;
  try { results = await mvSearch(env, raw, lang); } catch (e) { results = []; }
  // Arabic titles are filed in several spellings ("الجوكر" vs "جوكر"), so the
  // normalised form is searched too and both lists are ranked together.
  const norm = mvClean(raw);
  if (norm && norm !== raw) {
    let more = [];
    try { more = await mvSearch(env, norm, lang); } catch (e) { more = []; }
    const seen = {};
    for (const r of results) seen[r.media_type + ':' + r.id] = 1;
    for (const r of more) if (!seen[r.media_type + ':' + r.id]) { seen[r.media_type + ':' + r.id] = 1; results.push(r); }
  }
  if (!results.length) {
    // Nothing matched the title as written. Offer the closest titles as choices
    // instead of pretending one of them is the film that was asked for.
    let sug = [];
    const tokens = mvClean(raw).split(' ').filter((w) => w.length >= 4);
    if (tokens.length) {
      const longest = tokens.slice().sort((a, b) => b.length - a.length)[0];
      try { sug = await mvSearch(env, longest, lang); } catch (e) { sug = []; }
    }
    await bump(env, 'mv_notfound');
    if (!sug.length) return sendText(env, chatId, S.mvNotFound(raw));
    const picks = mvRank(sug, raw).slice(0, 3);
    const rows = picks.map((r) => [{
      text: (r.title || r.name || '') + (r.release_date || r.first_air_date ? ' (' + String(r.release_date || r.first_air_date).slice(0, 4) + ')' : ''),
      callback_data: 'mv:' + (r.media_type === 'tv' ? 'tv' : 'movie') + ':' + r.id,
    }]);
    return sendText(env, chatId, S.mvNotFound(raw) + '\n\n' + S.mvMaybe, { inline_keyboard: rows });
  }
  results = mvRank(results, used);

  const top = results[0];
  const type = top.media_type === 'tv' ? 'tv' : 'movie';
  let o = null;
  try { o = await mvDetails(env, type, top.id, lang); } catch (e) { o = null; }
  if (!o) {
    // Details failed: still answer from the search row rather than staying silent.
    o = {
      id: top.id, type, title: top.title || top.name || used,
      original: top.original_title || top.original_name || '',
      year: String(top.release_date || top.first_air_date || '').slice(0, 4),
      genres: [], rating: top.vote_average || 0, votes: top.vote_count || 0,
      runtime: 0, seasons: 0, overview: top.overview || '', cast: [],
      providers: { flatrate: [], rent: [], buy: [], free: [], ads: [], link: '' },
      trailer: '', adult: false,
    };
  }
  o._lang = lang;
  await bump(env, 'mv_ok');
  await sendText(env, chatId, mvCard(S, lang, o), mvKb(S, o));
  // A second result is offered only when it is a different title, so the first
  // card always gets the screen.
  const alt = results.find((r) => r.id !== top.id);
  if (alt) {
    const altType = alt.media_type === 'tv' ? 'tv' : 'movie';
    await sendText(env, chatId, S.mvAlso(alt.title || alt.name || '', String(alt.release_date || alt.first_air_date || '').slice(0, 4)),
      { inline_keyboard: [[{ text: (alt.title || alt.name || '') + ' — ' + mvLabel(altType, lang), callback_data: 'mv:' + altType + ':' + alt.id }]] });
  }
  return afterAnswerNoAds(env);
}

async function mvTrending(env, chatId, lang) {
  const S = t(lang);
  let list = [];
  try {
    const j = await withTimeout((signal) => tmdb(env, '/trending/all/week', { language: mvLangParam(lang) }, signal), 9000);
    list = (j.results || []).filter((r) => (r.media_type === 'movie' || r.media_type === 'tv') && mvListOk(r)).slice(0, 8);
  } catch (e) { list = []; }
  if (!list.length) return sendText(env, chatId, S.mvBusy);
  const lines = [S.mvTrendHead];
  const rows = [];
  list.forEach((r, i) => {
    const type = r.media_type === 'tv' ? 'tv' : 'movie';
    const year = String(r.release_date || r.first_air_date || '').slice(0, 4);
    const name = r.title || r.name || '';
    lines.push((i + 1) + '. ' + name + (year ? ' (' + year + ')' : '') + ' · ' + mvLabel(type, lang) +
      (r.vote_average ? ' · ⭐ ' + (Math.round(r.vote_average * 10) / 10) : ''));
    if (i < 6) rows.push([{ text: (i + 1) + '. ' + name.slice(0, 40), callback_data: 'mv:' + type + ':' + r.id }]);
  });
  await bump(env, 'mv_trending');
  return sendText(env, chatId, lines.join('\n'), rows.length ? { inline_keyboard: rows } : null);
}

async function mvRandom(env, chatId, lang) {
  const S = t(lang);
  const page = 1 + Math.floor(Math.random() * 12);
  let pick = null;
  try {
    const j = await withTimeout((signal) => tmdb(env, '/discover/movie', {
      language: mvLangParam(lang), sort_by: 'popularity.desc', 'vote_count.gte': 200,
      include_adult: 'false', page,
    }, signal), 9000);
    const list = (j.results || []).filter((r) => !r.adult);
    if (list.length) pick = list[Math.floor(Math.random() * list.length)];
  } catch (e) { pick = null; }
  if (!pick) return sendText(env, chatId, S.mvBusy);
  let o = null;
  try { o = await mvDetails(env, 'movie', pick.id, lang); } catch (e) { o = null; }
  if (!o) return sendText(env, chatId, S.mvBusy);
  await bump(env, 'mv_random');
  await sendText(env, chatId, mvCard(S, lang, o), mvKb(S, o));
  return afterAnswerNoAds(env);
}

// Titles on a free or ad-supported service in Egypt right now.
async function mvFree(env, chatId, lang) {
  const S = t(lang);
  let list = [];
  try {
    const j = await withTimeout((signal) => tmdb(env, '/discover/movie', {
      language: mvLangParam(lang), watch_region: MV_REGION,
      with_watch_monetization_types: 'free|ads', sort_by: 'popularity.desc',
      include_adult: 'false', page: 1,
    }, signal), 9000);
    list = (j.results || []).filter((r) => mvFreeOk(r)).slice(0, 10);
  } catch (e) { list = []; }
  if (!list.length) return sendText(env, chatId, S.mvFreeEmpty);
  const lines = [S.mvFreeHead];
  const rows = [];
  list.forEach((r, i) => {
    const year = String(r.release_date || '').slice(0, 4);
    const name = r.title || r.name || '';
    lines.push((i + 1) + '. ' + name + (year ? ' (' + year + ')' : '') + (r.vote_average ? ' · ⭐ ' + (Math.round(r.vote_average * 10) / 10) : ''));
    if (i < 6) rows.push([{ text: (i + 1) + '. ' + name.slice(0, 40), callback_data: 'mv:movie:' + r.id }]);
  });
  lines.push('');
  lines.push(S.mvFreeNote);
  await bump(env, 'mv_free');
  return sendText(env, chatId, lines.join('\n'), rows.length ? { inline_keyboard: rows } : null);
}

function mvStateKey(p) {
  return JSON.stringify({
    f: (p.free || []).slice().sort(),
    a: (p.ads || []).slice().sort(),
    s: (p.flatrate || []).slice().sort(),
  });
}

async function mvWatchAdd(env, chatId, lang, text) {
  const S = t(lang);
  const name = String(text || '').trim();
  if (!name) return sendText(env, chatId, S.mvWatchAsk);
  let results = [];
  try { results = await mvSearch(env, name, lang); } catch (e) { results = []; }
  if (!results.length) {
    const norm = mvClean(name);
    try { results = norm ? await mvSearch(env, norm, lang) : []; } catch (e) { results = []; }
  }
  if (!results.length) return sendText(env, chatId, S.mvNotFound(name));
  const top = results[0];
  const type = top.media_type === 'tv' ? 'tv' : 'movie';
  let o = null;
  try { o = await mvDetails(env, type, top.id, lang); } catch (e) { o = null; }
  const title = (o && o.title) || top.title || top.name || name;
  const p = (o && o.providers) || { flatrate: [], rent: [], buy: [], free: [], ads: [], link: '' };
  await run(env,
    'INSERT INTO movie_watches (bot_key, chat_id, movie_id, media_type, title, lang, base, created_at, checked_at) VALUES (?,?,?,?,?,?,?,?,?) ' +
    'ON CONFLICT(bot_key, chat_id, movie_id) DO UPDATE SET base = excluded.base, checked_at = excluded.checked_at, lang = excluded.lang',
    env.BOT_KEY, chatId, top.id, type, title, lang, mvStateKey(p), Date.now(), Date.now());
  await bump(env, 'mv_watch');
  const now = mvHasAny(p) ? S.mvWatchNow(title, mvWhereShort(S, p)) : S.mvWatchNone(title);
  return sendText(env, chatId, now + '\n\n' + S.mvWatchHint);
}

function mvWhereShort(S, p) {
  const bits = [];
  if (p.free.length) bits.push(S.mvFreeTag + ': ' + p.free.join(S.mvSep));
  if (p.ads.length) bits.push(S.mvAdsTag + ': ' + p.ads.join(S.mvSep));
  if (p.flatrate.length) bits.push(S.mvSubTag + ': ' + p.flatrate.join(S.mvSep));
  return bits.join(' · ');
}

async function mvWatchList(env, chatId, lang) {
  const S = t(lang);
  const rows = await q(env, 'SELECT movie_id, media_type, title FROM movie_watches WHERE bot_key = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20', env.BOT_KEY, chatId);
  const list = rows.results || [];
  if (!list.length) return sendText(env, chatId, S.mvWatchEmpty);
  return sendText(env, chatId, S.mvWatchListHead + '\n\n' + list.map((r) => '• ' + r.title).join('\n') + '\n\n' + S.mvWatchRemoveHint);
}

async function mvUnwatch(env, chatId, lang, text) {
  const S = t(lang);
  const name = String(text || '').trim();
  if (!name) return sendText(env, chatId, S.mvWatchRemoveHint);
  const rows = await q(env, 'SELECT movie_id, title FROM movie_watches WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, chatId);
  const list = rows.results || [];
  const hit = list.find((r) => r.title.toLowerCase().includes(name.toLowerCase()));
  if (!hit) return sendText(env, chatId, S.mvWatchRemoveMiss(name));
  await run(env, 'DELETE FROM movie_watches WHERE bot_key = ? AND chat_id = ? AND movie_id = ?', env.BOT_KEY, chatId, hit.movie_id);
  return sendText(env, chatId, S.mvWatchRemoved(hit.title));
}

// Cron pass: a watched title that gains a legal service in Egypt, or becomes free,
// gets one message. The stored base is the state the person already knows about.
async function movieWatchPass(env) {
  const cutoff = Date.now() - 6 * 3600 * 1000;
  const rows = await q(env,
    'SELECT bot_key, chat_id, movie_id, media_type, title, lang, base FROM movie_watches WHERE checked_at < ? ORDER BY checked_at ASC LIMIT 40', cutoff);
  const list = rows.results || [];
  if (!list.length) return 0;
  const bots = {};
  const botRows = await q(env, 'SELECT key, token, username, kind, lang FROM bots WHERE enabled = 1');
  for (const b of (botRows.results || [])) bots[b.key] = b;
  let sent = 0;
  for (const w of list) {
    const bot = bots[w.bot_key];
    if (!bot || !bot.token) continue;
    const benv = botEnv(env, bot);
    const S = t(w.lang === 'ar' ? 'ar' : 'en');
    let eg = null;
    try { eg = await mvProviders(benv, w.media_type, w.movie_id); } catch (e) { eg = null; }
    await run(env, 'UPDATE movie_watches SET checked_at = ? WHERE bot_key = ? AND chat_id = ? AND movie_id = ?',
      Date.now(), w.bot_key, w.chat_id, w.movie_id);
    if (!eg) continue;
    const nowKey = mvStateKey(eg);
    let base = null;
    try { base = JSON.parse(w.base || 'null'); } catch (e) { base = null; }
    if (!base) {
      await run(env, 'UPDATE movie_watches SET base = ? WHERE bot_key = ? AND chat_id = ? AND movie_id = ?', nowKey, w.bot_key, w.chat_id, w.movie_id);
      continue;
    }
    if (nowKey === JSON.stringify({ f: (base.f || []).slice().sort(), a: (base.a || []).slice().sort(), s: (base.s || []).slice().sort() })) continue;
    const wasFree = (((base.f || []).length) || ((base.a || []).length)) > 0;
    const isFree = mvIsFree(eg);
    const gained = eg.flatrate.some((n) => (base.s || []).indexOf(n) < 0) || isFree !== wasFree;
    if (!gained) {
      await run(env, 'UPDATE movie_watches SET base = ? WHERE bot_key = ? AND chat_id = ? AND movie_id = ?', nowKey, w.bot_key, w.chat_id, w.movie_id);
      continue;
    }
    const head = isFree && !wasFree ? S.mvAlertFree(w.title) : S.mvAlertNew(w.title);
    const body = head + '\n\n' + S.mvWhereHead + '\n' + mvWhereShort(S, eg) + (eg.link ? '\n' + eg.link : '');
    try { await sendText(benv, w.chat_id, body); sent += 1; } catch (e) { /* keep going */ }
    await run(env, 'UPDATE movie_watches SET base = ? WHERE bot_key = ? AND chat_id = ? AND movie_id = ?', nowKey, w.bot_key, w.chat_id, w.movie_id);
    await bump(benv, 'mv_alert');
  }
  return sent;
}

/* ---------------- shared quota + model call (ai, translate, imagine) ---------------- */
// Each model-backed kind gets its own daily counter in `counters` and reuses
// users.day_count for the per-chat limit: every bot has its own users rows.
async function takeKindQuota(env, user, metric, userDaily, globalDaily) {
  const day = todayUTC();
  const c = await readCounters(env, day);
  if ((c[metric] || 0) >= globalDaily) return { ok: false, reason: 'global' };
  if (user.day !== day) {
    await run(env, 'UPDATE users SET day = ?, day_count = 0 WHERE bot_key = ? AND chat_id = ?', day, env.BOT_KEY, user.chat_id);
    user.day = day; user.day_count = 0;
  }
  if ((user.day_count || 0) >= userDaily) return { ok: false, reason: 'user', left: 0 };
  await run(env, 'UPDATE users SET day_count = day_count + 1 WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, user.chat_id);
  await bump(env, metric);
  return { ok: true, left: Math.max(0, userDaily - (user.day_count + 1)) };
}

/* ---------------- free model router ---------------- */
// OmniRoute-style routing inside the Worker: one ladder per task, free models
// from several providers, and a model that fails is parked for a while so the
// next call starts past it instead of paying the same timeout again.
const MODEL_CATALOG = {
  'google/gemma-4-31b-it:free': { r: 'off' },
  'google/gemma-4-26b-a4b-it:free': { r: 'off' },
  'z-ai/glm-5.3:free': { r: 'on' },
  'recursive/flint-v1.1:free': { r: 'on' },
  'prime-intellect/intellect-4:free': { r: 'on' },
  'particle-ai/particle-1:free': { r: 'off' },
  'nvidia/nemotron-3.5-super-vl:free': { r: 'off' },
  'nvidia/nemotron-3.5-lightning:free': { r: 'off' },
  'nvidia/nemotron-3-ultra-550b-a55b:free': { r: 'off' },
  'openrouter/free': { r: 'off' },
};
const LADDERS = {
  // Translation first goes to the models that write the most natural Arabic.
  translate: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free', 'z-ai/glm-5.3:free', 'google/gemma-4-26b-a4b-it:free', 'nvidia/nemotron-3.5-lightning:free', 'openrouter/free'],
  fast: ['nvidia/nemotron-3.5-super-vl:free', 'nvidia/nemotron-3.5-lightning:free', 'google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free', 'openrouter/free'],
  strong: ['z-ai/glm-5.3:free', 'google/gemma-4-31b-it:free', 'recursive/flint-v1.1:free', 'nvidia/nemotron-3.5-super-vl:free', 'nvidia/nemotron-3.5-lightning:free', 'openrouter/free'],
};
// Optional gateway in front of the providers. Unset means talk to OpenRouter
// directly; set ROUTER_URL (or OMNIROUTE_URL) to route through a hosted
// gateway that speaks the same API shape.
function routerBase(env) {
  const u = String(env.ROUTER_URL || env.OMNIROUTE_URL || '').trim();
  return (u || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
}
const PARK_MS = { 429: 10 * 60000, 402: 60 * 60000, 404: 6 * 3600000, 401: 30 * 60000, 400: 20 * 60000, 500: 5 * 60000 };
const health = { loadedAt: 0, rows: new Map(), ready: false };

async function healthRows(env) {
  const now = Date.now();
  if (health.ready && now - health.loadedAt < 30000) return health.rows;
  try {
    if (!health.ready) {
      await run(env, 'CREATE TABLE IF NOT EXISTS model_health (model TEXT PRIMARY KEY, fail_until INTEGER DEFAULT 0, fails INTEGER DEFAULT 0, oks INTEGER DEFAULT 0, last_ms INTEGER DEFAULT 0, last_err TEXT, updated_at INTEGER DEFAULT 0)');
      health.ready = true;
    }
    const res = await q(env, 'SELECT model, fail_until, fails, oks, last_ms FROM model_health');
    health.rows = new Map(((res && res.results) || []).map((r) => [r.model, r]));
    health.loadedAt = now;
  } catch (e) { /* routing still works without the memory */ }
  return health.rows;
}

function parkRow(env, model, status, msg) {
  const until = Date.now() + (PARK_MS[status] || 4 * 60000);
  const row = health.rows.get(model) || { model, fails: 0, oks: 0, last_ms: 0 };
  row.fail_until = until;
  row.fails = (row.fails || 0) + 1;
  health.rows.set(model, row);
  return run(env, 'INSERT INTO model_health (model, fail_until, fails, oks, last_ms, last_err, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(model) DO UPDATE SET fail_until = excluded.fail_until, fails = model_health.fails + 1, last_err = excluded.last_err, updated_at = excluded.updated_at',
    model, until, row.fails, row.oks || 0, row.last_ms || 0, String(msg || '').slice(0, 160), Date.now()).catch(() => {});
}

function okRow(env, model, ms) {
  const row = health.rows.get(model) || { model, fails: 0, oks: 0 };
  row.oks = (row.oks || 0) + 1;
  row.last_ms = ms;
  row.fail_until = 0;
  health.rows.set(model, row);
  return run(env, 'INSERT INTO model_health (model, fail_until, fails, oks, last_ms, last_err, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(model) DO UPDATE SET oks = model_health.oks + 1, last_ms = excluded.last_ms, fail_until = 0, updated_at = excluded.updated_at',
    model, 0, row.fails || 0, row.oks, ms, '', Date.now()).catch(() => {});
}

// Parked models go last: a fresh model beats a parked one, but a parked one is
// still better than no answer at all.
async function candidateModels(env, route, only) {
  if (only) return [only];
  const rows = await healthRows(env);
  const now = Date.now();
  const list = LADDERS[route] ? LADDERS[route] : LADDERS.fast;
  const isParked = (m) => rows.get(m) && rows.get(m).fail_until > now;
  const fresh = list.filter((m) => !isParked(m));
  const parked = list.filter(isParked).sort((a, b) => rows.get(a).fail_until - rows.get(b).fail_until);
  return fresh.concat(parked);
}

function reasoningFor(model, override) {
  const c = MODEL_CATALOG[model] || { r: 'off' };
  const mode = override || c.r;
  if (mode === 'auto') return null;
  return { enabled: mode === 'on' };
}

async function callModel(env, model, messages, o) {
  const key = env.OPENROUTER_API_KEY;
  if (!key) throw new Error('no_key');
  let mode = MODEL_CATALOG[model] ? MODEL_CATALOG[model].r : 'off';
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch (e) { /* ignore */ } }, o.timeout || 9000);
    try {
      const payload = {
        model,
        messages,
        temperature: o.temperature === undefined ? 0.6 : o.temperature,
        max_tokens: o.maxTokens || 700,
      };
      const rs = reasoningFor(model, mode);
      if (rs) payload.reasoning = rs;
      const r = await fetch(routerBase(env) + '/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + key,
          'HTTP-Referer': 'https://t.me/zmbtools',
          'X-Title': 'ZMB Tools',
        },
        body: JSON.stringify(payload),
        signal: ctl.signal,
      });
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (!r.ok) {
        const note = (j && j.error && j.error.message) || '';
        // "Reasoning is mandatory" is a capability, not an outage: flip the
        // flag and give the same model one more go.
        if (r.status === 400 && /reasoning/i.test(note) && attempt === 0) {
          mode = mode === 'on' ? 'off' : 'on';
          lastErr = new Error('http_400:' + model);
          continue;
        }
        lastErr = new Error('http_' + r.status + ':' + model);
        lastErr.status = r.status;
        lastErr.note = note;
        break;
      }
      const txt = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!txt || !String(txt).trim()) { lastErr = new Error('empty:' + model); break; }
      return { text: String(txt).trim(), model };
    } catch (e) {
      lastErr = e;
      break;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('or_failed');
}

async function openrouterChat(env, messages, opts) {
  const o = opts || {};
  const trace = o.trace || null;
  const list = await candidateModels(env, o.route || 'fast', o.model);
  let lastErr = null;
  for (const model of list) {
    const t0 = Date.now();
    try {
      const r = await callModel(env, model, messages, o);
      const ms = Date.now() - t0;
      okRow(env, model, ms);
      if (trace) { trace.model = model; trace.ms = ms; }
      return r.text;
    } catch (e) {
      lastErr = e;
      parkRow(env, model, e.status || 0, e.note || e.message);
    }
  }
  throw lastErr || new Error('or_failed');
}

// Fallback model on Workers AI, used when OpenRouter is slow or down.
const AI_FALLBACK_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

function aiText(r) {
  if (!r) return '';
  let t = (r.response !== undefined && r.response !== null) ? r.response
    : (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content);
  if (t && typeof t === 'object') {
    t = (t.response !== undefined ? t.response : (t.content !== undefined ? t.content : (t.text !== undefined ? t.text : null)));
    if (t === null) return '';
  }
  return t === undefined || t === null ? '' : String(t);
}

async function workersAiChat(env, messages, opts) {
  if (!env.AI) throw new Error('no_ai');
  const r = await env.AI.run(AI_FALLBACK_MODEL, { messages, max_tokens: (opts && opts.maxTokens) || 800 });
  const txt = aiText(r);
  if (!txt.trim()) {
    // Keep the shape of what came back so a failure in the events table says why.
    const shape = r === null || r === undefined ? 'null' : (typeof r === 'object' ? Object.keys(r).join(',') + '/' + typeof r.response : typeof r);
    throw new Error('empty:' + String(shape).slice(0, 60));
  }
  return txt.trim();
}

/* ---------------- kind: ai ---------------- */
// Routing rule: length plus the words that mean "do some thinking".
function aiRoute(text) {
  const s = String(text || '');
  if (s.length > 400) return 'strong';
  if (s.length > 150 && /(اشرح|فسّر|فسر|قارن|حلّل|حلل|خطة|خطّه|بالتفصيل|explain|compare|analy[sz]e|plan|step by step|breakdown)/i.test(s)) return 'strong';
  return 'fast';
}
const AI_USER_DAILY = 20;
// Images cost far more than text, so they get their own smaller daily budget.
const AI_IMG_USER_DAILY = 5;
const AI_IMG_GLOBAL_DAILY = 150;
const AI_GLOBAL_DAILY = 800;
const AI_MAX_CHARS = 2000;

function aiSystem(lang) {
  if (lang === 'ar') {
    return 'أنت مساعد ذكي على تيليجرام، بتتكلم مصري طبيعي زي حد من الشلة، مش زي روبوت. ' +
      'لو المستخدم كتب بالعامية المصرية ردّ بالعامية المصرية (يعني «إزاي» مش «كيف»، «عايز» مش «أريد»، «دلوقتي» مش «الآن»)، ' +
      'ولو كتب بالفصحى ردّ بفصحى بسيطة، ولو كتب بالإنجليزي ردّ بالإنجليزي. ' +
      'جاوب على السؤال في أول سطر، وبعدها التفاصيل لو محتاجة. من غير مقدمات ولا «بالطبع» ولا حشو. ' +
      'استخدم أمثلة قريبة من حياته المصرية لما يفيد. لو السؤال ناقص اسأل سؤال توضيحي واحد بس. ' +
      'لو مش متأكد من حقيقة أو رقم قول «مش متأكد» بصراحة وما تخترعش. ' +
      'ممنوع أي محتوى +18 أو عنيف أو مخدرات أو قرصنة حسابات؛ لو السؤال فيه كده ارفض في سطر واحد وقترح بديل مفيد.';
  }
  return 'You are a helpful assistant inside Telegram. Talk like a real person, not a chatbot: no openers, no filler. ' +
    'Answer the question in the first line, then the detail if it needs any. Mirror the register the user writes in: ' +
    'casual stays casual, formal stays formal. Use short numbered steps when the answer is a procedure. ' +
    'Ask at most one clarifying question when the request is genuinely ambiguous. ' +
    'When you are not sure about a fact or a number, say so plainly instead of inventing it. ' +
    'No adult content, violence, drugs, or account-hacking help; refuse that in one line and offer something useful instead.';
}

const AI_MEM_TURNS = 10;

// Conversation memory lives in D1 (ai_chat). The table may not exist yet on a
// fresh database, so every call degrades to no memory instead of failing.
async function aiHistory(env, chatId) {
  try {
    const rows = await q(env, 'SELECT role, text FROM ai_chat WHERE bot_key = ? AND chat_id = ? ORDER BY ts DESC LIMIT ?',
      env.BOT_KEY, chatId, AI_MEM_TURNS);
    const list = (rows.results || []).slice().reverse();
    return list.map((r) => ({
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: String(r.text || '').slice(0, 1500),
    })).filter((m) => m.content);
  } catch (e) {
    return [];
  }
}

async function aiRemember(env, chatId, role, text) {
  try {
    await run(env, 'INSERT INTO ai_chat (bot_key, chat_id, ts, role, text) VALUES (?,?,?,?,?)',
      env.BOT_KEY, chatId, Date.now(), role, String(text || '').slice(0, 2000));
    await run(env, 'DELETE FROM ai_chat WHERE bot_key = ? AND chat_id = ? AND ts < ?',
      env.BOT_KEY, chatId, Date.now() - 3 * 24 * 3600 * 1000);
  } catch (e) {
    /* table missing: memory off */
  }
}

// A bare link, or "summarise <link>", is a request to summarise that page.
function aiLinkTarget(text) {
  const s = String(text || '');
  const m = s.match(URL_RE);
  if (!m) return null;
  const rest = s.replace(m[0], '').replace(/\s+/g, ' ').trim();
  if (rest.length > 40) return null;
  if (rest && !/^(لخص|لخّص|تلخيص|summary|summarize|summarise|ايه ده|إيه ده|what is this)/i.test(rest)) return null;
  return m[0].replace(/[).,،]+$/, '');
}

async function aiSummarizeLink(env, chatId, lang, url) {
  const S = t(lang);
  await tg(env, 'sendChatAction', { chat_id: chatId, action: 'typing' });
  let page = '';
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'ar,en;q=0.8' }, redirect: 'follow' });
    if (!r.ok) throw new Error('http_' + r.status);
    const ct = r.headers.get('content-type') || '';
    if (ct.indexOf('text') < 0 && ct.indexOf('json') < 0 && ct.indexOf('xml') < 0) throw new Error('not_text');
    page = htmlToText(await r.text()).slice(0, 7000);
    if (page.length < 80) throw new Error('empty_page');
  } catch (e) {
    await bump(env, 'ai_link_fail');
    return sendText(env, chatId, S.aiLinkFail);
  }
  const started = Date.now();
  try {
    const msgs = [
      { role: 'system', content: aiSystem(lang) },
      {
        role: 'user',
        content: (lang === 'ar'
          ? 'لخّص الصفحة دي في ٥ نقط قصيرة، وبعدهم سطر واحد يقول الصفحة بتتكلم عن إيه. من غير مقدمات.\n\n'
          : 'Summarise this page in five short bullets, then one line saying what the page is about. No preamble.\n\n') + page,
      },
    ];
    let out = null;
    try {
      out = await openrouterChat(env, msgs, { maxTokens: 700, route: 'fast' });
    } catch (e1) {
      out = await workersAiChat(env, msgs);
    }
    await bump(env, 'ai_link_ok');
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'ai', 1, Date.now() - started, 'ok:link');
    return sendText(env, chatId, S.aiLinkHead + '\n\n' + out.slice(0, 3600));
  } catch (e) {
    await bump(env, 'ai_link_fail');
    return sendText(env, chatId, S.aiErr);
  }
}

const AI_DRAW_AR = /^(ارسم|ارسملي|ارسم لي|ارسملى|صورلي|صور لي|صوّرلي|اعمل(ي)? صور(ة|ه)|اعمل(ي)? لي صور(ة|ه)|عايز صور(ة|ه)|عاوز صور(ة|ه))/;
const AI_DRAW_EN = /^(draw|generate an image|create an image|make an image|paint|render an image|image of)\b/i;

// Only an explicit drawing request becomes an image; a question that merely
// mentions a picture still gets a text answer.
function aiImageIntent(text) {
  const s = String(text || '').trim();
  if (!s || s.length < 6) return null;
  let p = null;
  if (AI_DRAW_AR.test(s)) p = s.replace(AI_DRAW_AR, '');
  else if (AI_DRAW_EN.test(s)) p = s.replace(AI_DRAW_EN, '');
  if (p === null) return null;
  p = p.replace(/^[\s:،,.:\-–]+/, '').replace(/\s+/g, ' ').trim();
  if (p.length < 3) return null;
  return p.slice(0, IM_MAX_PROMPT);
}

async function aiImageAnswer(env, chatId, user, lang, prompt) {
  const S = t(lang);
  if (imBlocked(prompt)) {
    await bump(env, 'ai_img_blocked');
    return sendText(env, chatId, S.imBlocked);
  }
  const day = todayUTC();
  const key = 'ai_img_u' + chatId;
  const rows = await q(env, 'SELECT metric, n FROM counters WHERE bot_key = ? AND day = ?', env.BOT_KEY, day);
  let mine = 0;
  let total = 0;
  for (const r of (rows.results || [])) {
    if (r.metric === key) mine = r.n;
    if (String(r.metric).indexOf('ai_img_u') === 0) total += r.n;
  }
  if (total >= AI_IMG_GLOBAL_DAILY) {
    await bump(env, 'ai_img_block');
    return sendText(env, chatId, S.aiBusyQuota);
  }
  if (mine >= AI_IMG_USER_DAILY) {
    await bump(env, 'ai_img_block');
    return sendText(env, chatId, S.imQuota(AI_IMG_USER_DAILY));
  }
  await bump(env, key);
  await sendText(env, chatId, S.imWorking);
  await tg(env, 'sendChatAction', { chat_id: chatId, action: 'upload_photo' });
  const started = Date.now();
  try {
    let img = null;
    let via = 'workers-ai';
    try {
      if (!env.AI) throw new Error('no_ai');
      const out = await env.AI.run('@cf/black-forest-labs/flux-1-schnell', { prompt, steps: 6 });
      if (!out || typeof out.image !== 'string' || out.image.length < 1000) throw new Error('wai_no_image');
      img = { bytes: b64Bytes(out.image), type: 'image/jpeg' };
    } catch (e) {
      via = 'pollinations';
      const seed = Math.floor(Math.random() * 1000000);
      img = await fetchImageBytes(pollinationsUrl(prompt, seed), 45000);
    }
    const sent = await sendPhotoBytes(env, chatId, img, prompt.slice(0, 200));
    if (!sent || !sent.ok) throw new Error('send_failed');
    await bump(env, 'ai_img_ok');
    await bump(env, 'ai_img_via_' + via);
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'ai', 1, Date.now() - started, 'ok:img:' + via);
    const left = AI_IMG_USER_DAILY - (mine + 1);
    if (left <= 1) await sendText(env, chatId, S.imLeft(Math.max(0, left)));
    return sent;
  } catch (e) {
    await bump(env, 'ai_img_fail');
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'ai', 0, Date.now() - started, 'fail:img:' + techReason(e));
    return sendText(env, chatId, S.imFail);
  }
}

/* Streaming: one message, edited as the answer arrives. */
async function tgSend(env, chatId, text) {
  const r = await tg(env, 'sendMessage', { chat_id: chatId, text: text, disable_web_page_preview: true });
  return (r && r.ok && r.result && r.result.message_id) ? r.result.message_id : null;
}

async function tgEdit(env, chatId, messageId, text) {
  if (!messageId) return false;
  try {
    const r = await tg(env, 'editMessageText', {
      chat_id: chatId, message_id: messageId, text: text, disable_web_page_preview: true,
    });
    return !!(r && r.ok);
  } catch (e) {
    return false;
  }
}

// Reads a model's SSE stream and hands the growing text to onChunk. Each rung
// of the ladder gets its own try: a model that refuses or dies before it says
// anything is parked and the next one takes over.
async function openrouterStream(env, messages, opts, onChunk) {
  const o = opts || {};
  const key = env.OPENROUTER_API_KEY;
  if (!key) throw new Error('no_key');
  const trace = o.trace || null;
  const list = await candidateModels(env, o.route || 'fast', o.model);
  let lastErr = null;
  for (const model of list) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch (e) { /* ignore */ } }, o.timeout || 12000);
    try {
      const payload = {
        model,
        messages,
        temperature: o.temperature === undefined ? 0.6 : o.temperature,
        max_tokens: o.maxTokens || 800,
        stream: true,
      };
      const rs = reasoningFor(model);
      if (rs) payload.reasoning = rs;
      const r = await fetch(routerBase(env) + '/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + key,
          'HTTP-Referer': 'https://t.me/zmbtools',
          'X-Title': 'ZMB Tools',
        },
        body: JSON.stringify(payload),
        signal: ctl.signal,
      });
      if (!r.ok || !r.body) {
        const e = new Error('http_' + r.status);
        e.status = r.status;
        throw e;
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let full = '';
      for (;;) {
        const step = await reader.read();
        if (step.done) break;
        buf += dec.decode(step.value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line.indexOf('data:') !== 0) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const j = JSON.parse(data);
            const d = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
            if (d) full += d;
          } catch (e) { /* a chunk split across reads */ }
        }
        if (full) await onChunk(full);
      }
      if (!full.trim()) throw new Error('empty');
      okRow(env, model, Date.now() - t0);
      if (trace) { trace.model = model; trace.ms = Date.now() - t0; }
      return full.trim();
    } catch (e) {
      lastErr = e;
      parkRow(env, model, e.status || 0, e.message);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('or_failed');
}

// Telegram shows plain text, so markdown left in an answer turns into stray
// asterisks and hashes. This flattens it into clean lines.
function tgFormat(text) {
  let s = String(text || '');
  s = s.replace(/```[a-zA-Z]*\n?/g, '').replace(/`([^`]+)`/g, '$1');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1: $2');
  s = s.replace(/^#{1,6}\s*/gm, '');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1');
  s = s.replace(/(^|\s)\*([^*\n]+)\*/g, '$1$2');
  s = s.replace(/^\s*[-*+]\s+/gm, '• ');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

async function aiAnswer(env, chatId, user, lang, text) {
  const S = t(lang);
  const q = String(text || '').trim();
  if (!q) return sendText(env, chatId, S.aiAsk);
  if (q.length > AI_MAX_CHARS) return sendText(env, chatId, S.aiTooLong(AI_MAX_CHARS));
  const draw = aiImageIntent(q);
  if (draw) return aiImageAnswer(env, chatId, user, lang, draw);
  const link = aiLinkTarget(q);
  if (link) return aiSummarizeLink(env, chatId, lang, link);
  const quota = await takeKindQuota(env, user, 'ai_msg', AI_USER_DAILY, AI_GLOBAL_DAILY);
  if (!quota.ok) {
    await bump(env, 'ai_block');
    return sendText(env, chatId, quota.reason === 'user' ? S.aiQuota(AI_USER_DAILY) : S.aiBusyQuota);
  }
  await tg(env, 'sendChatAction', { chat_id: chatId, action: 'typing' });
  const started = Date.now();
  let msgs = null;
  try {
    msgs = [{ role: 'system', content: aiSystem(lang) }]
      .concat(await aiHistory(env, chatId))
      .concat([{ role: 'user', content: q }]);
    let out = null;
    let msgId = null;
    let partial = '';
    let cut = false;
    let lastAt = 0;
    const trace = {};
    try {
      out = await openrouterStream(env, msgs, { maxTokens: 800, route: aiRoute(q), trace }, async (part) => {
        partial = part;
        const now = Date.now();
        if (now - lastAt < 1300) return;
        lastAt = now;
        const view = part.slice(0, 3700);
        if (!msgId) msgId = await tgSend(env, chatId, view + ' …');
        else await tgEdit(env, chatId, msgId, view + ' …');
      });
    } catch (e1) {
      if (partial) {
        out = partial;
        cut = true;
      } else {
        out = await openrouterChat(env, msgs, { maxTokens: 800, route: aiRoute(q), trace });
      }
    }
    await bump(env, 'ai_ans');
    await aiRemember(env, chatId, 'user', q);
    await aiRemember(env, chatId, 'assistant', out);
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'ai', 1, Date.now() - started, 'ok:ai:' + (trace.model || '?') + ':' + (trace.ms || '?') + 'ms');
    const tail = quota.left <= 3 ? '\n\n' + S.aiLeft(quota.left) : '';
    const body = tgFormat(out).slice(0, 3800) + (cut ? '\n\n' + S.aiCut : '') + tail;
    if (msgId) { await tgEdit(env, chatId, msgId, body); return true; }
    return sendText(env, chatId, body);
  } catch (e) {
    await bump(env, 'ai_fail');
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'ai', 0, Date.now() - started, 'fail:' + techReason(e));
    // One more try on the small local model before apologising.
    let second = null;
    try { if (msgs) second = await workersAiChat(env, msgs); } catch (e2) { second = null; }
    if (second) {
      const tail2 = quota.left <= 3 ? '\n\n' + S.aiLeft(quota.left) : '';
      const body2 = tgFormat(second).slice(0, 3800) + tail2;
      if (msgId) { await tgEdit(env, chatId, msgId, body2); return true; }
      return sendText(env, chatId, body2);
    }
    return sendText(env, chatId, /no_key/.test(String(e && e.message)) ? S.aiNoKey : S.aiErr);
  }
}

/* ---------------- kind: translate ---------------- */
const TR_USER_DAILY = 40;
const TR_GLOBAL_DAILY = 1500;
const TR_MAX_CHARS = 3000;

const LANG_NAMES_AR = {
  english: 'الإنجليزية', arabic: 'العربية', french: 'الفرنسية', spanish: 'الإسبانية',
  german: 'الألمانية', italian: 'الإيطالية', russian: 'الروسية', turkish: 'التركية',
  chinese: 'الصينية', japanese: 'اليابانية', hindi: 'الهندية', korean: 'الكورية',
  portuguese: 'البرتغالية', urdu: 'الأردية', persian: 'الفارسية', farsi: 'الفارسية',
  hebrew: 'العبرية', greek: 'اليونانية', dutch: 'الهولندية', indonesian: 'الإندونيسية',
  ukrainian: 'الأوكرانية', polish: 'البولندية', swedish: 'السويدية', malay: 'الماليزية',
};

function scriptOf(s) {
  const t2 = String(s || '');
  if (/[\u0600-\u06FF]/.test(t2)) return 'ar';
  if (/[\u0400-\u04FF]/.test(t2)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(t2)) return 'zh';
  if (/[\u0900-\u097F]/.test(t2)) return 'hi';
  if (/[\u3040-\u30FF]/.test(t2)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(t2)) return 'ko';
  if (/[\u0590-\u05FF]/.test(t2)) return 'he';
  if (/[\u0370-\u03FF]/.test(t2)) return 'el';
  return 'latin';
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function tgFileUrl(env, fileId) {
  const f = await tg(env, 'getFile', { file_id: fileId });
  if (!f.ok || !f.result || !f.result.file_path) return null;
  return 'https://api.telegram.org/file/bot' + env.BOT_TOKEN + '/' + f.result.file_path;
}

// Telegram voice notes go to Workers AI whisper. Bytes first, base64 second:
// the two model versions disagree on the input shape.
async function speechToText(env, fileId) {
  if (!env.AI) throw new Error('no_ai');
  const u = await tgFileUrl(env, fileId);
  if (!u) throw new Error('no_file');
  const r = await fetch(u, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error('file_http_' + r.status);
  const buf = await r.arrayBuffer();
  if (!buf || buf.byteLength < 800) throw new Error('too_short');
  if (buf.byteLength > 24 * 1024 * 1024) throw new Error('too_big');
  const bytes = new Uint8Array(buf);
  let out = null;
  try {
    out = await env.AI.run('@cf/openai/whisper', { audio: Array.from(bytes) });
  } catch (e) {
    let b64 = '';
    try {
      let s = '';
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      b64 = btoa(s);
    } catch (e2) { b64 = ''; }
    if (!b64) throw e;
    out = await env.AI.run('@cf/openai/whisper', { audio: b64 });
  }
  const txt = out && (out.text || out.transcription || out.result);
  if (!txt || !String(txt).trim()) throw new Error('empty_audio');
  return String(txt).trim();
}

function langLabel(name, lang) {
  const raw = String(name || '').trim();
  if (!raw) return lang === 'ar' ? 'لغة غير معروفة' : 'unknown';
  if (lang !== 'ar') return raw;
  const hit = LANG_NAMES_AR[raw.toLowerCase()];
  return hit || raw;
}

// A translation that reads like it was written in the target language, not
// converted into it word by word. The old prompt only said "keep the meaning",
// and the models answered with literal calques ("break a leg" came out as
// "كسر ساق").
const TR_SYSTEM = 'You are a professional translator. You write the target language the way an educated native speaker writes it. You answer with one JSON object and nothing else.';

function trPrompt(targetName, body) {
  return 'Translate the text inside <t></t> into ' + targetName + '.\n' +
    'Rules:\n' +
    '1. Write it the way a native ' + targetName + ' speaker would actually say it. Same meaning, same tone, same level of formality.\n' +
    '2. Never translate word for word. If an expression has no literal equivalent, use the ' + targetName + ' expression that means the same thing.\n' +
    '3. Get the grammar of ' + targetName + ' right: gender agreement, verb forms and word order.\n' +
    '4. Keep names of people and places, numbers and line breaks. Do not leave English words in the text unless ' + targetName + ' normally uses that word.\n' +
    '5. Do not add explanations, notes or alternatives.\n' +
    'Return only this JSON: {"source":"<source language name in English>","translation":"<the translation>"}\n<t>\n' + body + '\n</t>';
}

async function translateAnswer(env, chatId, user, lang, msg, text) {
  const S = t(lang);
  let body = String(text || '').trim();
  let heard = '';
  if (!body && (msg.voice || msg.audio || msg.video_note)) {
    const fileId = (msg.voice || msg.audio || msg.video_note).file_id;
    await tg(env, 'sendChatAction', { chat_id: chatId, action: 'typing' });
    try {
      body = await speechToText(env, fileId);
      heard = body.slice(0, 400);
      await bump(env, 'tr_voice');
    } catch (e) {
      await bump(env, 'tr_voice_fail');
      return sendText(env, chatId, S.trVoiceFail);
    }
  }
  if (!body) return sendText(env, chatId, S.trAsk);
  let viaLink = false;
  const lm = body.match(URL_RE);
  if (lm && body.replace(lm[0], '').replace(/\s+/g, ' ').trim().length < 4) {
    try {
      const r = await fetch(lm[0].replace(/[).,،]+$/, ''), { headers: { 'user-agent': UA }, redirect: 'follow' });
      if (!r.ok) throw new Error('http_' + r.status);
      const page = htmlToText(await r.text());
      if (page.length < 40) throw new Error('empty_page');
      body = page.slice(0, TR_MAX_CHARS);
      viaLink = true;
      await bump(env, 'tr_link');
    } catch (e) {
      await bump(env, 'tr_link_fail');
      return sendText(env, chatId, S.trLinkFail);
    }
  }
  const truncated = body.length > TR_MAX_CHARS;
  if (truncated) body = body.slice(0, TR_MAX_CHARS);
  const quota = await takeKindQuota(env, user, 'tr_msg', TR_USER_DAILY, TR_GLOBAL_DAILY);
  if (!quota.ok) {
    await bump(env, 'tr_block');
    return sendText(env, chatId, quota.reason === 'user' ? S.trQuota(TR_USER_DAILY) : S.aiBusyQuota);
  }
  const src = scriptOf(body);
  const target = src === lang ? (lang === 'ar' ? 'en' : 'ar') : lang;
  const targetName = target === 'ar' ? 'Arabic' : 'English';
  await tg(env, 'sendChatAction', { chat_id: chatId, action: 'typing' });
  const started = Date.now();
  try {
    const trMsgs = [
      { role: 'system', content: TR_SYSTEM },
      { role: 'user', content: trPrompt(targetName, body) },
    ];
    let out = null;
    let diag = '';
    let pathUsed = '';
    const trace = {};
    try {
      out = await openrouterChat(env, trMsgs, { temperature: 0.2, maxTokens: 1400, route: 'translate', timeout: 15000, trace });
      pathUsed = 'or:' + (trace.model || '?') + ':' + (trace.ms || '?') + 'ms';
    } catch (e1) {
      // Same small local model the AI bot falls back to, so a slow queue does
      // not turn into "the translation is not coming back".
      try {
        out = await workersAiChat(env, trMsgs, { maxTokens: 1400 });
        pathUsed = 'ai';
      } catch (e2) {
        diag = 'or:' + techReason(e1) + '|ai:' + techReason(e2);
      }
    }
    let srcName = '';
    let tr = '';
    if (typeof out === 'string') {
      try {
        const a = out.indexOf('{');
        const b = out.lastIndexOf('}');
        const j = JSON.parse(out.slice(a, b + 1));
        srcName = String(j.source || '');
        tr = String(j.translation || '');
      } catch (e) {
        tr = out;
      }
    } else if (out) {
      tr = aiText(out) || '';
    }
    if (!srcName) srcName = scriptOf(body) === 'ar' ? 'Arabic' : 'English';
    let via = tr.trim() && tr.trim() !== '[object Object]' ? (pathUsed || 'chat') : '';
    if (!tr.trim() || tr.trim() === '[object Object]') {
      // Last resort: the dedicated translation model, which needs no JSON.
      try {
        let served = false;
        const m = await env.AI.run('@cf/meta/m2m100-1.2b', { text: body.slice(0, 1800), source_lang: src === 'en' ? 'en' : 'ar', target_lang: target === 'en' ? 'en' : 'ar' });
        const tt = m && (m.translated_text || (m.translations && m.translations[0] && m.translations[0].translated_text));
        if (tt && String(tt).trim()) { tr = String(tt).trim(); served = true; }
        else diag += '|m2m:empty';
        via = served ? 'm2m' : '';
      } catch (e3) { diag += '|m2m:' + techReason(e3); }
    }
    if (!tr.trim() || tr.trim() === '[object Object]') throw new Error(diag || 'empty_translation');
    const head = S.trHead(langLabel(srcName, lang), target === 'ar' ? (lang === 'ar' ? 'العربية' : 'Arabic') : (lang === 'ar' ? 'الإنجليزية' : 'English'));
    const parts = [head];
    if (heard) parts.push(S.trHeard(heard));
    parts.push(tr.slice(0, 3400));
    if (truncated) parts.push(S.trCut);
    await bump(env, 'tr_ans');
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'translate', 1, Date.now() - started, (viaLink ? 'ok:link:' : 'ok:text:') + via + (diag ? '|' + diag.slice(0, 70) : ''));
    return sendText(env, chatId, parts.join('\n\n'));
  } catch (e) {
    await bump(env, 'tr_fail');
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'translate', 0, Date.now() - started, 'fail:' + techReason(e));
    return sendText(env, chatId, /no_key/.test(String(e && e.message)) ? S.aiNoKey : S.trFail);
  }
}

/* ---------------- kind: price ---------------- */
const PX_TTL_MS = 180000;
const PX_CRYPTO = [
  ['bitcoin', 'BTC', 'بيتكوين'],
  ['ethereum', 'ETH', 'إيثيريوم'],
  ['solana', 'SOL', 'سولانا'],
  ['binancecoin', 'BNB', 'BNB'],
  ['ripple', 'XRP', 'XRP'],
  ['dogecoin', 'DOGE', 'دوجكوين'],
];
const PX_GOLD_G = 31.1034768;

function pxNum(n, dp) {
  if (n === null || n === undefined || !isFinite(n)) return '-';
  let d = dp;
  if (d === undefined) d = n >= 1000 ? 0 : n >= 10 ? 2 : n >= 0.1 ? 3 : 6;
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
}

async function pxGetJSON(url, headers) {
  const ctl = new AbortController();
  const timer = setTimeout(() => { try { ctl.abort(); } catch (e) { /* ignore */ } }, 12000);
  try {
    const r = await fetch(url, { headers: Object.assign({ 'user-agent': UA, accept: 'application/json' }, headers || {}), signal: ctl.signal });
    if (!r.ok) throw new Error('http_' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

// One board, fetched on demand and held for three minutes: the free sources
// are rate limited, so a burst of users shares one fetch.
async function priceData(env) {
  const cached = await getConfig(env, 'px_cache', '');
  if (cached) {
    try {
      const c = JSON.parse(cached);
      if (c && c.ts && Date.now() - c.ts < PX_TTL_MS) return c;
    } catch (e) { /* ignore */ }
  }
  const out = { ts: Date.now() };
  const ids = PX_CRYPTO.map(r => r[0]).join(',');
  const res = await Promise.allSettled([
    pxGetJSON('https://open.er-api.com/v6/latest/USD'),
    pxGetJSON('https://api.gold-api.com/price/XAU'),
    pxGetJSON('https://api.coingecko.com/api/v3/simple/price?ids=' + ids + '&vs_currencies=usd,egp'),
  ]);
  if (res[0].status === 'fulfilled' && res[0].value && res[0].value.rates) out.rates = res[0].value.rates;
  if (res[1].status === 'fulfilled' && res[1].value && isFinite(res[1].value.price)) out.goldUsd = res[1].value.price;
  if (res[2].status === 'fulfilled' && res[2].value) out.crypto = res[2].value;
  if (!out.rates && !out.goldUsd && !out.crypto) throw new Error('px_all_failed');
  await setConfig(env, 'px_cache', JSON.stringify(out));
  return out;
}

function pxWanted(text) {
  const s = ' ' + String(text || '').toLowerCase() + ' ';
  const want = { fx: false, gold: false, crypto: false };
  if (/gold|ذهب|دهب|جرام|عيار|ounce|أونصة|اونصه/.test(s)) want.gold = true;
  if (/btc|bitcoin|eth|ethereum|usdt|crypto|كريبتو|عملات رقمية|رقميه|بيتكوين|إيثيريوم|اثيريوم|سولانا|دوج/.test(s)) want.crypto = true;
  if (/dollar|usd|دولار|euro|eur|يورو|ريال|sar|درهم|aed|جنيه|egp|pound|gbp|currency|عملة|عمله|سعر الصرف/.test(s)) want.fx = true;
  if (!want.fx && !want.gold && !want.crypto) { want.fx = true; want.gold = true; want.crypto = true; }
  return want;
}

async function priceAnswer(env, chatId, lang, text) {
  const S = t(lang);
  const ar = lang === 'ar';
  let d;
  try { d = await priceData(env); } catch (e) {
    await bump(env, 'px_fail');
    return sendText(env, chatId, S.pxErr);
  }
  const want = pxWanted(text);
  const egp = d.rates && d.rates.EGP ? d.rates.EGP : null;
  const lines = [];
  const head = [];
  if (want.fx) {
    head.push(ar ? '💵 العملات مقابل الجنيه' : '💵 Currencies vs EGP');
    const rows = [['USD', ar ? 'دولار' : 'Dollar'], ['EUR', ar ? 'يورو' : 'Euro'], ['SAR', ar ? 'ريال سعودي' : 'Saudi riyal'], ['AED', ar ? 'درهم إماراتي' : 'UAE dirham'], ['GBP', ar ? 'جنيه إسترليني' : 'Pound']];
    for (const [code, label] of rows) {
      if (!d.rates || !d.rates[code] || !egp) continue;
      lines.push(label + ' (' + code + '): ' + pxNum(d.rates[code] * egp, 2) + (ar ? ' ج.م' : ' EGP'));
    }
  }
  if (want.gold) {
    if (lines.length) lines.push('');
    head.push(ar ? '🥇 الدهب' : '🥇 Gold');
    if (d.goldUsd && egp) {
      const g24 = (d.goldUsd / PX_GOLD_G) * egp;
      lines.push((ar ? 'عيار ٢٤: ' : '24K: ') + pxNum(g24, 0) + (ar ? ' ج.م/جرام' : ' EGP/g'));
      lines.push((ar ? 'عيار ٢١: ' : '21K: ') + pxNum(g24 * 21 / 24, 0) + (ar ? ' ج.م/جرام' : ' EGP/g'));
      lines.push((ar ? 'عيار ١٨: ' : '18K: ') + pxNum(g24 * 18 / 24, 0) + (ar ? ' ج.م/جرام' : ' EGP/g'));
      lines.push((ar ? 'الأونصة: ' : 'Ounce: ') + '$' + pxNum(d.goldUsd, 2));
    } else if (d.goldUsd) {
      lines.push((ar ? 'الأونصة: ' : 'Ounce: ') + '$' + pxNum(d.goldUsd, 2));
    }
  }
  if (want.crypto) {
    if (lines.length) lines.push('');
    head.push(ar ? '🪙 العملات الرقمية' : '🪙 Crypto');
    for (const [id, sym, arName] of PX_CRYPTO) {
      const c = d.crypto && d.crypto[id];
      if (!c || !isFinite(c.usd)) continue;
      const label = ar ? arName : sym;
      const usd = '$' + pxNum(c.usd, c.usd >= 100 ? 0 : c.usd >= 1 ? 2 : 4);
      const inEgp = c.egp ? ' (' + pxNum(c.egp, 0) + (ar ? ' ج.م)' : ' EGP)') : '';
      lines.push(label + ': ' + usd + inEgp);
    }
  }
  if (!lines.length) return sendText(env, chatId, S.pxErr);
  const stamp = new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
  const body = head.join('  ·  ') + '\n\n' + lines.join('\n') + '\n\n' + S.pxUpdated(stamp);
  await bump(env, 'px_ans');
  return sendText(env, chatId, body);
}

/* ---------------- kind: imagine ---------------- */
const IM_USER_DAILY = 8;
const IM_GLOBAL_DAILY = 300;
const IM_MAX_PROMPT = 600;

// Hard block on the obvious cases; the image services filter the rest.
const IM_BAD = [
  'nude', 'nudes', 'naked', 'nsfw', 'porn', 'porno', 'xxx', 'sex', 'sexual', 'sexy nude', 'erotic',
  'hentai', 'blowjob', 'handjob', 'cum', 'penis', 'vagina', 'anal', 'masturbat', 'orgasm', 'nipples',
  'lingerie nude', 'onlyfans', 'strip club',
  'عريان', 'عريانه', 'عريانة', 'عرايا', 'ملط', 'ملطط', 'سكس', 'اباحي', 'إباحي', 'اباحية', 'إباحية',
  'بورن', 'جنس', 'جنسي', 'جنسية', 'شرموط', 'شرموطة', 'نيك', 'طيز', 'كس', 'زب', 'شهواني', 'شهوانية',
  'مثيرة جنسيا', 'عاهرة', 'قحبة', 'دعارة',
];

function imBlocked(prompt) {
  const s = ' ' + String(prompt || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ') + ' ';
  return IM_BAD.some(w => s.indexOf(' ' + w + ' ') >= 0);
}

function b64Bytes(b64) {
  const s = String(b64 || '').replace(/^data:[^,]+,/, '');
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pollinationsUrl(prompt, seed) {
  return 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) +
    '?width=1024&height=1024&nologo=true&seed=' + seed;
}

async function fetchImageBytes(url, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => { try { ctl.abort(); } catch (e) { /* ignore */ } }, ms || 45000);
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, signal: ctl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('img_http_' + r.status);
    const ct = r.headers.get('content-type') || '';
    if (ct.indexOf('image') < 0) throw new Error('img_not_image');
    const buf = await r.arrayBuffer();
    if (!buf || buf.byteLength < 4000) throw new Error('img_too_small');
    if (buf.byteLength > 9 * 1024 * 1024) throw new Error('img_too_big');
    return { bytes: new Uint8Array(buf), type: ct.split(';')[0] || 'image/jpeg' };
  } finally { clearTimeout(timer); }
}

// Image to image on Workers AI: the free Pollinations route no longer accepts
// a reference image without a paid key, so the user's photo goes here.
async function aiEditImage(env, prompt, bytes) {
  if (!env.AI) throw new Error('no_ai');
  const out = await env.AI.run('@cf/runwayml/stable-diffusion-v1-5-img2img', {
    prompt,
    image: Array.from(bytes),
    strength: 0.7,
    num_steps: 20,
    guidance: 7.5,
  });
  if (out && typeof out.image === 'string' && out.image.length > 1000) return { bytes: b64Bytes(out.image), type: 'image/png' };
  if (out instanceof ArrayBuffer) return { bytes: new Uint8Array(out), type: 'image/png' };
  if (out && out.image && out.image.buffer) return { bytes: new Uint8Array(out.image), type: 'image/png' };
  throw new Error('no_image');
}

async function sendPhotoBytes(env, chatId, img, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  const ext = /png/.test(img.type) ? 'png' : 'jpg';
  form.append('photo', new Blob([img.bytes], { type: img.type }), 'zmb.' + ext);
  if (caption) form.append('caption', String(caption).slice(0, 900));
  return tgForm(env, 'sendPhoto', form);
}

async function imagineAnswer(env, chatId, user, lang, msg, text) {
  const S = t(lang);
  const prompt = String(text || '').trim();
  const photo = msg.photo && msg.photo.length ? msg.photo[msg.photo.length - 1] : null;
  if (!prompt && !photo) return sendText(env, chatId, S.imAsk);
  if (imBlocked(prompt)) {
    await bump(env, 'im_blocked');
    return sendText(env, chatId, S.imBlocked);
  }
  if (photo && !prompt) return sendText(env, chatId, S.imNoCaption);
  if (prompt.length > IM_MAX_PROMPT) return sendText(env, chatId, S.imTooLong(IM_MAX_PROMPT));
  const quota = await takeKindQuota(env, user, 'im_msg', IM_USER_DAILY, IM_GLOBAL_DAILY);
  if (!quota.ok) {
    await bump(env, 'im_quota_block');
    return sendText(env, chatId, quota.reason === 'user' ? S.imQuota(IM_USER_DAILY) : S.aiBusyQuota);
  }
  const started = Date.now();
  await sendText(env, chatId, photo ? S.imEditWorking : S.imWorking);
  await tg(env, 'sendChatAction', { chat_id: chatId, action: 'upload_photo' });
  try {
    let img = null;
    if (photo) {
      const u = await tgFileUrl(env, photo.file_id);
      if (!u) throw new Error('no_file');
      const r = await fetch(u, { headers: { 'user-agent': UA } });
      if (!r.ok) throw new Error('file_http_' + r.status);
      const src = new Uint8Array(await r.arrayBuffer());
      if (src.byteLength > 8 * 1024 * 1024) throw new Error('src_too_big');
      img = await aiEditImage(env, prompt, src);
    } else {
      const seed = Math.floor(Math.random() * 1000000);
      try {
        img = await fetchImageBytes(pollinationsUrl(prompt, seed), 45000);
      } catch (e) {
        if (!env.AI) throw e;
        const out = await env.AI.run('@cf/black-forest-labs/flux-1-schnell', { prompt, steps: 4 });
        if (out && typeof out.image === 'string') img = { bytes: b64Bytes(out.image), type: 'image/jpeg' };
        else throw e;
      }
    }
    const sent = await sendPhotoBytes(env, chatId, img, prompt.slice(0, 200));
    if (!sent || !sent.ok) throw new Error('send_failed');
    await bump(env, 'im_ok');
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'imagine', 1, Date.now() - started, photo ? 'ok:edit' : 'ok:gen');
    if (quota.left <= 2) await sendText(env, chatId, S.imLeft(quota.left));
    return sent;
  } catch (e) {
    await bump(env, 'im_fail');
    await run(env, 'INSERT INTO events (bot_key, ts, chat_id, platform, ok, ms, kind) VALUES (?,?,?,?,?,?,?)',
      env.BOT_KEY, Date.now(), chatId, 'imagine', 0, Date.now() - started, 'fail:' + techReason(e));
    return sendText(env, chatId, photo ? S.imEditFail : S.imFail);
  }
}


async function onMessage(env, msg) {
  const chatId = msg.chat.id;
  const kind = env.BOT_KIND || 'saver';
  // The support bot answers in private only; group traffic is handled by the member updates.
  if (kind === 'support' && msg.chat && msg.chat.type && msg.chat.type !== 'private') return null;
  const user = await getUser(env, chatId, msg.from);
  let lang = user.lang || env.BOT_LANG || 'en';
  if (!langOk(kind, lang)) lang = 'en';
  const text = (msg.text || msg.caption || '').trim();
  // First contact on a bot that offers languages: ask once, then never again.
  if (kind !== 'contact' && !Number(user.lang_chosen) && langsFor(kind).length > 1 && /^\/start/.test(text)) {
    await bump(env, 'lang_ask');
    return sendText(env, chatId, t(lang).langAsk, langKb(kind));
  }
  if (!text) {
    if (kind === 'tasbih') return tasbihShow(env, chatId, lang);
    if (kind === 'movies') return sendText(env, chatId, t(lang).mvAsk);
    if (kind === 'translate' && (msg.voice || msg.audio || msg.video_note)) return translateAnswer(env, chatId, user, lang, msg, '');
    if (kind === 'imagine') return imagineAnswer(env, chatId, user, lang, msg, '');
    return sendText(env, chatId, t(lang).notALink);
  }
  if (kind === 'contact') {
    const S2 = t(lang);
    const owner = String((await getConfig(env, 'owner', '')) || '');
    if (!owner) {
      if (/^\/start/.test(text)) {
        await setConfig(env, 'owner', chatId);
        return sendText(env, chatId, S2.ctReady);
      }
      return sendText(env, chatId, S2.ctStart);
    }
    if (String(chatId) === owner) {
      const n = await getConfig(env, 'count', '0');
      return sendText(env, chatId, S2.ctOwner(n));
    }
    const from = msg.from || {};
    const who = (from.first_name || '') + (from.username ? ' @' + from.username : '') + '\nid: ' + chatId;
    await sendText(env, owner, S2.ctHead(who, text));
    const cur = parseInt(await getConfig(env, 'count', '0'), 10) || 0;
    await setConfig(env, 'count', cur + 1);
    await bump(env, 'contact_msg');
    return sendText(env, chatId, S2.ctThanks);
  }
  if (text.startsWith('/')) return onCommand(env, chatId, user, lang, text);

  if (kind === 'support') {
    if (msg.chat && msg.chat.type && msg.chat.type !== 'private') return null;
    return supportDm(env, chatId, user, lang, text);
  }

  if (kind === 'movies') return moviesAnswer(env, chatId, lang, text);
  if (kind === 'saver') {
    const found = detect(text);
    if (!found) return sendText(env, chatId, t(lang).notALink);
    return onLink(env, chatId, user, lang, found);
  }
  if (kind === 'azkar') {
    await azkarOnText(env, chatId, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'currency') {
    await currencyAnswer(env, chatId, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'prayer') {
    await prayerAnswer(env, chatId, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'weather') {
    await weatherAnswer(env, chatId, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'qr') {
    await qrAnswer(env, chatId, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'units') {
    await sendText(env, chatId, unitsAnswer(lang, text));
    return afterAnswer(env, chatId, lang);
  }  if (kind === 'ai') {
    await aiAnswer(env, chatId, user, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'translate') {
    await translateAnswer(env, chatId, user, lang, msg, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'price') {
    await priceAnswer(env, chatId, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'imagine') {
    await imagineAnswer(env, chatId, user, lang, msg, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'zakhrafa') {
    await zakhrafaAnswer(env, chatId, lang, text);
    return afterAnswer(env, chatId, lang);
  }
  if (kind === 'tasbih') {
    const low = text.trim().toLowerCase();
    if (/^(تصفير|صفّر|reset)$/.test(low)) {
      await tasbihReset(env, chatId);
      return tasbihShow(env, chatId, lang);
    }
    // A brand new person who types instead of tapping gets one line saying what this is,
    // and that message counts as their first tasbih so the counter is already on screen.
    const before = await tasbihGet(env, chatId);
    const firstEver = (before.total || 0) === 0;
    const st = await tasbihAdd(env, chatId);
    if (firstEver) return sendText(env, chatId, t(lang).tbFirstText + '\n\n' + tasbihText(lang, st), tasbihKb(lang));
    return tasbihShow(env, chatId, lang);
  }
  return sendText(env, chatId, t(lang).notALink);
}

async function onCommand(env, chatId, user, lang, text) {
  const S = t(lang);
  const [cmd, ...rest] = text.split(/\s+/);
  const arg = rest.join(' ').trim();
  const kind = env.BOT_KIND || 'saver';
  switch (cmd) {
    case '/start': return onStart(env, chatId, user, lang, arg);
    case '/help': {
      const extra = {
        azkar: lang === 'en' ? '\n\nSend "morning" or "evening" for a set, or /azkar for the list.' : '\n\nابعت "صباح" أو "مساء" لأي مجموعة، أو /azkar للقائمة.',
        currency: lang === 'en' ? '\n\nSend: 100 USD to EGP' : '\n\nابعت: 100 دولار بالجنيه',
        units: lang === 'en' ? '\n\nSend: 10 km to miles' : '\n\nابعت: 10 كيلو بالميل',
        zakhrafa: lang === 'en' ? '\n\nSend any word and pick a style.' : '\n\nابعت أي كلمة واختار الشكل.',
        movies: lang === 'en'
          ? '\n\nSend any film or series name. /trending, /random, /free, /watch <title>, /unwatch <title>.'
          : '\n\nابعت اسم أي فيلم أو مسلسل. /trending /random /free /watch <الاسم> /unwatch <الاسم>',
        ai: lang === 'en' ? '\n\nJust type your question and I answer it.' : '\n\nاكتب سؤالك على طول وأنا أرد.',
        translate: lang === 'en' ? '\n\nSend text, a link, or a voice note and I translate it.' : '\n\nابعت نص أو لينك أو رسالة صوتية وأنا أترجمها.',
        price: lang === 'en' ? '\n\nSend "price", or ask for gold, dollar, or any coin.' : '\n\nابعت «سعر»، أو اسأل عن الدهب أو الدولار أو أي عملة رقمية.',
        imagine: lang === 'en' ? '\n\nSend a description and I draw it. Send a photo with a caption and I edit it.' : '\n\nابعت وصف وأنا أرسمه. ابعت صورة مع كلام وأنا أعدّلها.',
      }[kind] || '';
      if (kind === 'tasbih') return sendText(env, chatId, S.tbHelp);
      const own = { ai: S.aiHelp, translate: S.trHelp, price: S.pxHelp, imagine: S.imHelp }[kind];
      if (own) return sendText(env, chatId, own);
      return sendText(env, chatId, S.help + extra);
    }
    case '/trending': return kind === 'movies' ? mvTrending(env, chatId, lang) : sendText(env, chatId, S.help);
    case '/random': return kind === 'movies' ? mvRandom(env, chatId, lang) : sendText(env, chatId, S.help);
    case '/free': return kind === 'movies' ? mvFree(env, chatId, lang) : sendText(env, chatId, S.help);
    case '/watch': {
      if (kind !== 'movies') return sendText(env, chatId, S.help);
      return arg ? mvWatchAdd(env, chatId, lang, arg) : mvWatchList(env, chatId, lang);
    }
    case '/unwatch': return kind === 'movies' ? mvUnwatch(env, chatId, lang, arg) : sendText(env, chatId, S.help);
    case '/tasbih': return tasbihShow(env, chatId, lang);
    case '/remind': {
      if (kind !== 'tasbih') return sendText(env, chatId, S.help);
      const st = await tasbihGet(env, chatId);
      const hm = await q1(env, 'SELECT remind_hm FROM tasbih WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, chatId);
      const line = hm && hm.remind_hm ? S.tbRemindSet(hm.remind_hm) : S.tbAskRemind;
      return sendText(env, chatId, tasbihText(lang, st) + '\n\n' + line, remindKb(lang));
    }
    case '/reset': {
      if (kind !== 'tasbih') return sendText(env, chatId, S.help);
      await tasbihReset(env, chatId);
      return sendText(env, chatId, S.tbResetDone, tasbihKb(lang));
    }
    case '/lang': {
      if (langsFor(kind).length < 2) return sendText(env, chatId, S.langSet);
      return sendText(env, chatId, S.langAsk, langKb(kind));
    }
    case '/quota': {
      const c = (user.day === todayUTC()) ? (user.day_count || 0) : 0;
      const cap = { ai: AI_USER_DAILY, translate: TR_USER_DAILY, imagine: IM_USER_DAILY }[kind] || USER_DAILY;
      return sendText(env, chatId, S.quotaLeft(Math.max(0, cap - c)));
    }
    case '/share': return sendText(env, chatId, S.share, shareKeyboard(env, lang, env.BOT_USERNAME));
    case '/myid': return sendText(env, chatId, `chat_id: ${chatId}\nbot: ${env.BOT_KEY}`);
    case '/sources': {
      if (!isAdmin(env, chatId)) return sendText(env, chatId, 'nope');
      const rows = await q(env, "SELECT ref_src, COUNT(*) AS n FROM users WHERE bot_key = ? AND ref_src IS NOT NULL AND ref_src != '' GROUP BY ref_src ORDER BY n DESC LIMIT 20", env.BOT_KEY);
      const list = (rows.results || []).map(r => `${r.ref_src}: ${r.n}`).join('\n');
      return sendText(env, chatId, list || 'no source tags yet');
    }
    case '/azkar': {
      const m = azkarMenu(lang);
      return sendText(env, chatId, m.text, m.kb);
    }
    case '/stats': {
      if (!isAdmin(env, chatId)) return sendText(env, chatId, 'nope');
      return sendText(env, chatId, await statsText(env));
    }
    case '/sponsor': {
      if (!isAdmin(env, chatId)) return sendText(env, chatId, 'nope');
      return sponsorAdmin(env, chatId, arg);
    }
    case '/promo': {
      if (!isAdmin(env, chatId)) return sendText(env, chatId, 'nope');
      if (!arg) return sendText(env, chatId, 'promo: ' + (await getConfig(env, 'promo', '-')) + '\n/promo <text>  |  /promo off');
      if (arg === 'off') { await setConfig(env, 'promo', ''); return sendText(env, chatId, 'promo off'); }
      await setConfig(env, 'promo', arg);
      return sendText(env, chatId, 'promo set');
    }
    default: return sendText(env, chatId, S.help);
  }
}

const FAMILY_LABELS = {
  tasbih: ['عدّاد التسبيح', 'Tasbih counter'],
  'az-ar': ['الأذكار', 'Adhkar'],
  prayer: ['مواعيد الصلاة', 'Prayer times'],
};

function mergeKb(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return { inline_keyboard: [...(a.inline_keyboard || []), ...(b.inline_keyboard || [])] };
}

async function familyKeyboard(env, lang) {
  const rows = [];
  const list = await q(env, "SELECT key, username FROM bots WHERE enabled = 1 AND key IN ('tasbih','az-ar','prayer') AND username IS NOT NULL AND username != '' ORDER BY key");
  for (const b of (list.results || [])) {
    const lab = FAMILY_LABELS[b.key];
    if (!lab) continue;
    rows.push([{ text: (lang === 'en' ? lab[1] : lab[0]), url: 'https://t.me/' + b.username }]);
  }
  return rows.length ? { inline_keyboard: rows } : null;
}

async function onStart(env, chatId, user, lang, payload) {
  const S = t(lang);
  if (payload) {
    if (/^r\d+$/.test(payload)) {
      const ref = Number(payload.slice(1));
      if (ref && ref !== chatId && !user.referred_by) {
        await run(env, 'UPDATE users SET referred_by = ? WHERE bot_key = ? AND chat_id = ?', ref, env.BOT_KEY, chatId);
        await bump(env, 'referral');
      }
    } else if (/^[A-Za-z0-9_-]{1,32}$/.test(payload)) {
      // Every link we hand out carries ?start=<tag>, so the users table says where a person came from.
      await run(env, 'UPDATE users SET ref_src = ? WHERE bot_key = ? AND chat_id = ?', payload.toLowerCase(), env.BOT_KEY, chatId);
      await bump(env, 'ref_tag');
    }
  }
  await bump(env, 'start');
  const kind = env.BOT_KIND || 'saver';
  const welcome = welcomeFor(lang, kind);
  const promo = await getConfig(env, 'promo', '');
  if (kind === 'tasbih') {
    const st = await tasbihGet(env, chatId);
    const sp = (await chatSponsor(env, chatId, lang)) || (await sponsorLine(env, lang));
    // The dua is a request, never a condition: nothing checks it and nothing gates on it.
    const parts = [welcome, S.tbDua, promo, tasbihText(lang, st), FATHER_DUA];
    if (sp) parts.push(sp.text);
    const body = parts.filter(Boolean).join('\n\n');
    return sendText(env, chatId, body, mergeKb(tasbihKb(lang), sp ? sp.kb : null));
  }
  // The dua goes on the tasbih and zakhrafa welcomes only, never on the others for now.
  const dua = kind === 'zakhrafa' ? S.tbDua : null;
  const body = [welcome, dua, promo, FATHER_DUA].filter(Boolean).join('\n\n');
  let kb = shareKeyboard(env, lang, env.BOT_USERNAME, welcome);
  if (kind === 'saver') kb = mergeKb(kb, await familyKeyboard(env, lang));
  return sendText(env, chatId, body, kb);
}

async function onCallback(env, cq) {
  const data = cq.data || '';
  const kindCb = env.BOT_KIND || 'saver';
  const cbUser = await getUser(env, cq.message.chat.id, cq.from);
  let lang = cbUser.lang || env.BOT_LANG || 'en';
  if (!langOk(kindCb, lang)) lang = 'en';
  if (data.startsWith('lg:')) {
    const pick = data.slice(3);
    if (!langOk(kindCb, pick)) return;
    const chatId2 = cq.message.chat.id;
    await run(env, 'UPDATE users SET lang = ?, lang_chosen = 1 WHERE bot_key = ? AND chat_id = ?', pick, env.BOT_KEY, chatId2);
    await bump(env, 'lang_pick_' + pick);
    const S3 = t(pick);
    if (kindCb === 'tasbih') {
      const st = await tasbihGet(env, chatId2);
      const sp = (await chatSponsor(env, chatId2, pick)) || (await sponsorLine(env, pick));
      const parts = [S3.langSet, welcomeFor(pick, kindCb), S3.tbDua, tasbihText(pick, st), FATHER_DUA];
      if (sp) parts.push(sp.text);
      return sendText(env, chatId2, parts.filter(Boolean).join('\n\n'), mergeKb(tasbihKb(pick), sp ? sp.kb : null));
    }
    return sendText(env, chatId2, [S3.langSet, welcomeFor(pick, kindCb), FATHER_DUA].filter(Boolean).join('\n\n'));
  }
  if (data.startsWith('az:')) {
    const [, set, idx] = data.split(':');
    if (set === 'menu') {
      const m = azkarMenu(lang);
      return tg(env, 'editMessageText', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text: m.text, reply_markup: m.kb });
    }
    const v = azkarView(lang, set, Number(idx) || 0);
    return tg(env, 'editMessageText', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text: v.text, reply_markup: v.kb });
  }
  if (data === 'adh:menu') {
    const m = adhMenu(lang);
    return tg(env, 'editMessageText', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text: m.text, reply_markup: m.kb });
  }
  if (data === 'adh:back') {
    const chatId = cq.message.chat.id;
    const st = await tasbihGet(env, chatId);
    return tg(env, 'editMessageText', { chat_id: chatId, message_id: cq.message.message_id, text: tasbihText(lang, st), reply_markup: tasbihKb(lang) });
  }
  if (data.startsWith('adh:s:') || data.startsWith('adh:i:')) {
    const parts = data.split(':');
    const key = parts[2];
    const idx = data.startsWith('adh:i:') ? Number(parts[3]) || 0 : 0;
    const v = adhItem(lang, key, idx);
    return tg(env, 'editMessageText', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text: v.text, reply_markup: v.kb });
  }
  if (data.startsWith('tb:')) {
    const chatId = cq.message.chat.id;
    const st = data === 'tb:0' ? await tasbihReset(env, chatId) : await tasbihAdd(env, chatId);
    let text = tasbihText(lang, st);
    let kb = tasbihKb(lang);
    if (st.count === 3 && !st.remind_hm) {
      text += '\n\n' + t(lang).tbAskRemind;
      kb = remindKb(lang);
    }
    if (st.count && st.count % 100 === 0) {
      const sp = await sponsorLine(env, lang);
      if (sp) { text += '\n\n' + sp.text; kb = mergeKb(kb, sp.kb); }
    }
    return tg(env, 'editMessageText', { chat_id: chatId, message_id: cq.message.message_id, text, reply_markup: kb });
  }
  if (data.startsWith('zk:')) {
    const chatId = cq.message.chat.id;
    const last = await zkLast(env, chatId);
    if (data.startsWith('zk:g:')) {
      const grp = data.slice(5);
      if (!last) return sendText(env, chatId, t(lang).zkAsk);
      return tg(env, 'editMessageText', { chat_id: chatId, message_id: cq.message.message_id, text: zkPreview(lang, last, grp), reply_markup: zkKeyboard(lang, grp) });
    }
    const st = ZK.find((x) => x.id === data.slice(3));
    if (!st || !last) return sendText(env, chatId, t(lang).zkAsk);
    return tg(env, 'editMessageText', { chat_id: chatId, message_id: cq.message.message_id, text: st.fn(last), reply_markup: zkKeyboard(lang, st.grp) });
  }
  if (data.startsWith('tbrm:')) {
    const chatId = cq.message.chat.id;
    const v = data.slice(5);
    const st = await tasbihGet(env, chatId);
    let note;
    if (v === 'off') {
      await run(env, 'UPDATE tasbih SET remind_hm = NULL WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, chatId);
      note = t(lang).tbRemindOff;
    } else {
      const hm = v.slice(0, 2) + ':' + v.slice(2);
      await run(env, 'UPDATE tasbih SET remind_hm = ? WHERE bot_key = ? AND chat_id = ?', hm, env.BOT_KEY, chatId);
      note = t(lang).tbRemindSet(hm);
    }
    return tg(env, 'editMessageText', { chat_id: chatId, message_id: cq.message.message_id, text: tasbihText(lang, st) + '\n\n' + note, reply_markup: tasbihKb(lang) });
  }
  if (data.startsWith('mv:')) {
    const parts = data.split(':');
    const type = parts[1] === 'tv' ? 'tv' : 'movie';
    const id = Number(parts[2]) || 0;
    if (!id) return null;
    let o = null;
    try { o = await mvDetails(env, type, id, lang); } catch (e) { o = null; }
    if (!o) return sendText(env, cq.message.chat.id, t(lang).mvBusy);
    return sendText(env, cq.message.chat.id, mvCard(t(lang), lang, o), mvKb(t(lang), o));
  }
  if (data === 'lang') {
    const next = lang === 'ar' ? 'en' : 'ar';
    await run(env, 'UPDATE users SET lang = ? WHERE bot_key = ? AND chat_id = ?', next, env.BOT_KEY, cq.message.chat.id);
    return sendText(env, cq.message.chat.id, t(next).langSet);
  }
  return null;
}

/* ---------------- group support bot (kind: 'support') ---------------- */
// Watches the groups it is admin in and reports to the person who added it:
// every join (and who caused it), forced adds, the bot being moved or removed,
// and a daily summary. Everything goes to the admin in private.

const SUP = {
  ar: {
    welcome: () => `أهلاً 👋

أنا بوت دعم الجروبات.

ضيّفني في جروبك وخلّيني أدمن، وأنا هبعتلك هنا في الخاص:
• 🔔 تنبيه فوري كل ما عضو جديد يدخل: مين ضافه، بياناته، وبيانات الجروب وصلاحياتي
• ⚠️ تنبيه لو حد ضاف عضو بالإجبار
• 🔁 تنبيه لو حد ضيّفني في جروب تاني أو شالني من جروب
• 📅 ملخص يومي بكل اللي حصل

أوامر: /stats /groups /lang`,
    help: `ابعت /stats للأرقام، و/groups لقائمة الجروبات اللي أنا فيها.`,
    stats: (d) => `📊 الأرقام عندي لحد دلوقتي:

👥 مستخدمين شفتهم: ${d.users}
💬 محادثات: ${d.chats}
📌 جروبات: ${d.groups}

آخر ٢٤ ساعة: ${d.joins} داخل، ${d.lefts} خارج، ${d.forced} إضافة بالإجبار.`,
    groups: (list) => list.length
      ? `📌 الجروبات اللي أنا فيها:\n\n${list.join('\n')}`
      : 'أنا مش في أي جروب لسه. ضيّفني في جروب وخلّيني أدمن.',
    groupLine: (g) => `• ${g.title} — ${g.chat_id} — ${g.members} عضو`,
    added: (d) => `✅ ضيّفتني في جروب جديد

📌 معلومات المجموعة:
• الاسم: ${d.title}
• الآيدي: ${d.chat_id}
• المعرف: ${d.username}
• الأعضاء: ${d.members}
• صلاحياتي: ${d.perms}

👤 اللي ضافني: ${d.actor}

من دلوقتي أي عضو جديد يدخل، هبعتلك هنا على طول.`,
    moved: (d) => `🔁 اتحطيت في جروب تاني

📌 معلومات المجموعة:
• الاسم: ${d.title}
• الآيدي: ${d.chat_id}
• المعرف: ${d.username}
• الأعضاء: ${d.members}
• صلاحياتي: ${d.perms}

👤 اللي ضافني: ${d.actor}`,
    removed: (d) => `⚠️ شالوني من جروب

📌 ${d.title} — ${d.chat_id}

من دلوقتي مش هبعتلك تنبيهات من الجروب ده.`,
    joined: (d) => `🆕 عضو جديد دخل الجروب

📌 معلومات المجموعة:
• الاسم: ${d.title}
• الآيدي: ${d.chat_id}
• الأعضاء: ${d.members}

👤 العضو الجديد:
• الاسم: ${d.name}
• المعرف: ${d.username}
• الآيدي: ${d.id}
• اللغة: ${d.lang}

➕ اللي ضافه: ${d.actor}`,
    joinedSelf: (d) => `🚪 عضو دخل بنفسه

📌 معلومات المجموعة:
• الاسم: ${d.title}
• الآيدي: ${d.chat_id}
• الأعضاء: ${d.members}

👤 العضو:
• الاسم: ${d.name}
• المعرف: ${d.username}
• الآيدي: ${d.id}
• اللغة: ${d.lang}`,
    forced: (d) => `⚠️ عضو اتحط بالإجبار

📌 معلومات المجموعة:
• الاسم: ${d.title}
• الآيدي: ${d.chat_id}
• الأعضاء: ${d.members}

👤 العضو:
• الاسم: ${d.name}
• المعرف: ${d.username}
• الآيدي: ${d.id}
• اللغة: ${d.lang}

➕ اللي ضافه: ${d.actor}
❗️ العضو ما دخلش بنفسه — حد ضافه من غير موافقته.`,
    left: (d) => `🚪 عضو خرج من الجروب

📌 ${d.title} — ${d.chat_id}
👤 ${d.name} — ${d.id}
👥 الأعضاء دلوقتي: ${d.members}`,
    needDm: (u) => `تم ✅ هبعتلك التنبيهات في الخاص، بس لازم تشغّلني هناك الأول: @${u}`,
    needAdmin: (u) => `خلّيني أدمن عشان أقدر أشوف مين بيضيف مين: @${u}`,
    summary: (d) => `📅 ملخص يوم ${d.date}

📌 جروبات: ${d.groups}
🆕 أعضاء جداد: ${d.joins}
⚠️ إضافة بالإجبار: ${d.forced}
🚪 خرجوا: ${d.lefts}
👥 مستخدمين شفتهم: ${d.users}
💬 محادثات: ${d.chats}

${d.perGroup}`,
    dm: 'لا يوجد',
    plainMember: 'عضو عادي (مش أدمن)',
    lang: 'اللغة',
  },
  en: {
    welcome: () => `Hi 👋

I'm the group support bot.

Add me to your group and make me an admin, and I'll message you here privately:
• 🔔 an instant alert on every new member: who added them, their details, the group's details and my permissions
• ⚠️ an alert when someone force-adds a member
• 🔁 an alert when someone moves me to another group or removes me
• 📅 a daily summary of everything that happened

Commands: /stats /groups /lang`,
    help: `Send /stats for the numbers, /groups for the list of groups I'm in.`,
    stats: (d) => `📊 The numbers so far:

👥 users I've seen: ${d.users}
💬 chats: ${d.chats}
📌 groups: ${d.groups}

Last 24h: ${d.joins} joined, ${d.lefts} left, ${d.forced} forced adds.`,
    groups: (list) => list.length
      ? `📌 Groups I'm in:\n\n${list.join('\n')}`
      : "I'm not in any group yet. Add me to a group and make me an admin.",
    groupLine: (g) => `• ${g.title} — ${g.chat_id} — ${g.members} members`,
    added: (d) => `✅ You added me to a new group

📌 Group details:
• Name: ${d.title}
• ID: ${d.chat_id}
• Username: ${d.username}
• Members: ${d.members}
• My permissions: ${d.perms}

👤 Added by: ${d.actor}

From now on I'll message you here on every new member.`,
    moved: (d) => `🔁 I was added to another group

📌 Group details:
• Name: ${d.title}
• ID: ${d.chat_id}
• Username: ${d.username}
• Members: ${d.members}
• My permissions: ${d.perms}

👤 Added by: ${d.actor}`,
    removed: (d) => `⚠️ I was removed from a group

📌 ${d.title} — ${d.chat_id}

I won't send you alerts from that group any more.`,
    joined: (d) => `🆕 A new member joined

📌 Group details:
• Name: ${d.title}
• ID: ${d.chat_id}
• Members: ${d.members}

👤 New member:
• Name: ${d.name}
• Username: ${d.username}
• ID: ${d.id}
• Language: ${d.lang}

➕ Added by: ${d.actor}`,
    joinedSelf: (d) => `🚪 A member joined on their own

📌 Group details:
• Name: ${d.title}
• ID: ${d.chat_id}
• Members: ${d.members}

👤 Member:
• Name: ${d.name}
• Username: ${d.username}
• ID: ${d.id}
• Language: ${d.lang}`,
    forced: (d) => `⚠️ A member was force-added

📌 Group details:
• Name: ${d.title}
• ID: ${d.chat_id}
• Members: ${d.members}

👤 Member:
• Name: ${d.name}
• Username: ${d.username}
• ID: ${d.id}
• Language: ${d.lang}

➕ Added by: ${d.actor}
❗️ They didn't join by themselves — someone added them without asking.`,
    left: (d) => `🚪 A member left the group

📌 ${d.title} — ${d.chat_id}
👤 ${d.name} — ${d.id}
👥 Members now: ${d.members}`,
    needDm: (u) => `Done ✅ I'll send the alerts privately, but I need you to start me there first: @${u}`,
    needAdmin: (u) => `Make me an admin so I can see who adds whom: @${u}`,
    summary: (d) => `📅 Daily summary for ${d.date}

📌 groups: ${d.groups}
🆕 new members: ${d.joins}
⚠️ forced adds: ${d.forced}
🚪 left: ${d.lefts}
👥 users I've seen: ${d.users}
💬 chats: ${d.chats}

${d.perGroup}`,
    dm: 'none',
    plainMember: 'plain member (not admin)',
    lang: 'language',
  },
};

function sup(lang) { return SUP[lang] || SUP.en; }

function supHandle(name, username, id) {
  const u = username ? '@' + username : null;
  return { name: name || '—', username: u || null, id };
}

function supPerson(lang, p) {
  const S = sup(lang);
  const bits = [p.name || '—'];
  bits.push(p.username ? p.username : S.dm);
  bits.push(String(p.id));
  return bits.join(' — ');
}

function supPerms(lang, m) {
  const ar = lang === 'ar';
  const p = [];
  if (!m || m.status === 'member' || m.status === 'restricted') return sup(lang).plainMember;
  if (m.can_manage_chat) p.push(ar ? 'إدارة الجروب' : 'manage chat');
  if (m.can_delete_messages) p.push(ar ? 'حذف رسائل' : 'delete messages');
  if (m.can_restrict_members) p.push(ar ? 'حظر أعضاء' : 'ban members');
  if (m.can_invite_users) p.push(ar ? 'دعوة أعضاء' : 'invite users');
  if (m.can_pin_messages) p.push(ar ? 'تثبيت' : 'pin messages');
  if (m.can_promote_members) p.push(ar ? 'ترقية أعضاء' : 'promote members');
  if (m.can_change_info) p.push(ar ? 'تعديل معلومات الجروب' : 'edit group info');
  if (!p.length) return ar ? 'أدمن من غير صلاحيات زيادة' : 'admin without extra rights';
  return p.join(ar ? '، ' : ', ');
}

function supLangName(code) {
  const c = String(code || '').toLowerCase();
  if (!c) return '—';
  return c;
}

async function supChatRow(env, chatId) {
  return q1(env, 'SELECT * FROM grp_chats WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, chatId);
}

async function supSaveChat(env, chat, extra = {}) {
  const now = Date.now();
  const row = await supChatRow(env, chat.id);
  const addedBy = extra.added_by != null ? extra.added_by : (row ? row.added_by : null);
  const active = extra.active != null ? extra.active : 1;
  await run(env,
    'INSERT INTO grp_chats (bot_key, chat_id, title, username, members, added_by, added_at, last_seen, active) VALUES (?,?,?,?,?,?,?,?,?) ' +
    'ON CONFLICT(bot_key,chat_id) DO UPDATE SET title = excluded.title, username = excluded.username, members = excluded.members, ' +
    'added_by = COALESCE(excluded.added_by, grp_chats.added_by), last_seen = excluded.last_seen, active = excluded.active',
    env.BOT_KEY, chat.id, chat.title || '', chat.username || '', chat.members || 0,
    addedBy, row ? row.added_at : now, now, active);
}

async function supSeenUser(env, u) {
  if (!u || !u.id) return;
  const now = Date.now();
  await run(env,
    'INSERT INTO grp_users (bot_key, user_id, name, username, lang, first_seen, last_seen) VALUES (?,?,?,?,?,?,?) ' +
    'ON CONFLICT(bot_key,user_id) DO UPDATE SET name = excluded.name, username = excluded.username, lang = excluded.lang, last_seen = excluded.last_seen',
    env.BOT_KEY, u.id, [u.first_name, u.last_name].filter(Boolean).join(' ') || '', u.username || '', u.language_code || '', now, now);
}

async function supLog(env, chatId, kind, userId, actorId) {
  await run(env, 'INSERT INTO grp_events (bot_key, chat_id, ts, kind, user_id, actor_id) VALUES (?,?,?,?,?,?)',
    env.BOT_KEY, chatId, Date.now(), kind, userId || null, actorId || null);
}

async function supCount(env, sql, ...args) {
  const r = await q1(env, sql, ...args);
  return (r && r.n) || 0;
}

async function supStats(env) {
  const users = await supCount(env, 'SELECT COUNT(*) AS n FROM grp_users WHERE bot_key = ?', env.BOT_KEY);
  const chats = await supCount(env, 'SELECT COUNT(*) AS n FROM grp_chats WHERE bot_key = ?', env.BOT_KEY);
  const groups = await supCount(env, 'SELECT COUNT(*) AS n FROM grp_chats WHERE bot_key = ? AND active = 1', env.BOT_KEY);
  const since = Date.now() - 24 * 3600 * 1000;
  const joins = await supCount(env, "SELECT COUNT(*) AS n FROM grp_events WHERE bot_key = ? AND kind IN ('join','forced') AND ts >= ?", env.BOT_KEY, since);
  const lefts = await supCount(env, "SELECT COUNT(*) AS n FROM grp_events WHERE bot_key = ? AND kind = 'leave' AND ts >= ?", env.BOT_KEY, since);
  const forced = await supCount(env, "SELECT COUNT(*) AS n FROM grp_events WHERE bot_key = ? AND kind = 'forced' AND ts >= ?", env.BOT_KEY, since);
  return { users, chats, groups, joins, lefts, forced };
}

async function supStatsText(env, lang) {
  const d = await supStats(env);
  return sup(lang).stats(d);
}

async function supGroupsText(env, lang) {
  const rows = (await q(env, 'SELECT * FROM grp_chats WHERE bot_key = ? AND active = 1 ORDER BY last_seen DESC', env.BOT_KEY)).results || [];
  const S = sup(lang);
  return S.groups(rows.map(g => S.groupLine({ title: g.title || '—', chat_id: g.chat_id, members: g.members || 0 })));
}

async function supGroupInfo(env, chatId) {
  let info = {};
  try {
    const r = await tg(env, 'getChat', { chat_id: chatId });
    if (r.ok) info = r.result || {};
  } catch (e) { info = {}; }
  let members = 0;
  try {
    const c = await tg(env, 'getChatMemberCount', { chat_id: chatId });
    if (c.ok) members = c.result || 0;
  } catch (e) { members = 0; }
  return { id: chatId, title: info.title || '', username: info.username || '', members };
}

function supActorLang(actor) {
  return String((actor && actor.language_code) || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

// Deliver to the admin in private. If they never started the bot, say so in the group instead.
async function supToAdmin(env, benv, adminId, chatId, text, lang) {
  const r = await sendText(benv, adminId, text);
  if (r && r.ok) return true;
  const S = sup(lang);
  const u = benv.BOT_USERNAME || '';
  const kb = u ? { inline_keyboard: [[{ text: lang === 'ar' ? 'شغّلني في الخاص' : 'Start me privately', url: `https://t.me/${u}?start=grp` }]] } : null;
  await sendText(benv, chatId, S.needDm(u), kb);
  return false;
}

async function supportOnMyChatMember(env, upd) {
  const chat = upd.chat || {};
  const nm = upd.new_chat_member || {};
  const om = upd.old_chat_member || {};
  const actor = upd.from || {};
  const inNow = ['member', 'administrator', 'creator'].includes(nm.status) || (nm.status === 'restricted' && nm.is_member);
  const wasIn = ['member', 'administrator', 'creator'].includes(om.status) || (om.status === 'restricted' && om.is_member);
  try {
    await bump(env, 'mycm_type_' + String(chat.type || 'none'));
    await bump(env, 'mycm_new_' + String(nm.status || 'none'));
    await bump(env, 'mycm_old_' + String(om.status || 'none'));
  } catch (e) { console.log('diag_bump_error', String(e && e.message)); }
  if (chat.type !== 'group' && chat.type !== 'supergroup') return null;
  const lang = supActorLang(actor);
  const S = sup(lang);

  if (inNow && !wasIn) {
    const info = await supGroupInfo(env, chat.id);
    await supSaveChat(env, info, { added_by: actor.id || null, active: 1 });
    await bump(env, 'group_add');
    await supLog(env, chat.id, 'group_add', null, actor.id);
    const d = {
      title: info.title || chat.title || '—',
      chat_id: chat.id,
      username: info.username ? '@' + info.username : S.dm,
      members: info.members,
      perms: supPerms(lang, nm),
      actor: supPerson(lang, supHandle([actor.first_name, actor.last_name].filter(Boolean).join(' '), actor.username, actor.id)),
    };
    const known = await supCount(env, 'SELECT COUNT(*) AS n FROM grp_events WHERE bot_key = ? AND chat_id = ? AND kind = ?', env.BOT_KEY, chat.id, 'group_add');
    const body = known > 1 ? S.moved(d) : S.added(d);
    if (actor.id) await supToAdmin(env, env, actor.id, chat.id, body, lang);
    if (nm.status !== 'administrator' && nm.status !== 'creator') {
      await sendText(env, chat.id, S.needAdmin(env.BOT_USERNAME || ''));
    }
    return null;
  }

  if (!inNow && wasIn) {
    const row = await supChatRow(env, chat.id);
    await supSaveChat(env, { id: chat.id, title: (row && row.title) || chat.title || '', username: (row && row.username) || chat.username || '', members: 0 }, { active: 0 });
    await bump(env, 'group_left');
    await supLog(env, chat.id, 'group_left', null, actor.id);
    const admin = (row && row.added_by) || actor.id;
    if (admin) {
      await supToAdmin(env, env, admin, chat.id, S.removed({ title: (row && row.title) || chat.title || '—', chat_id: chat.id }), lang);
    }
    return null;
  }
  return null;
}

async function supportOnChatMember(env, upd) {
  const chat = upd.chat || {};
  const nm = upd.new_chat_member || {};
  const om = upd.old_chat_member || {};
  const actor = upd.from || {};
  const member = nm.user || om.user || {};
  if (chat.type !== 'group' && chat.type !== 'supergroup') return null;
  if (!member.id) return null;
  const inNow = ['member', 'administrator', 'creator'].includes(nm.status) || (nm.status === 'restricted' && nm.is_member);
  const wasIn = ['member', 'administrator', 'creator'].includes(om.status) || (om.status === 'restricted' && om.is_member);
  const row = await supChatRow(env, chat.id);
  const fallbackAdmin = Number(await getConfig(env, 'owner', 0)) || null;
  const lang = row && row.added_by
    ? (((await q1(env, 'SELECT lang FROM users WHERE bot_key = ? AND chat_id = ?', env.BOT_KEY, row.added_by)) || {}).lang || supActorLang(actor))
    : supActorLang(actor);
  const S = sup(lang);
  const admin = (row && row.added_by) || fallbackAdmin;

  if (inNow && !wasIn) {
    const info = await supGroupInfo(env, chat.id);
    if (info.title) await supSaveChat(env, info, {});
    await supSeenUser(env, member);
    const selfJoin = !actor.id || actor.id === member.id;
    const forced = !selfJoin && !member.is_bot;
    await supLog(env, chat.id, forced ? 'forced' : 'join', member.id, actor.id);
    await bump(env, forced ? 'force_add' : 'join');
    if (!admin) return null;
    const d = {
      title: info.title || (row && row.title) || '—',
      chat_id: chat.id,
      members: info.members || (row && row.members) || 0,
      name: ([member.first_name, member.last_name].filter(Boolean).join(' ') || '—') + (member.is_bot ? ' 🤖' : ''),
      username: member.username ? '@' + member.username : S.dm,
      id: member.id,
      lang: supLangName(member.language_code),
      actor: supPerson(lang, supHandle([actor.first_name, actor.last_name].filter(Boolean).join(' '), actor.username, actor.id)),
    };
    const body = forced ? S.forced(d) : (selfJoin ? S.joinedSelf(d) : S.joined(d));
    return await supToAdmin(env, env, admin, chat.id, body, lang);
  }

  if (!inNow && wasIn) {
    const info = await supGroupInfo(env, chat.id);
    if (info.title) await supSaveChat(env, info, {});
    await supLog(env, chat.id, 'leave', member.id, actor.id);
    await bump(env, 'leave');
    if (!admin) return null;
    const d = {
      title: info.title || (row && row.title) || '—',
      chat_id: chat.id,
      members: info.members || 0,
      name: ([member.first_name, member.last_name].filter(Boolean).join(' ') || '—') + (member.is_bot ? ' 🤖' : ''),
      id: member.id,
    };
    return await supToAdmin(env, env, admin, chat.id, S.left(d), lang);
  }
  return null;
}

async function supportDm(env, chatId, user, lang, text) {
  const S = sup(lang);
  if (!(await getConfig(env, 'owner', ''))) await setConfig(env, 'owner', chatId);
  if (/^\/stats/.test(text)) return sendText(env, chatId, await supStatsText(env, lang));
  if (/^\/groups/.test(text)) return sendText(env, chatId, await supGroupsText(env, lang));
  return sendText(env, chatId, S.help);
}

// One message per admin per day, listing every group they added me to.
async function supportDailySummary(env) {
  const bots = (await q(env, "SELECT * FROM bots WHERE enabled = 1 AND kind = 'support'")).results || [];
  let sent = 0;
  const since = Date.now() - 24 * 3600 * 1000;
  const day = todayUTC();
  for (const bot of bots) {
    const benv = botEnv(env, bot);
    if ((await getConfig(benv, 'summary_day', '')) === day) continue;
    const chats = (await q(env, 'SELECT * FROM grp_chats WHERE bot_key = ? AND active = 1', bot.key)).results || [];
    if (!chats.length) continue;
    const byAdmin = new Map();
    for (const c of chats) {
      if (!c.added_by) continue;
      const k = String(c.added_by);
      if (!byAdmin.has(k)) byAdmin.set(k, []);
      byAdmin.get(k).push(c);
    }
    const users = await supCount(benv, 'SELECT COUNT(*) AS n FROM grp_users WHERE bot_key = ?', bot.key);
    const chatCount = await supCount(benv, 'SELECT COUNT(*) AS n FROM grp_chats WHERE bot_key = ?', bot.key);
    for (const [admin, list] of byAdmin) {
      const urow = await q1(env, 'SELECT lang FROM users WHERE bot_key = ? AND chat_id = ?', bot.key, Number(admin));
      const lang = (urow && urow.lang) || bot.lang || 'ar';
      const S = sup(lang);
      let joins = 0, lefts = 0, forced = 0;
      const lines = [];
      for (const c of list) {
        const j = await supCount(benv, "SELECT COUNT(*) AS n FROM grp_events WHERE bot_key = ? AND chat_id = ? AND kind = 'join' AND ts >= ?", bot.key, c.chat_id, since);
        const f = await supCount(benv, "SELECT COUNT(*) AS n FROM grp_events WHERE bot_key = ? AND chat_id = ? AND kind = 'forced' AND ts >= ?", bot.key, c.chat_id, since);
        const l = await supCount(benv, "SELECT COUNT(*) AS n FROM grp_events WHERE bot_key = ? AND chat_id = ? AND kind = 'leave' AND ts >= ?", bot.key, c.chat_id, since);
        joins += j; forced += f; lefts += l;
        lines.push(lang === 'ar'
          ? `• ${c.title || c.chat_id}: +${j + f} / -${l}`
          : `• ${c.title || c.chat_id}: +${j + f} / -${l}`);
      }
      const body = S.summary({ date: day, groups: list.length, joins: joins + forced, forced, lefts, users, chats: chatCount, perGroup: lines.join('\n') });
      const r = await sendText(benv, Number(admin), body);
      if (r && r.ok) sent++;
    }
    await setConfig(benv, 'summary_day', day);
    await bump(benv, 'summary_sent');
  }
  return sent;
}

async function handleUpdate(env, update) {
  try {
    if (env.BOT_KIND === 'support') {
      const kindOf = update.chat_member ? 'chat_member' : update.my_chat_member ? 'my_chat_member' : update.message ? 'message' : update.callback_query ? 'callback' : 'other';
      try { await bump(env, 'upd_' + kindOf); } catch (e) { console.log('bump_error', String(e && e.message)); }
    }
    if (update.chat_member) return await supportOnChatMember(env, update.chat_member);
    if (update.my_chat_member) return await supportOnMyChatMember(env, update.my_chat_member);
    if (update.message) return await onMessage(env, update.message);
    if (update.callback_query) {
      await tg(env, 'answerCallbackQuery', { callback_query_id: update.callback_query.id });
      return await onCallback(env, update.callback_query);
    }
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 300);
    console.log('update_error', msg);
    try { await setConfig(env, 'last_error', Date.now() + ' ' + msg); } catch (e2) { console.log('err_save_failed', String(e2 && e2.message)); }
  }
}

async function statsText(env) {
  const day = todayUTC();
  const c = await readCounters(env, day);
  const totalUsers = (await q1(env, 'SELECT COUNT(*) AS n FROM users WHERE bot_key = ?', env.BOT_KEY))?.n || 0;
  const activeToday = (await q1(env, 'SELECT COUNT(*) AS n FROM users WHERE bot_key = ? AND day = ? AND day_count > 0', env.BOT_KEY, day))?.n || 0;
  const allTime = (await q1(env, 'SELECT SUM(n) AS n FROM counters WHERE bot_key = ?', env.BOT_KEY))?.n || 0;
  return [
    `bot: ${env.BOT_KEY} (${env.BOT_KIND})`,
    `users total: ${totalUsers}`,
    `users active today: ${activeToday}`,
    `starts today: ${c.start || 0}`,
    `answers today: ${c.ans || 0}`,
    `downloads today: ${c.dl || 0}`,
    `tiktok today: ${c.dl_tiktok || 0}`,
    `x today: ${c.dl_x || 0}`,
    `quota blocks today: ${c.quota_block || 0}`,
    `referrals today: ${c.referral || 0}`,
    `sponsor impressions today: ${c.sponsor_impr || 0}`,
    `sponsor clicks today: ${c.sponsor_click || 0}`,
    `all counters all time: ${allTime}`,
  ].join('\n');
}

/* ---------------- http surface ---------------- */
function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), { status, headers: { 'content-type': 'application/json' } });
}

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function hookSecret(env, key) {
  return sha256hex('wh:' + (env.SETUP_KEY || '') + ':' + key).then(h => h.slice(0, 40));
}

async function loadBot(env, key) {
  return q1(env, 'SELECT * FROM bots WHERE key = ? AND enabled = 1', key);
}

function botEnv(env, bot) {
  return Object.assign({}, env, {
    BOT_KEY: bot.key,
    BOT_TOKEN: bot.token,
    BOT_USERNAME: bot.username || '',
    BOT_KIND: bot.kind || 'saver',
    BOT_LANG: bot.lang || 'en',
  });
}

async function registerBot(env, { key, token, kind, lang, name }) {
  await run(env,
    'INSERT INTO bots (key, token, kind, lang, name, enabled, created_at) VALUES (?,?,?,?,?,1,?) ' +
    'ON CONFLICT(key) DO UPDATE SET token = excluded.token, kind = excluded.kind, lang = excluded.lang, name = excluded.name, enabled = 1',
    key, token, kind || 'saver', lang || 'en', name || key, Date.now());
  const benv = Object.assign({}, env, { BOT_KEY: key, BOT_TOKEN: token, BOT_KIND: kind || 'saver', BOT_LANG: lang || 'en' });
  const me = await tg(benv, 'getMe', {});
  if (me.ok) await run(env, 'UPDATE bots SET username = ? WHERE key = ?', me.result.username || '', key);
  return { key, username: me.ok ? me.result.username : null };
}

async function setHook(env, key, origin, drop = true) {
  const bot = await loadBot(env, key);
  if (!bot) throw new Error('unknown bot ' + key);
  const secret = await hookSecret(env, key);
  const benv = botEnv(env, bot);
  const allowed = (bot.kind === 'support')
    ? ['message', 'callback_query', 'chat_member', 'my_chat_member']
    : ['message', 'callback_query'];
  const hook = await tg(benv, 'setWebhook', {
    url: origin + '/hook/' + key,
    secret_token: secret,
    allowed_updates: allowed,
    drop_pending_updates: drop !== false,
  });
  return { ok: hook.ok, description: hook.description || null, url: origin + '/hook/' + key };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/health') {
      const bots = (await q(env, 'SELECT key, kind, lang, username FROM bots WHERE enabled = 1')).results || [];
      const users = (await q(env, 'SELECT bot_key, COUNT(*) AS n FROM users GROUP BY bot_key')).results || [];
      const day = todayUTC();
      const today = (await q(env, 'SELECT bot_key, metric, n FROM counters WHERE day = ?', day)).results || [];
      const byBot = {};
      for (const b of bots) byBot[b.key] = { ...b, users: 0, today: {} };
      for (const u of users) if (byBot[u.bot_key]) byBot[u.bot_key].users = u.n;
      for (const c of today) if (byBot[c.bot_key]) byBot[c.bot_key].today[c.metric] = c.n;
      return json({ ok: true, version: VERSION, day, bots: Object.values(byBot) });
    }

    if (p === '/admin/bot') {
      if (!env.SETUP_KEY || url.searchParams.get('key') !== env.SETUP_KEY) return json({ ok: false, error: 'forbidden' }, 403);
      const key = url.searchParams.get('bot');
      const token = url.searchParams.get('token');
      if (!key || !token) return json({ ok: false, error: 'bot and token required' }, 400);
      const reg = await registerBot(env, {
        key, token,
        kind: url.searchParams.get('kind') || 'saver',
        lang: url.searchParams.get('lang') || 'en',
        name: url.searchParams.get('name') || key,
      });
      const hook = await setHook(env, key, url.origin, url.searchParams.get('drop') !== '0');
      return json({ ok: hook.ok, bot: reg, hook });
    }

    // One-time token intake used while wiring new bots: a token can go from the
    // browser page that holds it straight into the bots table, never through a
    // transcript. Gated by a random value in config ('_sys','intake_key').
    if (p === '/intake/token') {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'content-type': 'application/json' };
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      const gate = await q1(env, "SELECT v FROM config WHERE bot_key = '_sys' AND k = 'intake_key'");
      const given = url.searchParams.get('k') || '';
      if (!gate || !gate.v || given !== gate.v) return new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status: 403, headers: cors });
      let body = {};
      try { body = await request.json(); } catch (e) { body = {}; }
      const key = String(body.key || '').replace(/[^a-z0-9-]/gi, '').slice(0, 32);
      const token = String(body.token || '');
      if (!key || !/^[0-9]{6,12}:[A-Za-z0-9_-]{30,}$/.test(token)) {
        return new Response(JSON.stringify({ ok: false, error: 'bad input' }), { status: 400, headers: cors });
      }
      const reg = await registerBot(env, { key, token, kind: String(body.kind || 'saver'), lang: String(body.lang || 'ar'), name: String(body.name || key) });
      const hook = await setHook(env, key, url.origin);
      const saved = await loadBot(env, key);
      const benv = botEnv(env, saved);
      const done = {};
      if (body.about) done.short = await tg(benv, 'setMyShortDescription', { short_description: String(body.about).slice(0, 120) });
      if (body.desc) done.desc = await tg(benv, 'setMyDescription', { description: String(body.desc).slice(0, 512) });
      if (body.cmds) done.cmds = await tg(benv, 'setMyCommands', { commands: body.cmds });
      return new Response(JSON.stringify({
        ok: !!hook.ok,
        bot: reg,
        hook_ok: hook.ok,
        hook_desc: hook.description || null,
        short: done.short ? done.short.ok : null,
        desc: done.desc ? done.desc.ok : null,
        cmds: done.cmds ? done.cmds.ok : null,
      }), { status: 200, headers: cors });
    }

    if (p === '/admin/probe') {
      if (!env.SETUP_KEY || url.searchParams.get('key') !== env.SETUP_KEY) return json({ ok: false, error: 'forbidden' }, 403);
      const token = url.searchParams.get('token');
      if (!token) return json({ ok: false, error: 'token required' }, 400);
      const penv = Object.assign({}, env, { BOT_TOKEN: token });
      const me = await tg(penv, 'getMe', {});
      const wh = await tg(penv, 'getWebhookInfo', {});
      const out = {
        ok: true,
        me: me.ok ? {
          id: me.result.id, username: me.result.username, first_name: me.result.first_name,
          can_join_groups: me.result.can_join_groups,
          can_read_all_group_messages: me.result.can_read_all_group_messages,
        } : { error: me.description },
        webhook: wh.ok ? {
          url: wh.result.url || '', pending: wh.result.pending_update_count || 0,
          last_error: wh.result.last_error_message || '', allowed: wh.result.allowed_updates || null,
        } : { error: wh.description },
      };
      return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
    }

    if (p === '/admin/summary') {
      if (!env.SETUP_KEY || url.searchParams.get('key') !== env.SETUP_KEY) return json({ ok: false, error: 'forbidden' }, 403);
      const sent = await supportDailySummary(env);
      return new Response(JSON.stringify({ ok: true, sent }), { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
    }

    if (p === '/setup') {
      if (!env.SETUP_KEY || url.searchParams.get('key') !== env.SETUP_KEY) return json({ ok: false, error: 'forbidden' }, 403);
      const key = url.searchParams.get('bot');
      if (!key) return json({ ok: false, error: 'bot required' }, 400);
      return json(await setHook(env, key, url.origin));
    }

    if (p.startsWith('/c/')) {
      const key = p.slice(3);
      const bot = await loadBot(env, key);
      if (!bot) return new Response('unknown bot', { status: 404 });
      const benv = botEnv(env, bot);
      await bump(benv, 'sponsor_click');
      const target = await getConfig(benv, 'sponsor_url', '');
      if (!/^https?:\/\//.test(target)) return new Response('no sponsor link set', { status: 404 });
      return Response.redirect(target, 302);
    }

    if (p.startsWith('/hook/')) {
      const key = p.slice(6);
      const bot = await loadBot(env, key);
      if (!bot) return json({ ok: false, error: 'unknown bot' }, 404);
      const benv = botEnv(env, bot);
      const secret = await hookSecret(env, key);
      if (env.SETUP_KEY && (request.headers.get('x-telegram-bot-api-secret-token') || '') !== secret) {
        return json({ ok: false, error: 'bad secret' }, 403);
      }
      if (!benv.BOT_USERNAME) {
        const me = await tg(benv, 'getMe', {});
        if (me.ok) {
          benv.BOT_USERNAME = me.result.username || '';
          await run(env, 'UPDATE bots SET username = ? WHERE key = ?', benv.BOT_USERNAME, key);
        }
      }
      let update = {};
      try { update = await request.json(); } catch (e) { return json({ ok: true, ignored: true }); }
      await handleUpdate(benv, update);
      return json({ ok: true });
    }

    return new Response('bot platform ' + VERSION, { status: 200 });
  },

  async scheduled(event, env) {
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    await run(env, 'DELETE FROM events WHERE ts < ?', cutoff);
    try { await remindPass(env); } catch (e) { console.log('remind_error', String((e && e.message) || e)); }
    try { await movieWatchPass(env); } catch (e) { console.log('watch_error', String((e && e.message) || e)); }
    if (new Date().getUTCHours() >= 6) {
      try { await supportDailySummary(env); } catch (e) { console.log('summary_error', String((e && e.message) || e)); }
    }
  },
};
