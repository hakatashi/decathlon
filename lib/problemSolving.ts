import type {ProblemSolvingConfiguration, ProblemSolvingMatrix, ProblemSolvingNormalizer, ProblemSolvingProblem, ProblemSolvingValidator} from '~/lib/schema.js';

export const DEFAULT_NORMALIZER: ProblemSolvingNormalizer = 'nfkc-ignore-space';

const katakanaToHiragana = (input: string) => input.replaceAll(/[ァ-ヶ]/g, (char) => String.fromCodePoint((char.codePointAt(0) as number) - 0x60));
const hiraganaToKatakana = (input: string) => input.replaceAll(/[ぁ-ゖ]/g, (char) => String.fromCodePoint((char.codePointAt(0) as number) + 0x60));
const removeSpaces = (input: string) => input.replaceAll(/\s/g, '');

const normalizers: Record<ProblemSolvingNormalizer, (input: string) => string> = {
	none: (input) => input,
	trim: (input) => input.trim(),
	nfkc: (input) => input.normalize('NFKC').trim(),
	'nfkc-ignore-space': (input) => removeSpaces(input.normalize('NFKC')),

	// 全角半角・空白・ひらがなとカタカナの違いを無視する (ひらがなに寄せる)
	hiragana: (input) => katakanaToHiragana(removeSpaces(input.normalize('NFKC'))),
	katakana: (input) => hiraganaToKatakana(removeSpaces(input.normalize('NFKC'))),

	// 上に加えて英字の大文字小文字も無視する
	loose: (input) => katakanaToHiragana(removeSpaces(input.normalize('NFKC'))).toLowerCase(),
};

export const normalizeAnswer = (input: string, normalizer: ProblemSolvingNormalizer = DEFAULT_NORMALIZER) => normalizers[normalizer](input);

const isHiraganaOnly = (input: string) => (/^[ぁ-ゖー]+$/).test(input);

const SMALL_TO_LARGE_HIRAGANA: Record<string, string> = {
	ぁ: 'あ',
	ぃ: 'い',
	ぅ: 'う',
	ぇ: 'え',
	ぉ: 'お',
	っ: 'つ',
	ゃ: 'や',
	ゅ: 'ゆ',
	ょ: 'よ',
	ゎ: 'わ',
	ゕ: 'か',
	ゖ: 'け',
};

const normalizeLooseHiragana = (input: string) => (
	input
		.normalize('NFD')
		.replaceAll(/[\u3099\u309A]/g, '')
		.replaceAll(/[ぁぃぅぇぉっゃゅょゎゕゖ]/g, (char) => SMALL_TO_LARGE_HIRAGANA[char] ?? char)
);

const isPalindrome = (input: string) => {
	const chars = [...input];
	return chars.join('') === chars.reverse().join('');
};

const sortChars = (input: string) => [...input].sort().join('');

/**
 * 提出前の有効回答チェック。有効なら null、そうでなければ理由を返す。
 * `normalized` は問題の正規化を適用した後の回答。
 */
export const validateAnswer = (
	normalized: string,
	validator: ProblemSolvingValidator | undefined,
	options: {normalizer?: ProblemSolvingNormalizer, answers?: string[]} = {},
): string | null => {
	const {normalizer = DEFAULT_NORMALIZER, answers} = options;
	if (normalized.length === 0) {
		return '回答を入力してください';
	}
	if (validator?.type === 'hiragana-only') {
		return isHiraganaOnly(normalized) ? null : 'ひらがなだけで入力してください';
	}
	if (validator?.type === 'hiragana-palindrome' || validator?.type === 'hiragana-loose-palindrome') {
		if (!isHiraganaOnly(normalized)) {
			return 'ひらがなだけで入力してください';
		}
		if (answers && answers.length > 0) {
			const allowedLengths = [...new Set(answers.map((answer) => [...normalizeAnswer(answer, normalizer)].length))];
			if (!allowedLengths.includes([...normalized].length)) {
				const expectedText = allowedLengths.sort((a, b) => a - b).join('・');
				return `${expectedText}文字で入力してください`;
			}
		}
		const target = validator.type === 'hiragana-loose-palindrome' ? normalizeLooseHiragana(normalized) : normalized;
		return isPalindrome(target) ? null : '回文になっていません';
	}
	if (validator?.type === 'sorted-chars-match') {
		const target = normalizeAnswer(validator.target, normalizer);
		return sortChars(normalized) === sortChars(target) ? null : '問題の文字列を並べ替えたものになっていません';
	}
	return null;
};

