import {MetaProvider, Title} from '@solidjs/meta';
import {Router} from '@solidjs/router';
import {FileRoutes} from '@solidjs/start/router';
import {initializeApp} from 'firebase/app';
import {FirebaseProvider} from 'solid-firebase';
import {Suspense} from 'solid-js';
import './app.css';

const firebaseConfig = {
	apiKey: 'AIzaSyAd3v1a8OcFGa2K2PnMGaND1awfHgG6z8E',
	authDomain: 'tsg-decathlon.firebaseapp.com',
	projectId: 'tsg-decathlon',
	storageBucket: 'tsg-decathlon.appspot.com',
	messagingSenderId: '621156302243',
	appId: '1:621156302243:web:c0724b4636cb8e42cb6e16',
	measurementId: 'G-SSBBNLVY2E',
};

const app = initializeApp(firebaseConfig);

/*
const db = getFirestore();
connectFirestoreEmulator(db, '127.0.0.1', 8080);
*/

const App = () => (
	<FirebaseProvider app={app}>
		<Router
			root={(props) => (
				<MetaProvider>
					{/* Default title; pages override it with <PageTitle> (the later <Title> wins) */}
					<Title>Decathlon</Title>
					<Suspense>
						{props.children}
					</Suspense>
				</MetaProvider>
			)}
		>
			<FileRoutes/>
		</Router>
	</FirebaseProvider>
);

export default App;
