/** Arabic (reference). Chess terms follow common Arab federation usage. */
export const ar = {
  // modes
  'mode.2d': 'ثنائي الأبعاد', 'mode.3d': 'ثلاثي الأبعاد', 'mode.toggle': 'بدّل بين 2D و3D',
  'mode.loading3d': 'نُجهّز الطاولة ثلاثية الأبعاد… {pct}%', 'mode.ready3d': 'الطاولة ثلاثية الأبعاد جاهزة',
  'mode.failed3dHint': 'افتح الإعدادات ثم «تشخيص الرسوميات» وانسخ التفاصيل.',
  'mode.failed3d': 'تعذّر تشغيل الرسوميات ثلاثية الأبعاد على هذا الجهاز، وتبقى اللعبة على اللوحة ثنائية الأبعاد.',
  'mode.default': 'العرض المفضّل عند البدء',
  // home
  'home.play': 'العب', 'home.learn': 'تعلّم مجاناً', 'home.online': 'العب أونلاين',
  'home.openings': 'الافتتاحيات والدفاعات', 'home.puzzles': 'الألغاز التكتيكية', 'home.analysis': 'تحليل مباراة',
  'home.free': 'التعلّم في «شطرنج العرب» مجاني دائماً',
  // game
  'game.premove': 'نقلة مسبقة', 'game.premoveSet': 'نقلة مسبقة: {move}', 'game.premoveOff': 'أُلغيت النقلة المسبقة',
  'game.analyze': 'حلّل المباراة', 'game.importTitle': 'استيراد مباراة أو وضع',
  'game.importHint': 'الصق نص PGN لمباراة كاملة، أو FEN لوضع واحد.',
  'game.importBad': 'لم أفهم النص: تأكد أنه PGN أو FEN صحيح.',
  'game.copyFen': 'نسخ الوضع (FEN)', 'game.fenCopied': 'نُسخ الوضع بصيغة FEN',
  'game.opening': 'الافتتاح: {name}',
  // puzzles
  'pz.title': 'الألغاز التكتيكية', 'pz.yourMove': 'دورك: {side} يلعب', 'pz.findBest': 'جد أفضل نقلة',
  'pz.correct': 'أحسنت! استمر', 'pz.solved': 'حُلّ اللغز!', 'pz.wrong': 'ليست هذه النقلة',
  'pz.hint': 'تلميح', 'pz.solution': 'الحل', 'pz.next': 'لغز جديد', 'pz.retry': 'حاول مجدداً', 'pz.step': 'النقلة التالية',
  'pz.rating': 'تقييمك: {r}', 'pz.streak': 'سلسلة: {n}', 'pz.puzzleRating': 'تقييم اللغز {r}',
  'pz.hint1': 'انظر إلى هذه القطعة.', 'pz.hint2': 'هذه هي الفكرة.',
  'pz.daily': 'لغز اليوم من Lichess', 'pz.dailyFail': 'لغز اليوم يحتاج اتصالاً بالإنترنت. جرّب الألغاز المحفوظة على جهازك.',
  'pz.loading': 'نحمّل الألغاز…', 'pz.source': 'الألغاز من قاعدة ألغاز Lichess المفتوحة (CC0).',
  'pz.cat.mix': 'منوّعة', 'pz.cat.mate1': 'كش مات في نقلة', 'pz.cat.mate2': 'كش مات في نقلتين', 'pz.cat.mate3': 'كش مات في ثلاث',
  'pz.cat.fork': 'الشوكة', 'pz.cat.pin': 'الربط (التثبيت)', 'pz.cat.skewer': 'السيخ', 'pz.cat.discovered': 'الهجوم المزدوج والكشف',
  'pz.cat.sacrifice': 'التضحية', 'pz.cat.hanging': 'القطعة المعلّقة', 'pz.cat.backrank': 'مات الصف الأخير',
  'pz.cat.deflection': 'الإبعاد والجذب', 'pz.cat.endgame': 'النهايات',
  // openings
  'op.title': 'الافتتاحيات والدفاعات', 'op.ideas': 'الأفكار الأساسية', 'op.planW': 'خطة الأبيض', 'op.planB': 'خطة الأسود',
  'op.traps': 'فخاخ شائعة', 'op.drill': 'تدرّب على هذا الافتتاح', 'op.play': 'العب الوضع ضد محرك العرب', 'op.explore': 'استكشف الخطوط',
  'op.showTrap': 'اعرض الفخ', 'op.drillYour': 'العب نقلة {side} من الكتاب', 'op.drillGood': 'صحيح', 'op.drillWrong': 'ليست نقلة الكتاب. المتوقع: {san}',
  'op.drillDone': 'أتقنت الخط حتى نهايته! يمكنك الآن لعب الوضع ضد محرك العرب.', 'op.drillStart': 'ابدأ',
  'op.book': 'استمرارات الكتاب', 'op.stats': 'إحصاءات Lichess', 'op.statsOffline': 'الإحصاءات الحية تحتاج تسجيل الدخول إلى Lichess والاتصال بالإنترنت. نعرض لك كتاب الافتتاحيات المحفوظ على جهازك.',
  'op.unknown': 'وضع خارج الكتاب', 'op.start': 'الوضع الافتتاحي',
  // analysis
  'an.title': 'تحليل المباراة', 'an.running': 'يحلّل محرك العرب… {done}/{total}', 'an.done': 'اكتمل التحليل',
  'an.accuracy': 'الدقة', 'an.best': 'الأفضل: {san}', 'an.nextMistake': 'الخطأ التالي', 'an.retry': 'أعد المحاولة من هنا',
  'an.retryPrompt': 'جد نقلة أفضل من {san}', 'an.retryGood': 'ممتاز! وجدت نقلة قوية.', 'an.retryBad': 'ليست الأفضل. الأفضل: {san}',
  'an.playFrom': 'العب من هنا', 'an.depth': 'عمق {d}', 'an.import': 'استيراد PGN أو FEN', 'an.noMistakes': 'لا أخطاء أخرى بعد هذه النقلة',
  'an.q.brilliant': 'نقلة بارعة', 'an.q.best': 'ممتازة', 'an.q.good': 'جيدة', 'an.q.inaccuracy': 'غير دقيقة', 'an.q.mistake': 'خطأ', 'an.q.blunder': 'خطأ فادح',
  // online
  'on.title': 'العب أونلاين عبر Lichess', 'on.login': 'سجّل الدخول بحساب Lichess', 'on.logout': 'تسجيل الخروج',
  'on.why': 'العب مباريات حقيقية ضد بشر الآن، على لوحتنا ثنائية أو ثلاثية الأبعاد. الدخول آمن عبر Lichess مباشرة (OAuth)، ولا نرى كلمة مرورك أبداً.',
  'on.speeds': 'يدعم Lichess عبر واجهة اللوحات المباريات السريعة والكلاسيكية والمراسلة. الرصاصة والخاطف قادمة على خوادمنا الخاصة في المرحلة الثانية.',
  'on.seek': 'ابحث عن خصم', 'on.seeking': 'نبحث لك عن خصم…', 'on.cancel': 'إلغاء البحث', 'on.challenge': 'تحدَّ لاعباً بالاسم',
  'on.rated': 'مباراة مصنّفة', 'on.hello': 'أهلاً {name}', 'on.connected': 'متصل بـ Lichess', 'on.reconnecting': 'انقطع الاتصال، نعيد الاتصال…',
  'on.expired': 'انتهت صلاحية الدخول إلى Lichess. سجّل الدخول من جديد.', 'on.rate': 'طلبات كثيرة في وقت قصير. انتظر دقيقة ثم حاول.',
  'on.network': 'لا يوجد اتصال بالإنترنت. اللعب ضد الكمبيوتر ومع صديق يعمل كالمعتاد.', 'on.error': 'رفض Lichess الطلب: {msg}',
  'on.gameStart': 'بدأت المباراة ضد {name}', 'on.drawOffer': 'يعرض خصمك التعادل', 'on.accept': 'أقبل', 'on.decline': 'أرفض',
  'on.chat': 'المحادثة', 'on.send': 'أرسل', 'on.opponentGone': 'غادر خصمك. يمكنك المطالبة بالفوز بعد {s} ثانية.', 'on.claim': 'طالب بالفوز',
  'on.resume': 'مبارياتك الجارية', 'on.challengeIn': 'تحدٍّ من {name} ({tc})', 'on.challengeSent': 'أُرسل التحدي، ننتظر الرد…',
  'on.days': '{n} يوم لكل نقلة', 'on.correspondence': 'مراسلة', 'on.username': 'اسم المستخدم في Lichess',
  'on.loginFail': 'لم يكتمل الدخول إلى Lichess. حاول مرة أخرى.', 'on.loginOk': 'تم الدخول إلى Lichess', 'on.moveFail': 'لم تُرسل النقلة، نعيد المزامنة…',
  'on.abort': 'إلغاء المباراة',
  // settings
  'set.sfx': 'أصوات القطع والساعة', 'set.amb': 'أجواء القاعة', 'set.theme2d': 'ألوان اللوحة ثنائية الأبعاد', 'set.coords': 'إظهار الإحداثيات',
  'set.premove': 'السماح بالنقلة المسبقة', 'set.anim2d': 'حركة القطع في 2D', 'set.language': 'اللغة / Language',
  // nav & home chrome
  'nav.play': 'العب', 'nav.puzzles': 'الألغاز', 'nav.learn': 'تعلّم', 'nav.watch': 'شاهد',
  'nav.players': 'اللاعبون', 'nav.more': 'المزيد', 'nav.settings': 'الإعدادات', 'nav.gallery': 'القاعات والأطقم',
  'nav.account': 'حسابي', 'nav.install': 'ثبّت التطبيق', 'nav.quick': 'لعب سريع ١٠ دقائق', 'nav.bots': 'ضد الكمبيوتر',
  'nav.friend': 'مع صديق على نفس الجهاز', 'nav.resume': 'استكمل مباراتك', 'nav.allPuzzles': 'كل الألغاز',
  'nav.daily': 'لغز اليوم', 'nav.mistakes': 'مراجعة أخطائي', 'nav.openings': 'الافتتاحيات', 'nav.analysis': 'التحليل',
  'nav.coach': 'مدربك الشخصي', 'nav.playersRecord': 'سجل اللاعبين وصفحاتهم', 'nav.import': 'استورد مبارياتك من Lichess وChess.com',
  'nav.challenge': 'تحدَّ لاعباً عبر Lichess', 'home.title': 'العب شطرنج', 'home.start': 'ابدأ اللعب',
  'home.onlineSub': 'ضد بشر حقيقيين عبر Lichess', 'home.botsSub': 'ثمانية مستويات بطابع بشري، حتى محرك العرب كاملاً',
  'home.friend': 'مع صديق', 'home.friendSub': 'على نفس الجهاز، ولكل لاعب صفحته',
  'home.mode2d': '2D تنافسي', 'home.mode3d': '3D طاولة حقيقية', 'home.playersRecord': 'سجل اللاعبين',
  'home.playersSub': 'أخطاء كل لاعب وتصحيحها، ومدربك الشخصي', 'home.install': 'ثبّت التطبيق على جهازك',
  // shared
  'back': 'رجوع', 'close': 'إغلاق', 'white': 'الأبيض', 'black': 'الأسود', 'loading': 'جارٍ التحميل…',
} as const;

export type Dict = { [K in keyof typeof ar]: string };
