/** English dictionary. Keys mirror the Arabic reference dictionary (ar.ts) exactly;
 *  the i18n test fails if a key is missing or extra in either language. */
import type { Dict } from './ar';

export const en: Dict = {
  // modes
  'mode.2d': '2D', 'mode.3d': '3D', 'mode.toggle': 'Switch between 2D and 3D',
  'mode.loading3d': 'Preparing the 3D table… {pct}%', 'mode.ready3d': 'The 3D table is ready',
  'mode.failed3dHint': 'Open Settings, then “Graphics diagnostics”, and copy the details.',
  'mode.failed3d': '3D graphics could not start on this device, so the game stays on the 2D board.',
  'mode.default': 'Preferred view at startup',
  // home
  'home.play': 'Play', 'home.learn': 'Learn for free', 'home.online': 'Play online',
  'home.openings': 'Openings and defenses', 'home.puzzles': 'Tactical puzzles', 'home.analysis': 'Analyze a game',
  'home.free': 'Learning in Arab Chess is always free',
  // game
  'game.premove': 'Premove', 'game.premoveSet': 'Premove: {move}', 'game.premoveOff': 'Premove cancelled',
  'game.analyze': 'Analyze the game', 'game.importTitle': 'Import a game or position',
  'game.importHint': 'Paste PGN text for a full game, or FEN for a single position.',
  'game.importBad': 'I could not understand that text: please check it is valid PGN or FEN.',
  'game.copyFen': 'Copy position (FEN)', 'game.fenCopied': 'Position copied as FEN',
  'game.opening': 'Opening: {name}',
  // puzzles
  'pz.title': 'Tactical puzzles', 'pz.yourMove': 'Your move: {side} to play', 'pz.findBest': 'Find the best move',
  'pz.correct': 'Well done! Keep going', 'pz.solved': 'Puzzle solved!', 'pz.wrong': 'That is not the move',
  'pz.hint': 'Hint', 'pz.solution': 'Solution', 'pz.next': 'New puzzle', 'pz.retry': 'Try again', 'pz.step': 'Next move',
  'pz.rating': 'Your rating: {r}', 'pz.streak': 'Streak: {n}', 'pz.puzzleRating': 'Puzzle rating {r}',
  'pz.hint1': 'Look at this piece.', 'pz.hint2': 'This is the idea.',
  'pz.daily': 'Daily puzzle from Lichess', 'pz.dailyFail': 'The daily puzzle needs an internet connection. Try the puzzles saved on your device.',
  'pz.loading': 'Loading puzzles…', 'pz.source': 'Puzzles from the open Lichess puzzle database (CC0).',
  'pz.cat.mix': 'Mixed', 'pz.cat.mate1': 'Mate in 1', 'pz.cat.mate2': 'Mate in 2', 'pz.cat.mate3': 'Mate in 3',
  'pz.cat.fork': 'Fork', 'pz.cat.pin': 'Pin', 'pz.cat.skewer': 'Skewer', 'pz.cat.discovered': 'Double attack and discovered attack',
  'pz.cat.sacrifice': 'Sacrifice', 'pz.cat.hanging': 'Hanging piece', 'pz.cat.backrank': 'Back-rank mate',
  'pz.cat.deflection': 'Deflection and decoy', 'pz.cat.endgame': 'Endgames',
  // openings
  'op.title': 'Openings and defenses', 'op.ideas': 'Key ideas', 'op.planW': "White's plan", 'op.planB': "Black's plan",
  'op.traps': 'Common traps', 'op.drill': 'Drill this opening', 'op.play': 'Play the position against Arab Engine', 'op.explore': 'Explore the lines',
  'op.showTrap': 'Show the trap', 'op.drillYour': 'Play the book move for {side}', 'op.drillGood': 'Correct', 'op.drillWrong': 'Not the book move. Expected: {san}',
  'op.drillDone': 'You mastered the line to the end! Now you can play the position against Arab Engine.', 'op.drillStart': 'Start',
  'op.book': 'Book continuations', 'op.stats': 'Lichess statistics', 'op.statsOffline': 'Live statistics need a Lichess sign-in and an internet connection. Showing the opening book saved on your device.',
  'op.unknown': 'Out of book', 'op.start': 'Starting position',
  // analysis
  'an.title': 'Game analysis', 'an.running': 'Arab Engine is analyzing… {done}/{total}', 'an.done': 'Analysis complete',
  'an.accuracy': 'Accuracy', 'an.best': 'Best: {san}', 'an.nextMistake': 'Next mistake', 'an.retry': 'Retry from here',
  'an.retryPrompt': 'Find a better move than {san}', 'an.retryGood': 'Excellent! You found a strong move.', 'an.retryBad': 'Not the best. Best: {san}',
  'an.playFrom': 'Play from here', 'an.depth': 'Depth {d}', 'an.import': 'Import PGN or FEN', 'an.noMistakes': 'No more mistakes after this move',
  'an.q.brilliant': 'Brilliant move', 'an.q.best': 'Excellent', 'an.q.good': 'Good', 'an.q.inaccuracy': 'Inaccuracy', 'an.q.mistake': 'Mistake', 'an.q.blunder': 'Blunder',
  // online
  'on.title': 'Play online via Lichess', 'on.login': 'Sign in with your Lichess account', 'on.logout': 'Sign out',
  'on.why': 'Play real games against people now, on our 2D or 3D board. Sign-in is secure, directly through Lichess (OAuth), and we never see your password.',
  'on.speeds': 'Through the Board API, Lichess supports rapid, classical, and correspondence games. Bullet and blitz are coming on our own servers in phase two.',
  'on.seek': 'Find an opponent', 'on.seeking': 'Looking for an opponent…', 'on.cancel': 'Cancel search', 'on.challenge': 'Challenge a player by name',
  'on.rated': 'Rated game', 'on.hello': 'Hello {name}', 'on.connected': 'Connected to Lichess', 'on.reconnecting': 'Connection lost, reconnecting…',
  'on.expired': 'Your Lichess sign-in has expired. Please sign in again.', 'on.rate': 'Too many requests in a short time. Wait a minute and try again.',
  'on.network': 'No internet connection. Playing against the computer or a friend works as usual.', 'on.error': 'Lichess rejected the request: {msg}',
  'on.gameStart': 'Game started against {name}', 'on.drawOffer': 'Your opponent offers a draw', 'on.accept': 'Accept', 'on.decline': 'Decline',
  'on.chat': 'Chat', 'on.send': 'Send', 'on.opponentGone': 'Your opponent left. You can claim the win in {s} seconds.', 'on.claim': 'Claim win',
  'on.resume': 'Your ongoing games', 'on.challengeIn': 'Challenge from {name} ({tc})', 'on.challengeSent': 'Challenge sent, waiting for a reply…',
  'on.days': '{n} days per move', 'on.correspondence': 'Correspondence', 'on.username': 'Lichess username',
  'on.loginFail': 'Lichess sign-in did not complete. Please try again.', 'on.loginOk': 'Signed in to Lichess', 'on.moveFail': 'Move not sent, resyncing…',
  'on.abort': 'Abort game',
  // settings
  'set.sfx': 'Piece and clock sounds', 'set.amb': 'Room ambience', 'set.theme2d': '2D board colors', 'set.coords': 'Show coordinates',
  'set.premove': 'Allow premoves', 'set.anim2d': 'Piece movement in 2D', 'set.language': 'Language / اللغة',
  // nav & home chrome
  'nav.play': 'Play', 'nav.puzzles': 'Puzzles', 'nav.learn': 'Learn', 'nav.watch': 'Watch',
  'nav.players': 'Players', 'nav.more': 'More', 'nav.settings': 'Settings', 'nav.gallery': 'Rooms and sets',
  'nav.account': 'My account', 'nav.install': 'Install the app', 'nav.quick': 'Quick game, 10 minutes', 'nav.bots': 'Against the computer',
  'nav.friend': 'With a friend on this device', 'nav.resume': 'Resume your game', 'nav.allPuzzles': 'All puzzles',
  'nav.daily': 'Daily puzzle', 'nav.mistakes': 'Review my mistakes', 'nav.openings': 'Openings', 'nav.analysis': 'Analysis',
  'nav.coach': 'Your personal coach', 'nav.playersRecord': 'Player records and pages', 'nav.import': 'Import your games from Lichess and Chess.com',
  'nav.challenge': 'Challenge a player via Lichess', 'nav.mistakesPage': 'Your mistakes & corrections (player page)',
  'player.localOnly': 'Your data stays local in your browser only: your games, mistakes and corrections are stored on this device and are not sent to a server.',
  'player.empty': 'No saved games yet. After every game your result is saved here with all its values, and Arab Engine analyses it: your mistakes, the correction for each one, and a picture of the mistake and of its correction.',
  'player.playNow': 'Play a game now', 'player.record': 'Player records', 'player.allPlayers': 'All players',
  'player.backToPlay': 'Back to play', 'player.mistakesTitle': 'Your mistakes & corrections',
  'home.title': 'Play chess', 'home.start': 'Start playing',
  'home.onlineSub': 'Against real people via Lichess', 'home.botsSub': 'Eight human-like levels, up to the full Arab Engine',
  'home.friend': 'With a friend', 'home.friendSub': 'On the same device, each player with their own page',
  'home.mode2d': 'Competitive 2D', 'home.mode3d': 'Real 3D table', 'home.playersRecord': 'Player records',
  'home.playersSub': "Each player's mistakes and fixes, and your personal coach", 'home.install': 'Install the app on your device',
  // shared
  'back': 'Back', 'close': 'Close', 'white': 'White', 'black': 'Black', 'loading': 'Loading…',
};