/** Lowercase hex SHA-256 digest of the UTF-8 encoding of `input` */
export const sha256Hex = async (input: string) => {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

/**
 * Whether the normalized answer matches one of the answers of the problem.
 * `answerHashes` are compared with the SHA-256 digest of the normalized answer, so they must be digests of normalized answers.
 */
export const isCorrectAnswer = async (normalized: string, problem: Pick<ProblemSolvingProblem, 'answers' | 'answerHashes' | 'normalizer'>) => {
	if ((problem.answers ?? []).some((answer) => normalizeAnswer(answer, problem.normalizer) === normalized)) {
		return true;
	}
	if ((problem.answerHashes ?? []).length === 0) {
		return false;
	}
	const hash = await sha256Hex(normalized);
	return (problem.answerHashes ?? []).some((answerHash) => answerHash.toLowerCase() === hash);
};

/** Number of the boards in each row and column of a matrix reasoning problem */
export const MATRIX_SIZE = 3;

/** Character of a cell which is not filled yet in the answer string */
const UNFILLED_CELL = '?';

/** Number of the cells of a board (= the length of the answer) */
export const countMatrixBoardCells = (matrix: ProblemSolvingMatrix) => matrix.boardRows * matrix.boardColumns;

/** Answer string of a matrix: the symbol values of the cells of the answer board in row-major order */
export const serializeMatrixAnswer = (values: (string | null)[]) => values.map((value) => value ?? UNFILLED_CELL).join('');

/** Cell values of a board string (or an answer string). Missing or unfilled cells are null */
export const parseMatrixBoard = (board: string, matrix: ProblemSolvingMatrix): (string | null)[] => {
	const chars = Array.from(board);
	return Array.from({length: countMatrixBoardCells(matrix)}, (_, index) => {
		const char = chars[index];
		return char === undefined || char === UNFILLED_CELL ? null : char;
	});
};

/** Returns the reason if the cells cannot be submitted, or null */
export const validateMatrixAnswer = (values: (string | null)[], matrix: ProblemSolvingMatrix): string | null => {
	if (values.length !== countMatrixBoardCells(matrix) || values.some((value) => value === null)) {
		return 'すべてのマスを埋めてください';
	}
	const symbolValues = new Set(matrix.symbols.map((symbol) => symbol.value));
	if (values.some((value) => value === null || !symbolValues.has(value))) {
		return '選択肢にない記号が含まれています';
	}
	return null;
};

export interface ScoringSubmission {
	problemId: string,
	status: 'correct' | 'wrong',

	/** 提出時刻 (ミリ秒) */
	at: number,
}

export interface ScoringHintOpening {
	problemId: string,
	hintId: string,

	/** ヒントを開いた時刻 (ミリ秒) */
	at: number,
}

export interface ScoringInput {

	/** 競技の開始時刻 (ミリ秒) */
	startedAt: number,

	/** 制限時間の終了時刻 (ミリ秒)。制限がなければ null */
	deadline: number | null,
	submissions: ScoringSubmission[],
	hintOpenings: ScoringHintOpening[],
}

export interface ProblemResult {
	solvedAt: number,

	/** 正解前の誤答数 */
	wrongCount: number,

	/** 正解前に開いたヒントによるペナルティ (秒) */
	hintPenaltySeconds: number,
}

export interface ProblemSolvingScore {

	/** 正解した問題の配点の合計 */
	rawScore: number,

	/** 最終正解までの秒数 (ペナルティ込み)。1 問も正解していなければ 0 */
	tiebreakScore: number,
	results: Map<string, ProblemResult>,
}

/**
 * 提出履歴とヒントの開封履歴から得点を計算する。
 * 各問題は最初の正解が採用され、それより前の誤答とヒントがペナルティになる。
 * 制限時間 (`deadline`) より後の提出は無視する。
 */
export const calculateProblemSolvingScore = (
	config: ProblemSolvingConfiguration,
	{startedAt, deadline, submissions, hintOpenings}: ScoringInput,
): ProblemSolvingScore => {
	const wrongPenalty = config.wrongPenaltySeconds ?? 0;
	const valid = submissions.filter((submission) => deadline === null || submission.at <= deadline);

	const results = new Map<string, ProblemResult>();
	let rawScore = 0;
	let lastSolvedAt = 0;
	let totalPenalty = 0;

	for (const problem of config.problems) {
		const mine = valid.filter((submission) => submission.problemId === problem.id).sort((a, b) => a.at - b.at);
		const solved = mine.find((submission) => submission.status === 'correct');
		if (!solved) {
			continue;
		}
		const wrongCount = mine.filter((submission) => submission.status === 'wrong' && submission.at < solved.at).length;
		const hintPenaltySeconds = (problem.hints ?? [])
			.filter((hint) => hintOpenings.some(
				(opening) => opening.problemId === problem.id && opening.hintId === hint.id && opening.at <= solved.at,
			))
			.reduce((sum, hint) => sum + hint.penaltySeconds, 0);

		results.set(problem.id, {solvedAt: solved.at, wrongCount, hintPenaltySeconds});
		rawScore += problem.score;
		lastSolvedAt = Math.max(lastSolvedAt, solved.at);
		totalPenalty += wrongCount * wrongPenalty + hintPenaltySeconds;
	}

	const tiebreakScore = results.size === 0 ? 0 : Math.round(Math.max(0, lastSolvedAt - startedAt) / 1000 + totalPenalty);
	return {rawScore, tiebreakScore, results};
};
