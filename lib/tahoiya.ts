import type {TahoiyaChoice, TahoiyaConfiguration} from '~/lib/schema.js';

interface TimestampLike {
	toMillis: () => number,
}

/** Points for a correct guess and for each pick of the participant's meaning by another participant */
export const TAHOIYA_POINTS = 10;

export const DEFAULT_MAX_DECOYS = 5;

/** Maximum length of a registered meaning */
export const MAX_MEANING_LENGTH = 200;

/** Returns the id of a `TahoiyaMeaning` document */
export const getMeaningId = (userId: string, wordId: string) => `${userId}_${wordId}`;

export const calculateTahoiyaRawScore = (correctCount: number, pickedCount: number) => (
	TAHOIYA_POINTS * (correctCount + pickedCount)
);

export const getRegistrationEndAt = (config: Pick<TahoiyaConfiguration, 'registrationEndAt'>) => (
	(config.registrationEndAt as TimestampLike | undefined)?.toMillis() ?? null
);

/** Whether meanings can be registered at the given time */
export const isRegistrationOpen = (config: Pick<TahoiyaConfiguration, 'registrationEndAt'>, now: number) => {
	const endAt = getRegistrationEndAt(config);
	return endAt !== null && now < endAt;
};

/** Normalizes a meaning to detect duplicated choices: ignores width, spaces and punctuation */
export const normalizeMeaning = (meaning: string) => (
	meaning.normalize('NFKC').replaceAll(/[\s、。,.・「」『』()]/g, '')
);

/** Fisher-Yates shuffle (returns a new array) */
export const shuffle = <T>(items: T[], random: () => number = Math.random) => {
	const result = [...items];
	for (let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[result[i], result[j]] = [result[j], result[i]];
	}
	return result;
};

export interface DecoyCandidate {

	/** Id of the `TahoiyaMeaning` document */
	id: string,
	userId: string,
	meaning: string,
}

/**
 * Selects the decoys shown to a participant for a word.
 * Meanings that have been shown fewer times are preferred so that the exposures are balanced among the authors,
 * and ties are broken randomly. Empty meanings, meanings identical to the true one and duplicates are skipped.
 */
export const selectDecoys = (
	candidates: DecoyCandidate[],
	{exposures, trueMeaning, maxDecoys, random = Math.random}: {
		exposures: Record<string, number>,
		trueMeaning: string,
		maxDecoys: number,
		random?: () => number,
	},
) => {
	const ordered = shuffle(candidates, random)
		.sort((a, b) => (exposures[a.id] ?? 0) - (exposures[b.id] ?? 0));

	const usedTexts = new Set([normalizeMeaning(trueMeaning)]);
	const selected: DecoyCandidate[] = [];
	for (const candidate of ordered) {
		if (selected.length >= maxDecoys) {
			break;
		}
		const text = normalizeMeaning(candidate.meaning);
		if (text === '' || usedTexts.has(text)) {
			continue;
		}
		usedTexts.add(text);
		selected.push(candidate);
	}
	return selected;
};

/** Builds the shuffled choices of a question from the true meaning and the selected decoys */
export const buildChoices = (trueMeaning: string, decoys: DecoyCandidate[], random: () => number = Math.random): TahoiyaChoice[] => (
	shuffle([
		{text: trueMeaning, userId: null},
		...decoys.map((decoy) => ({text: decoy.meaning.trim(), userId: decoy.userId})),
	], random)
);

/**
 * Grades the answers of a participant.
 * Returns the number of correct answers and the users whose meanings were picked (one entry per pick).
 */
export const gradeAnswers = (questions: {choices: TahoiyaChoice[]}[], answers: number[]) => {
	let correctCount = 0;
	const pickedUserIds: string[] = [];
	for (const [index, question] of questions.entries()) {
		const choice = question.choices[answers[index]];
		if (choice === undefined) {
			continue;
		}
		if (choice.userId === null) {
			correctCount++;
		} else {
			pickedUserIds.push(choice.userId);
		}
	}
	return {correctCount, pickedUserIds};
};

export interface OverviewMeaning {
	userId: string,
	wordId: string,
	meaning: string,
}

export interface OverviewGuess {
	userId: string,
	questions: {wordId: string, choices: TahoiyaChoice[]}[],
	answers: number[] | null,
}

/**
 * Aggregates, for each word, all the registered meanings and who picked which choice in the answered guesses.
 * A picked meaning that is no longer registered is listed with the text shown in the choice.
 */
export const aggregateVotes = (wordIds: string[], meanings: OverviewMeaning[], guesses: OverviewGuess[]) => {
	const words = new Map(wordIds.map((wordId) => [wordId, {
		trueVoterIds: [] as string[],
		meanings: new Map<string, {userId: string, meaning: string, voterIds: string[]}>(),
	}]));

	for (const [wordId, word] of words) {
		for (const meaning of meanings) {
			if (meaning.wordId === wordId) {
				word.meanings.set(meaning.userId, {userId: meaning.userId, meaning: meaning.meaning, voterIds: []});
			}
		}
	}

	for (const guess of guesses) {
		if (guess.answers === null) {
			continue;
		}
		for (const [index, question] of guess.questions.entries()) {
			const word = words.get(question.wordId);
			const choice = question.choices[guess.answers[index]];
			if (word === undefined || choice === undefined) {
				continue;
			}
			if (choice.userId === null) {
				word.trueVoterIds.push(guess.userId);
				continue;
			}
			let entry = word.meanings.get(choice.userId);
			if (entry === undefined) {
				entry = {userId: choice.userId, meaning: choice.text, voterIds: []};
				word.meanings.set(choice.userId, entry);
			}
			entry.voterIds.push(guess.userId);
		}
	}

	return new Map([...words].map(([wordId, word]) => [wordId, {
		trueVoterIds: word.trueVoterIds,
		meanings: [...word.meanings.values()].sort((a, b) => b.voterIds.length - a.voterIds.length),
	}]));
};
