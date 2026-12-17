import {expect, test} from '@playwright/test';
import {getAhokusaHandMap, isSolvableAhokusaBoard, parseAhokusaBoard} from '../../lib/tsgbotGamesRelay/ahokusa.js';
import {formatDistance, isInsideMapImage, judgeAnswer, parseLatLng} from '../../lib/tsgbotGamesRelay/ateQuiz.js';
import {countHitAndBlow} from '../../lib/tsgbotGamesRelay/hitAndBlow.js';
import {computeRelayTotals, DEFAULT_TIME_LIMIT_SECONDS, getRecommendedDuration, getStageTimeLimit, MAX_TIME_LIMIT_SECONDS, replayStage} from '../../lib/tsgbotGamesRelay/index.js';
import {parseRicochetCommand, simulateRicochet} from '../../lib/tsgbotGamesRelay/ricochetRobots.js';
import {deserializeShogi, serializeShogi} from '../../lib/tsgbotGamesRelay/shogi.js';
import {Color, Shogi} from '../../lib/tsgbotGamesRelay/shogi9.js';
import {formatMinutesSeconds, isCorrectHayaoshiAnswer, normalizeNamori, normalizePocky} from '../../lib/tsgbotGamesRelay/text.js';
import {buildRelayStageStats} from '../../lib/tsgbotGamesRelayStats.js';
import type {
	TsgbotGamesRelayAhokusaStage,
	TsgbotGamesRelayAteQuizStage,
	TsgbotGamesRelayHangmanStage,
	TsgbotGamesRelayHayaoshiStage,
	TsgbotGamesRelayHitAndBlowStage,
	TsgbotGamesRelayRicochetRobotsStage,
	TsgbotGamesRelayShogiReply,
	TsgbotGamesRelayShogiStage,
} from '../../src/lib/schema.js';

const base = {id: 'stage', title: 'test', rules: '', triggerText: 'start', botName: 'bot', botIcon: ':robot_face:'};

const ateQuizStage = (overrides: Partial<TsgbotGamesRelayAteQuizStage> = {}): TsgbotGamesRelayAteQuizStage => ({
	...base,
	bot: 'character-quiz',
	type: 'ate-quiz',
	problem: [{text: 'このキャラだーれだ'}],
	hints: [
		{at: 15, messages: [{text: 'hint 1'}]},
		{at: 30, messages: [{text: 'hint 2'}]},
	],
	timeout: 60,
	judge: 'namori',
	correctAnswers: ['宮内れんげ', 'みやうちれんげ', 'れんげ'],
	solved: [{text: '<@[[!user]]> 正解:tada:'}],
	unsolved: [{text: 'もう、しっかりして！'}],
	incorrectReaction: 'no_good',
	...overrides,
});

const texts = (replay: ReturnType<typeof replayStage>) => replay.entries.map((entry) => entry.message.text);

test.describe('text normalizers', () => {
	test('namori normalizer ignores symbols, case and katakana', () => {
		expect(normalizeNamori('ミヤウチ・レンゲ')).toBe(normalizeNamori('みやうち れんげ'));
		expect(normalizeNamori('Ren!')).toBe('ren');
	});

	test('pocky normalizer', () => {
		expect(normalizePocky('ポッキー・ゲーム')).toBe('ぽっきーげーむ');
	});

	test('hayaoshi accepts small typos', () => {
		expect(isCorrectHayaoshiAnswer('アインシュタイン', 'あいんしゅたいん')).toBe(true);
		expect(isCorrectHayaoshiAnswer('アインシュタイン', 'あいんしゅたい')).toBe(true);
		expect(isCorrectHayaoshiAnswer('アインシュタイン', 'にゅーとん')).toBe(false);
		expect(isCorrectHayaoshiAnswer('東京(とうきょう)', '東京')).toBe(true);
	});
});

