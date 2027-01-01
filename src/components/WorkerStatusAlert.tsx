import {Alert} from '@suid/material';
import {Show} from 'solid-js';
import useWorkerStatus from '~/lib/useWorkerStatus';

/** 実行ワーカーの停止中に、提出を受け付けていないことを表示する。稼働中は何も表示しない。 */
const WorkerStatusAlert = () => {
	const workerStatus = useWorkerStatus();

	return (
		<Show when={!workerStatus.isAvailable()}>
			<Alert severity="warning" sx={{my: 2}}>
				{workerStatus.message() ?? '現在、採点サーバーを停止しているため、提出を受け付けていません。'}
			</Alert>
		</Show>
	);
};

export default WorkerStatusAlert;
