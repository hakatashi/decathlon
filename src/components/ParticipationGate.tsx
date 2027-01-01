import {Alert, Button, Skeleton, Stack, Typography} from '@suid/material';
import {createSignal, JSX, Match, Show, Switch} from 'solid-js';
import type {Game} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';
import useWorkerStatus, {isWorkerRule} from '~/lib/useWorkerStatus';

type ParticipationState = ReturnType<typeof useParticipation>;

const formatRemaining = (ms: number) => {
	const totalSeconds = Math.ceil(ms / 1000);
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	const pad = (n: number) => n.toString().padStart(2, '0');
	return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
};

interface Props {
	game: Pick<Game, 'duration' | 'endAt' | 'rule'>,
	participation: ParticipationState,

	/** 参加中のみ表示される内容 */
	children?: JSX.Element,
}

/**
 * 開始前の説明と開始ボタン、参加中の残り時間、終了済みの表示を行う。
 * `participation` は同じ競技で `useParticipation` を呼んだ結果を渡す。
 */
const ParticipationGate = (props: Props) => {
	const [busy, setBusy] = createSignal(false);
	const workerStatus = useWorkerStatus();
	const isWorkerStopped = () => isWorkerRule(props.game.rule.path) && !workerStatus.isAvailable();

	const run = async (fn: () => Promise<void>) => {
		setBusy(true);
		try {
			await fn();
		} finally {
			setBusy(false);
		}
	};

	return (
		<Stack spacing={2} sx={{my: 2}}>
			<Switch>
				<Match when={props.participation.loading()}>
					<Skeleton variant="text"/>
				</Match>
				<Match when={!props.participation.isStarted()}>
					<Alert severity="info">
						<Typography>
							「開始」ボタンを押すとこの競技を開始します。
							<Show when={typeof props.game.duration === 'number'}>
								開始から {Math.round((props.game.duration as number) / 60 / 1000)} 分で終了します。
							</Show>
						</Typography>
					</Alert>
					<div>
						<Button
							variant="contained"
							size="large"
							disabled={busy() || isWorkerStopped()}
							onClick={() => run(props.participation.start)}
						>
							{isWorkerStopped() ? '採点サーバーの停止中は開始できません' : '競技を開始する'}
						</Button>
					</div>
				</Match>
				<Match when={props.participation.isFinished()}>
					<Alert severity="success">この競技は終了しました。</Alert>
				</Match>
				<Match when={props.participation.isPlaying()}>
					<Alert severity="warning">
						<Show when={props.participation.remainingMs() !== null} fallback="競技中です。">
							競技中: 残り {formatRemaining(props.participation.remainingMs() as number)}
						</Show>
					</Alert>
					{props.children}
					<div>
						<Button
							variant="outlined"
							color="error"
							disabled={busy()}
							onClick={() => run(props.participation.finish)}
						>
							競技を終了する
						</Button>
					</div>
				</Match>
			</Switch>
		</Stack>
	);
};

export default ParticipationGate;