test.describe('map-guessr', () => {
	test('parses coordinates', () => {
		expect(parseLatLng('S 75.5 E 120')).toEqual([-75.5, 120]);
		expect(parseLatLng('-75.5, -120')).toEqual([-75.5, -120]);
		expect(parseLatLng('E 120 S 75.5')).toEqual([-75.5, 120]);
		expect(parseLatLng('hello')).toBeNull();
		expect(parseLatLng('95 10')).toBeNull();
	});

	test('judges points inside the image', () => {
		const answer = {lat: -75, lng: 120, zoom: 8};
		expect(isInsideMapImage(-75, 120, answer)).toBe(true);
		expect(isInsideMapImage(-75.1, 120.5, answer)).toBe(true);
		expect(isInsideMapImage(-74, 120, answer)).toBe(false);
		expect(isInsideMapImage(-75, 123, answer)).toBe(false);
		expect(formatDistance(12.34)).toBe('12km');
		expect(formatDistance(1.234)).toBe('1.2km');
		expect(formatDistance(0.1234)).toBe('123m');
	});

	test('reports the distance', () => {
		const stage = ateQuizStage({judge: 'coordinate', coordinate: {lat: -75, lng: 120, zoom: 8}, correctAnswers: []});
		const replay = replayStage(stage, {log: [{text: 'S 70 E 120', at: 1000}, {text: 'S75 E120.1', at: 2000}], until: 3000});
		expect(texts(replay)).toContain('<@me> 不正解:x:\n中心点までの距離は557kmだよ:cry:');
		expect(replay.outcome).toEqual({status: 'cleared', at: 2000});
	});
});

test.describe('ate-quiz', () => {
	test('shows hints until now', () => {
		const replay = replayStage(ateQuizStage(), {log: [], until: 20_000});
		expect(texts(replay)).toEqual(['start', 'このキャラだーれだ', 'hint 1']);
		expect(replay.outcome).toBeNull();
	});

	test('judges answers', () => {
		const stage = ateQuizStage();
		expect(judgeAnswer(stage, 'レンゲ')).toBe(true);
		expect(judgeAnswer(stage, 'こまり')).toBe(false);
		const replay = replayStage(stage, {log: [{text: 'こまり', at: 5000}, {text: 'れんげ', at: 20_000}, {text: 'after', at: 21_000}], until: 40_000});
		expect(texts(replay)).toEqual(['start', 'このキャラだーれだ', 'こまり', 'hint 1', 'れんげ', '<@me> 正解:tada:']);
		expect(replay.entries[2].reactions).toEqual(['no_good']);
		expect(replay.outcome).toEqual({status: 'cleared', at: 20_000});
	});

	test('times out', () => {
		const replay = replayStage(ateQuizStage(), {log: [], until: 70_000});
		expect(replay.outcome).toEqual({status: 'failed', at: 60_000});
		expect(texts(replay).at(-1)).toBe('もう、しっかりして！');
	});

	test('replies by the given answer', () => {
		const stage = ateQuizStage({
			timeout: 90,
			judge: 'trim',
			correctAnswers: ['球団', '団'],
			solved: [{text: 'default'}],
			solvedByAnswer: {団: [{text: '<@[[!user]]> 正解! ([[!elapsed]])'}]},
		});
		expect(texts(replayStage(stage, {log: [{text: '球団', at: 1000}], until: 2000})).at(-1)).toBe('default');
		expect(texts(replayStage(stage, {log: [{text: ' 団 ', at: 61_500}], until: 62_000})).at(-1)).toBe('<@me> 正解! (1分1.5秒)');
	});

	test('formats elapsed time without zero minutes', () => {
		expect(formatMinutesSeconds(5.25)).toBe('5.3秒');
		expect(formatMinutesSeconds(125)).toBe('2分5.0秒');
	});

	test('time limit is the original one, at most 5 minutes', () => {
		expect(getStageTimeLimit(ateQuizStage({timeout: 720}))).toBe(MAX_TIME_LIMIT_SECONDS);
		expect(getStageTimeLimit(ateQuizStage({timeout: 300}))).toBe(300);
		expect(getStageTimeLimit(ateQuizStage({timeout: 90}))).toBe(90);
	});
});

