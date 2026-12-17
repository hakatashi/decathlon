import {Alert, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography} from '@suid/material';
import {getFunctions, httpsCallable} from 'firebase/functions';
import {useFirebaseApp} from 'solid-firebase';
import {createMemo, createSignal, For, Show} from 'solid-js';
import {getFailedStageSeconds} from '~/../lib/tsgbotGamesRelay';
import {buildRelayStageStats} from '~/../lib/tsgbotGamesRelayStats';
import type {RelayStageEntry} from '~/../lib/tsgbotGamesRelayStats';
import Username from '~/components/Username';
import type {TsgbotGamesRelayStageStatus, TsgbotGamesRelayStage, TsgbotGamesRelayStats} from '~/lib/schema';

const STATUS_LABELS: Record<TsgbotGamesRelayStageStatus, string> = {
	cleared: 'クリア',
	failed: '失敗',
	skipped: 'スキップ',
};

const STATUS_COLORS: Record<TsgbotGamesRelayStageStatus, 'success' | 'error' | 'warning'> = {
	cleared: 'success',
	failed: 'error',
	skipped: 'warning',
};

const formatSeconds = (seconds: number) => {
	const minutes = Math.floor(seconds / 60);
	const rest = seconds - minutes * 60;
	return minutes > 0 ? `${minutes}分${rest.toFixed(1).padStart(4, '0')}秒` : `${rest.toFixed(1)}秒`;
};

const errorMessage = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

interface StatsProps {
	gameId: string,
	uid: string,
	stages: TsgbotGamesRelayStage[],

	/** Whether the viewer sees the statistics only as a game admin (without having finished the run) */
	isAdminPreview: boolean,
}

/** The results of all the participants in every bot, with the ranking of each bot and the viewer's own rank */
const Stats = (props: StatsProps) => {
	const app = useFirebaseApp();
	const functions = getFunctions(app);
	const getTsgbotGamesRelayStats = httpsCallable<{gameId: string}, TsgbotGamesRelayStats>(functions, 'getTsgbotGamesRelayStats');

	const [stats, setStats] = createSignal<TsgbotGamesRelayStats | null>(null);
	const [loading, setLoading] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	const load = async () => {
		if (loading()) {
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const result = await getTsgbotGamesRelayStats({gameId: props.gameId});
			setStats(result.data);
		} catch (reason) {
			setError(`読み込めませんでした: ${errorMessage(reason)}`);
		} finally {
			setLoading(false);
		}
	};

	load();

	const stageStats = createMemo(() => {
		const data = stats();
		return data ? buildRelayStageStats(props.stages.map(getFailedStageSeconds), data.participants) : [];
	});

	const ownEntry = (entries: RelayStageEntry[]) => entries.find((entry) => entry.userId === props.uid);

	return (
		<Stack spacing={2}>
			<Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
				<Typography variant="h5" component="h2">ユーザー統計</Typography>
				<Button variant="outlined" onClick={load} disabled={loading()}>
					{loading() ? '読み込み中…' : '最新の情報に更新'}
				</Button>
			</Stack>
			<Show when={props.isAdminPreview}>
				<Alert severity="warning">
					競技の管理者として閲覧しています。この情報は挑戦を終えた参加者にのみ表示されます。
				</Alert>
			</Show>
			<Show when={error()}>
				<Alert severity="error">{error()}</Alert>
			</Show>
			<Show when={stats()} fallback={<Show when={loading()}><CircularProgress/></Show>}>
				{(data) => (
					<>
						<Typography variant="body2" color="text.secondary">
							1 bot 以上に挑戦した参加者: {data().participants.length} 人。順位はクリアした参加者の中でのタイムの短さで決まり、
							失敗・スキップしたbotは順位に含みません。タイムには失敗時間の上限と減点が反映されています。
						</Typography>
						<TableContainer component={Paper} variant="outlined">
							<Table size="small">
								<TableHead>
									<TableRow>
										<TableCell>#</TableCell>
										<TableCell>bot</TableCell>
										<TableCell>あなたの結果</TableCell>
										<TableCell align="right">あなたのタイム</TableCell>
										<TableCell align="right">あなたの順位</TableCell>
										<TableCell align="right">クリア者数 / 挑戦者数</TableCell>
									</TableRow>
								</TableHead>
								<TableBody>
									<For each={props.stages}>
										{(stage, index) => {
											const stat = () => stageStats()[index()];
											const own = () => (stat() ? ownEntry(stat().entries) : undefined);
											return (
												<TableRow>
													<TableCell>{index() + 1}</TableCell>
													<TableCell>{stage.title}</TableCell>
													<TableCell>
														<Show when={own()} fallback={<Chip size="small" label="未挑戦"/>}>
															{(entry) => <Chip size="small" color={STATUS_COLORS[entry().status]} label={STATUS_LABELS[entry().status]}/>}
														</Show>
													</TableCell>
													<TableCell align="right">
														<Show when={own()} fallback="—">{(entry) => formatSeconds(entry().seconds)}</Show>
													</TableCell>
													<TableCell align="right">
														<Show when={own()?.rank} fallback="—">{(rank) => `${rank()} 位`}</Show>
													</TableCell>
													<TableCell align="right">{stat()?.clearedCount ?? 0} / {stat()?.participantCount ?? 0}</TableCell>
												</TableRow>
											);
										}}
									</For>
								</TableBody>
							</Table>
						</TableContainer>
						<For each={props.stages}>
							{(stage, index) => (
								<Paper variant="outlined" sx={{p: 2}}>
									<Stack spacing={1}>
										<Typography variant="h6" component="h3">{index() + 1}. {stage.title}</Typography>
										<Show
											when={(stageStats()[index()]?.entries.length ?? 0) > 0}
											fallback={<Typography variant="body2" color="text.secondary">まだ誰も挑戦していません</Typography>}
										>
											<TableContainer>
												<Table size="small">
													<TableHead>
														<TableRow>
															<TableCell>順位</TableCell>
															<TableCell>ユーザー</TableCell>
															<TableCell>結果</TableCell>
															<TableCell align="right">タイム</TableCell>
														</TableRow>
													</TableHead>
													<TableBody>
														<For each={stageStats()[index()].entries}>
															{(entry) => (
																<TableRow selected={entry.userId === props.uid}>
																	<TableCell>{entry.rank === null ? '—' : `${entry.rank} 位`}</TableCell>
																	<TableCell><Username userId={entry.userId} size="small"/></TableCell>
																	<TableCell>
																		<Chip size="small" color={STATUS_COLORS[entry.status]} label={STATUS_LABELS[entry.status]}/>
																	</TableCell>
																	<TableCell align="right">{formatSeconds(entry.seconds)}</TableCell>
																</TableRow>
															)}
														</For>
													</TableBody>
												</Table>
											</TableContainer>
										</Show>
									</Stack>
								</Paper>
							)}
						</For>
					</>
				)}
			</Show>
		</Stack>
	);
};

export default Stats;
