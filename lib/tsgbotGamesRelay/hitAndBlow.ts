import {clampTimeLimit, message} from './engine.js';
import type {RelayMessage, StageEngine} from './engine.js';
import {formatFixed} from './text.js';
import type {TsgbotGamesRelayHitAndBlowStage} from '~/lib/schema.js';

// Ported from hitandblow/index.ts

export interface HitAndBlowHistory {
	call: string,
	hits: number,
	blows: number,
}

export interface HitAndBlowState {
	history: HitAndBlowHistory[],
}

export const countHitAndBlow = (call: string, answer: string) => {
	const hits = new Set<string>();
	for (let i = 0; i < call.length; i++) {
		if (call[i] === answer[i]) {
			hits.add(call[i]);
		}
	}
	const commons = new Set(Array.from(call).filter((digit) => answer.includes(digit)));
	return {hits: hits.size, blows: commons.size - hits.size};
};

const historyMessage = (history: HitAndBlowHistory[]): RelayMessage => {
	if (history.length === 0) {
		return message('コール履歴: なし');
	}
	return message(`コール履歴: \`\`\`${history.map(({call, hits, blows}) => `${call}: ${hits} Hit ${blows} Blow`).join('\n')}\`\`\``);
};

const hitAndBlow: StageEngine<TsgbotGamesRelayHitAndBlowStage, HitAndBlowState> = {
	timeLimit: (stage) => clampTimeLimit(stage.timeout),
	initialState: () => ({history: []}),
	scheduled: (stage) => [
		{at: 0, message: message(`Hit & Blow (${stage.answer.length}桁) を開始します。\nスレッドに数字でコールしてね`)},
		{at: 0, message: message(`制限時間は${hitAndBlow.timeLimit(stage) / 60}分です`)},
	],
	handle: ({stage, state, text, at}) => {
		if ((/^\d+$/).test(text)) {
			if (text.length !== stage.answer.length) {
				return {state, replies: [message(`桁数が違うよ:thinking_face: (${stage.answer.length}桁)`)]};
			}
			if (new Set(text).size !== text.length) {
				return {state, replies: [message('コール中に同じ数字を2個以上含めることはできないよ:thinking_face:')]};
			}
			const {hits, blows} = countHitAndBlow(text, stage.answer);
			const newState = {history: [...state.history, {call: text, hits, blows}]};
			const replies = [message(`\`${text}\`: ${hits} Hit ${blows} Blow`)];
			if (hits === stage.answer.length) {
				replies.push(
					message([
						'<@me> 正解です:tada:',
						`答えは \`${stage.answer}\` だよ:muscle:`,
						`手数: ${newState.history.length}手`,
						`経過時間: ${formatFixed(at / 1000, 3)}秒`,
					].join('\n')),
					historyMessage(newState.history),
				);
				return {state: newState, replies, outcome: 'cleared'};
			}
			return {state: newState, replies};
		}
		if ((/^(?:history|コール履歴)$/).test(text)) {
			return {state, replies: [historyMessage(state.history)]};
		}
		return {state, replies: []};
	},
	timeoutMessages: (stage, state) => [
		message('～～～～～～～～～～おわり～～～～～～～～～～'),
		message(`正解者は出ませんでした:sob:\n答えは \`${stage.answer}\` だよ:cry:`),
		historyMessage(state.history),
	],
};

export default hitAndBlow;