test.describe('hangman', () => {
	const stage: TsgbotGamesRelayHangmanStage = {...base, bot: 'hangman', type: 'hangman', word: 'apple', definition: 'def', lives: 2, timeout: 240};

	test('clears by letters', () => {
		const log = ['a', 'p', 'l', 'e'].map((text, i) => ({text, at: (i + 1) * 1000}));
		const replay = replayStage(stage, {log, until: 10_000});
		expect(replay.outcome?.status).toBe('cleared');
		expect(texts(replay)).toContain(':tada: 正解！ :partying_face:\n答えは `apple` でした\n:ojigineko-superfast: パーフェクト解答！すごいね！ :ojigineko-drug:');
	});

	test('fails when lives run out', () => {
		const replay = replayStage(stage, {log: [{text: 'z', at: 1000}, {text: 'a', at: 1500}, {text: 'a', at: 1800}, {text: '!apply', at: 2000}], until: 10_000});
		expect(replay.outcome).toEqual({status: 'failed', at: 2000});
		expect(texts(replay)).toContain(':thinking_face: その手はよくわからないよ :thinking_face:\n現在の状態: `a _ _ _ _`\n使った文字: `z` `a`\n残機: 1');
	});
});

test.describe('hit and blow', () => {
	const stage: TsgbotGamesRelayHitAndBlowStage = {...base, bot: 'hitandblow', type: 'hit-and-blow', answer: '0382', timeout: 720};

	test('counts hits and blows', () => {
		expect(countHitAndBlow('0123', '0382')).toEqual({hits: 1, blows: 2});
	});

	test('plays', () => {
		const replay = replayStage(stage, {log: [{text: '123', at: 1000}, {text: '0123', at: 2000}, {text: '0382', at: 3500}], until: 10_000});
		expect(texts(replay)).toContain('桁数が違うよ:thinking_face: (4桁)');
		expect(texts(replay)).toContain('<@me> 正解です:tada:\n答えは `0382` だよ:muscle:\n手数: 2手\n経過時間: 3.500秒');
		expect(texts(replay)[2]).toBe('制限時間は5分です');
		expect(replay.outcome?.status).toBe('cleared');
	});
});

test.describe('hayaoshi', () => {
	const stage: TsgbotGamesRelayHayaoshiStage = {
		...base,
		bot: 'hayaoshi',
		type: 'hayaoshi',
		question: 'あいう、えお',
		answer: 'かき',
		revealLevels: [1, 3, 13, 1, 5, 6],
	};

	test('reveals the question by editing', () => {
		const replay = replayStage(stage, {log: [], until: 11_000});
		expect(texts(replay)[1]).toBe('問題です！\nQ. あい○、○○\n\n⚠3回間違えると失格です！\n⚠「?」でメッセージを始めるとコメントできます');
		expect(replay.entries.length).toBe(3);
	});

	test('fails after three misses but ignores comments', () => {
		const replay = replayStage(stage, {log: ['?comment', 'x', 'y', 'z'].map((text, i) => ({text, at: i * 1000})), until: 10_000});
		expect(replay.outcome).toEqual({status: 'failed', at: 3000});
	});

	test('times out at 75 seconds', () => {
		expect(replayStage(stage, {log: [], until: 80_000}).outcome).toEqual({status: 'failed', at: 75_000});
	});
});

test.describe('ricochet robots', () => {
	const board: TsgbotGamesRelayRicochetRobotsStage['board'] = {
		h: 3,
		w: 5,
		walls: [{x: 2, y: 1, d: 1}],
		robots: [{x: 0, y: 0}, {x: 4, y: 2}, {x: 4, y: 0}, {x: 0, y: 2}],
		goal: {x: 1, y: 1, colour: 0},
	};
	const stage: TsgbotGamesRelayRicochetRobotsStage = {...base, bot: 'ricochet-robots', type: 'ricochet-robots', board, solution: [{c: 0, d: 0}]};

	test('moves robots until walls', () => {
		expect(parseRicochetCommand('赤下右まで').moves).toEqual([{c: 0, d: 0}, {c: 0, d: 1}]);
		const view = simulateRicochet(board, [{c: 0, d: 0}, {c: 0, d: 1}]);
		expect(view.moves.map(({to}) => to)).toEqual([{x: 0, y: 1}, {x: 1, y: 1}]);
	});

	test('requires まで for longer answers', () => {
		const replay = replayStage(stage, {log: [{text: '赤下右', at: 1000}, {text: '赤下右まで', at: 2000}], until: 5000});
		expect(texts(replay)[4]).toContain('この問題は1手詰めだよ。その手は2手かかってるよ');
		expect(replay.outcome?.status).toBe('cleared');
	});
});

