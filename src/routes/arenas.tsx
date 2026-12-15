import {A, RouteSectionProps, useSearchParams} from '@solidjs/router';
import {AppBar, Avatar, IconButton, Toolbar, Typography} from '@suid/material';
import {getAuth} from 'firebase/auth';
import type {User as AuthUser} from 'firebase/auth';
import {doc, DocumentReference, getFirestore} from 'firebase/firestore';
import {useFirebaseApp, useAuth, useFirestore} from 'solid-firebase';
import {createContext, createEffect, createMemo, createSignal, Show} from 'solid-js';
import styles from './arenas.module.css';
import Doc from '~/components/Doc';
import LoginRequiredDialog from '~/components/LoginRequiredDialog';
import PageTitle from '~/components/PageTitle';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {headerText} from '~/lib/arenaHeader';
import {getGamePath} from '~/lib/const';
import type {Game, GameRule, UseFireStoreReturn, User} from '~/lib/schema';

const UserContext = createContext<AuthUser>();

const ArenasLayout = (props: RouteSectionProps) => {
	const app = useFirebaseApp();
	const auth = getAuth(app);
	const db = getFirestore(app);

	const authState = useAuth(auth);

	const [userData, setUserData] = createSignal<UseFireStoreReturn<User | null | undefined> | null>(null);

	createEffect(() => {
		if (authState.data) {
			const userRef = doc(db, 'users', authState.data.uid) as DocumentReference<User>;
			setUserData(useFirestore(userRef));
		}
	});

	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	const athlonId = createMemo(() => {
		if (gameData.data?.athlon) {
			return gameData.data.athlon.id;
		}
		return '';
	});

	// The arena title is the name of the game rule (e.g. "行列推理"), shared by all arenas.
	const [ruleData, setRuleData] = createSignal<UseFireStoreReturn<GameRule | null | undefined> | null>(null);
	createEffect(() => {
		if (gameData.data?.rule) {
			setRuleData(useFirestore(gameData.data.rule as DocumentReference<GameRule>));
		}
	});
	const arenaTitle = () => ruleData()?.data?.name ?? '';

	const gamePath = createMemo(() => {
		if (gameData.data) {
			return getGamePath(athlonId(), gameData.data);
		}
		return '';
	});

	return (
		<div class={styles.wrap}>
			<Show when={arenaTitle()}>
				<PageTitle>{arenaTitle()}</PageTitle>
			</Show>
			<AppBar position="static" class={styles.header}>
				<Toolbar variant="dense">
					<Typography variant="h6" color="inherit" component="h1">
						<A href={gamePath()}>
							{arenaTitle()}
						</A>
					</Typography>
					<Typography variant="h6" component="div" color="inherit" sx={{flexGrow: 1, textAlign: 'center'}}>
						{headerText()}
					</Typography>
					<IconButton sx={{p: 0}} size="small">
						<Doc data={userData()}>
							{({displayName, photoURL}) => (
								<Avatar
									alt={displayName ?? 'No name'}
									src={photoURL ?? ''}
									sx={{width: 30, height: 30}}
								/>
							)}
						</Doc>
					</IconButton>
				</Toolbar>
			</AppBar>
			<Show when={!authState.loading && !authState.data}>
				<LoginRequiredDialog/>
			</Show>
			<Show when={authState.data} keyed>
				{(user) => (
					<UserContext.Provider value={user}>
						<div class={styles.mainArea}>
							{props.children}
						</div>
					</UserContext.Provider>
				)}
			</Show>
		</div>
	);
};

// export const useUser = () => useContext(UserContext);

export const useUser = () => {
	const app = useFirebaseApp();
	const auth = getAuth(app);
	const [user, setUser] = createSignal<AuthUser | null>(null);
	const authState = useAuth(auth);

	createEffect(() => {
		if (authState.data) {
			setUser(authState.data);
		}
	});

	return user;
};

export default ArenasLayout;
