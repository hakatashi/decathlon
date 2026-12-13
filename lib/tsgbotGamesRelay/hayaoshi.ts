import {clampTimeLimit, message} from './engine.js';
import type {ScheduledMessage, StageEngine} from './engine.js';
import {hashIndex, isCorrectHayaoshiAnswer} from './text.js';
import type {TsgbotGamesRelayHayaoshiStage} from '~/lib/schema.js';

// Ported from hayaoshi/index.ts. The question is revealed every 5 seconds (13 levels) and times out 15 seconds after the last one.

export const HAYAOSHI_MAX_LEVEL = 13;
const REVEAL_INTERVAL = 5;
const TIMEOUT = (HAYAOSHI_MAX_LEVEL - 1) * REVEAL_INTERVAL + 15;
const MAX_MISSES = 3;

const ANGERS = [
	'これくらい常識だよね？',
	'なんでこんな簡単なこともわからないの？',
	'次は絶対正解してよ？',
	'やる気が足りないんじゃない？',
	'もっと集中して！',
	'こんなの当たり前だよね？',
];

export const getRevealedQuestion = (stage: TsgbotGamesRelayHayaoshiStage, level: number) => (
	Array.from(stage.question).map((char, index) => ((stage.revealLevels[index] ?? 1) <= level ? char : '○')).join('')
);

const questionText = (stage: TsgbotGamesRelayHayaoshiStage, level: number) => (
	`問題です！\nQ. ${getRevealedQuestion(stage, level)}\n\n⚠3回間違えると失格です！\n⚠「?」でメッセージを始めるとコメントできます`
);

export interface HayaoshiState {
	misses: number,
}

const unsolvedMessage = (stage: TsgbotGamesRelayHayaoshiStage) => message(
	`もう、しっかりして！\n\n答えは＊${stage.answer}＊だよ:anger:\n${ANGERS[hashIndex(stage.id, ANGERS.length)]}`,
);

const hayaoshi: StageEngine<TsgbotGamesRelayHayaoshiStage, HayaoshiState> = {
	timeLimit: () => clampTimeLimit(TIMEOUT),
	initialState: () => ({misses: 0}),
	scheduled: (stage) => {
		const messages: ScheduledMessage[] = [];
		for (let level = 1; level <= HAYAOSHI_MAX_LEVEL; level++) {
			messages.push({at: (level - 1) * REVEAL_INTERVAL, message: message(questionText(stage, level)), replaceKey: 'question'});
			if (level === 1) {
				messages.push({at: 0, message: message('5秒経過でヒントを出すよ♫')});
			}
		}
		return messages;
	},
	handle: ({stage, state, text}) => {
		// Messages starting with "?" are comments
		if ((/^[?？]/).test(text)) {
			return {state, replies: []};
		}
		if (state.misses >= MAX_MISSES) {
			return {state, replies: [], reactions: ['no_entry_sign']};
		}
		if (isCorrectHayaoshiAnswer(stage.answer, text)) {
			return {
				state,
				outcome: 'cleared',
				replies: [message(`<@me> 正解🎉\nQ. ＊${getRevealedQuestion(stage, HAYAOSHI_MAX_LEVEL)}＊\n答えは＊${stage.answer}＊だよ💪`)],
			};
		}
		const newState = {misses: state.misses + 1};
		// Disqualified participants cannot answer any more, so the stage fails at once
		if (newState.misses >= MAX_MISSES) {
			return {state: newState, reactions: ['no_good'], outcome: 'failed', replies: [unsolvedMessage(stage)]};
		}
		return {state: newState, reactions: ['no_good'], replies: []};
	},
	timeoutMessages: (stage) => [unsolvedMessage(stage)],
};

export default hayaoshi;