test.describe('ahokusa', () => {
	const completeBoard = [
		[':ahokusa-top-left:', ':ahokusa-top-center:', ':ahokusa-top-right:'],
		[':ahokusa-bottom-left:', ':ahokusa-bottom-center:', ':ahokusa-bottom-right:'],
	];
	const solvable = [
		[':ahokusa-top-left:', ':ahokusa-top-center:', ':ahokusa-top-right:'],
		[':ahokusa-bottom-left:', ':void:', ':ahokusa-bottom-center:'],
	];
	const unsolvable = [
		[':ahokusa-top-center:', ':ahokusa-top-left:', ':ahokusa-top-right:'],
		[':ahokusa-bottom-left:', ':ahokusa-bottom-center:', ':void:'],
	];
	const rows = (board: string[][]) => board.map((row) => row.join(''));
	const stage = (startBoard: string[][]): TsgbotGamesRelayAhokusaStage => (
		{...base, bot: 'ahokusa', type: 'ahokusa', completeBoard: rows(completeBoard), startBoard: rows(startBoard)}
	);

	test('parses rows of the configuration', () => {
		expect(parseAhokusaBoard(rows(solvable))).toEqual(solvable);
	});

	test('detects solvability', () => {
		expect(isSolvableAhokusaBoard(solvable, completeBoard)).toBe(true);
		expect(isSolvableAhokusaBoard(unsolvable, completeBoard)).toBe(false);
		// 6! / 2 permutations for each of the 6 missing pieces
		expect(getAhokusaHandMap(completeBoard).size).toBe(2160);
	});

	test('solves by moving', () => {
		const replay = replayStage(stage(solvable), {log: [{text: '@ahokusa ヒント', at: 500}, {text: '左', at: 2000}], until: 5000});
		expect(texts(replay).some((text) => text.includes('ヒントコマンド') || text.includes('残り最短'))).toBe(false);
		expect(texts(replay).at(-1)).toBe(':tada: 2.00秒、1手（:tada:最短）、一発');
	});

	test('penalizes a wrong 不成立', () => {
		const replay = replayStage(stage(solvable), {log: [{text: '不成立', at: 1000}, {text: '左', at: 2000}], until: 5000});
		expect(replay.penaltySeconds).toBe(5);
		expect(texts(replay).at(-1)).toBe(':tada: 7.00秒、1手（:tada:最短）、一発');
		const unsolvableReplay = replayStage(stage(unsolvable), {log: [{text: 'f', at: 1234}], until: 5000});
		expect(texts(unsolvableReplay).at(-1)).toBe(':tada: 1.23秒、一発');
		expect(unsolvableReplay.outcome?.status).toBe('cleared');
	});
});

