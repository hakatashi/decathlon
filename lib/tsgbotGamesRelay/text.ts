// Text utilities ported from the bots of tsg-ut/slackbot

/** Katakana to hiragana (like `hiraganize` of the `japanese` package) */
export const hiraganize = (input: string) => (
	input
		.replaceAll(/[ァ-ヶ]/g, (char) => String.fromCodePoint((char.codePointAt(0) as number) - 0x60))
		.replaceAll('ヽ', 'ゝ')
		.replaceAll('ヾ', 'ゞ')
);

export const levenshtein = (a: string, b: string) => {
	const s = Array.from(a);
	const t = Array.from(b);
	let previous = Array.from({length: t.length + 1}, (_, i) => i);
	for (let i = 1; i <= s.length; i++) {
		const current = [i];
		for (let j = 1; j <= t.length; j++) {
			current[j] = Math.min(
				previous[j] + 1,
				current[j - 1] + 1,
				previous[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1),
			);
		}
		previous = current;
	}
	return previous[t.length];
};

const fullwidthToHalfwidth = (input: string) => (
	input.replaceAll(/[！-～]/gu, (char) => String.fromCodePoint((char.codePointAt(0) as number) - 0xFF00 + 0x20))
);

/** `normalize` of hayaoshi/util.ts */
export const normalizeHayaoshi = (input: string) => {
	let output = input;
	output = output.replaceAll(/\(.+?\)/g, '');
	output = output.replaceAll(/\[.+?\]/g, '');
	output = output.replaceAll(/（.+?）/g, '');
	output = output.replaceAll(/【.+?】/g, '');
	output = output.replaceAll(/[^\p{Letter}\p{Number}]/gu, '');
	output = output.toLowerCase();
	return hiraganize(fullwidthToHalfwidth(output));
};

/** `isCorrectAnswer` of hayaoshi/index.ts */
export const isCorrectHayaoshiAnswer = (answerText: string, userAnswerText: string) => {
	const answer = normalizeHayaoshi(answerText);
	const userAnswer = normalizeHayaoshi(userAnswerText);
	return levenshtein(answer, userAnswer) <= Array.from(answer).length / 3;
};

/** `normalizeCharacterName` of character-quiz/index.ts (also used by kirafan) */
export const normalizeNamori = (input: string) => hiraganize(input.replaceAll(/\P{Letter}/gu, '').toLowerCase());

/** `normalizeAnswer` of pocky/quiz.ts */
export const normalizePocky = (input: string) => hiraganize(
	input
		.normalize('NFKC')
		.replaceAll('\uFE0F', '')
		.replaceAll('\u200D', ' ')
		.replaceAll(/[\s・･\-_~〜]/g, '')
		.toLowerCase(),
);

/** Rounds like lodash `round(value, digits)` and formats with the fixed digits */
export const formatFixed = (value: number, digits: number) => {
	const factor = 10 ** digits;
	return (Math.round(value * factor) / factor).toFixed(digits);
};

/** e.g. 1分2.3秒 (qrcode-quiz) */
export const formatMinutesSeconds = (seconds: number) => {
	const minutes = Math.floor(seconds / 60);
	const rest = seconds - minutes * 60;
	// As qrcode-quiz formats the answer time
	return minutes > 0 ? `${minutes}分${rest.toFixed(1)}秒` : `${rest.toFixed(1)}秒`;
};

/** A deterministic index from a string, to pick a fixed random choice for a stage */
export const hashIndex = (seed: string, length: number) => {
	let hash = 0;
	for (const char of seed) {
		hash = (hash * 31 + (char.codePointAt(0) as number)) % 1_000_000_007;
	}
	return hash % length;
};
