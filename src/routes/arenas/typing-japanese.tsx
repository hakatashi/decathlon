import {createWindowSize} from '@solid-primitives/resize-observer';
import {Link} from '@solidjs/meta';
import {A, useSearchParams} from '@solidjs/router';
import TextareaAutosize from '@suid/base/TextareaAutosize';
import {Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Typography, useMediaQuery} from '@suid/material';
import {doc, DocumentReference, getFirestore} from 'firebase/firestore';
import {getFunctions, httpsCallable} from 'firebase/functions';
import {last} from 'remeda';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, onCleanup, onMount, Show} from 'solid-js';
import {useUser} from '../arenas';
import styles from './typing-japanese.module.css';
import {isGamePublished} from '~/../lib/advent';
import Doc from '~/components/Doc';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {headerText, setArenaTitle, setHeaderText} from '~/lib/arenaHeader';
import {Game, TypingJapaneseConfiguration, TypingJapaneseSubmission, UseFireStoreReturn} from '~/lib/schema';

interface OnGameFinishedDialogProps {
	text: string,
	gameId: string,
}

const normalizeTypingJapaneseText = (input: string) => (
	input.normalize('NFKC')
		.replaceAll(',', '、')
		.replaceAll('.', '。')
		.replaceAll(/\s/g, '')
);

const OnGameFinishedDialog = (props: OnGameFinishedDialogProps) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);

	const functions = getFunctions();
	const submitTypingJapaneseScore = httpsCallable(functions, 'submitTypingJapaneseScore');

	const [submissionData, setSubmissionData] = createSignal<UseFireStoreReturn<TypingJapaneseSubmission | null | undefined> | null>(null);
	const user = useUser();

	createEffect(() => {
		const userData = user();
		if (userData?.uid) {
			const submissionRef = doc(db, 'games', props.gameId, 'submissions', userData.uid) as DocumentReference<TypingJapaneseSubmission>;
			setSubmissionData(useFirestore(submissionRef));
		}
	});

	createEffect(async () => {
		if (submissionData() !== null && !submissionData()?.error && submissionData()?.data === null) {
			await submitTypingJapaneseScore({
				submissionText: props.text,
				gameId: props.gameId,
			});
		}
	});

	return (
		<Dialog open class={styles.onGameFinishedDialog}>
			<DialogTitle>
				競技は終了しました
			</DialogTitle>
			<DialogContent>
				<DialogContentText>
					<Doc
						data={submissionData()}
						fallback={
							<>
								<CircularProgress color="primary"/>
								<p>スコアを送信しています⋯⋯</p>
							</>
						}
					>
						{(submission) => (
							<>
								<Typography variant="h5" component="p">
									スコア: {submission.score}
								</Typography>
								<Typography variant="body1" component="p">
									入力長: {normalizeTypingJapaneseText(submission.submissionText).length}
								</Typography>
								<Show when={submission.editDistance !== undefined}>
									<Typography variant="body1" component="p">
										最小編集距離: {submission.editDistance}
									</Typography>
								</Show>
								<Box mt={1}>
									<For each={submission.diffTokens}>
										{(diff) => (
											<span class={styles[diff.type]}>{diff.token}</span>
										)}
									</For>
								</Box>
							</>
						)}
					</Doc>
				</DialogContentText>
			</DialogContent>
			<DialogActions>
				<Doc data={submissionData()}>
					{(submission) => (
						<Button
							component={A}
							href={`/athlons/${last(submission.athlon.path.split('/'))}/typing-japanese`}
						>
							競技ページに戻る
						</Button>
					)}
				</Doc>
			</DialogActions>
		</Dialog>
	);
};

