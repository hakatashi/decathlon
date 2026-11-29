import {getAuth} from 'firebase/auth';
import {doc, DocumentReference, getFirestore, serverTimestamp, setDoc, updateDoc} from 'firebase/firestore';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, onCleanup} from 'solid-js';
import {getParticipationDeadline} from '~/../lib/advent';
import type {Game, GameParticipation, UseFireStoreReturn} from '~/lib/schema';

/**
 * ログインユーザーの `games/{gameId}/participations/{uid}` を購読し、開始・終了の操作と残り時間を提供する。
 * `game` は締め切り (startedAt + duration, endAt) の計算に使う。
 */
const useParticipation = (gameId: () => string | undefined, game: () => Pick<Game, 'duration' | 'endAt'> | undefined) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));

	const [participationData, setParticipationData] = createSignal<UseFireStoreReturn<GameParticipation | null | undefined> | null>(null);
	createEffect(() => {
		const uid = authState.data?.uid;
		const id = gameId();
		if (uid && id) {
			const ref = doc(db, 'games', id, 'participations', uid) as DocumentReference<GameParticipation>;
			setParticipationData(useFirestore(ref));
		}
	});

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	const participation = createMemo(() => participationData()?.data ?? null);
	const loading = createMemo(() => authState.loading || participationData() === null || participationData()?.loading === true);

	// 作成直後はローカルの pending 状態で startedAt が null になりうる
	const deadline = createMemo(() => {
		const p = participation();
		const g = game();
		if (!p?.startedAt || !g) {
			return null;
		}
		return getParticipationDeadline(g, p);
	});

	const remainingMs = createMemo(() => {
		const d = deadline();
		return d === null ? null : Math.max(0, d - now());
	});

	const isExpired = createMemo(() => remainingMs() === 0);
	const isStarted = createMemo(() => participation() !== null);
	const isFinished = createMemo(() => participation()?.status === 'finished' || isExpired());
	const isPlaying = createMemo(() => isStarted() && !isFinished());

	const start = async () => {
		const uid = authState.data?.uid;
		const id = gameId();
		if (!uid || !id) {
			return;
		}
		await setDoc(doc(db, 'games', id, 'participations', uid), {
			startedAt: serverTimestamp(),
			finishedAt: null,
			status: 'playing',
		});
	};

	const finish = async () => {
		const uid = authState.data?.uid;
		const id = gameId();
		if (!uid || !id || participation()?.status === 'finished') {
			return;
		}
		await updateDoc(doc(db, 'games', id, 'participations', uid), {
			finishedAt: serverTimestamp(),
			status: 'finished',
		});
	};

	// 時間切れになったら自動で終了を記録する (締め切りのサーバー側検証は行わない)
	createEffect(() => {
		if (isExpired() && participation()?.status === 'playing') {
			finish().catch(() => undefined);
		}
	});

	return {participation, loading, deadline, remainingMs, isStarted, isPlaying, isFinished, start, finish};
};

export default useParticipation;
