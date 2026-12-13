import {clampTimeLimit, message} from './engine.js';
import type {HandleResult, RelayMessage, StageEngine} from './engine.js';
import type {TsgbotGamesRelayHangmanStage} from '~/lib/schema.js';

// Ported from hangman/index.js

export interface HangmanState {
	openList: boolean[],
	usedCharacters: string[],
	triesLeft: number,
}

const statusMessage = (stage: TsgbotGamesRelayHangmanStage, state: HangmanState, header: string) => message([
	header,
	`現在の状態: \`${state.openList.map((open, index) => (open ? stage.word[index] : '_')).join(' ')}\``,
	`使った文字: ${state.usedCharacters.map((char) => `\`${char}\``).join(' ')}`,
	`残機: ${state.triesLeft}`,
].join('\n'));

const resultMessages = (stage: TsgbotGamesRelayHangmanStage, state: HangmanState, header: string): RelayMessage[] => {
	const isPerfect = state.triesLeft === stage.lives && state.openList.every((open) => open);
	const lines = [header, `答えは \`${stage.word}\` でした`];
	if (isPerfect) {
		lines.push(':ojigineko-superfast: パーフェクト解答！すごいね！ :ojigineko-drug:');
	}
	return [
		message(lines.join('\n')),
		...(stage.definition ? [message(stage.definition)] : []),
	];
};

const hangman: StageEngine<TsgbotGamesRelayHangmanStage, HangmanState> = {
	timeLimit: (stage) => clampTimeLimit(stage.timeout),
	initialState: (stage) => ({
		openList: Array.from(stage.word, () => false),
		usedCharacters: [],
		triesLeft: stage.lives,
	}),
	scheduled: (stage) => [
		{at: 0, message: statusMessage(stage, hangman.initialState(stage), 'Hangmanを始めるよ！正解の英単語を当てよう！')},
		{at: 0, message: message('答え方\n小文字アルファベットを書く: `x`\n単語を丸ごと宣言する: `!word`')},
	],
	handle: ({stage, state, text}): HandleResult<HangmanState> => {
		const invalid = () => ({state, replies: [statusMessage(stage, state, ':thinking_face: その手はよくわからないよ :thinking_face:')]});

		if ((/^[a-z]$/).test(text)) {
			if (state.usedCharacters.includes(text)) {
				return invalid();
			}
			const openList = state.openList.map((open, index) => open || stage.word[index] === text);
			const succeeded = Array.from(stage.word).includes(text);
			const newState = {
				openList,
				usedCharacters: [...state.usedCharacters, text],
				triesLeft: state.triesLeft - (succeeded ? 0 : 1),
			};
			if (succeeded) {
				if (openList.every((open) => open)) {
					return {state: newState, outcome: 'cleared', replies: resultMessages(stage, newState, ':tada: 正解！ :partying_face:')};
				}
				return {state: newState, replies: [statusMessage(stage, newState, ':ok:')]};
			}
			if (newState.triesLeft > 0) {
				return {state: newState, replies: [statusMessage(stage, newState, ':ng: 間違っています :ng:')]};
			}
			return {state: newState, outcome: 'failed', replies: resultMessages(stage, newState, ':cry: ゲームオーバー :pensive:')};
		}

		const match = text.match(/^!(?<word>[a-z]+)/);
		if (match?.groups) {
			if (match.groups?.word === stage.word) {
				return {state, outcome: 'cleared', replies: resultMessages(stage, state, ':tada: 正解！ :astonished:')};
			}
			const newState = {...state, triesLeft: state.triesLeft - 1};
			if (newState.triesLeft > 0) {
				return {state: newState, replies: [statusMessage(stage, newState, ':ng: 失敗です…… :ng:')]};
			}
			return {state: newState, outcome: 'failed', replies: resultMessages(stage, newState, ':cry: ゲームオーバー :pensive:')};
		}

		return {state, replies: []};
	},
	timeoutMessages: (stage, state) => resultMessages(stage, state, ':clock3: タイムオーバー :sweat:'),
};

export default hangman;