test.describe('shogi', () => {
	// ☗: 玉 at 3三, 金 in hand; ☖: 玉 at 1一
	const board = new Shogi({
		preset: 'OTHER',
		data: {
			color: Color.Black,
			board: [
				[{kind: 'OU', color: Color.White}, {}, {}],
				[{}, {}, {}],
				[{}, {}, {kind: 'OU', color: Color.Black}],
			],
			hands: [{HI: 0, KA: 0, KI: 1, GI: 0, KE: 0, KY: 0, FU: 0}, {HI: 0, KA: 0, KI: 0, GI: 0, KE: 0, KY: 0, FU: 0}],
		},
	});
	const hex = serializeShogi(board);

	test('serializes and deserializes', () => {
		expect(hex).toHaveLength(24);
		expect(serializeShogi(deserializeShogi(hex))).toBe(hex);
		expect(deserializeShogi(hex).get(1, 1)?.kind).toBe('OU');
	});

	test('plays with the precomputed replies', () => {
		const stage: TsgbotGamesRelayShogiStage = {...base, bot: 'shogi', type: 'shogi', board: hex, plies: 1, repliesUrl: ''};
		const afterDrop = deserializeShogi(hex);
		afterDrop.drop(1, 2, 'KI', Color.Black);
		const replies: Record<string, TsgbotGamesRelayShogiReply> = {[serializeShogi(afterDrop.inverse())]: {type: 'mated'}};
		const replay = replayStage(stage, {log: [{text: '12金', at: 1000}, {text: '12金打', at: 2000}], until: 5000, context: {shogiReplies: replies}});
		expect(texts(replay)).toEqual(['start', '1手必勝', '12金', '☗1二金', 'まで、1手で先手<@me>の勝ちです。', '最短勝利:tada:']);
		expect(replay.outcome?.status).toBe('cleared');
	});
});

test.describe('totals', () => {
	const timestamp = (ms: number) => ({toMillis: () => ms});

	const stages = [ateQuizStage({timeout: 60}), ateQuizStage({timeout: 90}), ateQuizStage({timeout: 300})];

	test('counts failed and unreached stages as the time limit plus 30 seconds', () => {
		const results = {
			0: {status: 'cleared' as const, startedAt: timestamp(0), endedAt: timestamp(30_500), penaltySeconds: 5},
			1: {status: 'skipped' as const, startedAt: timestamp(0), endedAt: timestamp(1000), penaltySeconds: 0},
		};
		expect(computeRelayTotals(stages, results)).toEqual({totalSeconds: 35.5 + (90 + 30) + (300 + 30), clearedCount: 1, endedCount: 2});
	});

	test('a cleared stage counts at most as a failure', () => {
		const results = {0: {status: 'cleared' as const, startedAt: timestamp(0), endedAt: timestamp(59_000), penaltySeconds: 40}};
		expect(computeRelayTotals(stages.slice(0, 1), results).totalSeconds).toBe(90);
	});

	test('counts a stage whose end time is pending as a failure', () => {
		const results = {0: {status: 'cleared' as const, startedAt: timestamp(0), endedAt: null, penaltySeconds: 0}};
		expect(computeRelayTotals(stages.slice(0, 1), results)).toEqual({totalSeconds: 90, clearedCount: 1, endedCount: 1});
	});

	test('bots without a time limit have 3 minutes', () => {
		expect(DEFAULT_TIME_LIMIT_SECONDS).toBe(180);
	});

	test('recommends a duration', () => {
		expect(getRecommendedDuration([ateQuizStage({timeout: 90})], 3)).toBe((90 + 13 + 120) * 1000);
	});
});

test.describe('buildRelayStageStats', () => {
	test('ranks the cleared users by time and caps the seconds', () => {
		const stats = buildRelayStageStats([100, 50], [
			{userId: 'a', results: {0: {status: 'cleared', rawSeconds: 30}, 1: {status: 'failed', rawSeconds: 50}}},
			{userId: 'b', results: {0: {status: 'cleared', rawSeconds: 20}, 1: {status: 'cleared', rawSeconds: 70}}},
			{userId: 'c', results: {0: {status: 'cleared', rawSeconds: 30}}},
			{userId: 'd', results: {0: {status: 'skipped', rawSeconds: 5}}},
		]);
		expect(stats[0].entries.map(({userId, rank, seconds}) => [userId, rank, seconds])).toEqual([
			['b', 1, 20], ['a', 2, 30], ['c', 2, 30], ['d', null, 100],
		]);
		expect(stats[0]).toMatchObject({participantCount: 4, clearedCount: 3});
		// A cleared time is capped at the failure seconds of the stage
		expect(stats[1].entries.map(({userId, rank, seconds}) => [userId, rank, seconds])).toEqual([['b', 1, 50], ['a', null, 50]]);
	});
});
