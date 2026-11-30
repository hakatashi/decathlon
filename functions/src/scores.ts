import type {CollectionGroup, CollectionReference, DocumentReference, DocumentSnapshot, Transaction} from 'firebase-admin/firestore';
import type {Athlon, AthlonRanking, Game, PromptEngineeringResult, PromptEngineeringSubmission, PromptEngineeringVote, ReferenceRecord, Score} from '~/lib/schema.js';
import {db} from './firebase.js';
import {GameEntry, ScoreEntry, calculateRanking, calculateReferenceRecordRankings, getFrozenWeeks, getGamesOfWeek, selectScores} from './ranking.js';

const toScoreEntries = (docs: {ref: {parent: {parent: {id: string} | null}}, data: () => Score}[]): ScoreEntry[] => docs.flatMap((doc) => {
	const gameId = doc.ref.parent.parent?.id;
	return gameId === undefined ? [] : [{gameId, data: doc.data()}];
});

interface UpdateRankingsOptions {

	/** Weeks whose weekly rankings are rewritten. The overall ranking is always rewritten. */
	weeks: number[],

	/** Treat these weeks as frozen even if `athlon.weeks[i].frozen` is not set yet (used by the freezing job). */
	extraFrozenWeeks?: number[],

	/** Only rewrite the entry of this reference record (overall and every weekly ranking), leaving the other entries alone. */
	referenceRecordId?: string,
}

const syncRankingCollection = (
	transaction: Transaction,
	collection: CollectionReference<AthlonRanking>,
	existing: {id: string, ref: DocumentReference}[],
	entries: {docId: string, data: AthlonRanking}[],
) => {
	const newIds = new Set(entries.map(({docId}) => docId));
	for (const {id, ref} of existing) {
		if (!newIds.has(id)) {
			transaction.delete(ref);
		}
	}
	for (const {docId, data} of entries) {
		transaction.set(collection.doc(docId), data);
	}
};

/**
 * Recomputes and writes the overall ranking and the weekly rankings of the athlon.
 * Games of frozen weeks are scored from `games/{gameId}/frozenScores`, the others from `games/{gameId}/scores`.
 */
export const updateAthlonRankings = async (athlonRef: DocumentReference<Athlon>, options: UpdateRankingsOptions) => {
	await db.runTransaction(async (transaction) => {
		const athlon = (await transaction.get(athlonRef)).data();
		if (!athlon) {
			return;
		}
		const gameDocs = await transaction.get(
			(db.collection('games') as CollectionReference<Game>)
				.where('athlon', '==', athlonRef)
				.orderBy('order', 'asc'),
		);
		const games: GameEntry[] = gameDocs.docs.map((doc) => ({id: doc.id, data: doc.data()}));
		const frozenWeeks = getFrozenWeeks(athlon, options.extraFrozenWeeks);

		const liveScoreDocs = await transaction.get(
			(db.collectionGroup('scores') as CollectionGroup<Score>).where('athlon', '==', athlonRef),
		);
		const frozenScoreEntries: ScoreEntry[] = [];
		for (const gameDoc of gameDocs.docs) {
			const week = gameDoc.data().week;
			if (week !== undefined && frozenWeeks.has(week)) {
				const frozenDocs = await transaction.get(gameDoc.ref.collection('frozenScores') as CollectionReference<Score>);
				frozenScoreEntries.push(...toScoreEntries(frozenDocs.docs));
			}
		}
		const scores = selectScores(games, frozenWeeks, toScoreEntries(liveScoreDocs.docs), frozenScoreEntries);

		const referenceRecordsDocs = await transaction.get(athlonRef.collection('referenceRecords') as CollectionReference<ReferenceRecord>);
		const referenceRecords = referenceRecordsDocs.docs
			.map((d) => ({id: d.id, data: d.data()}))
			.filter(({id}) => options.referenceRecordId === undefined || id === options.referenceRecordId);

		interface Target {
			collection: CollectionReference<AthlonRanking>,
			games: GameEntry[],
			week?: number,
		}
		const targets: Target[] = [{collection: athlonRef.collection('rankings') as CollectionReference<AthlonRanking>, games}];
		for (const week of options.weeks) {
			targets.push({
				collection: athlonRef.collection('weeklyRankings').doc(String(week)).collection('rankings') as CollectionReference<AthlonRanking>,
				games: getGamesOfWeek(games, week),
				week,
			});
		}

		const existingByTarget = options.referenceRecordId === undefined
			? await Promise.all(targets.map((target) => transaction.get(target.collection)))
			: [];

		for (const [index, target] of targets.entries()) {
			const userRanking = calculateRanking(target.games, scores);
			const refRankings = calculateReferenceRecordRankings(referenceRecords, target.games, scores, userRanking);
			const weekField = target.week === undefined ? {} : {week: target.week};

			const entries = [
				...userRanking.map((entry) => ({docId: entry.userId, data: {...entry, ...weekField, athlonId: athlonRef.id} as AthlonRanking})),
				...refRankings.map((entry) => ({docId: `ref_${entry.referenceRecordId}`, data: {...entry, ...weekField} as AthlonRanking})),
			];
			if (options.referenceRecordId === undefined) {
				syncRankingCollection(transaction, target.collection, existingByTarget[index]?.docs ?? [], entries);
			} else {
				for (const {docId, data} of entries.filter(({docId: id}) => id.startsWith('ref_'))) {
					transaction.set(target.collection.doc(docId), data);
				}
			}
		}
	});
};

