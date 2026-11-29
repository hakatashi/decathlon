export const DEFAULT_INTERVAL_SECONDS = 1;
export const DEFAULT_FINISH_DELAY_SECONDS = 10;

export interface ListeningMathSchedule {

	/** 各問題の読み上げ開始時刻 (開始からの経過ミリ秒) */
	starts: number[],

	/** 各問題の読み上げ終了時刻 (開始からの経過ミリ秒) */
	ends: number[],

	/** 回答終了の合図を出す時刻 (開始からの経過ミリ秒) */
	finishAt: number,
}

/**
 * 各問題の音声の長さ (ミリ秒) から、再生開始を 0 とした読み上げのスケジュールを組み立てる。
 * 問題と問題の間には intervalMs の間隔を空け、最後の問題が終わってから finishDelayMs 後に回答を終了する。
 */
export const buildSchedule = (durationsMs: number[], intervalMs: number, finishDelayMs: number): ListeningMathSchedule => {
	const starts: number[] = [];
	const ends: number[] = [];
	let cursor = 0;
	for (const duration of durationsMs) {
		starts.push(cursor);
		cursor += duration;
		ends.push(cursor);
		cursor += intervalMs;
	}
	const lastEnd = ends.length > 0 ? ends[ends.length - 1] : 0;
	return {starts, ends, finishAt: lastEnd + finishDelayMs};
};

export type ListeningMathPosition =
	| {type: 'question', index: number, offsetMs: number}
	| {type: 'gap', nextIndex: number}
	| {type: 'answering'}
	| {type: 'finished'};

/** 再生開始からの経過時間 (ミリ秒) に対応する状態を返す */
export const getPosition = (schedule: ListeningMathSchedule, elapsedMs: number): ListeningMathPosition => {
	if (elapsedMs >= schedule.finishAt) {
		return {type: 'finished'};
	}
	for (const [index, start] of schedule.starts.entries()) {
		if (elapsedMs < start) {
			return {type: 'gap', nextIndex: index};
		}
		if (elapsedMs < schedule.ends[index]) {
			return {type: 'question', index, offsetMs: elapsedMs - start};
		}
	}
	return {type: 'answering'};
};

export interface MathTextToken {
	type: 'text' | 'inline' | 'display',
	value: string,
}

/** `$...$` (インライン) と `$$...$$` (ディスプレイ) を含む文字列を、テキストと数式に分割する */
export const tokenizeMathText = (source: string): MathTextToken[] => {
	const tokens: MathTextToken[] = [];
	const pattern = /\$\$(?<display>[\s\S]+?)\$\$|\$(?<inline>[^$]+?)\$/g;
	let lastIndex = 0;
	for (const match of source.matchAll(pattern)) {
		if (match.index > lastIndex) {
			tokens.push({type: 'text', value: source.slice(lastIndex, match.index)});
		}
		if (match.groups?.display === undefined) {
			tokens.push({type: 'inline', value: match.groups?.inline ?? ''});
		} else {
			tokens.push({type: 'display', value: match.groups.display.trim()});
		}
		lastIndex = match.index + match[0].length;
	}
	if (lastIndex < source.length) {
		tokens.push({type: 'text', value: source.slice(lastIndex)});
	}
	// ディスプレイ数式は前後で改行されるので、隣接するテキストの改行は取り除く
	return tokens
		.map((token, i) => {
			if (token.type !== 'text') {
				return token;
			}
			let value = token.value;
			if (tokens[i - 1]?.type === 'display') {
				value = value.replace(/^\n+/, '');
			}
			if (tokens[i + 1]?.type === 'display') {
				value = value.replace(/\n+$/, '');
			}
			return {...token, value};
		})
		.filter((token) => token.value !== '');
};