const TypingJapanese = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	const isMobileLayout = useMediaQuery('(max-width: 480px)');
	const user = useUser();

	const zoom = createMemo(() => {
		const size = createWindowSize();
		return (size.width * (isMobileLayout() ? 1 : 0.5) - 50) / 800;
	});

	const [text, setText] = createSignal<string>('');
	const [phase, setPhase] = createSignal<'loading' | 'waiting' | 'playing' | 'finished'>('loading');
	const [config, setConfig] = createSignal<TypingJapaneseConfiguration>({version: 1});
	const [textareaEl, setTextareaEl] = createSignal<HTMLTextAreaElement | null>(null);

	setArenaTitle('タイピング (日本語)');

	onMount(() => {
		const savedText = localStorage.getItem(`typing-japanese_${gameId}_autosave`);
		if (savedText !== null) {
			setText(savedText);
			textareaEl()?.focus();
		}
	});

	const [submissionData, setSubmissionData] = createSignal<UseFireStoreReturn<TypingJapaneseSubmission | null | undefined> | null>(null);

	createEffect(() => {
		const userData = user();
		if (userData?.uid) {
			const submissionRef = doc(db, 'games', gameId, 'submissions', userData.uid) as DocumentReference<TypingJapaneseSubmission>;
			setSubmissionData(useFirestore(submissionRef));
		}
	});

	const [nowSignal, setNow] = createSignal(Date.now());
	const published = createMemo(() => (gameData.data ? isGamePublished(gameData.data, nowSignal()) : false));

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}

		if (gameData.data && submissionData() && !submissionData()?.loading) {
			if (gameData.data.rule.path !== 'gameRules/typing-japanese') {
				throw new PageNotFoundError();
			}

			const currentTime = Date.now();

			const savedConfig = gameData.data.configuration as TypingJapaneseConfiguration;
			setConfig(savedConfig);

			setPhase('waiting');

			const startTimeString = localStorage.getItem(`typing-japanese_${gameId}_startTime`);
			const startTime = startTimeString ? Number.parseFloat(startTimeString) : null;
			if (published() && startTime !== null) {
				setPhase('playing');
			}

			if (submissionData()?.data !== null) {
				setPhase('finished');
			}

			if (
				savedConfig.duration &&
				startTime &&
				startTime + savedConfig.duration <= currentTime
			) {
				setPhase('finished');
			}
		}
	});

	const intervalId = setInterval(() => {
		setNow(Date.now());
		const startTimeString = localStorage.getItem(`typing-japanese_${gameId}_startTime`);
		const startTime = startTimeString ? Number.parseFloat(startTimeString) : null;
		const now = Date.now();
		const duration = config().duration;

		if (startTime && duration && now >= startTime) {
			const remainingSeconds = Math.max(Math.floor((duration - (now - startTime)) / 1000), 0);
			const minutes = Math.floor(remainingSeconds / 60);
			const seconds = remainingSeconds % 60;

			setHeaderText(`${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`);

			if (remainingSeconds === 0) {
				setPhase('finished');
			}
		}
	}, 1000);

	onCleanup(() => {
		clearInterval(intervalId);
	});

	createEffect(() => {
		localStorage.setItem(`typing-japanese_${gameId}_autosave`, text());
	});

	const handleStartGame = () => {
		if (phase() !== 'waiting' || !published()) {
			return;
		}

		const now = Date.now();

		setPhase('playing');
		localStorage.setItem(`typing-japanese_${gameId}_startTime`, now.toString());

		textareaEl()?.focus();
	};

	const handleKeydown = (event: KeyboardEvent) => {
		if (event.key === 'Enter' && phase() === 'waiting') {
			event.preventDefault();
			handleStartGame();
		}
	};

	window.addEventListener('keydown', handleKeydown);
	onCleanup(() => {
		window.removeEventListener('keydown', handleKeydown);
	});

	const pdfUrl = createMemo(() => {
		const url = config()?.textUrl ?? '';
		if (isMobileLayout()) {
			return `https://drive.google.com/viewerng/viewer?${new URLSearchParams({
				embedded: 'true',
				url,
			})}`;
		}
		return url;
	});

	return (
		<main class={styles.app}>
			<Link
				href="https://fonts.googleapis.com/css2?family=BIZ+UDGothic&display=swap"
				rel="stylesheet"
			/>

			{/* eslint-disable-next-line react/iframe-missing-sandbox -- https://github.com/whatwg/html/issues/3958 */}
			<iframe
				title="Typing text PDF"
				class={styles.pdf}
				style={{visibility: phase() === 'playing' || phase() === 'finished' ? 'visible' : 'hidden'}}
				src={`${pdfUrl()}#${new URLSearchParams({
					zoom: Math.floor(zoom() * 100).toString(),
					scrollbar: '0',
					pagemode: 'none',
					toolbar: '0',
					navpanes: '0',
				})}()`}
			/>

			<div class={styles.inputAreaWrap}>
				<Show when={phase() === 'waiting'}>
					<Button
						class={styles.startButton}
						disabled={!published()}
						onClick={handleStartGame}
						variant="contained"
						size="large"
						sx={{position: 'absolute'}}
					>
						{published()
							? 'クリック or Enterキーで開始'
							: '競技開始まで少々お待ちください'}
					</Button>
				</Show>
				<div class={styles.inputScrollArea}>
					<TextareaAutosize
						ref={(textarea) => {
							setTextareaEl(textarea);
						}}
						class={styles.inputArea}
						disabled={phase() !== 'playing'}
						spellcheck={false}
						placeholder="ここに入力します"
						onInput={(event) => setText(event.currentTarget.value)}
						value={text()}
					>
						{text()}
					</TextareaAutosize>
				</div>
				<div class={styles.selfHeaderText}>
					<Typography variant="h5" component="p">
						{headerText()}
					</Typography>
				</div>
			</div>

			<Show when={phase() === 'finished'}>
				<OnGameFinishedDialog text={text()} gameId={gameId}/>
			</Show>
		</main>
	);
};

export const reset = (gameId: string) => {
	localStorage.removeItem(`typing-japanese_${gameId}_autosave`);
	localStorage.removeItem(`typing-japanese_${gameId}_startTime`);
};

export default TypingJapanese;