export const updatePromptEngineeringScores = async (game: DocumentSnapshot<Game>) => {
	const gameData = game.data();
	if (!gameData) {
		throw new Error('Invalid game data');
	}

	if (gameData.rule.path !== 'gameRules/prompt-engineering') {
		throw new Error('Invalid game rule');
	}

	await db.runTransaction(async (transaction) => {
		const submissionsRef = game.ref.collection('submissions') as CollectionReference<PromptEngineeringSubmission>;
		const submissions = await transaction.get(submissionsRef);
		const votesRef = game.ref.collection('votes') as CollectionReference<PromptEngineeringVote>;
		const votes = await transaction.get(votesRef);
		const resultsRef = game.ref.collection('results') as CollectionReference<PromptEngineeringResult>;
		const results = await transaction.get(resultsRef);

		const formatScoreMap = new Map<string, number>();
		for (const result of results.docs) {
			const {point} = result.data();
			formatScoreMap.set(result.id, point);
		}

		const rawVoteScoreMap = new Map<string, number>();
		const votesMap = new Map<string, {userId: string, order: number}[]>();
		for (const vote of votes.docs) {
			const {userId, choices} = vote.data();
			for (const [order, choice] of choices.entries()) {
				if (!votesMap.has(choice)) {
					votesMap.set(choice, []);
				}
				votesMap.get(choice)!.push({userId, order});
				rawVoteScoreMap.set(choice, (rawVoteScoreMap.get(choice) ?? 0) + (3 - order));
			}
		}

		const maxRawVoteScore = Math.max(...rawVoteScoreMap.values());
		const voteScoreMap = new Map<string, number>();
		for (const [userId, rawVoteScore] of rawVoteScoreMap) {
			voteScoreMap.set(userId, rawVoteScore / maxRawVoteScore * 50);
		}

		for (const submission of submissions.docs) {
			const {userId} = submission.data();
			const formatScore = formatScoreMap.get(userId) ?? 0;
			const rawVoteScore = rawVoteScoreMap.get(userId) ?? 0;
			const voteScore = voteScoreMap.get(userId) ?? 0;
			const targetVotes = votesMap.get(userId) ?? [];
			const score = formatScore + voteScore;

			transaction.update(submission.ref, {
				formatScore,
				rawVoteScore,
				voteScore,
				votes: targetVotes,
				score,
			});

			const scoreRef = game.ref.collection('scores').doc(userId) as DocumentReference<Score>;
			transaction.set(scoreRef, {
				athlon: gameData.athlon,
				rawScore: score,
				tiebreakScore: 0,
				user: userId,
			});
		}
	});
};
