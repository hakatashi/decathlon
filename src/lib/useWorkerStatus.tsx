import {doc, DocumentReference, getFirestore} from 'firebase/firestore';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import type {WorkerStatus} from '~/lib/schema';

/**
 * 提出の採点に実行ワーカー (esolang-battle-2) を使う競技。
 * firestore.rules の `usesWorker` と一致させること。
 */
const WORKER_RULE_PATHS = new Set([
	'gameRules/bitflip-procon',
	'gameRules/codegolf',
	'gameRules/control-contest',
	'gameRules/esolang',
	'gameRules/quantum-computing',
	'gameRules/reversing-diff',
	'gameRules/sql',
]);

export const isWorkerRule = (rulePath: string) => WORKER_RULE_PATHS.has(rulePath);

/**
 * 実行ワーカーの稼働状態 (`system/worker`) を購読する。
 * ドキュメントがない場合や、まだ読み込めていない場合は稼働中として扱う (停止中の提出は firestore.rules で拒否される)。
 */
const useWorkerStatus = () => {
	const db = getFirestore(useFirebaseApp());
	const status = useFirestore(doc(db, 'system', 'worker') as DocumentReference<WorkerStatus>);

	const isAvailable = () => status.data?.isAvailable !== false;
	const message = () => status.data?.message ?? null;

	return {isAvailable, message};
};

export default useWorkerStatus;
