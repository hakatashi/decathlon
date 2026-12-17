import type {CollectionReference, DocumentReference} from 'firebase-admin/firestore';
import {HttpsError, onCall} from 'firebase-functions/https';
import type {
	Athlon,
	Game,
	GameParticipation,
	TsgbotGamesRelayConfiguration,
	TsgbotGamesRelayProgress,
	TsgbotGamesRelayStats,
} from '~/lib/schema.js';
import {db} from './firebase.js';
import {getParticipationDeadline} from './lib/advent.js';

/**
 * Returns the results of all the participants in every stage.
 * Available to participants whose own run is over, to game admins and to everyone after the game has ended.
 */
export const getTsgbotGamesRelayStats = onCall(async (request): Promise<TsgbotGamesRelayStats> => {
	const uid = request.auth?.uid;
	if (typeof uid !== 'string') {
		throw new HttpsError('unauthenticated', 'ログインしてください');
	}
	const {gameId} = (request.data ?? {}) as {gameId?: unknown};
	if (typeof gameId !== 'string' || gameId === '') {
		throw new HttpsError('invalid-argument', 'gameId is required');
	}

	const game = (await (db.collection('games').doc(gameId) as DocumentReference<Game>).get()).data();
	if (!game || game.rule.path !== 'gameRules/tsgbot-games-relay') {
		throw new HttpsError('not-found', '競技が見つかりません');
	}
	const athlon = (await (db.doc(game.athlon.path) as DocumentReference<Athlon>).get()).data();
	const config = game.configuration as TsgbotGamesRelayConfiguration;

	const now = Date.now();
	const isGameAdmin = game.admins?.includes(uid) === true;
	const isEnded = Boolean(game.endAt && game.endAt.toMillis() <= now) || (athlon !== undefined && athlon.endAt.toMillis() <= now);
	if (!isGameAdmin && !isEnded) {
		const [ownProgress, ownParticipation] = await Promise.all([
			(db.doc(`games/${gameId}/tsgbotGamesRelayProgress/${uid}`) as DocumentReference<TsgbotGamesRelayProgress>).get(),
			(db.doc(`games/${gameId}/participations/${uid}`) as DocumentReference<GameParticipation>).get(),
		]);
		const progress = ownProgress.data();
		const participation = ownParticipation.data();
		const deadline = participation?.startedAt ? getParticipationDeadline(game, participation) : null;
		const isRunOver = progress !== undefined && (
			progress.currentStage >= (config.stages?.length ?? 0) ||
			participation?.status === 'finished' ||
			(deadline !== null && deadline <= now)
		);
		if (!isRunOver) {
			throw new HttpsError('permission-denied', '最後まで挑戦を終えると閲覧できます');
		}
	}

	const snapshot = await (db.collection(`games/${gameId}/tsgbotGamesRelayProgress`) as CollectionReference<TsgbotGamesRelayProgress>).get();
	const participants: TsgbotGamesRelayStats['participants'] = [];
	for (const doc of snapshot.docs) {
		const results: TsgbotGamesRelayStats['participants'][number]['results'] = {};
		for (const [index, result] of Object.entries(doc.data().results ?? {})) {
			if (result.endedAt && result.startedAt) {
				results[index] = {
					status: result.status,
					rawSeconds: (result.endedAt.toMillis() - result.startedAt.toMillis()) / 1000 + result.penaltySeconds,
				};
			}
		}
		if (Object.keys(results).length > 0) {
			participants.push({userId: doc.id, results});
		}
	}
	return {participants};
});
